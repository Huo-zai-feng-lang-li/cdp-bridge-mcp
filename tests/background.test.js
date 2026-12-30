import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(new URL('../src/cdp_bridge/tmwd_cdp_bridge/background.js', import.meta.url), 'utf8');

function hook() {
  const listeners = [];
  return {
    addListener(fn) { listeners.push(fn); },
    removeListener(fn) {
      const index = listeners.indexOf(fn);
      if (index >= 0) listeners.splice(index, 1);
    },
    get listener() { return (...args) => listeners.map(fn => fn(...args)); }
  };
}

function harness(options = {}) {
  const calls = {
    attach: [], detach: [], send: [], execute: [], capture: [], windowsUpdate: [], tabsUpdate: [], tabsCreate: [], timers: [], dnr: []
  };
  const tabs = options.tabs || [
    { id: 1, url: 'https://one.test', title: 'one', active: true, windowId: 10 },
    { id: 2, url: 'https://two.test', title: 'two', active: false, windowId: 10 }
  ];
  const runtime = { onInstalled: hook(), onMessage: hook(), onStartup: hook(), reload() {}, getURL: (p = '') => 'chrome-extension://test-ext/' + p };
  const chrome = {
    runtime,
    declarativeNetRequest: { updateDynamicRules: async rules => { calls.dnr.push(rules); } },
    storage: { local: { get: async defaults => ({ ...defaults }), set: async () => {} } },
    alarms: { create() {}, onAlarm: hook() },
    tabs: {
      onCreated: hook(), onUpdated: hook(), onRemoved: hook(),
      query: async () => options.query ? options.query(tabs) : tabs,
      get: async id => tabs.find(tab => tab.id === Number(id)) || { id: Number(id), windowId: 10, url: '' },
      update: async (id, changes) => {
        calls.tabsUpdate.push({ id, changes });
        let tab = tabs.find(item => item.id === Number(id));
        if (!tab) { tab = { id: Number(id), windowId: 10 }; tabs.push(tab); }
        Object.assign(tab, changes);
        if ('url' in changes) delete tab.pendingUrl;
        return tab;
      },
      create: async optionsForTab => {
        const id = Math.max(0, ...tabs.map(tab => Number(tab.id) || 0)) + 1;
        const tab = { id, url: optionsForTab.url, title: '', active: optionsForTab.active, windowId: 10 };
        tabs.push(tab);
        calls.tabsCreate.push(optionsForTab);
        return tab;
      },
      remove: async id => { const i = tabs.findIndex(item => item.id === Number(id)); if (i >= 0) tabs.splice(i, 1); },
      captureVisibleTab: async (...args) => { calls.capture.push(args); return 'data:image/png;base64,visible'; }
    },
    windows: { update: async (...args) => { calls.windowsUpdate.push(args); } },
    debugger: {
      attach: async target => {
        calls.attach.push(target);
        if (options.attachError) throw new Error(options.attachError);
        if (options.attach) return options.attach(target, calls);
      },
      detach: async target => {
        calls.detach.push(target);
        if (options.detachError) throw new Error(options.detachError);
      },
      sendCommand: async (target, method, params) => {
        calls.send.push({ target, method, params });
        return options.sendResult ? options.sendResult(target, method, params, calls) : { data: 'debugger-data' };
      }
    },
    scripting: {
      executeScript: async details => {
        calls.execute.push(details);
        return options.executeResult ? options.executeResult(details, calls) : [{ result: { status: 'success' } }];
      }
    },
    management: { getAll: async () => [], setEnabled: async () => {} },
    contentSettings: { automaticDownloads: { set: async () => {} } }
  };
  const sockets = [];
  class FakeWebSocket {
    static OPEN = 1;
    constructor() { this.readyState = 0; this.sent = []; sockets.push(this); }
    send(value) { this.sent.push(value); }
    close() { this.readyState = 3; if (this.onclose) this.onclose(); }
  }
  const realSetTimeout = globalThis.setTimeout;
  const context = {
    chrome, WebSocket: FakeWebSocket, importScripts() {}, semanticPageOperation() {},
    console: { log() {}, warn() {}, error() {} }, JSON, Promise, Map, Set, Math, Number, String,
    AbortController, fetch: async () => ({}),
    setTimeout(fn, ms, ...args) {
      calls.timers.push(ms);
      return options.setTimeout ? options.setTimeout(fn, ms, ...args) : realSetTimeout(fn, ms, ...args);
    },
    clearTimeout
  };
  vm.runInNewContext(SOURCE, context, { filename: 'background.js' });
  return { context, calls, chrome, sockets };
}

