// background.js - CDP Bridge
try { importScripts('config.js'); } catch (_) {}
importScripts('semantic.js');

const DEFAULT_BRIDGE_CONFIG = {
  bridgeHost: typeof DEFAULT_BRIDGE_HOST !== 'undefined' ? DEFAULT_BRIDGE_HOST : '127.0.0.1',
  bridgePort: typeof DEFAULT_BRIDGE_PORT !== 'undefined' ? DEFAULT_BRIDGE_PORT : 18765,
  bridgeToken: '__default__',
};
let bridgeConfig = { ...DEFAULT_BRIDGE_CONFIG };
let bridgeWsUrl = buildWsUrl(bridgeConfig);
let connecting = false;
const extensionTabIds = new Set();

async function loadBridgeConfig() {
  bridgeConfig = await chrome.storage.local.get(DEFAULT_BRIDGE_CONFIG);
  bridgeConfig.bridgeHost = normalizeBridgeHost(bridgeConfig.bridgeHost || DEFAULT_BRIDGE_CONFIG.bridgeHost);
  bridgeConfig.bridgePort = normalizeBridgePort(bridgeConfig.bridgeHost, bridgeConfig.bridgePort);
  if (!bridgeConfig.bridgeToken) {
    bridgeConfig.bridgeToken = DEFAULT_BRIDGE_CONFIG.bridgeToken;
    await chrome.storage.local.set({ bridgeToken: bridgeConfig.bridgeToken });
  }
  bridgeWsUrl = buildWsUrl(bridgeConfig);
  return bridgeConfig;
}

function normalizeBridgeHost(host) {
  return String(host || DEFAULT_BRIDGE_CONFIG.bridgeHost).replace(/^wss?:\/\//, '').replace(/\/+$/, '');
}

function normalizeBridgePort(host, port) {
  const parsedPort = Number(port);
  if (Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535) return parsedPort;
  return isLocalBridge(host) ? DEFAULT_BRIDGE_CONFIG.bridgePort : '';
}

function buildWsUrl(config) {
  const host = normalizeBridgeHost(config.bridgeHost);
  const port = normalizeBridgePort(host, config.bridgePort);
  return port ? `ws://${host}:${port}` : `ws://${host}`;
}

function isLocalBridge(host) {
  return /^(127\.0\.0\.1|localhost)$/.test(host);
}

chrome.runtime.onInstalled.addListener(() => {
  console.log('CDP Bridge installed');
  chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [9999] });
});

