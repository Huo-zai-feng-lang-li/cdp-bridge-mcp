import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = name => fs.readFileSync(new URL('../src/cdp_bridge/tmwd_cdp_bridge/' + name, import.meta.url), 'utf8');
const nativeSource = source('native-input.js');
const keys = vm.createContext({});
vm.runInContext(nativeSource, keys);

test('Enter and Space produce a single text-bearing keyDown and a text-free release', () => {
  for (const [value, key, code, vk, text] of [
    ['Enter', 'Enter', 'Enter', 13, '\r'], ['Space', ' ', 'Space', 32, ' '], [' ', ' ', 'Space', 32, ' ']
  ]) {
    const plan = keys.nativeInputPlan('press', { key: value }, value);
    assert.equal(plan.method, 'Input.dispatchKeyEvent');
    const pair = { key, code, windowsVirtualKeyCode: vk, modifiers: 0 };
    assert.deepEqual({ ...plan.down }, { ...pair, type: 'keyDown', text, unmodifiedText: text });
    assert.deepEqual({ ...plan.up }, { ...pair, type: 'keyUp' });
  }
  assert.equal(keys.nativeInputPlan('press', { key: 'Enter' }, '').down.text, '\r');
});

test('editing, navigation, modifiers and printable keys use native key/code and modifier bits', () => {
  for (const [value, key, code, vk, modifiers, text] of [
    ['Tab', 'Tab', 'Tab', 9, 0], ['Shift+Tab', 'Tab', 'Tab', 9, 8],
    ['Backspace', 'Backspace', 'Backspace', 8, 0], ['Escape', 'Escape', 'Escape', 27, 0],
    ['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 37, 0], ['Ctrl+ArrowUp', 'ArrowUp', 'ArrowUp', 38, 2],
    ['ArrowRight', 'ArrowRight', 'ArrowRight', 39, 0], ['ArrowDown', 'ArrowDown', 'ArrowDown', 40, 0],
    ['Delete', 'Delete', 'Delete', 46, 0], ['Alt+End', 'End', 'End', 35, 1],
    ['Control+A', 'a', 'KeyA', 65, 2], ['Ctrl+Shift+a', 'A', 'KeyA', 65, 10],
    ['Meta+z', 'z', 'KeyZ', 90, 4], ['Shift+Enter', 'Enter', 'Enter', 13, 8, '\r'],
    ['a', 'a', 'KeyA', 65, 0, 'a'], ['A', 'A', 'KeyA', 65, 8, 'A'],
    ['5', '5', 'Digit5', 53, 0, '5'], ['Shift+1', '!', 'Digit1', 49, 8, '!'],
    ['+', '+', 'Equal', 187, 8, '+'], ['Ctrl++', '+', 'Equal', 187, 10],
    ['\\', '\\', 'Backslash', 220, 0, '\\'], ['?', '?', 'Slash', 191, 8, '?'],
    ['字', '字', '', 0, 0, '字'], ['🧪', '🧪', '', 0, 0, '🧪']
  ]) {
    const { down, up } = keys.parseNativeKey(value);
    assert.equal(down.type, text === undefined ? 'rawKeyDown' : 'keyDown', value);
    assert.equal(down.text, text, value);
    assert.deepEqual({ ...up }, { key, code, windowsVirtualKeyCode: vk, modifiers, type: 'keyUp' }, value);
    const { text: generated, unmodifiedText, ...rawDown } = down;
    assert.equal(generated, unmodifiedText);
    assert.deepEqual({ ...rawDown, type: 'keyUp' }, { ...up });
  }
});

test('standalone modifier keys release their own bit without producing text', () => {
  for (const [input, expected, bit] of [['Shift', 'Shift', 8], ['Ctrl', 'Control', 2], ['Alt', 'Alt', 1], ['Cmd', 'Meta', 4]]) {
    const { down, up } = keys.parseNativeKey(input);
    assert.equal(down.key, expected);
    assert.equal(down.code, expected + 'Left');
    assert.equal(down.modifiers, bit);
    assert.equal(down.text, undefined);
    assert.equal(up.type, 'keyUp');
    assert.equal(up.modifiers, 0);
  }
});

test('invalid names, mixed-up key targets or malformed mouse coordinates fail closed', () => {
  for (const input of ['', 'not-a-key', 'Ctrl+', 'Ctrl+Ctrl+x', 'Typo+a', 'Ctrl+ab', 'toString', '\n', '\u0000', null, 1]) {
    assert.equal(keys.parseNativeKey(input), null);
  }
  assert.equal(keys.nativeInputPlan('press', { key: 'a' }, 'b'), null);
  for (const point of [undefined, {}, { x: 1, y: Infinity }, { x: NaN, y: 0 }, { x: 1, y: -1 }, { x: '1', y: 0 }]) {
    assert.equal(keys.nativeInputPlan('click', point), null);
  }
  assert.equal(keys.nativeInputPlan('fill', { x: 1, y: 2 }), null);
});

const dispatchSource = source('semantic-dispatch.js');
const initial = { title: 'Fixture', lines: ['initial'], url: 'https://example.test/' };
const target = { bounds: { x: 1, y: 2, width: 30, height: 12 } };
const point = { x: 16, y: 8 };

// Stub only the two sides of the transaction: a page operation and a debugger transport.
function driver(overrides = {}) {
  const events = [], timers = [], hud = [], sent = [], requests = [];
  const pausedTabs = new Set();
  const pause = () => pausedTabs.add(1);
  const chrome = {
    tabs: { get: overrides.getTab || (async () => ({ active: true, url: initial.url + 'next' })) },
    debugger: {
      async attach() { events.push('attach'); return overrides.attach?.(pause); },
      async detach() { events.push('detach'); return overrides.detach?.(); },
      async sendCommand({ tabId }, method, params) {
        events.push(params.type);
        sent.push({ tabId, method, params });
        return overrides.send?.(params.type, pause, tabId);
      }
    },
    scripting: { async executeScript(details) {
      if (details.world === 'MAIN') return [{ result: [] }];
      const req = details.args[0];
      requests.push({ req, target: details.target });
      events.push(req.method);
      const result = { status: 'success' };
      if (req.method === 'act') Object.assign(result, { action: req.action, _before_summary: initial, target_before: target });
      if (['click', 'hover', 'press'].includes(req.action)) {
        result._native = req.action === 'press' ? { key: req.value || 'Enter' } : point;
      }
      if (req.method === 'finalize') Object.assign(result, initial, { requires_observe: false, target_after: target });
      const override = overrides[req.method];
      return [{ result: override ? await override(result, pause, req) : result, documentId: 'fixture' }];
    } }
  };
  const ctx = vm.createContext({
    chrome, pausedTabs, semanticPageOperation() {},
    setTimeout(fn, ms) { timers.push(ms); return setTimeout(fn, overrides.timeout?.(ms) ?? ms); },
    clearTimeout,
    pausedErrorResponse: () => ({ ok: false, error: 'paused by user' }),
    notifyTabHud(id, msg) { hud.push(msg); events.push(msg.phase); return overrides.hud?.(msg, pause); }
  });
  vm.runInContext(nativeSource, ctx);
  vm.runInContext(dispatchSource, ctx);
  const act = (action = 'click', value, wait_ms = 0, tabId = 1) => ctx.handleSemantic({
    tabId, method: 'act', ref: 'e1', page_revision: 'revision', action, value, wait_ms
  }, {});
  return { act, ctx, events, timers, hud, sent, requests };
}

test('click waits for preview and rechecks the original document after move before exactly one press', async () => {
  const h = driver({ hud: async msg => {
    if (msg.phase === 'spotlight') { await Promise.resolve(); h.events.push('preview'); }
  } });
  const res = await h.act();
  assert.equal(res.data.status, 'success');
  assert.deepEqual(h.events, ['start', 'act', 'attach', 'spotlight', 'preview', 'mouseMoved', 'revalidate',
    'mousePressed', 'mouseReleased', 'detach', 'finalize', 'end']);
  assert.ok(h.sent.every(e => e.tabId === 1 && e.method === 'Input.dispatchMouseEvent'));
  assert.deepEqual(h.sent.map(e => ({ ...e.params })), [
    { ...point, type: 'mouseMoved', buttons: 0 },
    { ...point, type: 'mousePressed', buttons: 1, button: 'left', clickCount: 1 },
    { ...point, type: 'mouseReleased', buttons: 0, button: 'left', clickCount: 1 }
  ]);
  assert.ok(h.requests.every(({ req }) => req.native && req.ref === 'e1' && req.page_revision === 'revision'));
  assert.deepEqual([...h.requests[1].target.documentIds], ['fixture']);
  assert.equal(h.requests[2].target.documentIds, undefined);
  assert.equal(h.hud.at(-1).outcome, 'success');
});

test('hover and press use only native input; page fill and scroll do not attach or replay', async () => {
  for (const [action, value, expected] of [
    ['hover', '', ['mouseMoved']], ['press', 'Enter', ['keyDown', 'keyUp']],
    ['press', 'Tab', ['rawKeyDown', 'keyUp']], ['fill', 'fixture sample', []], ['scroll', '20', []]
  ]) {
    const h = driver();
    const res = await h.act(action, value);
    assert.equal(res.data.status, 'success');
    assert.deepEqual(h.sent.map(e => e.params.type), expected);
    assert.equal(h.events.includes('attach'), expected.length > 0);
    assert.equal(h.events.filter(x => x === 'act').length, 1);
    assert.equal(h.events.filter(x => x === 'finalize').length, 1);
    assert.ok(!JSON.stringify(h.hud).includes('fixture sample'));
  }
});

test('hover-induced obstruction, moved point, lost focus and stale targets never receive a press', async () => {
  for (const [stage, action, outcome, code] of [
    ['act', 'click', { status: 'error', code: 'blocked' }, 'blocked'],
    ['act', 'fill', { status: 'error', code: 'conflict' }, 'conflict'],
    ['act', 'click', { status: 'success', _before_summary: initial }, 'blocked'],
    ['revalidate', 'click', { status: 'error', code: 'blocked' }, 'blocked'],
    ['revalidate', 'click', { status: 'success', _native: { ...point, x: 999 } }, 'blocked'],
    ['revalidate', 'hover', { status: 'error', code: 'stale' }, 'stale'],
    ['revalidate', 'press', { status: 'error', code: 'blocked' }, 'blocked']
  ]) {
    const h = driver({ [stage]: () => outcome });
    const { data } = await h.act(action);
    assert.equal(data.status, 'error');
    assert.equal(data.code, code);
    assert.deepEqual(h.sent.map(e => e.params.type), stage === 'revalidate' && action === 'click' ? ['mouseMoved'] : []);
    assert.equal(h.hud.at(-1).outcome, 'error');
    assert.equal(h.events.includes('finalize'), false);
  }
});

test('unknown key and private page methods cannot send input or bypass the transaction', async () => {
  const h = driver();
  for (const value of ['UnknownKey', 0, false, null]) {
    assert.equal((await h.act('press', value)).data.code, 'unsupported_key');
  }
  for (const method of ['revalidate', 'finalize', 'summary']) {
    assert.equal((await h.ctx.handleSemantic({ tabId: 1, method }, {})).ok, false);
  }
  assert.equal(h.events.includes('attach'), false);
  assert.equal(h.requests.length, 0);
});

test('worker wait respects explicit zero, legacy 300 and custom waits; fill catches a 25ms rollback', async () => {
  let value = 'intended';
  const h = driver({
    act: result => { setTimeout(() => { value = 'restored'; }, 25); return result; },
    finalize: result => ({ ...result, target_after: { value }, requires_observe: true,
      status: value === 'intended' ? 'success' : 'error', code: 'unverified', error: 'Value did not persist.' })
  });
  for (const [requested, expected] of [[0, 0], [undefined, 80], [null, 80], [300, 300], [99, 99], [-4, 0], [8000, 5000]]) {
    assert.equal(h.ctx.semanticWaitMs({ action: 'click', wait_ms: requested }), expected);
  }
  const { data } = await h.act('fill', 'intended', 0);
  assert.ok(h.timers.includes(45));
  assert.equal(data.status, 'error');
  assert.equal(data.code, 'unverified');
  assert.equal(data.target_after.value, 'restored');
  assert.equal(data.requires_observe, true);
  assert.equal(h.hud.at(-1).outcome, 'unverified');
  assert.deepEqual(h.events, ['start', 'act', 'finalize', 'end']);
});

test('SPA changes force a fresh observation even if a stale receipt still has a target', async () => {
  const h = driver({ finalize: result => ({ ...result, url: initial.url + '#changed', title: 'next', lines: ['new text'],
    _before_summary: initial, _native: point, _internal: true }) });
  const { data } = await h.act();
  assert.equal(data.status, 'success');
  assert.equal(data.url_after, initial.url + '#changed');
  assert.equal(data.diff.url_changed, true);
  assert.equal(data.diff.title_changed, true);
  assert.deepEqual([...data.diff.added_text], ['new text']);
  assert.deepEqual([...data.diff.removed_text], ['initial']);
  assert.equal(data.requires_observe, true);
  assert.equal(data.target_after, null);
  assert.equal(h.hud.at(-1).bounds, undefined);
  for (const key of ['lines', 'url', 'title', '_native', '_before_summary', '_internal']) assert.ok(!(key in data));
  const missing = driver({ finalize: result => ({ ...result, target_after: null }) });
  assert.equal((await missing.act()).data.requires_observe, true);
  assert.equal((await missing.act('fill')).data.code, 'unverified');
});

test('lost, malformed, rejected and timed-out final receipts never replay the action', async () => {
  for (const finalize of [() => undefined, () => ({ status: 'success' }), () => { throw new Error('navigation'); }, () => new Promise(() => {})]) {
    const h = driver({ finalize, timeout: ms => ms === 2000 ? 5 : ms });
    const { data } = await h.act();
    assert.equal(data.status, 'error');
    assert.equal(data.code, 'unverified');
    assert.equal(data.target_after, null);
    assert.equal(data.requires_observe, true);
    assert.equal(data.diff.url_changed, true);
    assert.equal(h.events.filter(e => e === 'mousePressed').length, 1);
    assert.equal(h.hud.at(-1).outcome, 'unverified');
  }
});

test('debugger refusal or timeout sends no input, cleans owned sessions and unlocks the next operation', async () => {
  for (const timeout of [false, true]) {
    let attempt = 0;
    const h = driver({
      attach: () => {
        if (attempt++) return;
        if (timeout) return new Promise(() => {});
        throw new Error('busy');
      },
      timeout: ms => ms === 2000 ? 5 : ms
    });
    assert.equal((await h.act()).ok, false);
    assert.equal(h.sent.length, 0);
    assert.equal(h.events.includes('detach'), timeout);
    assert.equal((await h.act('press', 'Tab')).data.status, 'success');
  }
});

test('failed down, up or lost key acknowledgment returns unverified and releases exactly once', async () => {
  for (const failure of ['keyDown', 'keyUp', 'timeout']) {
    const h = driver({
      send: type => {
        if (type === failure) throw new Error('delivery uncertain');
        if (failure === 'timeout' && type === 'keyDown') return new Promise(() => {});
      },
      timeout: ms => ms === 1500 ? 5 : ms
    });
    const { data } = await h.act('press', 'Enter');
    assert.equal(data.code, 'unverified');
    assert.deepEqual(h.sent.map(e => e.params.type), ['keyDown', 'keyUp']);
    assert.deepEqual(h.events.slice(-2), ['detach', 'end']);
    assert.equal(h.events.includes('finalize'), false);
  }
});

test('takeover before irreversible input stops dispatch and still finishes the HUD and debugger', async () => {
  for (const stage of ['attach', 'revalidate']) {
    const h = driver(stage === 'attach' ? { attach: pause => pause() } : {
      revalidate: (result, pause) => { pause(); return result; }
    });
    const res = await h.act();
    assert.equal(res.ok, false);
    assert.match(res.error, /paused/);
    assert.deepEqual(h.sent.map(e => e.params.type), stage === 'attach' ? [] : ['mouseMoved']);
    assert.deepEqual(h.events.slice(-2), ['detach', 'end']);
  }
});

test('same-tab actions serialize through finalization; another tab does not wait', async () => {
  let release, arrived;
  const gate = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { arrived = resolve; });
  const h = driver({ finalize: async (result, pause, req) => {
    if (req.value === 'first') { arrived(); await gate; }
    return result;
  } });
  const first = h.act('scroll', 'first');
  await started;
  const queued = h.act('scroll', 'second');
  const parallel = await h.act('scroll', 'parallel', 0, 2);
  assert.equal(parallel.data.status, 'success');
  assert.ok(!h.requests.some(({ req }) => req.value === 'second'));
  release();
  const results = await Promise.all([first, queued]);
  assert.ok(results.every(r => r.data.status === 'success'));
  assert.deepEqual(h.requests.map(({ req }) => req.value), ['first', 'first', 'parallel', 'parallel', 'second', 'second']);
});