test('captureScreenshot targets the requested tab and preserves PNG params', async () => {
  const h = harness({ sendResult: () => ({ data: 'png-data' }) });
  const result = await h.context.handleCDP({
    tabId: 2, method: 'Page.captureScreenshot', params: { format: 'png', quality: 42 }
  }, {});
  assert.equal(result.ok, true);
  assert.equal(result.data.data, 'png-data');
  assert.deepEqual(h.calls.capture, []);
  assert.deepEqual(h.calls.windowsUpdate, []);
  assert.deepEqual(h.calls.tabsUpdate, []);
  assert.deepEqual(h.calls.send[0].params, { format: 'png', quality: 42 });
});

test('semantic act with wait_ms=0 does not add a minimum delay', async () => {
  const h = harness({
    executeResult: async (details, calls) => calls.execute.length === 1
      ? [{ result: { status: 'success', _before_summary: { url: 'https://before', title: 'before', lines: [] } } }]
      : [{ result: { status: 'success', url: 'https://after', title: 'after', lines: [] } }]
  });
  const result = await h.context.handleSemantic({ tabId: 2, method: 'act', action: 'click', wait_ms: 0 }, {});
  assert.equal(result.ok, true);
  assert.equal(h.calls.timers.includes(50), false);
  assert.equal(h.calls.timers.includes(0), true);
});

test('batch execute_js uses the shared MAIN-world chain and preserves Promise results', async () => {
  const h = harness({ executeResult: async () => [{ result: { ok: true, data: 4 } }] });
  const result = await h.context.handleBatch({
    tabId: 2, commands: [{ cmd: 'execute_js', code: 'Promise.resolve(4)' }]
  }, {});
  assert.equal(result.ok, true);
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].ok, true);
  assert.equal(result.results[0].data, 4);
  assert.equal(h.calls.execute[0].world, 'MAIN');
  assert.equal(h.calls.execute[0].args[0].includes('Promise.resolve(4)'), true);
});

test('single and batch JS share the CSP CDP fallback without replaying the page script', async () => {
  const make = () => harness({
    executeResult: async () => { throw new Error('Refused to evaluate string as JavaScript because unsafe-eval is not allowed'); },
    sendResult: async () => ({ result: { value: 4 } })
  });
  const batchHarness = make();
  const batch = await batchHarness.context.handleBatch({
    tabId: 2, commands: [{ cmd: 'js', code: 'Promise.resolve(4)' }]
  }, {});
  const singleHarness = make();
  const socket = { readyState: 1, sent: [], send(value) { this.sent.push(value); } };
  await singleHarness.context.handleWsExec({ id: 'single', tabId: 2, code: 'Promise.resolve(4)' }, socket);
  const single = JSON.parse(socket.sent.find(value => JSON.parse(value).type === 'result'));
  assert.equal(batch.results[0].data, single.result);
  assert.equal(batchHarness.calls.send[0].method, 'Runtime.evaluate');
  assert.equal(singleHarness.calls.send[0].method, 'Runtime.evaluate');
});

test('batch detaches a prior same-tab CDP session before JS CSP fallback', async () => {
  const h = harness({
    executeResult: async () => { throw new Error('unsafe-eval blocked'); },
    sendResult: async () => ({ result: { value: 4 } })
  });
  const result = await h.context.handleBatch({
    tabId: 2,
    commands: [
      { cmd: 'cdp', method: 'Runtime.evaluate', params: {} },
      { cmd: 'js', code: 'Promise.resolve(4)' }
    ]
  }, {});
  assert.equal(result.ok, true);
  assert.equal(result.results[0].ok, true);
  assert.equal(result.results[1].data, 4);
  assert.equal(h.calls.attach.length, 2);
  assert.equal(h.calls.detach.length, 2);
});

test('batch keeps prior results when a later debugger attach fails', async () => {
  const h = harness({ attachError: 'attach refused' });
  const result = await h.context.handleBatch({
    tabId: 2,
    commands: [
      { cmd: 'tabs' },
      { cmd: 'cdp', method: 'Runtime.evaluate', params: {} },
      { cmd: 'unknown' }
    ]
  }, {});
  assert.equal(result.ok, true);
  assert.equal(result.results.length, 3);
  assert.equal(result.results[0].ok, true);
  assert.match(result.results[1].error, /attach refused/);
  assert.match(result.results[2].error, /unknown cmd/);
});

