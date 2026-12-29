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
  const runtime = { onInstalled: hook(), onMessage: hook(), onStartup: hook(), reload() {} };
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
        const tab = tabs.find(item => item.id === Number(id)) || { id: Number(id), windowId: 10 };
        return { ...tab, ...changes };
      },
      create: async optionsForTab => {
        const id = Math.max(0, ...tabs.map(tab => Number(tab.id) || 0)) + 1;
        const tab = { id, url: optionsForTab.url, title: '', active: optionsForTab.active, windowId: 10 };
        tabs.push(tab);
        calls.tabsCreate.push(optionsForTab);
        return tab;
      },
      remove: async () => {},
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
    sendResult: async () => ({ result: { value: { ok: true, data: 4 } } })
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
    sendResult: async () => ({ result: { value: { ok: true, data: 4 } } })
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

test('queued CDP timeout prevents a late attach and send', async () => {
  let release;
  const h = harness({
    setTimeout: (fn, ms, ...args) => ms === 5000 ? setTimeout(fn, 0, ...args) : setTimeout(fn, ms, ...args)
  });
  const blocker = h.context.withDebuggerLock(2, () => new Promise(resolve => { release = resolve; }));
  while (!release) await Promise.resolve();
  const result = await h.context.handleCDP({ tabId: 2, method: 'Runtime.evaluate', params: {} }, {});
  release();
  await blocker;
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(result.ok, false);
  assert.match(result.error, /timed out/);
  assert.equal(h.calls.attach.length, 0);
  assert.equal(h.calls.send.length, 0);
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
  h.chrome.tabs.onRemoved.listener(created.data.id);
  const removed = await h.context.handleExtMessage({ cmd: 'tabs', method: 'list' }, {});
  assert.equal(removed.data.some(tab => tab.id === created.data.id), false);
});