async function handleExtMessage(msg, sender) {
  // 插件页面交互事件
  if (msg.cmd === 'bridge_config_get') return { ok: true, data: await loadBridgeConfig() };
  if (msg.cmd === 'bridge_config_set') {
    const nextConfig = { ...(msg.config || {}) };
    if (!nextConfig.bridgeToken) nextConfig.bridgeToken = DEFAULT_BRIDGE_CONFIG.bridgeToken;
    await chrome.storage.local.set(nextConfig);
    await loadBridgeConfig();
    if (ws) ws.close();
    ws = null;
    connectWS();
    return { ok: true, data: bridgeConfig };
  }

  // 业务事件

  if (msg.cmd === 'semantic') return await handleSemantic(msg, sender);
  if (msg.cmd === 'cdp') return await handleCDP(msg, sender);
  if (msg.cmd === 'batch') return await handleBatch(msg, sender);
  if (msg.cmd === 'reload') {
    setTimeout(() => { try { chrome.runtime.reload(); } catch (_) {} }, 100);
    return { ok: true, data: 'reloading extension' };
  }
  if (msg.cmd === 'tabs') {
    try {
      if (msg.method === 'switch') {
        const tab = await chrome.tabs.update(msg.tabId, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
        return { ok: true };
      } else if (msg.method === 'navigate') {
        const tabId = Number(msg.tabId);
        let oldUrl = '';
        try {
          const oldTab = await chrome.tabs.get(tabId);
          oldUrl = oldTab.url || '';
        } catch (_) {}
        const tab = await chrome.tabs.update(tabId, { url: msg.url });
        // 如果是单页应用同域名/路径下的 Hash 跳转，直接注入强制驱动 Vue Router / React Router 重新渲染
        if (msg.url.includes('#') && oldUrl && oldUrl.split('#')[0] === msg.url.split('#')[0]) {
          try {
            const targetHash = '#' + msg.url.split('#').slice(1).join('#');
            await chrome.scripting.executeScript({
              target: { tabId },
              func: (hash) => {
                if (location.hash !== hash) {
                  location.hash = hash;
                }
                window.dispatchEvent(new HashChangeEvent('hashchange'));
                window.dispatchEvent(new PopStateEvent('popstate'));
              },
              args: [targetHash]
            });
          } catch (_) {}
        }
        return { ok: true, data: { id: tab.id, url: tab.url } };
      } else if (msg.method === 'create') {
        const tab = await chrome.tabs.create({ url: msg.url || 'about:blank', active: msg.active !== false });
        if ((!msg.url || msg.url === 'about:blank') && Number.isInteger(tab.id)) extensionTabIds.add(tab.id);
        sendTabsUpdate();
        return { ok: true, data: { id: tab.id, url: tab.url } };
      } else if (msg.method === 'close' || msg.method === 'remove') {
        await chrome.tabs.remove(Number(msg.tabId));
        return { ok: true, data: { closed_tab_id: msg.tabId } };
      } else {
        const tabs = (await chrome.tabs.query({})).filter(t => isScriptableTab(t));
        const data = tabs.map(t => ({ id: t.id, url: t.url, title: t.title, active: t.active, windowId: t.windowId }));
        return { ok: true, data };
      }
    } catch (e) { return { ok: false, error: e.message }; }
  }
  if (msg.cmd === 'management') {
    try {
      if (msg.method === 'list') {
        const all = await chrome.management.getAll();
        return { ok: true, data: all.map(e => ({ id: e.id, name: e.name, enabled: e.enabled, type: e.type, version: e.version })) };
      }
      if (msg.method === 'reload') {
        chrome.alarms.create('tmwd-self-reload', { when: Date.now() + 200 });
        return { ok: true };
      }
      if (msg.method === 'disable') {
        await chrome.management.setEnabled(msg.extId, false);
        return { ok: true };
      }
      if (msg.method === 'enable') {
        await chrome.management.setEnabled(msg.extId, true);
        return { ok: true };
      }
      return { ok: false, error: 'Unknown method: ' + msg.method };
    } catch (e) { return { ok: false, error: e.message }; }
  }
  if (msg.cmd === 'contentSettings') {
    try {
      const type = msg.type || 'automaticDownloads';
      const setting = msg.setting || 'allow';
      const pattern = msg.pattern || '<all_urls>';
      await chrome.contentSettings[type].set({
        primaryPattern: pattern,
        setting: setting
      });
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  }
  return { ok: false, error: 'Unknown cmd: ' + msg.cmd };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handleExtMessage(msg, sender).then(sendResponse);
  return true;
});

async function handleSemantic(msg, sender) {
  const tabId = Number(msg.tabId === undefined ? sender?.tab?.id : msg.tabId);
  if (!Number.isInteger(tabId) || tabId <= 0) return { ok: false, error: 'No valid tabId provided' };
  try {
    const result = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'ISOLATED',
      func: semanticPageOperation,
      args: [{
        method: msg.method,
        limit: msg.limit,
        ref: msg.ref,
        page_revision: msg.page_revision,
        action: msg.action,
        value: msg.value
      }]
    });
    const data = result[0]?.result;
    if (!data) return { ok: false, error: 'No response from page' };
    if (msg.method === 'act' && data.status === 'success' && data._before_summary) {
      const before = data._before_summary;
      const requestedWaitMs = msg.wait_ms === undefined || msg.wait_ms === null ? 300 : Number(msg.wait_ms);
      const waitMs = Number.isFinite(requestedWaitMs) ? Math.max(0, Math.min(requestedWaitMs, 5000)) : 300;
      await new Promise(resolve => setTimeout(resolve, waitMs));
      let summaryTimeoutId;
      let afterResult;
      try {
        afterResult = await Promise.race([
          chrome.scripting.executeScript({
            target: { tabId }, world: 'ISOLATED', func: semanticPageOperation,
            args: [{ method: 'summary' }]
          }).catch(() => null),
          new Promise(resolve => {
            summaryTimeoutId = setTimeout(() => resolve(null), 2000);
          })
        ]);
      } finally {
        clearTimeout(summaryTimeoutId);
      }
      const after = afterResult?.[0]?.result;
      if (after?.status === 'success') {
        const beforeLines = new Set(before.lines);
        const afterLines = new Set(after.lines);
        data.diff = {
          url_changed: before.url !== after.url,
          title_changed: before.title !== after.title,
          added_text: after.lines.filter(line => !beforeLines.has(line)).slice(0, 10),
          removed_text: before.lines.filter(line => !afterLines.has(line)).slice(0, 10)
        };
        data.url_after = after.url;
      } else {
        try {
          const tab = await chrome.tabs.get(tabId);
          data.diff.url_changed = before.url !== tab.url;
          data.url_after = tab.url;
        } catch (_) {}
      }
      delete data._before_summary;
    }
    data.tab_id = String(tabId);
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

async function handleBatch(msg, sender) {
  const cdpTabIds = (msg.commands || [])
    .filter(c => c && (c.cmd === 'cdp' || c.cmd === 'js' || c.cmd === 'execute_js'))
    .map(c => resolveBatchTabId(c, msg, sender));
  return withDebuggerLocks(cdpTabIds, () => runBatch(msg, sender));
}

function resolveBatchTabId(command, msg, sender) {
  const raw = command?.tabId !== undefined ? command.tabId
    : msg?.tabId !== undefined ? msg.tabId : sender?.tab?.id;
  return Number(raw);
}

async function runBatch(msg, sender) {
  const R = [];
  let attached = null;
  const resolve$N = (params) => JSON.parse(JSON.stringify(params || {}).replace(/"\$(\d+)\.([^"]+)"/g,
    (_, i, path) => { let v = R[+i]; for (const k of path.split('.')) v = v[k]; return JSON.stringify(v); }));
  try {
    for (const c of msg.commands) {
      if (c.tabId === undefined && msg.tabId !== undefined) c.tabId = msg.tabId;
      if (c.cmd === 'tabs') {
        if (c.method !== undefined && c.method !== 'list' && c.method !== 'query') {
          R.push({ ok: false, error: 'unsupported tabs method in batch: ' + c.method });
          continue;
        }
        const tabs = (await chrome.tabs.query({})).filter(t => isScriptableTab(t));
        R.push({ ok: true, data: tabs.map(t => ({ id: t.id, url: t.url, title: t.title, active: t.active, windowId: t.windowId })) });
      } else if (c.cmd === 'cdp') {
        const tabId = resolveBatchTabId(c, msg, sender);
        if (!tabId) {
          R.push({ ok: false, error: 'no tabId for cdp command' });
          continue;
        }
        if (attached !== tabId) {
          try {
            if (attached) { try { await chrome.debugger.detach({ tabId: attached }); } catch (_) {} attached = null; }
            await chrome.debugger.attach({ tabId }, '1.3');
            attached = tabId;
          } catch (e) {
            R.push({ ok: false, error: e.message || String(e) });
            continue;
          }
        }
        try {
          const params = resolve$N(c.params || {});
          const res = await chrome.debugger.sendCommand({ tabId }, c.method, params);
          R.push({ ok: true, data: res });
        } catch (e) {
          R.push({ ok: false, error: e.message });
        }
      } else if (c.cmd === 'semantic') {
        R.push(await handleSemantic(c, sender));
      } else if (c.cmd === 'js' || c.cmd === 'execute_js') {
        const tabId = resolveBatchTabId(c, msg, sender);
        if (!tabId) {
          R.push({ ok: false, error: 'no tabId for js command' });
          continue;
        }
        try {
          if (attached === tabId) {
            try { await chrome.debugger.detach({ tabId: attached }); } catch (_) {}
            attached = null;
          }
          const result = await executeJsInTab(tabId, c.code || c.script || '', true);
          R.push(result?.ok ? { ok: true, data: result.data } : result);
        } catch (e) {
          R.push({ ok: false, error: e.message });
        }
      } else {
        R.push({ ok: false, error: 'unknown cmd: ' + c.cmd });
      }
    }
    let detachError = '';
    if (attached) {
      const tabId = attached;
      attached = null;
      try { await chrome.debugger.detach({ tabId }); } catch (e) { detachError = e.message || String(e); }
    }
    return detachError
      ? { ok: true, results: R, warning: 'debugger.detach failed: ' + detachError }
      : { ok: true, results: R };
  } catch (e) {
    if (attached) try { await chrome.debugger.detach({ tabId: attached }); } catch (_) {}
    return { ok: false, error: e.message, results: R };
  }
}