test('only the press verification gets normalized key and modifier metadata; no input text is echoed', async () => {
  for (const [value, key, modifiers] of [['Ctrl+A', 'a', 2], ['Shift+Tab', 'Tab', 8], ['Space', ' ', 0], ['A', 'A', 8]]) {
    const h = driver();
    const { data } = await h.act('press', value);
    assert.equal(data.status, 'success');
    const [prepare, check, finish] = h.requests.map(item => item.req);
    assert.deepEqual({ ...check.nativeKey }, { key, modifiers });
    assert.equal(h.sent[0].params.key, key);
    assert.equal(h.sent[0].params.modifiers, modifiers);
    for (const payload of [prepare, finish, data, ...h.hud]) assert.ok(!('nativeKey' in payload));
    assert.ok(!('_native' in data));
  }
});

test('a final confirmed miss is returned as blocked, without another native press', async () => {
  const h = driver({ finalize: result => ({ ...result, status: 'error', code: 'blocked',
    error: 'A different element received this event.', requires_observe: true }) });
  const { data } = await h.act();
  assert.equal(data.status, 'error');
  assert.equal(data.code, 'blocked');
  assert.equal(data.requires_observe, true);
  assert.equal(h.hud.at(-1).outcome, 'error');
  assert.equal(h.events.filter(e => e === 'mousePressed').length, 1);
});