test('same-tab CDP calls are serialized by the debugger lock', async () => {
  let active = 0;
  let maxActive = 0;
  const h = harness({
    sendResult: async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active -= 1;
      return { value: 1 };
    }
  });
  const results = await Promise.all([
    h.context.handleCDP({ tabId: 2, method: 'Runtime.evaluate', params: {} }, {}),
    h.context.handleCDP({ tabId: 2, method: 'Runtime.evaluate', params: {} }, {})
  ]);
  assert.equal(results.every(item => item.ok), true);
  assert.equal(maxActive, 1);
});

test('tabs_update keeps streamlit-titled pages and stale socket close cannot clear replacement', async () => {
  const h = harness({ tabs: [
    { id: 2, url: 'https://streamlit.test', title: 'Streamlit app', active: true, windowId: 10 }
  ] });
  while (h.sockets.length === 0) await new Promise(resolve => setTimeout(resolve, 0));
  const first = h.sockets[0];
  first.readyState = 3;
  first.onclose();
  await h.context.connectWS();
  const replacement = h.sockets[1];
  replacement.readyState = 1;
  first.onclose();
  await h.context.sendTabsUpdate();
  const update = JSON.parse(replacement.sent.at(-1));
  assert.equal(update.type, 'tabs_update');
  assert.equal(update.tabs.some(tab => tab.id === 2), true);
});

test('tabs_update does not send an old snapshot to a replacement socket', async () => {
  let releaseQuery;
  let queryStarted;
  const queryReady = new Promise(resolve => { queryStarted = resolve; });
  const queryReleased = new Promise(resolve => { releaseQuery = resolve; });
  const h = harness({
    query: async tabs => {
      queryStarted();
      await queryReleased;
      return tabs;
    }
  });
  while (h.sockets.length === 0) await new Promise(resolve => setTimeout(resolve, 0));
  const first = h.sockets[0];
  first.readyState = 1;
  const updatePromise = h.context.sendTabsUpdate();
  await queryReady;
  first.onclose();
  await h.context.connectWS();
  const replacement = h.sockets[1];
  replacement.readyState = 1;
  releaseQuery();
  await updatePromise;
  assert.equal(replacement.sent.length, 0);
});

test('timed-out CDP command detaches and releases lock so next CDP command succeeds', async () => {
  const h = harness({
    sendResult: async (target, method) => {
      if (method === 'Slow.hang') return new Promise(() => {});
      return { value: 42 };
    }
  });
  const t0 = Date.now();
  const first = await h.context.handleCDP({ tabId: 2, method: 'Slow.hang', params: {}, timeoutMs: 80 }, {});
  assert.equal(first.ok, false);
  assert.match(first.error, /timed out/);
  assert.ok(Date.now() - t0 < 1500);
  const second = await h.context.handleCDP({ tabId: 2, method: 'Runtime.evaluate', params: {}, timeoutMs: 500 }, {});
  assert.equal(second.ok, true);
  assert.equal(second.data.value, 42);
  assert.ok(h.calls.detach.length >= 1);
});

test('expired queued CDP task skips attach and send', async () => {
  const h = harness();
  const result = await h.context.runLockedCdp(2, 'Runtime.evaluate', {}, 1000, Date.now() - 10000, 500);
  assert.equal(result.ok, false);
  assert.match(result.error, /queue/);
  assert.equal(h.calls.attach.length, 0);
  assert.equal(h.calls.send.length, 0);
});

test('batch budget stops hanging CDP and remaining commands without leaking locks', async () => {
  const h = harness({
    sendResult: async (target, method) => {
      if (method === 'Slow.hang') return new Promise(() => {});
      return { value: 7 };
    },
    executeResult: async () => [{ result: { ok: true, data: 'js-ok' } }]
  });
  const t0 = Date.now();
  const batch = await h.context.handleBatch({
    tabId: 2, budgetMs: 60,
    commands: [{ cmd: 'cdp', method: 'Slow.hang' }, { cmd: 'js', code: '1+1' }, { cmd: 'js', code: '2+2' }]
  }, {});
  assert.ok(Date.now() - t0 < 1500);
  assert.equal(batch.results.length, 3);
  assert.equal(batch.results[0].ok, false);
  assert.equal(batch.results[1].ok, false);
  assert.equal(batch.results[2].ok, false);
  const after = await h.context.handleCDP({ tabId: 2, method: 'Runtime.evaluate', params: {}, timeoutMs: 500 }, {});
  assert.equal(after.ok, true);
});