async function handleCDP(msg, sender) {
  const tabId = Number(msg.tabId === undefined ? sender?.tab?.id : msg.tabId);
  if (!tabId) return { ok: false, error: 'no tabId' };

  // 增加 5s 超时保护，避免 Chromium debugger.attach 互斥时无限挂死
  let timedOut = false;
  const deadline = Date.now() + 5000;
  const timeoutError = { ok: false, error: 'CDP command timed out in extension after 5s' };
  const cdpPromise = withDebuggerLock(tabId, async () => {
    if (timedOut || Date.now() >= deadline) return timeoutError;
    let attached = false;
    try {
      await chrome.debugger.attach({ tabId }, '1.3');
      attached = true;
      if (timedOut || Date.now() >= deadline) return timeoutError;
      const result = await chrome.debugger.sendCommand({ tabId }, msg.method, msg.params || {});
      return { ok: true, data: result };
    } catch (e) {
      return { ok: false, error: e.message };
    } finally {
      if (attached) { try { await chrome.debugger.detach({ tabId }); } catch (_) {} }
    }
  });

  let timeoutId;
  const timeoutPromise = new Promise(resolve => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      resolve(timeoutError);
    }, 5000);
  });

  try {
    return await Promise.race([cdpPromise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutId);
    cdpPromise.catch(() => {});
  }
}
// Filter out chrome:// and other internal tabs that can't be scripted
const isScriptable = url => url && /^https?:/.test(url);
const isScriptableTab = tab => isScriptable(tab.url) || (extensionTabIds.has(tab.id) && tab.url === 'about:blank');