test('navigation lost the page receipt: only a confirmed changed URL verifies a non-fill action', async () => {
  const next = { url: initial.url + 'next', status: 'complete' };
  const lost = () => { throw new Error('document replaced'); };
  for (const [action, tab, finalize, complete] of [
    ['click', next, lost, true], ['press', next, () => null, true],
    ['fill', next, lost, false], ['click', { ...next, url: initial.url }, lost, false],
    ['click', { ...next, status: 'loading' }, lost, false],
    ['click', { ...next, pendingUrl: initial.url + 'later' }, lost, false],
    ['click', next, () => new Promise(() => {}), false]
  ]) {
    const h = driver({ getTab: async () => ({ ...tab, active: true }), finalize, timeout: ms => ms === 2000 ? 5 : ms });
    const { data } = await h.act(action);
    assert.equal(data.status, complete ? 'success' : 'error');
    assert.equal(data.url_after, tab.url);
    assert.equal(data.diff.url_changed, tab.url !== initial.url);
    assert.equal(data.requires_observe, true);
    assert.equal(data.target_after, null);
    if (!complete) assert.equal(data.code, 'unverified');
    assert.equal(h.events.filter(x => x === 'act').length, 1);
  }
});

test('input transport errors identify the failed phase without exposing browser details or replaying', async () => {
  for (const [overrides, stage, reason] of [
    [{ send: () => { throw new Error('fixture detail'); } }, 'move', 'rejected'],
    [{ send: () => new Promise(() => {}), timeout: ms => ms === 1500 ? 5 : ms }, 'move', 'timeout'],
    [{ revalidate: () => { throw new Error('No frame for document fixture detail'); } }, 'revalidate', 'document_unavailable'],
    [{ revalidate: () => new Promise(() => {}), timeout: ms => ms === 2000 ? 5 : ms }, 'revalidate', 'timeout']
  ]) {
    const h = driver(overrides);
    const { data } = await h.act();
    assert.equal(data.code, `input_${stage}_${reason}`);
    assert.equal(data.stage, stage);
    assert.equal(data.reason, reason);
    assert.ok(!JSON.stringify(data).includes('fixture detail'));
    assert.deepEqual(h.sent.map(e => e.params.type), ['mouseMoved']);
    assert.deepEqual(h.events.slice(-2), ['detach', 'end']);
  }
});