test('non-CSP scripting errors do not replay a possibly delivered script', async () => {
  const h = harness({ executeResult: async () => { throw new Error('page switched during execution'); } });
  const result = await h.context.handleBatch({ tabId: 2, commands: [{ cmd: 'js', code: 'document.title = "x"' }] }, {});
  assert.equal(result.results[0].ok, false);
  assert.match(result.results[0].error.message || result.results[0].error, /page switched/);
  assert.equal(h.calls.send.length, 0);
});

test('batch rejects unsupported tabs methods and explicit invalid tab IDs', async () => {
  const h = harness();
  const result = await h.context.handleBatch({ tabId: 2, commands: [
    { cmd: 'tabs', method: 'navigate', url: 'https://new.test/' },
    { cmd: 'cdp', tabId: 0, method: 'Runtime.evaluate', params: {} },
    { cmd: 'js', tabId: 0, code: '1 + 1' }
  ] }, {});
  assert.equal(result.results.every(item => item.ok === false), true);
  assert.equal(h.calls.tabsUpdate.length, 0);
  assert.equal(h.calls.attach.length, 0);
});

test('final batch detach failure preserves results as a warning', async () => {
  const h = harness({ detachError: 'detach failed' });
  const result = await h.context.handleBatch({ tabId: 2, commands: [{ cmd: 'cdp', method: 'Runtime.evaluate', params: {} }] }, {});
  assert.equal(result.ok, true);
  assert.equal(result.results[0].ok, true);
  assert.match(result.warning, /detach failed/);
});

test('install cleanup only removes the extension-owned legacy rule', async () => {
  const h = harness();
  h.chrome.runtime.onInstalled.listener();
  assert.equal(h.calls.dnr.length, 1);
  assert.deepEqual(Array.from(h.calls.dnr[0].removeRuleIds), [9999]);
  assert.equal(h.calls.dnr[0].addRules, undefined);
});

test('only extension-created about:blank tabs enter the session list', async () => {
  const h = harness({ tabs: [{ id: 99, url: 'about:blank', title: 'manual', active: false, windowId: 10 }] });
  const before = await h.context.handleExtMessage({ cmd: 'tabs', method: 'list' }, {});
  assert.equal(before.data.some(tab => tab.id === 99), false);
  const created = await h.context.handleExtMessage({ cmd: 'tabs', method: 'create' }, {});
  const after = await h.context.handleExtMessage({ cmd: 'tabs', method: 'list' }, {});
  assert.equal(after.data.some(tab => tab.id === created.data.id), true);
  await h.context.handleExtMessage({ cmd: 'tabs', method: 'navigate', tabId: created.data.id, url: 'https://new.test/' }, {});
  assert.equal(h.calls.tabsUpdate.some(call => call.id === created.data.id), true);
  await h.chrome.tabs.remove(created.data.id);
  h.chrome.tabs.onRemoved.listener(created.data.id);
  const removed = await h.context.handleExtMessage({ cmd: 'tabs', method: 'list' }, {});
  assert.equal(removed.data.some(tab => tab.id === created.data.id), false);
});

test('tabs create over WS emits tabs_update with pendingUrl before create result', async () => {
  const myTabs = [{ id: 1, url: 'https://one.test/', title: 'one', active: true, windowId: 10 }];
  const h = harness({ tabs: myTabs });
  h.chrome.tabs.create = async opts => {
    const tab = { id: 77, url: '', pendingUrl: opts.url || 'chrome-extension://test-ext/blank.html', title: '', active: true, windowId: 10 };
    myTabs.push(tab);
    return tab;
  };
  while (h.sockets.length === 0) await new Promise(resolve => setTimeout(resolve, 0));
  const socket = h.sockets[0];
  socket.readyState = 1;
  await socket.onmessage({ data: JSON.stringify({ id: 'req-1', tabId: 1, code: JSON.stringify({ cmd: 'tabs', method: 'create', url: 'https://brand-new.test/' }) }) });
  const frames = socket.sent.map(item => JSON.parse(item)).filter(item => item.type !== 'ping');
  const updateIdx = frames.findIndex(f => f.type === 'tabs_update' && f.tabs.some(t => t.id === 77));
  const resultIdx = frames.findIndex(f => f.type === 'result' && f.id === 'req-1');
  assert.ok(updateIdx >= 0, 'tabs_update with new pendingUrl tab sent');
  assert.ok(resultIdx > updateIdx, 'result sent after tabs_update');
  const upd = frames[updateIdx];
  assert.equal(upd.tabs.find(t => t.id === 77).url, 'https://brand-new.test/');
});