// --- Shared page/CDP script builder core ---
function buildExecScript(code, errorHandler) {
  return `(async () => {
    function smartProcessResult(result) {
      if (result === null || result === undefined || typeof result !== 'object') return result;
      try { if (result.window === result && result.document) return '[Window: ' + (result.location?.href || 'about:blank') + ']'; } catch(_){}
      if (typeof jQuery !== 'undefined' && result instanceof jQuery) {
        const elements = []; for (let i = 0; i < result.length; i++) { if (result[i] && result[i].nodeType === 1) elements.push(result[i].outerHTML); } return elements;
      }
      if (result instanceof NodeList || result instanceof HTMLCollection) {
        const elements = []; for (let i = 0; i < result.length; i++) { if (result[i] && result[i].nodeType === 1) elements.push(result[i].outerHTML); } return elements;
      }
      if (result.nodeType === 1) return result.outerHTML;
      if (!Array.isArray(result) && typeof result === 'object' && 'length' in result && typeof result.length === 'number') {
        const firstElement = result[0];
        if (firstElement && firstElement.nodeType === 1) {
          const elements = []; const length = Math.min(result.length, 100);
          for (let i = 0; i < length; i++) { const elem = result[i]; if (elem && elem.nodeType === 1) elements.push(elem.outerHTML); } return elements;
        }
      }
      try { return JSON.parse(JSON.stringify(result, function(key, value) { if (typeof value === 'object' && value !== null) { if (value.nodeType === 1) return value.outerHTML; if (value === window || value === document) return '[Object]'; try { if (value.window === value && value.document) return '[Window]'; } catch(_){} } return value; })); } catch (e) { return '[无法序列化: ' + e.message + ']'; }
    }
    try {
      const jsCode = ${JSON.stringify(code)}.trim();
      const lines = jsCode.split(/\\r?\\n/).filter(l => l.trim());
      const lastLine = lines.length > 0 ? lines[lines.length - 1].trim() : '';
      const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
      let r;
      function _air(c) { const ls = c.split(/\\r?\\n/); let i = ls.length - 1; while (i >= 0 && !ls[i].trim()) i--; if (i < 0) return c; const t = ls[i].trim(); if (/^(return |return;|return$|let |const |var |if |if\\(|for |for\\(|while |while\\(|switch|try |throw |class |function |async |import |export |\\/\\/|})/.test(t)) return c; ls[i] = ls[i].match(/^(\\s*)/)[1] + 'return ' + t; return ls.join('\\n'); }
      if (lastLine.startsWith('return')) {
        r = await (new AsyncFunction(jsCode))();
      } else {
        try { r = eval(jsCode); if (r instanceof Promise) r = await r; } catch (e) {
          if (e instanceof SyntaxError && (/return/i.test(e.message) || /await/i.test(e.message))) { r = await (new AsyncFunction(_air(jsCode)))(); } else throw e;
        }
      }
      return { ok: true, data: smartProcessResult(r) };
    } catch (e) {
      ${errorHandler}
    }
  })()`;
}