test('a failed page preparation is not misreported as an overlay; an uncertain fill is never replayed', async () => {
  for (const action of ['click', 'fill']) {
    const h = driver({ act: () => { throw new Error('Cannot access fixture text'); } });
    const { data } = await h.act(action);
    assert.equal(data.code, action === 'click' ? 'input_prepare_not_allowed' : 'unverified');
    assert.deepEqual(h.events, ['start', 'act', 'end']);
    assert.ok(!JSON.stringify(data).includes('fixture text'));
  }
});

test('hidden document or inactive tab uses one native move, without exposing internal flags', async () => {
  for (const action of ['click', 'hover']) {
    for (const hidden of [true, false]) {
      const h = driver({ act: r => ({ ...r, _hidden: hidden }), getTab: async () => ({ active: hidden }) });
      h.ctx.chrome.tabs.update = () => h.events.push('activate');
      h.ctx.chrome.windows = { update: () => h.events.push('activate') };
      const { data } = await h.act(action);
      assert.equal(data.status, 'success');
      assert.equal(h.events.includes('activate'), false);
      assert.ok(!('_hidden' in data || '_native' in data));
      assert.ok(h.sent.every(e => e.tabId === 1 && e.method === 'Input.dispatchMouseEvent'));
      assert.deepEqual(h.sent.map(e => e.params.type), action === 'click'
        ? ['mouseMoved', 'mousePressed', 'mouseReleased'] : ['mouseMoved']);
      assert.equal(h.timers.filter(ms => ms === 8000).length, 1);
      if (action === 'click') assert.ok(h.events.indexOf('revalidate') > h.events.indexOf('mouseMoved'));
    }
  }
});