test('default create uses loopback master /blank page that is scriptable', async () => {
  const h = harness();
  const res = await h.context.handleExtMessage({ cmd: 'tabs', method: 'create' }, {});
  assert.equal(res.ok, true);
  assert.equal(h.calls.tabsCreate[0].url, 'http://127.0.0.1:18766/blank');
  const list = await h.context.handleExtMessage({ cmd: 'tabs', method: 'list' }, {});
  assert.equal(list.data.some(t => t.id === res.data.id), true);
});

test('hash navigation relies on native chrome.tabs.update without injecting synthetic events', async () => {
  const h = harness();
  const res = await h.context.handleExtMessage({ cmd: 'tabs', method: 'navigate', tabId: 2, url: 'https://two.test/#sec' }, {});
  assert.equal(res.ok, true);
  assert.equal(h.calls.tabsUpdate.some(c => c.id === 2 && c.changes.url === 'https://two.test/#sec'), true);
  assert.equal(h.calls.execute.length, 0);
});

test('autoReturnBody preserves side effects after single-line await and returns pure expressions', async () => {
  const h = harness();
  const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
  const body = h.context.autoReturnBody;
  globalThis.__airSide = 0;
  await new AsyncFunction(body('await Promise.resolve(1); globalThis.__airSide = 9; \'end\''))();
  assert.equal(globalThis.__airSide, 9);
  assert.equal(await new AsyncFunction(body('await Promise.resolve(5)'))(), 5);
  assert.equal(await new AsyncFunction(body('return 42'))(), 42);
  assert.equal(await new AsyncFunction(body('(() => { const x = 3; return x * 2; })()'))(), 6);
  assert.equal(await new AsyncFunction(body('const a = 1;\na * 3'))(), 3);
  delete globalThis.__airSide;
});

test('CSP fallback never uses eval and retries return/await via async wrapper without replaying runtime errors', async () => {
  const sentExpressions = [];
  const h = harness({
    executeResult: async () => {
      return [{ result: { ok: false, csp: true, error: { name: 'EvalError', message: 'Refused to evaluate string' } } }];
    },
    sendResult: async (target, method, params) => {
      sentExpressions.push(params.expression);
      if (sentExpressions.length === 1) {
        return { exceptionDetails: { text: 'Uncaught SyntaxError: Illegal return statement', exception: { className: 'SyntaxError', description: 'SyntaxError: Illegal return statement' } } };
      }
      return { result: { value: 'ok-after-wrap' } };
    }
  });
  const res = await h.context.handleBatch({ tabId: 2, commands: [{ cmd: 'js', code: 'await Promise.resolve(1); return 2;' }] }, {});
  assert.equal(res.results[0].ok, true);
  assert.equal(res.results[0].data, 'ok-after-wrap');
  assert.equal(sentExpressions.length, 2);
  assert.equal(sentExpressions[0].includes('eval('), false);
  assert.equal(sentExpressions[1].includes('eval('), false);
  assert.equal(sentExpressions[1].startsWith('(async () => {'), true);

  const nonReplay = [];
  const h2 = harness({
    executeResult: async () => [{ result: { ok: false, csp: true, error: { name: 'EvalError', message: 'unsafe-eval' } } }],
    sendResult: async (t, m, p) => {
      nonReplay.push(p.expression);
      return { exceptionDetails: { exception: { className: 'Error', description: 'Error: user runtime failure' } } };
    }
  });
  const r2 = await h2.context.handleBatch({ tabId: 2, commands: [{ cmd: 'js', code: 'sideEffect(); return 1;' }] }, {});
  assert.equal(r2.results[0].ok, false);
  assert.equal(nonReplay.length, 1);
});

