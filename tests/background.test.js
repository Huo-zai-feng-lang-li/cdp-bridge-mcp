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
    { id: 2, url: 'https://two.test', title: 'two', active: true, windowId: 11 }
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
        if (options.detach) return options.detach(target, calls);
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
    chrome, WebSocket: FakeWebSocket, semanticPageOperation() {},
    importScripts(...names) {
      for (const name of names) {
        if (!['native-input.js', 'semantic-dispatch.js'].includes(name)) continue;
        const script = fs.readFileSync(new URL('../src/cdp_bridge/tmwd_cdp_bridge/' + name, import.meta.url), 'utf8');
        vm.runInContext(script, context, { filename: name });
      }
    },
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

// Execute the actual injected function in a separate realm. Only CDP can compile from
// outside a context that forbids string code generation, just as on a strict CSP page.
function pageHarness(csp = false, options = {}) {
  const page = vm.createContext({ count: 0 }, { codeGeneration: { strings: !csp } });
  vm.runInContext('globalThis.window = globalThis; globalThis.document = {}; class NodeList {} class HTMLCollection {}', page);
  let enabled = false;
  const h = harness({
    executeResult: async ({ func, args }) => {
      const injected = vm.runInContext('(' + func.toString() + ')', page);
      return [{ result: await injected(...args) }];
    },
    sendResult: async (_, method, params) => {
      if (method === 'Runtime.enable') { enabled = true; return {}; }
      const compile = method === 'Runtime.compileScript';
      if (compile) {
        assert.equal(enabled, true);
        assert.equal(params.persistScript, false);
      } else assert.equal(method, 'Runtime.evaluate');
      try {
        const script = new vm.Script(params.expression);
        if (compile) return {};
        return { result: { value: await script.runInContext(page) } };
      } catch (e) {
        return { exceptionDetails: { exception: { className: e.name, description: e.stack } } };
      }
    },
    ...options
  });
  return { ...h, readCount: () => vm.runInContext('window.count', page) };
}

for (const [name, message, failure] of [
  ['EvalError', 'validation failed'],
  ['Error', 'Content Security Policy blocked a form'],
  ['Error', 'unsafe-eval blocked'],
  ['Error', 'Refused to evaluate a field'],
  ['Error', 'ordinary runtime failure'],
  ['SyntaxError', 'Illegal return statement'],
  ['SyntaxError', 'await rejected', 'Promise.reject(new SyntaxError("await rejected"))'],
  ['EvalError', 'async failure', 'await Promise.reject(new EvalError("async failure"))'],
  ['EvalError', 'serialization failed', '({ toJSON() { throw new EvalError("serialization failed"); } })']
]) {
  test(`single and batch execute JS once on ${name}: ${message}`, async () => {
    const code = 'window.count++; ' + (failure || `throw new ${name}(${JSON.stringify(message)})`);
    for (const batch of [false, true]) {
      const h = pageHarness();
      let error;
      if (batch) {
        const res = await h.context.handleBatch({ tabId: 2, commands: [{ cmd: 'execute_js', code }] }, {});
        assert.equal(res.results[0].ok, false);
        error = res.results[0].error;
      } else {
        const sent = [];
        await h.context.handleWsExec({ tabId: 2, id: 'single', code }, { readyState: 1, send: s => sent.push(JSON.parse(s)) });
        assert.equal(sent.at(-1).type, 'error');
        error = sent.at(-1).error;
      }
      assert.equal(h.readCount(), 1);
      assert.equal(error.name, name);
      assert.equal(error.message, message);
      assert.ok(error.stack.includes(message));
      assert.equal(h.calls.attach.length, 0);
    }
  });
}

test('an ambiguous CSP-like transport failure after delivery must not replay JS', async () => {
  const h = pageHarness();
  const deliver = h.chrome.scripting.executeScript;
  h.chrome.scripting.executeScript = async details => {
    await deliver(details);
    throw new Error('Refused to evaluate: unsafe-eval blocked');
  };
  const result = await h.context.executeJsInTab(2, 'window.count++');
  assert.equal(result.ok, false);
  assert.match(result.error.message, /unsafe-eval/);
  assert.equal(h.readCount(), 1);
  assert.equal(h.calls.attach.length, 0);
});

test('page evaluation preserves normal globals, Promise values and serialized elements', async () => {
  const h = pageHarness();
  const result = await h.context.executeJsInTab(2, [
    'window.run = () => ++window.count; window.wrap = 7;',
    'Promise.resolve({ count: run(), value: wrap, node: { nodeType: 1, outerHTML: "<p></p>" } })'
  ].join('\n'));
  assert.equal(result.ok, true);
  assert.deepEqual({ ...result.data }, { count: 1, value: 7, node: '<p></p>' });
  assert.equal(h.readCount(), 1);
  assert.equal(h.calls.attach.length, 0);
});