test('a hidden page keeps keyboard, fill and scroll independent of the mouse guard', async () => {
  const h = driver({ act: r => ({ ...r, _hidden: true }), getTab: async () => ({ active: false }) });
  for (const [action, value] of [['press', 'Tab'], ['fill', 'sample'], ['scroll', '25']]) {
    const { data } = await h.act(action, value);
    assert.equal(data.status, 'success');
    assert.ok(!('_hidden' in data));
  }
  assert.deepEqual(h.sent.map(e => e.params.type), ['rawKeyDown', 'keyUp']);
});

test('a tab switch during preview or revalidation does not retarget or replay input', async () => {
  for (const [action, switchAt] of [['click', 2], ['click', 3], ['hover', 2]]) {
    let n = 0;
    const h = driver({ getTab: async () => ({ active: ++n < switchAt }) });
    const { data } = await h.act(action);
    assert.equal(data.status, 'success');
    assert.ok(h.sent.every(e => e.tabId === 1));
    assert.deepEqual(h.sent.map(e => e.params.type), action === 'click'
      ? ['mouseMoved', 'mousePressed', 'mouseReleased'] : ['mouseMoved']);
    assert.equal(h.timers.includes(8000), switchAt === 2);
  }
  const minimized = driver({ revalidate: r => ({ ...r, _hidden: true }) });
  assert.equal((await minimized.act('hover')).data.status, 'success');
  assert.ok(minimized.timers.includes(8000));
  const missing = driver({ getTab: async () => { throw new Error('Tab closed'); } });
  assert.equal((await missing.act()).data.code, 'input_visibility_document_unavailable');
  assert.equal(missing.sent.length, 0);
});