test('late sendCommand settlement after timeout never detaches the next command session', async () => {
  let releaseLate;
  const late = new Promise(resolve => { releaseLate = resolve; });
  let currentMode = 'hang';
  let maxInFlight = 0, inFlight = 0;
  const h = harness({
    sendResult: async (target, method) => {
      inFlight += 1; maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        if (currentMode === 'hang') await late;
        return { value: currentMode === 'hang' ? 'late' : 'next-ok' };
      } finally { inFlight -= 1; }
    },
    detach: async () => { if (inFlight > 0) throw new Error('detached while a newer send is running'); }
  });
  const first = await h.context.handleCDP({ tabId: 2, method: 'Runtime.evaluate', params: {}, timeoutMs: 60 }, {});
  assert.equal(first.ok, false);
  currentMode = 'ok';
  const second = await h.context.handleCDP({ tabId: 2, method: 'Runtime.evaluate', params: {}, timeoutMs: 500 }, {});
  releaseLate();
  await late;
  await new Promise(r => setTimeout(r, 20));
  assert.equal(second.ok, true);
  assert.equal(second.data.value, 'next-ok');
});

test('sendTabsUpdate drops stale overlapping query snapshots', async () => {
  const gates = [];
  const myTabs = [{ id: 1, url: 'https://one.test/', title: 'one', active: true, windowId: 10 }];
  const h = harness({ tabs: myTabs, query: tabs => new Promise(resolve => gates.push(() => resolve([...tabs]))) });
  while (h.sockets.length === 0) await new Promise(resolve => setTimeout(resolve, 0));
  const socket = h.sockets[0];
  socket.readyState = 1;
  socket.sent.length = 0;
  const p1 = h.context.sendTabsUpdate();
  const p2 = h.context.sendTabsUpdate();
  while (gates.length < 2) await Promise.resolve();
  gates[1](); await p2;
  gates[0](); await p1;
  const updates = socket.sent.map(s => JSON.parse(s)).filter(f => f.type === 'tabs_update');
  assert.equal(updates.length, 1, 'only the latest snapshot is sent');
});

test('handleSemantic act attaches MAIN-world recent console_errors (including console.error)', async () => {
  const now = Date.now();
  const h = harness({
    executeResult: async (details, calls) => {
      if (details.world === 'MAIN') {
        return [{ result: [
          { type: 'console.error', message: 'main-console-error-ok', timestamp: now },
          { type: 'error', message: 'Uncaught Error: main-throw-ok', timestamp: now - 100 }
        ] }];
      }
      if (calls.execute.filter(c => c.world !== 'MAIN').length === 1) {
        return [{ result: { status: 'success', _before_summary: { url: 'https://a.test/', title: 'a', lines: [] } } }];
      }
      return [{ result: { status: 'success', url: 'https://a.test/', title: 'a', lines: [] } }];
    }
  });
  const res = await h.context.handleSemantic({ tabId: 2, method: 'act', action: 'click', wait_ms: 0 }, {});
  assert.equal(res.ok, true);
  assert.deepEqual(Array.from(res.data.console_errors), ['main-console-error-ok', 'Uncaught Error: main-throw-ok']);
});

test('disable_dialogs captures console.error, keeps console passthrough, tracks true total beyond 50, and widens timing buffer', async () => {
  const ddSource = fs.readFileSync(new URL('../src/cdp_bridge/tmwd_cdp_bridge/disable_dialogs.js', import.meta.url), 'utf8');
  const listeners = {};
  const origCalls = [];
  const fakeConsole = { error: (...args) => origCalls.push(args), log() {}, warn() {} };
  let bufferSize = 0;
  const fakeWindow = {
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    setTimeout, clearTimeout
  };
  const fakeDocument = {
    getElementById: () => null, createElement: () => ({ style: {}, set textContent(v) {} }),
    documentElement: { appendChild() {} }, head: { appendChild() {} }, body: { appendChild() {} }
  };
  const ctx = {
    window: fakeWindow, document: fakeDocument, console: fakeConsole,
    performance: { setResourceTimingBufferSize: n => { bufferSize = n; } },
    setTimeout, clearTimeout, requestAnimationFrame: () => {}
  };
  vm.runInNewContext(ddSource, ctx);
  vm.runInNewContext(ddSource, ctx);
  fakeConsole.error('first-error', { code: 7 });
  assert.equal(origCalls.length, 1, 'original console.error still called exactly once');
  assert.equal(bufferSize, 2000);
  for (let i = 0; i < 60; i++) fakeConsole.error('e-' + i);
  const logs = fakeWindow.__cdp_bridge_console_logs;
  assert.equal(logs.length, 50);
  assert.equal(fakeWindow.__cdp_bridge_console_total, 61);
  assert.equal(logs[0].type, 'console.error');
  assert.equal(logs[0].message, 'e-10');
});
