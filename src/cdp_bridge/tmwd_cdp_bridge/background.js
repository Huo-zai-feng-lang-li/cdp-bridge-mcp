// background.js - CDP Bridge
try { importScripts('config.js'); } catch (_) {}
importScripts('semantic.js', 'native-input.js', 'semantic-dispatch.js');

const DEFAULT_BRIDGE_CONFIG = {
  bridgeHost: typeof DEFAULT_BRIDGE_HOST !== 'undefined' ? DEFAULT_BRIDGE_HOST : '127.0.0.1',
  bridgePort: typeof DEFAULT_BRIDGE_PORT !== 'undefined' ? DEFAULT_BRIDGE_PORT : 18765,
  bridgeToken: '__default__',
};
let bridgeConfig = { ...DEFAULT_BRIDGE_CONFIG };
let bridgeWsUrl = buildWsUrl(bridgeConfig);
let connecting = false;
const extensionTabIds = new Set();
const pausedTabs = new Set();
const activeTabOps = new Map();
// Display only: null while busy, otherwise the pending removal timer.
const badgeTabs = new Map();
const BADGE_HOLD_MS = 1500;
let badgeText;

function updateActivityBadge() {
  const count = badgeTabs.size;
  const paused = pausedTabs.size > 0;
  const text = (count ? String(count) : '') + (paused ? 'Ⅱ' : '');
  if (text === badgeText) return;
  badgeText = text;
  try {
    chrome.action?.setBadgeText?.({ text })?.catch(() => {});
    if (text) chrome.action?.setBadgeBackgroundColor?.({ color: paused ? '#A23C14' : '#14664C' })?.catch(() => {});
  } catch (_) {}
}

function removeBadgeTab(id) {
  clearTimeout(badgeTabs.get(id));
  badgeTabs.delete(id);
  updateActivityBadge();
}

function reloadExtension() {
  for (const timer of badgeTabs.values()) clearTimeout(timer);
  badgeTabs.clear();
  updateActivityBadge();
  chrome.runtime.reload();
}

// After an extension reload, tabs opened in the reload window can lack a content script context.
// When the HUD send finds no receiving end, re-inject once and retry the message.
const hudReinjectCooling = new Set();

async function ensureHudContentScript(id) {
  if (hudReinjectCooling.has(id) || extensionTabIds.has(id)) return false;
  hudReinjectCooling.add(id);
  setTimeout(() => hudReinjectCooling.delete(id), 800);
  try {
    await chrome.scripting?.executeScript?.({ target: { tabId: id }, files: ['config.js', 'content.js'] });
    return true;
  } catch (_) {
    return false;
  }
}

function notifyTabHud(tabId, payload) {
  const id = Number(tabId);
  if (!Number.isInteger(id) || id <= 0) return;
  if (payload.phase === 'start' || payload.phase === 'end') {
    const delta = payload.phase === 'start' ? 1 : -1;
    const activeCount = Math.max(0, (activeTabOps.get(id) || 0) + delta);
    if (activeCount) {
      activeTabOps.set(id, activeCount);
      clearTimeout(badgeTabs.get(id));
      badgeTabs.set(id, null);
      updateActivityBadge();
    } else if (activeTabOps.delete(id)) {
      badgeTabs.set(id, setTimeout(() => removeBadgeTab(id), BADGE_HOLD_MS));
    }
    payload = { ...payload, activeCount };
  }
  try {
    const p = chrome.tabs?.sendMessage?.(id, { type: 'cdp_bridge_hud', ...payload }, { frameId: 0 });
    const handled = p?.catch?.(async () => {
      if (!(await ensureHudContentScript(id))) return;
      try {
        await chrome.tabs?.sendMessage?.(id, { type: 'cdp_bridge_hud', ...payload }, { frameId: 0 });
      } catch (_) {}
    });
    return handled;
  } catch (_) {}
}