test('background move timeout stops click or marks hover unverified, even if an ack arrives late', async () => {
  for (const action of ['click', 'hover']) {
    let acknowledge;
    const h = driver({
      getTab: async () => ({ active: false }),
      send: () => new Promise(resolve => { acknowledge = resolve; }),
      timeout: ms => ms === 8000 ? 5 : ms
    });
    const { data } = await h.act(action);
    assert.equal(data.code, action === 'click' ? 'input_move_timeout' : 'unverified');
    assert.equal(data.reason, 'timeout');
    assert.equal(data.requires_observe, true);
    acknowledge();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(h.sent.map(e => e.params.type), ['mouseMoved']);
    assert.deepEqual(h.events.slice(-2), ['detach', 'end']);
  }
});

test('background move can outlast the foreground budget, never a tighter batch deadline', async () => {
  for (const batchDeadline of [undefined, 8000]) {
    let now = 0;
    const h = driver({
      act: result => { now += 1600; return { ...result, _hidden: true }; },
      attach: () => { now += 1600; },
      send: type => { if (type === 'mouseMoved') now += 5050; }
    });
    h.ctx.Date = { now: () => now };
    const { data } = await h.ctx.handleSemantic({ tabId: 1, method: 'act', action: 'click', wait_ms: 0 }, {}, batchDeadline);
    if (batchDeadline === undefined) {
      assert.equal(data.status, 'success');
      assert.deepEqual(h.sent.map(e => e.params.type), ['mouseMoved', 'mousePressed', 'mouseReleased']);
    } else {
      assert.ok(h.timers.includes(4800));
      assert.equal(data.code, 'input_revalidate_timeout');
      assert.deepEqual(h.sent.map(e => e.params.type), ['mouseMoved']);
    }
  }
});

