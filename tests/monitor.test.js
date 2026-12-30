import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';

const source = readFileSync(new URL('../src/cdp_bridge/simphtml.py', import.meta.url), 'utf8');
const [, monitor] = source.match(/temp_monitor_js = r'''([\s\S]*?)'''/);
const start = new Script('(function () { ' + monitor.replace('__MONITOR_KEY__', '"monitor"') + ' })()');

// The page serializer visits every element and text node it copies.
function fixture() {
  const input = {nodeType: 1, tagName: 'INPUT', type: 'text', value: 'a'};
  const text = {nodeType: 3, data: 'initial message'};
  const host = {nodeType: 1, tagName: 'DIV', shadowRoot: {}, closest: () => null};
  const frame = {nodeType: 1, tagName: 'IFRAME', contentDocument: {}};
  const page = {
    window: {}, document: {}, location: {}, roots: new Set(), pending: [], snapshots: 0, disconnected: 0,
    MutationObserver: class {
      constructor(fn) { page.deliver = fn; }
      observe(root) { page.roots.add(root); }
      takeRecords() { return page.pending.splice(0); }
      disconnect() { page.disconnected++; }
    },
    setTimeout(fn) { page.expire = fn; return 1; },
    clearTimeout() { page.expire = null; },
    optHTML(_, visit) {
      page.snapshots++;
      if (visit) [host, text, input, frame].forEach(visit);
      return input.value;
    },
  };
  assert.equal(start.runInNewContext(page), 'a');
  const stop = (mode = 'diff') => structuredClone(page.window.monitor(mode));
  return {page, host, text, frame, input, stop};
}

test('idle and bridge HUD mutations skip the second snapshot', () => {
  const {page, host, frame, stop} = fixture();
  assert(page.roots.has(page.document) && page.roots.has(host.shadowRoot) && page.roots.has(frame.contentDocument));
  const hud = {nodeType: 1, closest: selector => selector.includes('#cdp-bridge-hud-root')};
  page.deliver([{type: 'childList', target: host, addedNodes: [hud], removedNodes: []}]);
  assert.deepEqual(stop(), {changed: false, after: null, transients: []});
  assert.equal(page.snapshots, 1);
  assert.equal(page.expire, null);
  assert.equal(page.disconnected, 1);
});

test('tab markers, title replacements and detached title text never dirty the body snapshot', () => {
  const {page, stop} = fixture();
  const head = {nodeType: 1, tagName: 'HEAD', closest: () => null};
  const title = {nodeType: 1, tagName: 'TITLE', closest: () => null};
  const previous = {nodeType: 3, data: 'fixture title'};
  const text = {nodeType: 3, parentElement: title, data: '[AI 操作中] fixture title'};
  page.deliver([
    {type: 'childList', target: head, addedNodes: [title], removedNodes: []},
    {type: 'childList', target: title, addedNodes: [text], removedNodes: [previous]},
    {type: 'characterData', target: text, oldValue: '[AI 暂停] fixture title'},
  ]);
  page.pending.push({type: 'childList', target: head, addedNodes: [], removedNodes: [title]});
  assert.deepEqual(stop(), {changed: false, after: null, transients: []});
  assert.equal(page.snapshots, 1);
});

test('title metadata suppression does not suppress body or SVG text changes', () => {
  const {page, host, stop} = fixture();
  const title = {nodeType: 1, tagName: 'TITLE', closest: () => null};
  const svgTitle = {nodeType: 1, tagName: 'title', closest: () => null};
  const text = {nodeType: 3, data: 'visible notice'};
  const hint = {nodeType: 3, parentElement: svgTitle, data: 'accessible hint'};
  page.deliver([
    {type: 'childList', target: title, addedNodes: [text], removedNodes: []},
    {type: 'childList', target: host, addedNodes: [text], removedNodes: []},
    {type: 'characterData', target: hint, oldValue: ''},
  ]);
  assert.deepEqual(stop(), {changed: true, after: 'a', transients: ['visible notice', 'accessible hint']});
});

test('a silent form property write still requests an updated snapshot', () => {
  const {input, stop} = fixture();
  input.value = 'b';
  assert.deepEqual(stop(), {changed: true, after: 'b', transients: []});
});

test('same-turn removal and rapid rewrites are transient, persistent text is not', () => {
  const {page, text, host, stop} = fixture();
  text.data = 'persistent notice';
  page.deliver([{type: 'characterData', target: text, oldValue: 'message before reset'}]);
  const brief = {nodeType: 3, data: 'temporary notice'};
  page.pending.push({type: 'childList', target: host, addedNodes: [brief], removedNodes: [brief]});
  assert.deepEqual(stop().transients, ['message before reset', 'temporary notice']);
});

test('cancellation and expiry disconnect and remove the monitor without another scan', () => {
  for (const expire of [false, true]) {
    const {page, stop} = fixture();
    if (expire) page.expire();
    else stop('discard');
    assert.equal(page.window.monitor, undefined);
    assert.equal(page.disconnected, 1);
    assert.equal(page.snapshots, 1);
  }
});