test('pause or batch expiry during CSP compilation prevents any execution', async () => {
  for (const pause of [true, false]) {
    const h = pageHarness(true);
    let now = 100;
    h.context.Date = { now: () => now };
    const send = h.chrome.debugger.sendCommand;
    h.chrome.debugger.sendCommand = async (target, method, params) => {
      const result = await send(target, method, params);
      if (method === 'Runtime.compileScript') {
        if (pause) await h.context.handleExtMessage({ cmd: 'hud_pause_set', paused: true }, { tab: { id: 2 } });
        else now += 1000;
      }
      return result;
    };
    const batch = await h.context.handleBatch({ tabId: 2, budgetMs: 500,
      commands: [{ cmd: 'execute_js', code: 'window.count++; return 1;' }] }, {});
    const result = batch.results[0];
    assert.equal(result.ok, false);
    if (pause) assert.match(result.error, /paused/);
    else assert.equal(result.error.name, 'TimeoutError');
    assert.equal(h.readCount(), 0);
    assert.deepEqual(h.calls.send.map(c => c.method), ['Runtime.enable', 'Runtime.compileScript']);
    assert.equal(h.calls.detach.length, 1);
  }
});

test('strict CSP executes a Promise exactly once through CDP', async () => {
  const h = pageHarness(true);
  const result = await h.context.executeJsInTab(2, 'Promise.resolve(++window.count)');
  assert.equal(result.ok, true);
  assert.equal(result.data, 1);
  assert.equal(h.readCount(), 1);
  assert.deepEqual(h.calls.send.map(c => c.method), ['Runtime.evaluate']);
});

test('strict CSP does not replay a runtime SyntaxError even when the script mentions return/await', async () => {
  const h = pageHarness(true);
  const code = 'window.count++; throw new SyntaxError("Illegal return statement after await")';
  const result = await h.context.executeJsInTab(2, code);
  assert.equal(result.ok, false);
  assert.equal(result.error.name, 'SyntaxError');
  assert.match(result.error.message, /Illegal return statement after await/);
  assert.equal(h.readCount(), 1);
  assert.equal(h.calls.send.filter(c => c.method === 'Runtime.evaluate').length, 1);
});

test('top-level return, await and nested return preserve values with one execution on both paths', async () => {
  for (const csp of [false, true]) {
    for (const code of ['window.count++; return 7', 'window.count++;\nawait Promise.resolve(7)',
      'window.count++; (() => { return 7 })()']) {
      const h = pageHarness(csp);
      const result = await h.context.executeJsInTab(2, code);
      assert.equal(result.ok, true);
      assert.equal(result.data, 7);
      assert.equal(h.readCount(), 1);
      assert.equal(h.calls.send.filter(c => c.method === 'Runtime.evaluate').length, csp ? 1 : 0);
    }
  }
});