function buildPageScript(code) {
  return buildExecScript(code, `
      const errMsg = e.message || String(e);
      return { ok: false, error: { name: e.name || 'Error', message: errMsg, stack: e.stack || '' },
        csp: errMsg.includes('Refused to evaluate') || errMsg.includes('unsafe-eval') || errMsg.includes('Content Security Policy') };
  `);
}

function buildCdpScript(code) {
  return buildExecScript(code, `
      return { ok: false, error: { name: e.name || 'Error', message: e.message || String(e), stack: e.stack || '' } };
  `);
}

// --- WebSocket Client for TMWebDriver ---
let ws = null;

// 发送前校验 socket 状态；sock 由调用方捕获，避免重连后把在途结果发到新连接或 null
function wsSend(sock, payload) {
  const target = sock || ws;
  if (!target || target.readyState !== WebSocket.OPEN) return false;
  try { target.send(JSON.stringify(payload)); return true; } catch (_) { return false; }
}

// per-tab 串行化 attach/send/detach：超时的败者仍会跑完，但不会拆掉并发请求刚 attach 的会话
const debuggerChains = new Map();
function withDebuggerLock(tabId, task) {
  const prev = debuggerChains.get(tabId) || Promise.resolve();
  const next = prev.then(task, task);
  const marker = next.then(() => {}, () => {});
  debuggerChains.set(tabId, marker);
  marker.then(() => {
    if (debuggerChains.get(tabId) === marker) debuggerChains.delete(tabId);
  });
  return next;
}
async function withDebuggerLocks(tabIds, task) {
  const ids = [...new Set(tabIds.filter(id => Number.isInteger(id) && id > 0))].sort((a, b) => a - b);
  const step = async i => (i >= ids.length ? task() : withDebuggerLock(ids[i], () => step(i + 1)));
  return step(0);
}

function scheduleProbe() {
  // Use chrome.alarms to survive MV3 service worker suspension
  chrome.alarms.create('tmwd-ws-probe', { delayInMinutes: 0.083 }); // ~5s
}

function scheduleKeepalive() {
  // Keep SW alive while WS is connected (~25s, under 30s SW timeout)
  chrome.alarms.create('tmwd-ws-keepalive', { delayInMinutes: 0.4 }); // ~24s
}