function pausedErrorResponse(tabId) {
  notifyTabHud(tabId, { paused: true });
  return { ok: false, error: 'Tab is paused by user (human takeover active)' };
}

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

  if (msg.cmd === 'hud_pause_get') {
    const tabId = Number(msg.tabId === undefined ? sender?.tab?.id : msg.tabId);
    const data = { paused: pausedTabs.has(tabId) };
    // A new document may have missed the start notification for an in-flight command.
    if (sender?.tab?.id === tabId) data.activeCount = activeTabOps.get(tabId) || 0;
    return { ok: true, data };
  }
  if (msg.cmd === 'hud_pause_set') {
    const tabId = Number(msg.tabId === undefined ? sender?.tab?.id : msg.tabId);
    if (!Number.isInteger(tabId) || tabId <= 0) return { ok: false, error: 'No valid tabId provided' };
    const source = sender?.tab?.id;
    const fromPopup = sender?.id && sender.id === chrome.runtime.id && !sender.tab;
    if (!fromPopup && source !== tabId) return { ok: false, error: 'Only the local takeover controls can change pause state' };
    if (typeof msg.paused !== 'boolean') return { ok: false, error: 'Missing pause state' };
    const paused = msg.paused;
    if (paused) pausedTabs.add(tabId);
    else pausedTabs.delete(tabId);
    updateActivityBadge();
    notifyTabHud(tabId, { paused });
    return { ok: true, data: { paused } };
  }

  // 业务事件

  if (msg.cmd === 'semantic') return await handleSemantic(msg, sender);
  if (msg.cmd === 'cdp') return await handleCDP(msg, sender);
  if (msg.cmd === 'batch') return await handleBatch(msg, sender);
  if (msg.cmd === 'reload') {
    setTimeout(() => { try { reloadExtension(); } catch (_) {} }, 100);
    return { ok: true, data: 'reloading extension' };
  }
  if (msg.cmd === 'tabs') {
    const targetId = Number(msg.tabId);
    if (['switch', 'navigate', 'close', 'remove'].includes(msg.method) && pausedTabs.has(targetId)) {
      return pausedErrorResponse(targetId);
    }
    try {
      if (msg.method === 'switch') {
        const tab = await chrome.tabs.update(msg.tabId, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
        return { ok: true };
      } else if (msg.method === 'navigate') {
        notifyTabHud(targetId, { phase: 'start', label: 'AI 正在跳转页面…' });
        try {
          // chrome.tabs.update 原生处理 hash 与原生 hashchange/popstate，不再注入合成事件避免双触发。
          const tab = await chrome.tabs.update(targetId, { url: msg.url });
          return { ok: true, data: { id: tab.id, url: tab.url || msg.url } };
        } finally {
          notifyTabHud(targetId, { phase: 'end' });
        }
      } else if (msg.method === 'create') {
        await loadBridgeConfig();
        const targetUrl = msg.url || `http://${bridgeConfig.bridgeHost || '127.0.0.1'}:${Number(bridgeConfig.bridgePort || 18765) + 1}/blank`;
        const tab = await chrome.tabs.create({ url: targetUrl, active: msg.active !== false });
        if (targetUrl === 'about:blank' && Number.isInteger(tab.id)) extensionTabIds.add(tab.id);
        // 同一 WebSocket 上先发 tabs_update（含 pendingUrl），再回 result，调用方拿到 id 即已注册会话。
        await sendTabsUpdate();
        return { ok: true, data: { id: tab.id, url: tab.url || targetUrl, title: pageTitle(tab) } };
      } else if (msg.method === 'close' || msg.method === 'remove') {
        await chrome.tabs.remove(Number(msg.tabId));
        return { ok: true, data: { closed_tab_id: msg.tabId } };
      } else {
        const tabs = (await chrome.tabs.query({})).filter(t => isScriptableTab(t));
        const data = tabs.map(t => ({ id: t.id, url: t.url, title: pageTitle(t), active: t.active, windowId: t.windowId }));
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

function isBatchRead(command) {
  return command?.cmd === 'tabs' || (command?.cmd === 'semantic' && command.method === 'observe');
}

async function handleBatch(msg, sender) {
  const commands = msg.commands || [];
  const tabOf = command => resolveBatchTabId(command, msg, sender);
  const valid = id => Number.isInteger(id) && id > 0;
  const writeIds = commands.filter(c => !isBatchRead(c)).map(tabOf).filter(valid);
  const paused = writeIds.find(id => pausedTabs.has(id));
  if (paused) return pausedErrorResponse(paused);
  const ids = new Set(commands.map(tabOf).filter(valid));
  const budgetMs = Number(msg.budgetMs);
  const deadline = Date.now() + (Number.isFinite(budgetMs) && budgetMs > 0 ? budgetMs : BATCH_DEFAULT_BUDGET_MS);
  for (const id of ids) notifyTabHud(id, { phase: 'start', label: 'AI 正在批量操作…' });
  try {
    return await withDebuggerLocks(writeIds, () => runBatch(msg, sender, deadline));
  } finally {
    for (const id of ids) notifyTabHud(id, { phase: 'end' });
  }
}

function resolveBatchTabId(command, msg, sender) {
  const raw = command?.tabId !== undefined ? command.tabId
    : msg?.tabId !== undefined ? msg.tabId : sender?.tab?.id;
  return Number(raw);
}

const CDP_EXEC_TIMEOUT_MS = 10000;
const BATCH_DEFAULT_BUDGET_MS = 20000;

async function runBatch(msg, sender, deadline) {
  const R = [];
  let attached = null;
  const resolve$N = (params) => JSON.parse(JSON.stringify(params || {}).replace(/"\$(\d+)\.([^"]+)"/g,
    (_, i, path) => { let v = R[+i]; for (const k of path.split('.')) v = v[k]; return JSON.stringify(v); }));
  try {
    for (const c of msg.commands) {
      if (!c || typeof c !== 'object') { R.push({ ok: false, error: 'invalid batch command' }); continue; }
      if (Date.now() >= deadline) { R.push({ ok: false, error: 'Batch deadline exceeded before command' }); continue; }
      if (c.tabId === undefined && msg.tabId !== undefined) c.tabId = msg.tabId;
      const tabId = resolveBatchTabId(c, msg, sender);
      if (!isBatchRead(c) && pausedTabs.has(tabId)) { R.push(pausedErrorResponse(tabId)); continue; }
      if (c.cmd === 'tabs') {
        if (c.method !== undefined && c.method !== 'list' && c.method !== 'query') {
          R.push({ ok: false, error: 'unsupported tabs method in batch: ' + c.method });
          continue;
        }
        const tabs = (await chrome.tabs.query({})).filter(t => isScriptableTab(t));
        R.push({ ok: true, data: tabs.map(t => ({ id: t.id, url: t.url || t.pendingUrl, title: pageTitle(t), active: t.active, windowId: t.windowId })) });
      } else if (c.cmd === 'cdp') {
        if (!tabId) {
          R.push({ ok: false, error: 'no tabId for cdp command' });
          continue;
        }
        if (attached !== tabId) {
          try {
            if (attached) { await safeDetach(attached); attached = null; }
            await chrome.debugger.attach({ tabId }, '1.3');
            attached = tabId;
          } catch (e) {
            R.push({ ok: false, error: e.message || String(e) });
            continue;
          }
        }
        if (pausedTabs.has(tabId)) { R.push(pausedErrorResponse(tabId)); continue; }
        if (Date.now() >= deadline) { R.push({ ok: false, error: 'Batch deadline exceeded before send' }); continue; }
        try {
          const params = resolve$N(c.params || {});
          const perMs = Math.max(50, Math.min(CDP_EXEC_TIMEOUT_MS, deadline - Date.now()));
          const out = await withTimeout(chrome.debugger.sendCommand({ tabId }, c.method, params), perMs);
          if (out.timedOut === true) {
            R.push({ ok: false, error: 'CDP command timed out in batch after ' + Math.round(perMs) + 'ms' });
            await safeDetach(tabId);
            attached = null;
          } else if ('error' in out) {
            R.push({ ok: false, error: out.error?.message || String(out.error) });
          } else {
            R.push({ ok: true, data: out.value });
          }
        } catch (e) {
          R.push({ ok: false, error: e.message });
        }
      } else if (c.cmd === 'semantic') {
        if (attached === tabId && c.method === 'act') {
          await safeDetach(attached);
          attached = null;
        }
        R.push(await handleSemantic(c, sender, deadline));
      } else if (c.cmd === 'js' || c.cmd === 'execute_js') {
        if (!tabId) {
          R.push({ ok: false, error: 'no tabId for js command' });
          continue;
        }
        try {
          if (attached === tabId) {
            await safeDetach(attached);
            attached = null;
          }
          if (pausedTabs.has(tabId)) { R.push(pausedErrorResponse(tabId)); continue; }
          if (Date.now() >= deadline) { R.push({ ok: false, error: 'Batch deadline exceeded before JS' }); continue; }
          const perMs = Math.max(50, Math.min(CDP_EXEC_TIMEOUT_MS, deadline - Date.now()));
          const out = await withTimeout(executeJsInTab(tabId, c.code || c.script || '', true), perMs);
          if (out.timedOut === true) {
            R.push({ ok: false, error: 'JS command timed out in batch after ' + Math.round(perMs) + 'ms' });
          } else {
            const result = out.value;
            R.push(result?.ok ? { ok: true, data: result.data } : (result || { ok: false, error: 'No result from JS command' }));
          }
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

// Filter out chrome:// and other internal tabs that can't be scripted
const isScriptable = url => /^https?:/.test(url || '');
const tabEffectiveUrl = tab => (tab && (tab.pendingUrl || tab.url)) || '';
const isScriptableTab = tab => isScriptable(tabEffectiveUrl(tab)) || (extensionTabIds.has(tab.id) && tabEffectiveUrl(tab) === 'about:blank');
const pageTitle = tab => tab.title?.replace(/^\[(?:(?:[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] )?AI 操作中|AI 暂停)\](?: |$)/, '');

// --- Shared page/CDP script builder core ---
function smartProcessBridgeResult(result) {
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

// Shared by page-side AsyncFunction fallback and CDP fallback wrapper.
function autoReturnBody(code) {
  const ls = String(code).split(/\r?\n/);
  let i = ls.length - 1;
  while (i >= 0 && !ls[i].trim()) i--;
  if (i < 0) return code;
  const t = ls[i].trim();
  if (/^(return\b|let\b|const\b|var\b|if\b|for\b|while\b|do\b|switch\b|try\b|throw\b|class\b|function\b|async\b|import\b|export\b|else\b|case\b|break\b|continue\b|\/\/|})/.test(t)) return code;
  if (/^await\b/.test(t) && t.includes(';')) return code;
  if (t.includes(';') && !/^[([!'"\d]/.test(t)) return code;
  ls[i] = ls[i].match(/^(\s*)/)[1] + 'return ' + t;
  return ls.join('\n');
}

function buildPageScript(code) {
  return `(async () => {
    const __smartProcessResult = ${smartProcessBridgeResult.toString()};
    const _air = ${autoReturnBody.toString()};
    try {
      const rawCode = ${JSON.stringify(code)};
      const jsCode = rawCode.trim();
      const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
      let r;
      try { r = eval(jsCode); if (r instanceof Promise) r = await r; }
      catch (e) {
        if (e instanceof SyntaxError && (/return/i.test(e.message) || /await/i.test(e.message))) { r = await (new AsyncFunction(_air(rawCode)))(); } else throw e;
      }
      return { ok: true, data: __smartProcessResult(r) };
    } catch (e) {
      const msg = (e && e.message) || String(e);
      return { ok: false, csp: (e && e.name) === 'EvalError' || /Refused to evaluate|unsafe-eval|Content Security Policy/i.test(msg), error: { name: (e && e.name) || 'Error', message: msg, stack: (e && e.stack) || '' } };
    }
  })()`;
}

// --- WebSocket Client for TMWebDriver ---
let ws = null;

// 发送前校验 socket 状态；sock 由调用方捕获，避免重连后把在途结果发到新连接或 null
function wsSend(sock, payload) {
  const target = sock || ws;
  if (!target || target.readyState !== WebSocket.OPEN) return false;
  try { target.send(JSON.stringify(payload)); return true; } catch (_) { return false; }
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
    reloadExtension();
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

function isCspErrorText(text) {
  return /Refused to evaluate|unsafe-eval|Content Security Policy|EvalError/i.test(String(text || ''));
}

async function evalCdpOnce(tabId, expression, timeoutMs) {
  const sent = await withTimeout(chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true
  }), timeoutMs);
  if (sent.timedOut === true) return { timedOut: true };
  if ('error' in sent) throw sent.error;
  return { timedOut: false, res: sent.value };
}

function cdpValueResult(res) {
  if (res?.exceptionDetails) {
    const ex = res.exceptionDetails.exception;
    const desc = ex?.description || res.exceptionDetails.text || 'CDP Error';
    const syntax = ex?.className === 'SyntaxError' || /SyntaxError/.test(desc);
    return { syntax, error: { name: ex?.className || 'Error', message: desc, stack: desc } };
  }
  return { value: res?.result ? res.result.value : undefined };
}

// Direct Runtime.evaluate (native completion values, no inner eval needed under strict CSP).
async function runCdpFallback(tabId, code) {
  if (pausedTabs.has(Number(tabId))) return pausedErrorResponse(tabId);
  let attached = false;
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
    attached = true;
    if (pausedTabs.has(Number(tabId))) return pausedErrorResponse(tabId);
    const first = await evalCdpOnce(tabId, code, CDP_EXEC_TIMEOUT_MS);
    if (first.timedOut) return { ok: false, error: { name: 'TimeoutError', message: 'CDP fallback timed out', stack: '' } };
    const r1 = cdpValueResult(first.res);
    if (!r1.error) return { ok: true, data: r1.value === undefined ? null : r1.value };
    // SyntaxError is thrown at parse time before any statement runs; safe to retry with an async wrapper for return/await.
    if (r1.syntax && /return|await/i.test(code)) {
      if (pausedTabs.has(Number(tabId))) return pausedErrorResponse(tabId);
      const wrapped = '(async () => {\n' + autoReturnBody(code) + '\n})()';
      const second = await evalCdpOnce(tabId, wrapped, CDP_EXEC_TIMEOUT_MS);
      if (second.timedOut) return { ok: false, error: { name: 'TimeoutError', message: 'CDP fallback timed out', stack: '' } };
      const r2 = cdpValueResult(second.res);
      return r2.error ? { ok: false, error: r2.error } : { ok: true, data: r2.value === undefined ? null : r2.value };
    }
    return { ok: false, error: r1.error };
  } catch (e) {
    return { ok: false, error: { name: e?.name || 'Error', message: e?.message || String(e), stack: e?.stack || '' } };
  } finally {
    if (attached) await safeDetach(tabId);
  }
}

async function executeJsInTab(tabId, code, debuggerLockHeld = false) {
  let res;
  try {
    const result = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: async (expr) => {
        try { return await eval(expr); }
        catch (e) {
          return {
            ok: false,
            csp: (e && e.name) === 'EvalError' || isCspErrorText(e && e.message),
            error: { name: (e && e.name) || 'Error', message: (e && e.message) || String(e), stack: (e && e.stack) || '' }
          };
        }
      },
      args: [buildPageScript(code)]
    });
    res = result[0]?.result;
  } catch (e) {
    const message = e.message || String(e);
    res = { ok: false, error: { name: e.name || 'Error', message, stack: e.stack || '' }, csp: isCspErrorText(message) };
  }
  if (!res || typeof res !== 'object') {
    res = { ok: false, error: { name: 'Error', message: 'executeScript returned no result', stack: '' } };
  }
  // Never replay a non-CSP failure (script may already have executed); only CSP blocks use debugger fallback.
  if (!res.ok && (res.csp || isCspErrorText(res.error?.message || res.error))) {
    try {
      res = debuggerLockHeld ? await runCdpFallback(tabId, code) : await withDebuggerLock(tabId, () => runCdpFallback(tabId, code));
    } catch (cdpErr) {
      res = { ok: false, error: { name: 'Error', message: 'CDP fallback failed: ' + (cdpErr?.message || String(cdpErr)), stack: '' } };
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
  if (pausedTabs.has(Number(tabId))) {
    notifyTabHud(tabId, { paused: true });
    wsSend(sock, { type: 'error', id: data.id, error: 'Tab is paused by user (human takeover active)' });
    return;
  }
  notifyTabHud(tabId, { phase: 'start', label: 'AI 正在执行脚本…' });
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
      try { const t = await chrome.tabs.get(id); newTabs.push({id: t.id, url: t.url, title: pageTitle(t)}); } catch (_) {}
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
    notifyTabHud(tabId, { phase: 'end' });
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
      tabs: tabs.map(t => ({ id: t.id, url: t.pendingUrl || t.url, title: pageTitle(t) }))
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
updateActivityBadge(); // A restarted worker may inherit the previous badge, not its timers.
connectWS();
chrome.runtime.onStartup.addListener(() => connectWS());
chrome.runtime.onInstalled.addListener(() => connectWS());

// Sync tab list on changes
let tabsUpdateSeq = 0;
async function sendTabsUpdate() {
  const seq = ++tabsUpdateSeq;
  const socket = ws;
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  const tabs = (await chrome.tabs.query({})).filter(t => isScriptableTab(t));
  // Drop out-of-order query snapshots so an older list can never overwrite a newer tab state.
  if (seq !== tabsUpdateSeq) return;
  const msg = {
    type: 'tabs_update',
    tabs: tabs.map(t => ({ id: t.id, url: t.pendingUrl || t.url, title: pageTitle(t) }))
  };
  if (bridgeConfig.bridgeToken) msg.token = bridgeConfig.bridgeToken;
  wsSend(socket, msg);
}
chrome.tabs.onUpdated.addListener((_, changeInfo) => {
  if (changeInfo.status === 'complete' || changeInfo.url) sendTabsUpdate();
});
chrome.tabs.onRemoved.addListener((tabId) => {
  const numId = Number(tabId);
  extensionTabIds.delete(numId);
  pausedTabs.delete(numId);
  activeTabOps.delete(numId);
  removeBadgeTab(numId);
  sendTabsUpdate();
});
chrome.tabs.onCreated.addListener(() => sendTabsUpdate());