test('captureScreenshot targets the requested tab and preserves PNG params', async () => {
  const h = harness({ tabs: [{ id: 2, active: false }], sendResult: () => ({ data: 'png-data' }) });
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

const testBounds = { x: 10, y: 20, width: 80, height: 30 };
const click = { cmd: 'semantic', method: 'act', action: 'click', wait_ms: 0, tabId: 2, page_revision: 'rev', ref: 'e1' };
function semanticReply(details) {
  if (details.world === 'MAIN') return [{ result: [] }];
  const { method, action, value } = details.args[0];
  const summary = { url: 'https://two.test', title: 'two', lines: ['before'] };
  const target = { bounds: testBounds };
  const native = action === 'press' ? { key: value || 'Enter' } : { x: 50, y: 35 };
  const result = { status: 'success' };
  if (method === 'act') Object.assign(result, { action, _before_summary: summary, target_before: target });
  if (['act', 'revalidate'].includes(method) && ['click', 'hover', 'press'].includes(action)) result._native = native;
  if (method === 'finalize') Object.assign(result, summary, { target_after: target, requires_observe: false });
  return [{ result, documentId: 'doc-1' }];
}

test('semantic act with wait_ms=0 does not add a minimum delay', async () => {
  const h = harness({ executeResult: semanticReply });
  const result = await h.context.handleSemantic(click, {});
  assert.equal(result.ok, true);
  assert.equal(result.data.status, 'success');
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
  const make = () => pageHarness(true);
  const batchHarness = make();
  const batch = await batchHarness.context.handleBatch({
    tabId: 2, commands: [{ cmd: 'js', code: 'Promise.resolve(4)' }]
  }, {});
  const singleHarness = make();
  const socket = { readyState: 1, sent: [], send(value) { this.sent.push(value); } };
  await singleHarness.context.handleWsExec({ id: 'single', tabId: 2, code: 'Promise.resolve(4)' }, socket);
  const single = JSON.parse(socket.sent.find(value => JSON.parse(value).type === 'result'));
  assert.equal(batch.results[0].data, single.result);
  assert.equal(single.result, 4);
  assert.equal(batchHarness.calls.send[0].method, 'Runtime.evaluate');
  assert.equal(singleHarness.calls.send[0].method, 'Runtime.evaluate');
});

test('batch detaches a prior same-tab CDP session before JS CSP fallback', async () => {
  const h = pageHarness(true);
  const result = await h.context.handleBatch({
    tabId: 2,
    commands: [
      { cmd: 'cdp', method: 'Runtime.evaluate', params: { expression: '4' } },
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

test('tabs, batch and ext_ready strip one exact spinner marker and ignore lookalikes', async () => {
  const cases = [...'⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'].map(f => [`[${f} AI 操作中]  page`, ' page']);
  cases.push(
    ['[⠋ AI 操作中]', ''], ['[⠋ AI 操作中] [AI 操作中] site', '[AI 操作中] site'],
    ['[⠋ AI 操作中]site', '[⠋ AI 操作中]site'], ['[⠿ AI 操作中] site', '[⠿ AI 操作中] site'],
    ['[⠙ AI 暂停] site', '[⠙ AI 暂停] site'], [' [⠋ AI 操作中] site', ' [⠋ AI 操作中] site'],
  );
  const tabs = cases.map(([title], i) => ({ id: i + 1, url: 'https://one.test/', title }));
  const h = harness({ tabs });
  const list = await h.context.handleExtMessage({ cmd: 'tabs' }, {});
  const batch = await h.context.handleBatch({ commands: [{ cmd: 'tabs' }] }, {});
  const socket = h.sockets[0];
  socket.readyState = 1;
  await socket.onopen();
  const ready = socket.sent.map(item => JSON.parse(item)).find(item => item.type === 'ext_ready');
  for (const items of [list.data, batch.results[0].data, ready.tabs]) {
    assert.deepEqual(Array.from(items, t => t.title), cases.map(([, title]) => title));
  }
});

test('tabs create over WS emits tabs_update with pendingUrl before create result', async () => {
  const myTabs = [{ id: 1, url: 'https://one.test/', title: 'one [AI 暂停] page', active: true, windowId: 10 }];
  const h = harness({ tabs: myTabs });
  h.chrome.tabs.create = async opts => {
    const tab = { id: 77, url: '', pendingUrl: opts.url || 'chrome-extension://test-ext/blank.html', title: '[⠹ AI 操作中] [AI 暂停] page', active: true, windowId: 10 };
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
  assert.equal(frames[updateIdx].tabs.find(t => t.id === 77).url, 'https://brand-new.test/');
  assert.deepEqual(frames[updateIdx].tabs.map(t => t.title), ['one [AI 暂停] page', '[AI 暂停] page']);
  assert.equal(frames[resultIdx].result.title, '[AI 暂停] page');
  myTabs[0].title = '[AI 操作中]'; myTabs[1].title = '[AI 暂停]  page';
  const list = (await h.context.handleExtMessage({ cmd: 'tabs' }, {})).data;
  assert.deepEqual(Array.from(list, t => t.title), ['', ' page']);
  assert.equal((await h.context.handleBatch({ commands: [{ cmd: 'tabs' }] }, {})).results[0].data[1].title, ' page');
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
  const h = pageHarness(true, {
    sendResult: async (target, method, params) => {
      if (method === 'Runtime.enable') return {};
      sentExpressions.push(params.expression);
      if (method === 'Runtime.compileScript') {
        return { exceptionDetails: { text: 'Uncaught SyntaxError: Illegal return statement', exception: { className: 'SyntaxError', description: 'SyntaxError: Illegal return statement' } } };
      }
      return { result: { value: 'ok-after-wrap' } };
    }
  });
  const res = await h.context.handleBatch({ tabId: 2, commands: [{ cmd: 'js', code: 'await Promise.resolve(1); return 2;' }] }, {});
  assert.equal(res.results[0].ok, true);
  assert.equal(res.results[0].data, 'ok-after-wrap');
  assert.deepEqual(h.calls.send.map(c => c.method), ['Runtime.enable', 'Runtime.compileScript', 'Runtime.evaluate']);
  assert.equal(sentExpressions.length, 2);
  assert.equal(sentExpressions[0].includes('eval('), false);
  assert.equal(sentExpressions[1].includes('eval('), false);
  assert.equal(sentExpressions[1].startsWith('(async () => {'), true);

  const h2 = pageHarness(true);
  const code = 'window.count++; throw new Error("user runtime failure"); return 1;';
  const r2 = await h2.context.handleBatch({ tabId: 2, commands: [{ cmd: 'js', code }] }, {});
  assert.equal(r2.results[0].ok, false);
  assert.match(r2.results[0].error.message, /user runtime failure/);
  assert.equal(h2.readCount(), 1);
  const nonReplay = h2.calls.send.filter(c => c.method === 'Runtime.evaluate');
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
      return semanticReply(details);
    }
  });
  const res = await h.context.handleSemantic(click, {});
  assert.equal(res.ok, true);
  assert.equal(res.data.status, 'success');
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


test('a browser-wide lease only grants one focused top-level tab an impact', async () => {
  const tabs = [1,2,3].map(id=>({ id, windowId:id, active:true }));
  const h = harness({ tabs });
  h.chrome.runtime.id = 'bridge';
  let focus = 1, now = 1000;
  h.context.Date = { now: () => now };
  h.chrome.windows.get = async id => ({ focused: id===focus });
  h.chrome.tabs.query = async ({ windowId }) => tabs.filter(t=>t.windowId===windowId);
  const ask = (tab,frameId=0) => new Promise(resolve=>h.chrome.runtime.onMessage.listener(
    { cmd:'hud_chain_sound' }, { tab, id:'bridge',frameId }, resolve));
  const one = await Promise.all([...tabs,tabs[0]].map(t=>ask(t)));
  assert.deepEqual(one.map(x=>x.ok),[true,false,false,false]);
  focus = 2; now += 345;
  assert.equal((await ask(tabs[1])).ok,false);
  now += 220;
  assert.equal((await ask(tabs[1],1)).ok,false);
  assert.equal((await ask({...tabs[1],active:false})).ok,false);
  assert.deepEqual((await Promise.all(tabs.map(t=>ask(t)))).map(x=>x.ok),[false,true,false]);
  focus = 3; now += 580;
  await h.context.handleExtMessage({cmd:'hud_pause_set',paused:true},{tab:tabs[2]});
  assert.equal((await ask(tabs[2])).ok,false);
  assert.equal((await h.context.handleExtMessage({cmd:'hud_chain_sound'},{})).ok,false);
  assert.equal(h.calls.windowsUpdate.length+h.calls.tabsUpdate.length,0);
});

test('only trusted top-level patrol requests reach other windows first, then nearby tabs, with cooldown', async () => {
  const tab = (id, windowId, index, active = false) => ({ id, windowId, active, index, url: 'https://example.org/' });
  const tabs = [tab(1, 10, 4, true), tab(2, 10, 1), tab(3, 10, 3), tab(4, 10, 6), tab(5, 11, 0, true),
    tab(6, 12, 0, true), tab(7, 13, 0, true), tab(8, 12, 1),
    { ...tab(9, 14, 0, true), url: 'chrome://settings' },
    { ...tab(10, 15, 0, true), url: 'https://chromewebstore.google.com/' },
    { ...tab(11, 16, 0, true), discarded: true }, { ...tab(12, 17, 0, true), incognito: true }];
  const h = harness({ tabs });
  h.chrome.runtime.id = 'bridge';
  const sender = { id: 'bridge', tab: tabs[0], frameId: 0 };
  const msg = { cmd: 'hud_pet_patrol', direction: -1 };
  const send = (payload, from = sender) => new Promise(resolve => h.chrome.runtime.onMessage.listener(payload, from, resolve));
  await h.context.handleExtMessage({ cmd: 'hud_pause_set', paused: true }, { tab: tabs[5] });
  const sent = [];
  h.chrome.tabs.sendMessage = async (id, payload, options) => {
    sent.push({ id, ...payload, ...options });
    if (id === 5) throw new Error('no receiver');
  };
  for (const from of [{}, { id: 'bridge' }, { ...sender, id: 'other' }, { ...sender, frameId: 1 },
    { ...sender, tab: tabs[5] }, { ...sender, tab: tabs[8] }]) {
    assert.equal((await send(msg, from)).ok, false);
  }
  for (const bad of [{ ...msg, direction: '1' }, { ...msg, direction: 0 }, { ...msg, tabId: 7 }]) {
    assert.equal((await send(bad)).ok, false);
  }
  assert.equal((await h.context.handleExtMessage(msg, sender)).ok, false); // the WS dispatcher has no patrol command
  assert.equal(sent.length, 0);
  assert.equal((await send(msg)).ok, true);
  await send(msg);
  assert.deepEqual(sent, [5, 7, 3].map(id => ({ id, type: 'cdp_bridge_pet_visit', direction: -1, frameId: 0 })));
  assert.equal(h.calls.execute.length, 0);
  assert.equal(h.calls.windowsUpdate.length + h.calls.tabsUpdate.length, 0);
});

test('patrol rechecks pause after async tab queries and ignores query failures', async () => {
  for (const fails of [true, false]) {
    let finish;
    const h = harness({ query: tabs => new Promise((resolve, reject) => {
      finish = () => fails ? reject(new Error('worker shutdown')) : resolve(tabs);
    }) });
    h.chrome.runtime.id = 'bridge';
    const sender = { id: 'bridge', frameId: 0, tab: { id: 1, windowId: 10, url: 'https://example.org/' } };
    const pending = h.context.relayPatrol({ cmd: 'hud_pet_patrol', direction: 1 }, sender);
    if (!fails) await h.context.handleExtMessage({ cmd: 'hud_pause_set', paused: true }, sender);
    let sent = 0;
    h.chrome.tabs.sendMessage = async () => { sent++; };
    finish();
    await pending;
    assert.equal(sent, 0);
  }
});

const waitMeta = { id: 'a'.repeat(32), remainingMs: 15000, intervalMs: 500 };

async function waitHarness(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const h = pageHarness();
  h.context.Date = Date;
  const hud = [];
  h.chrome.tabs.sendMessage = async (tabId, msg) => {
    if (msg.phase) hud.push({ tabId, ...msg });
  };
  await new Promise(setImmediate);
  const socket = h.sockets[0];
  socket.readyState = 1;
  await socket.onopen();
  socket.sent.length = 0;
  let seq = 0;
  async function send(code, fields, tabId = 2, sock = socket) {
    const id = String(++seq);
    const pending = sock.onmessage({ data: JSON.stringify({ id, code, tabId, ...fields }) });
    await new Promise(setImmediate);
    t.mock.timers.tick(30); // Let the original new-tab capture window elapse.
    await pending;
    return sock.sent.map(s => JSON.parse(s)).find(m => m.id === id && m.type !== 'ack');
  }
  const exec = (code, hudWait, tabId, sock) => send(code, { hudWait }, tabId, sock);
  const snapshot = async () => ({ ...(await h.context.handleExtMessage({ cmd: 'hud_pause_get' }, { tab: { id: 2 } })).data });
  return { ...h, socket, hud, exec, send, snapshot };
}

test('hudSilent monitors execute and reply but leave one HUD pair for the user script', async t => {
  const h = await waitHarness(t);
  for (const [i, fields] of [{ hudSilent: true }, {}, { hudSilent: true }].entries()) {
    const id = String(i + 1);
    const reply = await h.send('++count', fields);
    assert.deepEqual(JSON.parse(h.socket.sent.at(-2)), { id, type: 'ack' });
    assert.deepEqual(reply, { id, type: 'result', result: i + 1, newTabs: [] });
    assert.equal(h.hud.length, i === 0 ? 0 : 2);
  }
  assert.equal(h.socket.sent.length, 6);
  assert.equal(h.calls.timers.filter(ms => ms === 30).length, 3);
  assert.deepEqual(h.hud.map(m => [m.phase, m.label, m.activeCount]), [
    ['start', 'AI 正在执行脚本…', 1], ['end', undefined, 0]
  ]);
});

test('hudSilent skips wait bookkeeping and errors still respect human takeover', async t => {
  const h = await waitHarness(t);
  const error = await h.send('throw new TypeError("oops")', { hudSilent: true, hudWait: waitMeta });
  assert.equal(error.error.name, 'TypeError');
  assert.deepEqual(await h.snapshot(), { paused: false, activeCount: 0 });
  await h.context.handleExtMessage({ cmd: 'hud_pause_set', paused: true }, { tab: { id: 2 } });
  const denied = await h.send('++count', { hudSilent: true });
  assert.deepEqual(JSON.parse(h.socket.sent.at(-2)), { id: denied.id, type: 'ack' });
  assert.match(denied.error, /paused by user/i);
  assert.equal(h.readCount(), 0);
  assert.deepEqual(h.hud, []);
});

test('hudSilent only suppresses HUD events for boolean true', async t => {
  const h = await waitHarness(t);
  for (const hudSilent of [false, null, 1, 'true', [], {}]) {
    assert.equal((await h.send('42', { hudSilent })).result, 42);
    assert.deepEqual(h.hud.splice(0).map(m => m.phase), ['start', 'end']);
  }
});

test('wait HUD leaves ordinary JS and invalid metadata on the original path', async t => {
  const h = await waitHarness(t);
  const invalid = [undefined, null, {}, ...[
    { id: 'A'.repeat(32) }, { id: [waitMeta.id] }, { id: 'a' }, { remainingMs: 0 },
    { remainingMs: '800' }, { intervalMs: -1 }, { intervalMs: 2.5 }, { intervalMs: 2 ** 31 }
  ].map(fields => ({ ...waitMeta, ...fields }))];
  for (const meta of invalid) {
    assert.equal((await h.exec('++count && false', meta)).result, false);
    assert.deepEqual(h.hud.splice(0).map(m => [m.phase, m.label, m.activeCount]), [
      ['start', 'AI 正在执行脚本…', 1], ['end', undefined, 0]
    ]);
  }
  assert.equal(h.readCount(), invalid.length);
});

test('wait HUD groups probes, not script text, preserving all executions, ACKs and results', async t => {
  const h = await waitHarness(t);
  const code = '++count === 10 ? [] : false';
  for (let n = 1; n <= 10; n++) {
    const id = String(n);
    const result = await h.exec(code, { ...waitMeta, remainingMs: 15000 - (n - 1) * 530 });
    assert.deepEqual(JSON.parse(h.socket.sent.at(-2)), { id, type: 'ack' });
    assert.deepEqual(result, { id, type: 'result', result: n === 10 ? [] : false, newTabs: [] });
    assert.equal(h.hud.length, n === 10 ? 2 : 1);
    t.mock.timers.tick(500);
  }
  assert.deepEqual(h.hud.map(m => [m.phase, m.label, m.activeCount]), [
    ['start', 'AI 正在等待页面…', 1], ['end', undefined, 0]
  ]);
  assert.equal(h.readCount(), 10);
  assert.equal(h.socket.sent.length, 20);
  assert.equal(h.calls.timers.filter(ms => ms === 30).length, 10);
});

test('wait HUD retries transient failures but finishes on an object or a syntax error', async t => {
  const h = await waitHarness(t);
  assert.equal((await h.exec('throw new TypeError("oops")', waitMeta)).error.name, 'TypeError');
  assert.equal(h.hud.length, 1);
  assert.deepEqual((await h.exec('({})', waitMeta)).result, {});
  const second = { ...waitMeta, id: 'b'.repeat(32) };
  assert.equal((await h.exec('(', second)).error.name, 'SyntaxError');
  t.mock.timers.tick(20000);
  assert.deepEqual(h.hud.map(m => m.activeCount), [1, 0, 1, 0]);
});

test('wait HUD marks only pure waits in both notifications and replacement document snapshots', async t => {
  const h = await waitHarness(t);
  await h.exec('false', waitMeta);
  assert.deepEqual(await h.snapshot(), { paused: false, activeCount: 1, waitOnly: true });
  const normal = h.exec('false');
  assert.deepEqual(await h.snapshot(), { paused: false, activeCount: 2 });
  await normal;
  await h.exec('true', waitMeta);
  assert.deepEqual(await h.snapshot(), { paused: false, activeCount: 0 });
  assert.deepEqual(h.hud.map(m => [m.activeCount, 'waitOnly' in m ? m.waitOnly : '-']), [
    [1, true], [2, '-'], [1, true], [0, '-']
  ]);
});

test('wait HUD expires by its original deadline or a missing next probe, without ending another operation', async t => {
  const h = await waitHarness(t);
  await h.exec('false', { ...waitMeta, remainingMs: 800 });
  t.mock.timers.tick(500);
  await h.exec('false', waitMeta); // A refresh cannot extend the original deadline.
  h.context.notifyTabHud(2, { phase: 'start' });
  t.mock.timers.tick(239);
  assert.equal(h.hud.length, 2);
  t.mock.timers.tick(1);
  assert.deepEqual(await h.snapshot(), { paused: false, activeCount: 1 });
  await h.exec('false', { ...waitMeta, intervalMs: 7000 });
  t.mock.timers.tick(7000);
  assert.equal(h.hud.length, 4);
  t.mock.timers.tick(1500);
  assert.deepEqual(h.hud.map(m => m.activeCount), [1, 2, 1, 2, 1]);
  t.mock.timers.tick(20000);
  assert.equal(h.hud.length, 5);
  h.context.notifyTabHud(2, { phase: 'end' });
});

test('wait HUD protects a slow probe through its 5s budget and ignores stale completions', async t => {
  const h = await waitHarness(t);
  const late = h.exec('true', waitMeta);
  t.mock.timers.tick(5100);
  assert.equal((await late).result, true);
  t.mock.timers.tick(400);
  assert.equal(h.hud.length, 1);
  const stale = h.exec('true', waitMeta);
  const latest = h.exec('false', waitMeta);
  await Promise.all([stale, latest]);
  assert.equal(h.hud.length, 1);
  await h.exec('true', waitMeta);
  assert.deepEqual(h.hud.map(m => m.activeCount), [1, 0]);
  const abandoned = h.exec('true', waitMeta);
  t.mock.timers.tick(7000);
  assert.deepEqual(h.hud.map(m => m.activeCount), [1, 0, 1, 0]);
  await abandoned;
  assert.equal(h.hud.length, 4);
});

test('wait HUD separates sockets, tabs and IDs and drops closed tabs without stale notifications', async t => {
  const h = await waitHarness(t);
  await h.exec('false', waitMeta);
  await h.exec('false', { ...waitMeta, id: 'b'.repeat(32) });
  await h.exec('false', waitMeta, 1);
  h.socket.readyState = 3;
  await h.context.connectWS();
  const next = h.sockets[1];
  next.readyState = 1;
  await h.exec('false', waitMeta, 2, next);
  assert.deepEqual(await h.snapshot(), { paused: false, activeCount: 3, waitOnly: true });
  h.socket.close();
  assert.deepEqual(await h.snapshot(), { paused: false, activeCount: 1, waitOnly: true });
  assert.deepEqual(h.hud.filter(m => m.tabId === 1).map(m => m.activeCount), [1, 0]);
  const pending = h.exec('true', waitMeta, 2, next);
  h.chrome.tabs.onRemoved.listener(2);
  next.close();
  await pending;
  assert.deepEqual(await h.snapshot(), { paused: false, activeCount: 0 });
  t.mock.timers.tick(20000);
  assert.deepEqual(h.hud.filter(m => m.tabId === 2).map(m => m.activeCount), [1, 2, 3, 2, 1]);
});

test('wait HUD closes on takeover, blocks every paused probe and resumes without double decrement', async t => {
  const h = await waitHarness(t);
  const pause = paused => h.context.handleExtMessage({ cmd: 'hud_pause_set', paused }, { tab: { id: 2 } });
  const stale = h.exec('++count', waitMeta);
  await pause(true);
  const paused = await h.snapshot();
  const blocked = h.exec('++count', waitMeta);
  await pause(false);
  const resumed = h.exec('++count && false', waitMeta);
  const [, denied] = await Promise.all([stale, blocked, resumed]);
  assert.deepEqual(paused, { paused: true, activeCount: 0 });
  assert.match(denied.error, /paused by user/i);
  assert.deepEqual(await h.snapshot(), { paused: false, activeCount: 1, waitOnly: true });
  await h.exec('++count', waitMeta);
  assert.equal(h.readCount(), 3);
  t.mock.timers.tick(20000);
  assert.deepEqual(h.hud.map(m => m.activeCount), [1, 0, 1, 0]);
});

test('a newly loaded HUD can recover only its own in-flight count without replaying actions', async () => {
  const h = harness();
  const snapshot = async id => (await h.context.handleExtMessage({ cmd: 'hud_pause_get' }, { tab: { id } })).data;
  assert.equal((await snapshot(2)).activeCount, 0);
  h.context.notifyTabHud(2, { phase: 'start' });
  h.context.notifyTabHud(2, { phase: 'start' });
  assert.equal((await snapshot(1)).activeCount, 0);
  assert.equal((await snapshot(2)).activeCount, 2);
  h.context.notifyTabHud(2, { phase: 'end' });
  assert.equal((await snapshot(2)).activeCount, 1);
  h.chrome.tabs.onRemoved.listener(2);
  assert.equal((await snapshot(2)).activeCount, 0);
  assert.equal(h.calls.execute.length + h.calls.attach.length, 0);
});

test('hud notifications emit on semantic act with bounds and pause blocks tab writes until resumed', async () => {
  const sendCalls = [];
  const h = harness({ executeResult: semanticReply });
  h.chrome.tabs.sendMessage = async (tabId, msg) => { sendCalls.push({ tabId, msg }); };

  const actOk = await h.context.handleSemantic(click, {});
  assert.equal(actOk.ok, true);
  assert.equal(actOk.data.status, 'success');
  assert.equal(sendCalls[0].tabId, 2);
  assert.deepEqual(sendCalls.map(c => c.msg.phase), ['start', 'spotlight', 'end']);
  assert.deepEqual({ ...sendCalls[1].msg.bounds }, testBounds);
  assert.deepEqual({ ...sendCalls[2].msg.bounds }, testBounds);
  assert.equal(sendCalls[2].msg.outcome, 'success');

  const pauseRes = await h.context.handleExtMessage({ cmd: 'hud_pause_set', paused: true }, { tab: { id: 2 } });
  assert.equal(pauseRes.ok, true);
  assert.equal(pauseRes.data.paused, true);

  const blockedAct = await h.context.handleSemantic({ tabId: 2, method: 'act', action: 'click' }, {});
  assert.equal(blockedAct.ok, false);
  assert.match(blockedAct.error, /paused by user/i);

  for (const method of ['navigate', 'close', 'remove', 'switch']) {
    const blocked = await h.context.handleExtMessage({ cmd: 'tabs', method, tabId: 2 }, {});
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /paused by user/i);
  }
  const remote = await h.context.handleExtMessage({ cmd: 'hud_pause_set', tabId: 2, paused: false }, {});
  assert.equal(remote.ok, false, 'a plain bridge message cannot end human takeover');
  const observe = { cmd: 'semantic', method: 'observe', tabId: 2 };
  assert.equal((await h.context.handleSemantic(observe, {})).ok, true);
  assert.equal((await h.context.handleBatch({ commands: [observe] }, {})).results[0].ok, true);
  assert.equal((await h.context.handleBatch({ commands: [click] }, {})).ok, false);
  assert.equal(h.calls.tabsUpdate.length + h.calls.windowsUpdate.length, 0);

  // Other tabs remain unaffected
  const otherAct = await h.context.handleSemantic({ ...click, tabId: 1 }, {});
  assert.equal(otherAct.data.status, 'success');

  // Closing the paused tab clears its pause entry
  h.chrome.tabs.onRemoved.listener(2);
  const afterClose = await h.context.handleExtMessage({ cmd: 'hud_pause_get', tabId: 2 }, {});
  assert.equal(afterClose.data.paused, false);
});

test('hud send without a receiver re-injects the content script and retries once', async () => {
  const h = harness({ executeResult: details => (details.files ? [] : semanticReply(details)) });
  const sends = [];
  h.chrome.tabs.sendMessage = async (tabId, msg) => {
    sends.push({ tabId, msg });
    if (sends.length === 1) throw new Error('Could not establish connection. Receiving end does not exist.');
  };
  const ok = await h.context.handleSemantic(click, {});
  assert.equal(ok.ok, true);
  for (const _ of [0, 1, 2]) await new Promise(resolve => setImmediate(resolve));
  const inject = h.calls.execute.filter(e => e.files);
  assert.equal(inject.length, 1);
  assert.deepEqual([...inject[0].files].map(String), ['config.js', 'pets.js', 'effects.js', 'content.js']);
  assert.equal(inject[0].target.tabId, 2);
  assert.deepEqual(sends.map(s => s.msg.phase), ['start', 'start', 'spotlight', 'end']);
});

test('mixed CDP and semantic batch owns each debugger once and cannot interleave a pending act', async () => {
  const trace = [];
  const h = harness({
    attach: async () => trace.push('attach'),
    detach: async () => trace.push('detach'),
    sendResult: async (target, method, params) => trace.push(params.type || method),
    executeResult: details => {
      if (details.world !== 'MAIN') trace.push(details.args[0].method);
      return semanticReply(details);
    }
  });
  const command = { cmd: 'cdp', method: 'DOM.getDocument' };
  const [batch, act] = await Promise.all([
    h.context.handleBatch({ tabId: 2, commands: [{ ...command }, { ...click }, { ...command }] }, {}),
    h.context.handleSemantic({ ...click, action: 'hover' }, {})
  ]);
  assert.equal(batch.results[1].data.status, 'success');
  assert.equal(act.data.status, 'success');
  assert.deepEqual(trace, [
    'attach', 'DOM.getDocument', 'detach', 'act', 'attach', 'mouseMoved', 'revalidate',
    'mousePressed', 'mouseReleased', 'detach', 'finalize', 'attach', 'DOM.getDocument', 'detach',
    'act', 'attach', 'revalidate', 'mouseMoved', 'detach', 'finalize'
  ]);
});

test('human takeover between down and up still releases, stops later batch writes and queued requests', async () => {
  const h = harness({
    executeResult: semanticReply,
    sendResult: async (target, method, params) => {
      if (params.type === 'mousePressed') {
        await h.context.handleExtMessage({ cmd: 'hud_pause_set', paused: true }, { tab: { id: 2 } });
      }
    }
  });
  const cdp = { cmd: 'cdp', method: 'DOM.getDocument', tabId: 2 };
  const [batch, pending, queued] = await Promise.all([
    h.context.handleBatch({ tabId: 2, commands: [click, cdp, { cmd: 'js' }, click] }, {}),
    h.context.handleSemantic(click, {}), h.context.handleCDP(cdp, {})
  ]);
  assert.equal(batch.results[0].data.status, 'success');
  for (const res of [...batch.results.slice(1), pending, queued]) assert.match(res.error, /paused by user/i);
  assert.deepEqual(h.calls.send.map(c => c.params.type), ['mouseMoved', 'mousePressed', 'mouseReleased']);
  assert.equal(h.calls.detach.length, 1);
  assert.equal(h.calls.execute.filter(c => c.args?.[0]?.method === 'act').length, 1);
});

test('badge counts tabs, not nested calls, and popup pause never activates a tab', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness();
  const badges = [], counts = [];
  h.chrome.action = { setBadgeText: async badge => { badges.push({ ...badge }); } };
  h.chrome.tabs.sendMessage = async (tabId, msg) => counts.push(msg.activeCount);
  for (const id of [1, 1, 2]) h.context.notifyTabHud(id, { phase: 'start' });
  for (const id of [1, 1]) h.context.notifyTabHud(id, { phase: 'end' });
  assert.deepEqual(counts, [1, 2, 1, 1, 0]);
  h.chrome.runtime.id = 'test-ext';
  const popup = { id: 'test-ext' };
  const setPaused = paused => h.context.handleExtMessage({ cmd: 'hud_pause_set', tabId: 1, paused }, popup);
  assert.equal((await setPaused(true)).ok, true);
  h.chrome.tabs.onRemoved.listener(2);
  t.mock.timers.tick(1500);
  assert.equal((await setPaused(false)).ok, true);
  assert.deepEqual(badges.map(b => b.text), ['1', '2', '2Ⅱ', '1Ⅱ', 'Ⅱ', '']);
  assert.equal(badges.some(b => 'tabId' in b), false);
  assert.equal(h.calls.tabsUpdate.length + h.calls.windowsUpdate.length, 0);
});

test('badge coalesces rapid starts, cancels expiration and drops closed tabs immediately', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(), badges = [];
  h.chrome.action = { setBadgeText: ({ text }) => badges.push(text) };
  const notify = (id, phase) => h.context.notifyTabHud(id, { phase });
  for (let i = 0; i < 24; i++) {
    notify(1, 'start');
    notify(1, 'end');
    t.mock.timers.tick(80);
  }
  assert.deepEqual(badges, ['1']);
  notify(1, 'start');
  t.mock.timers.tick(2000);
  notify(1, 'end');
  t.mock.timers.tick(1499);
  assert.deepEqual(badges, ['1']);
  t.mock.timers.tick(1);
  assert.deepEqual(badges, ['1', '']);
  notify(1, 'start');
  notify(2, 'start');
  notify(1, 'end');
  h.chrome.tabs.onRemoved.listener(1);
  h.chrome.tabs.onRemoved.listener(2);
  notify(2, 'end');
  t.mock.timers.tick(2000);
  assert.deepEqual(badges.slice(2), ['1', '2', '1', '']);
});

test('both extension reload paths clear pending badge timers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(), badges = [];
  h.chrome.action = { setBadgeText: ({ text }) => badges.push(text) };
  h.chrome.runtime.reload = () => badges.push('reload');
  for (const alarm of [false, true]) {
    h.context.notifyTabHud(1, { phase: 'start' });
    h.context.notifyTabHud(1, { phase: 'end' });
    if (alarm) h.chrome.alarms.onAlarm.listener({ name: 'tmwd-self-reload' });
    else await h.context.handleExtMessage({ cmd: 'reload' }, {});
    t.mock.timers.tick(100);
  }
  t.mock.timers.tick(2000);
  assert.deepEqual(badges, ['1', '', 'reload', '1', '', 'reload']);
});

test('expired semantic and batch work cannot execute after a busy debugger unlocks', async () => {
  const h = harness({ executeResult: semanticReply });
  let now = 100;
  h.context.Date = { now: () => now };
  const first = h.context.withDebuggerLock(2, () => { now += 12000; });
  const act = h.context.handleSemantic(click, {});
  const batch = h.context.handleBatch({ tabId: 2, commands: [click], budgetMs: 1000 }, {});
  await first;
  assert.match((await act).error, /expired/);
  assert.match((await batch).results[0].error, /deadline/);
  assert.equal(h.calls.execute.length + h.calls.attach.length + h.calls.send.length, 0);
});

test('pause received while a JS fallback attaches blocks the pending write but still detaches', async () => {
  const h = pageHarness(true, {
    attach: async () => h.context.handleExtMessage({ cmd: 'hud_pause_set', paused: true }, { tab: { id: 2 } })
  });
  const batch = await h.context.handleBatch({ tabId: 2, commands: [{ cmd: 'js', code: '1 + 2' }] }, {});
  assert.equal(batch.results[0].ok, false);
  assert.match(batch.results[0].error, /paused/);
  assert.equal(h.calls.send.length, 0);
  assert.equal(h.calls.detach.length, 1);
});