async function isServerAlive() {
  try {
    const config = await loadBridgeConfig();
    if (!isLocalBridge(config.bridgeHost)) return true;
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 2000);
    await fetch(`http://${config.bridgeHost}:${config.bridgePort}`, { signal: ctrl.signal });
    return true; // Got HTTP response → port is listening
  } catch (e) {
    return false; // Network error (connection refused) or timeout → server not alive
  }
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'tmwd-self-reload') {
    chrome.runtime.reload();
    return;
  }
  if (alarm.name === 'tmwd-ws-keepalive') {
    // Keepalive: ping to keep SW alive + detect dead connections
    if (ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify({ type: 'ping' })); } catch (_) {}
      scheduleKeepalive();
    } else {
      // Connection lost, switch to probe mode
      ws = null;
      scheduleProbe();
    }
  }
  if (alarm.name === 'tmwd-ws-probe') {
    if (ws && ws.readyState <= 1) return; // Already connected/connecting
    if (await isServerAlive()) {
      console.log('[TMWD-WS] Server detected, connecting...');
      connectWS();
    } else {
      scheduleProbe(); // Server not up, keep probing
    }
  }
});

async function executeJsInTab(tabId, code, debuggerLockHeld = false) {
  let res;
  try {
    const result = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: async (s) => await eval(s),
      args: [buildPageScript(code)]
    });
    res = result[0]?.result;
    if (res === null || res === undefined) {
      res = { ok: false, error: { name: 'Error', message: 'executeScript returned no result', stack: '' } };
    }
  } catch (e) {
    const message = e.message || String(e);
    res = { ok: false, error: { name: e.name || 'Error', message, stack: e.stack || '' } };
    if (/Refused to evaluate|unsafe-eval|Content Security Policy/i.test(message)) res.csp = true;
  }
  if (res && !res.ok && res.csp) {
    const runFallback = async () => {
      let attached = false;
      try {
        await chrome.debugger.attach({ tabId }, '1.3');
        attached = true;
        return await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
          expression: buildCdpScript(code), awaitPromise: true, returnByValue: true
        });
      } finally {
        if (attached) { try { await chrome.debugger.detach({ tabId }); } catch (_) {} }
      }
    };
    try {
      const cdpRes = debuggerLockHeld ? await runFallback() : await withDebuggerLock(tabId, runFallback);
      if (cdpRes.exceptionDetails) {
        const desc = cdpRes.exceptionDetails.exception?.description || 'CDP Error';
        res = { ok: false, error: { name: 'Error', message: desc, stack: desc } };
      } else {
        res = cdpRes.result.value;
      }
    } catch (cdpErr) {
      res = { ok: false, error: { name: 'Error', message: 'CDP fallback failed: ' + cdpErr.message, stack: '' } };
    }
  }
  return res;
}

async function handleWsExec(data, sock) {
  const tabId = data.tabId;
  console.log('[TMWD-WS] Exec request', data.id, 'on tab', tabId);
  wsSend(sock, { type: 'ack', id: data.id });
  if (!tabId) {
    wsSend(sock, { type: 'error', id: data.id, error: 'No tabId provided' });
    return;
  }
  // Use onCreated listener to reliably capture new tabs (avoids race condition with query-diff)
  const newTabIds = new Set();
  // 只认本标签页打开的新标签，避免并发请求互相截获对方的新标签
  const onCreated = (tab) => { if (tab.openerTabId === tabId) newTabIds.add(tab.id); };
  chrome.tabs.onCreated.addListener(onCreated);
  try {
    const res = await executeJsInTab(tabId, data.code);
    // onCreated 在 executeScript 前后几毫秒内就会触发, 30ms 足够兜住 target=_blank 场景;
    // 原来固定等 200ms, 等于每次 execute_js 都白付这份延迟(实测约占单次调用 1/3)
    if (newTabIds.size === 0) await new Promise(r => setTimeout(r, 30));
    chrome.tabs.onCreated.removeListener(onCreated);
    // Get full info for captured new tabs
    const newTabs = [];
    for (const id of newTabIds) {
      try { const t = await chrome.tabs.get(id); newTabs.push({id: t.id, url: t.url, title: t.title}); } catch (_) {}
    }
    if (res?.ok) {
      wsSend(sock, { type: 'result', id: data.id, result: res.data, newTabs });
    } else {
      console.log(res);
      wsSend(sock, { type: 'error', id: data.id, error: res?.error || 'Unknown error', newTabs });
    }
  } catch (e) {
    wsSend(sock, { type: 'error', id: data.id, error: { name: e.name || 'Error', message: e.message || String(e), stack: e.stack || '' } });
  } finally {
    chrome.tabs.onCreated.removeListener(onCreated);
  }
}