test('lost background mouse-down acknowledgement still releases exactly once on the short budget', async () => {
  const h = driver({
    getTab: async () => ({ active: false }),
    send: type => { if (type === 'mousePressed') return new Promise(() => {}); },
    timeout: ms => ms === 1500 ? 5 : ms
  });
  const { data } = await h.act();
  assert.equal(data.code, 'unverified');
  assert.equal(data.reason, 'timeout');
  assert.deepEqual(h.sent.map(e => e.params.type), ['mouseMoved', 'mousePressed', 'mouseReleased']);
  assert.deepEqual(h.events.slice(-2), ['detach', 'end']);
});

test('background click still stops after a menu opens, a target expires or the user takes over', async () => {
  for (const code of ['blocked', 'stale', 'paused']) {
    const h = driver({
      getTab: async () => ({ active: false }),
      send: (_, pause) => { if (code === 'paused') pause(); },
      revalidate: r => code === 'paused' ? r : { status: 'error', code, requires_observe: true }
    });
    const response = await h.act();
    if (code === 'paused') assert.match(response.error, /paused/);
    else assert.equal(response.data.code, code);
    assert.deepEqual(h.sent.map(e => e.params.type), ['mouseMoved']);
    assert.deepEqual(h.events.slice(-2), ['detach', 'end']);
  }
});

test('a pending background move locks only its own tab, through recheck and release', async () => {
  const { promise: gate, resolve: release } = Promise.withResolvers();
  const { promise: started, resolve: arrived } = Promise.withResolvers();
  const h = driver({
    getTab: async () => ({ active: false }),
    send: async (type, _, tabId) => {
      if (type === 'mouseMoved' && tabId === 1) { arrived(true); await gate; }
    }
  });
  const first = h.act();
  assert.equal(await Promise.race([started, first]), true, 'first move was not sent');
  const queued = h.act('hover');
  try {
    const other = await h.act('hover', '', 0, 2);
    assert.equal(other.data.status, 'success');
    assert.deepEqual(h.requests.filter(item => item.req.method === 'act').map(item => item.target.tabId), [1, 2]);
  } finally { release(); }
  for (const result of await Promise.all([first, queued])) assert.equal(result.data.status, 'success');
  assert.deepEqual(h.sent.map(e => [e.tabId, e.params.type]), [[1, 'mouseMoved'], [2, 'mouseMoved'],
    [1, 'mousePressed'], [1, 'mouseReleased'], [1, 'mouseMoved']]);
});