async function connectWS() {
  if (connecting || (ws && ws.readyState <= 1)) return; // CONNECTING or OPEN
  connecting = true;
  ws = null;
  await loadBridgeConfig();
  console.log('[TMWD-WS] Connecting to', bridgeWsUrl);
  let socket;
  try {
    socket = new WebSocket(bridgeWsUrl);
    ws = socket;
  } catch (e) {
    console.error('[TMWD-WS] Constructor error:', e);
    ws = null;
    connecting = false;
    scheduleProbe();
    return;
  }
  socket.onopen = async () => {
    connecting = false;
    console.log('[TMWD-WS] Connected!');
    scheduleKeepalive(); // Keep SW alive while connected
    const tabs = (await chrome.tabs.query({})).filter(t => isScriptableTab(t));
    const msg = {
      type: 'ext_ready',
      tabs: tabs.map(t => ({ id: t.id, url: t.url, title: t.title }))
    };
    if (bridgeConfig.bridgeToken) msg.token = bridgeConfig.bridgeToken;
    wsSend(socket, msg);
    console.log('[TMWD-WS] Sent ext_ready with', tabs.length, 'tabs');
  };
  socket.onmessage = async (event) => {
    const sock = socket;
    try {
      const data = JSON.parse(event.data);
      if (data.id && data.code) {
        let code = data.code;
        // If code is a JSON string representing an object, parse it
        if (typeof code === 'string') {
          try { const p = JSON.parse(code); if (p && typeof p === 'object') code = p; } catch (_) {}
        }
        if (typeof code === 'object' && code !== null && code.cmd) {
          // Custom protocol message → route to handleExtMessage
          wsSend(sock, { type: 'ack', id: data.id });
          if (code.tabId === undefined && data.tabId !== undefined) code.tabId = data.tabId;
          const res = await handleExtMessage(code, {});
          wsSend(sock, { type: res.ok ? 'result' : 'error', id: data.id, result: res.data ?? res.results ?? res, error: res.error });
        } else if (typeof code === 'string') {
          // Plain JS code
          await handleWsExec(data, sock);
        } else if (typeof code === 'object' && code !== null) {
          // Object without cmd → legacy extension message
          wsSend(sock, { type: 'ack', id: data.id });
          const msg = code.tabId === undefined && data.tabId !== undefined ? { ...code, tabId: data.tabId } : code;
          const res = await handleExtMessage(msg, {});
          wsSend(sock, { type: res.ok ? 'result' : 'error', id: data.id, result: res.data ?? res.results ?? res, error: res.error });
        }
      }
    } catch (e) {
      console.error('[TMWD-WS] message parse error', e);
    }
  };
  socket.onclose = () => {
    console.log('[TMWD-WS] Disconnected');
    if (ws !== socket) return;
    connecting = false;
    ws = null;
    scheduleProbe();
  };
  socket.onerror = (e) => {
    console.error('[TMWD-WS] Error:', e);
    // onclose will fire after this, which triggers reconnect
  };
}

// Initial connect + wake-up hooks
connectWS();
chrome.runtime.onStartup.addListener(() => connectWS());
chrome.runtime.onInstalled.addListener(() => connectWS());

// Sync tab list on changes
async function sendTabsUpdate() {
  const socket = ws;
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  const tabs = (await chrome.tabs.query({})).filter(t => isScriptableTab(t));
  const msg = {
    type: 'tabs_update',
    tabs: tabs.map(t => ({ id: t.id, url: t.url, title: t.title }))
  };
  if (bridgeConfig.bridgeToken) msg.token = bridgeConfig.bridgeToken;
  wsSend(socket, msg);
}
chrome.tabs.onUpdated.addListener((_, changeInfo) => {
  if (changeInfo.status === 'complete') sendTabsUpdate();
});
chrome.tabs.onRemoved.addListener((tabId) => {
  extensionTabIds.delete(Number(tabId));
  sendTabsUpdate();
});
chrome.tabs.onCreated.addListener(() => sendTabsUpdate());
