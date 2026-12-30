'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const extension = join(__dirname, '../src/cdp_bridge/tmwd_cdp_bridge');
const content = readFileSync(join(extension, 'content.js'), 'utf8');
const dialogs = readFileSync(join(extension, 'disable_dialogs.js'), 'utf8');

class Element {
  style = {};
  listeners = [];
  parts = new Map();
  children = [];
  _classes = new Set();
  classList = {
    add: (...names) => names.forEach(n => this._classes.add(n)),
    remove: (...names) => names.forEach(n => this._classes.delete(n)),
    toggle: (name, force = !this._classes.has(name)) => {
      if (force) this._classes.add(name);
      else this._classes.delete(name);
      return force;
    },
    contains: name => this._classes.has(name),
  };
  getBoundingClientRect() {
    const top = this._classes.has('is-bottom') ? 732 : 14;
    return { top, bottom: top + 54, left: 300, right: 500 };
  }
  get isConnected() { return Boolean(this.parent); }
  setAttribute(name, value) { this[name] = value; }
  getAttribute(name) { return this[name] ?? null; }
  addEventListener(type, callback) { this.listeners.push({ type, callback }); }
  emit(type, props = {}) {
    const event = { type, target: this, button: 0, isPrimary: true, pointerId: 1,
      preventDefault() {}, stopPropagation() {}, ...props };
    for (const item of this.listeners) if (item.type === type) item.callback(event);
  }
  attachShadow() {
    const root = new Element();
    this.shadowRoot = root;
    return root;
  }
  appendChild(child) { this.children.push(child); child.parent = this; }
  prepend(child) { this.children.unshift(child); child.parent = this; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(el => el !== this); this.parent = null; }
  findByClass(cls) {
    for (const ch of this.children) {
      if (ch.className === cls) return ch;
      const found = ch.findByClass?.(cls);
      if (found) return found;
    }
    return null;
  }
  querySelector(selector) {
    if (!this.innerHTML?.includes(`class="${selector.slice(1)}"`)) return null;
    if (!this.parts.has(selector)) this.parts.set(selector, new Element());
    return this.parts.get(selector);
  }
}

function pageHandler() {}

const tick = () => new Promise(resolve => setImmediate(resolve));
const pauseReply = paused => ({ ok: true, data: { paused } });

function page(source = content, respond = msg => pauseReply(msg.paused ?? false), options = {}) {
  const root = new Element();
  root.parent = true;
  const policy = new Element();
  root.appendChild(policy);
  const document = Object.assign(new Element(), {
    title: 'Fixture', head: new Element(), body: root, documentElement: root,
    createElement: () => new Element(),
    getElementById: id => root.children.find(el => el.id === id),
    querySelectorAll: selector => selector.startsWith('meta') ? [policy] :
      root.children.filter(el => el.className === selector.slice(1)),
  });
  if (options.noRoot) document.documentElement = document.body = null;
  let clock = 0;
  const writes = [], logs = [], runtimeSent = [];
  const observed = new Map();
  const timers = new Map();
  let nextTimerId = 1;
  let init, changed, onMessage;
  const storage = {
    local: { get(_, cb) { init = cb; }, set(values) { writes.push({ ...values }); } },
    onChanged: { addListener(cb) { changed = cb; } },
  };
  const runtime = {
    onMessage: { addListener(cb) { onMessage = cb; } },
    sendMessage(msg) { runtimeSent.push({ ...msg }); return respond(msg); },
  };
  const window = new Element();
  const motion = new Element();
  motion.matches = Boolean(options.reduceMotion);
  window.matchMedia = query => {
    assert.equal(query, '(prefers-reduced-motion: reduce)');
    return motion;
  };
  window.innerHeight = 800;
  window.onerror = window.onunhandledrejection = pageHandler;
  window.self = window;
  window.top = options.subframe ? {} : window;
  const context = {
    performance: { now: () => clock },
    window, document, chrome: { storage, runtime }, location: { href: 'https://fixture.invalid/example' },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe(node, options) { observed.set(node, { callback: this.callback, options }); }
      disconnect() { observed.clear(); }
    },
    console: { log: (...args) => logs.push(args) },
    requestAnimationFrame(cb) { cb(); },
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.set(id, { fn, ms, at: clock + ms });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
  };
  vm.runInNewContext(source, context);
  function advance(ms) {
    const until = clock + ms;
    while (timers.size) {
      const [id, entry] = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (entry.at > until) break;
      timers.delete(id);
      clock = entry.at;
      entry.fn();
    }
    clock = until;
  }
  return {
    window, document, motion, root, policy, logs, writes, runtimeSent, timers, changed, context,
    observed, notify: node => observed.get(node)?.callback(),
    advance,
    init: values => init(values),
    sendHud(msg) {
      let ack;
      onMessage?.({ type: 'cdp_bridge_hud', ...msg }, {}, response => { ack = response; });
      return ack;
    },
    hud: () => document.getElementById('cdp-bridge-hud-root'),
    part: name => document.getElementById('cdp-bridge-hud-root')?.shadowRoot.findByClass('hud-' + name),
    disabled: (value, area = 'local') => changed({ hudDisabled: { newValue: value } }, area),
    flushTimers: () => advance(10000),
  };
}

test('content leaves page policy metadata intact and creates zero idle HUD nodes', () => {
  const p = page();
  p.init({});
  assert.ok(p.root.children.includes(p.policy));
  assert.equal(p.hud(), undefined);
  assert.equal(p.document.listeners.length, 0);
});

test('hud lazily mounts on activity start, renders edge frame & pill, and fades out after end', () => {
  const p = page();
  p.init({});
  p.sendHud({ type: 'cdp_bridge_hud', phase: 'start', label: 'AI 正在点击元素…' });
  const hud = p.hud();
  assert.ok(hud);
  assert.equal(hud['aria-hidden'], undefined);
  assert.match(hud.style.cssText, /pointer-events:none/);
  for (const name of ['frame', 'spotlight', 'dot']) assert.equal(p.part(name)['aria-hidden'], 'true');
  assert.equal(p.part('label').role, 'status');
  assert.equal(p.part('label')['aria-live'], 'polite');
  assert.equal(p.part('btn').type, 'button');
  assert.match(hud.shadowRoot.children[0].textContent, /min-height: 44px/);
  const shadow = hud.shadowRoot;
  const frame = shadow.findByClass('hud-frame');
  const pill = shadow.findByClass('hud-pill');
  const label = shadow.findByClass('hud-label');
  assert.ok(frame.classList.contains('is-visible'));
  assert.ok(pill.classList.contains('is-visible'));
  assert.equal(label.textContent, 'AI 正在点击元素…');

  p.sendHud({ type: 'cdp_bridge_hud', phase: 'end', bounds: { x: 10, y: 20, width: 100, height: 36 } });
  const spotlight = shadow.findByClass('hud-spotlight');
  assert.ok(spotlight.classList.contains('is-visible'));
  assert.equal(spotlight.style.left, '6px');
  assert.equal(spotlight.style.top, '16px');
  assert.equal(spotlight.style.width, '108px');
  assert.equal(spotlight.style.height, '44px');

  p.flushTimers();
  assert.ok(!frame.classList.contains('is-visible'));
  assert.ok(!pill.classList.contains('is-visible'));
  assert.ok(!spotlight.classList.contains('is-visible'));
});

test('four soft edge waves swell inward only when working and motion is allowed', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  const css = p.hud().shadowRoot.children[0].textContent;
  const frame = css.split('.hud-frame {')[1].split('}')[0];
  assert.match(frame, /pointer-events: none;/);
  assert.match(frame, /overflow: clip;/);
  assert.match(frame, /border-radius: 0;/);
  assert.match(frame, /outline: 1px solid rgb\(var\(--hud-edge\)/);
  assert.doesNotMatch(frame, /animation|box-shadow|filter/);
  assert.deepEqual(p.part('frame').children.map(node => node.className),
    ['hud-wave top', 'hud-wave right', 'hud-wave bottom', 'hud-wave left']);
  const waves = css.split('@media (prefers-reduced-motion: no-preference) {')[1].split('\n    }')[0];
  for (const part of ['::before', '::after']) assert.ok(waves.includes('.hud-frame.is-working .hud-wave' + part));
  assert.match(waves, /height: clamp\([^;]+vmin, \d+px\)/);
  for (const [side, angle] of [['right', 90], ['bottom', 180], ['left', -90]]) {
    const strip = waves.split(`.hud-wave.${side} {`)[1].split('}')[0];
    assert.ok(strip.includes(`rotate(${angle}deg)`));
  }
  assert.match(waves, /radial-gradient\(ellipse [^;]+var\(--crest\)/);
  assert.match(waves, /animation: cdpSwell [^;]+var\(--phase\) infinite/);
  assert.equal(waves.match(/--phase: -[\d.]+s;/g)?.length, 4);
  assert.match(waves, /animation-delay: calc\(var\(--phase\) - [\d.]+s\)/);
  const motion = waves.split('@keyframes cdpSwell')[1];
  assert.match(motion, /from \{[^}]*scaleY\(0\./);
  assert.match(motion, /to \{[^}]*opacity: 0;[^}]*scaleY\(1\./);
  assert.doesNotMatch(waves, /border:|box-shadow:|filter:|scale\(/);
  assert.doesNotMatch(motion, /inset:|background:|mask-image:/);
  assert.match(css, /prefers-reduced-motion: reduce[^}]*transition: none/);
});

test('HUD movement stays on the active glyph and focus brackets, not hit targets', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  const css = p.hud().shadowRoot.children[0].textContent;
  const rule = selector => css.split(`${selector} {`)[1]?.split('}')[0] || '';
  const active = '.hud-pill.is-working .hud-dot';
  for (const part of ['::before', '::after']) assert.match(rule(active + part), /animation: cdpBeat/);
  assert.match(rule('.hud-btn'), /pointer-events: none;/);
  assert.match(rule('.hud-pill.is-visible .hud-btn'), /pointer-events: auto;/);
  assert.match(rule('.hud-pill'), /transition: opacity/);
  assert.match(rule('.hud-pill.is-visible'), /transition-delay: 0s/);
  assert.doesNotMatch(rule('.hud-pill'), /transition:[^;]*(?:all|transform|top|bottom)/);
  assert.doesNotMatch(rule('.hud-spotlight'), /transform|animation/);
  assert.match(rule('.hud-spotlight.is-visible::after'), /animation: var\(--lock\)/);
  assert.match(rule('.hud-spotlight.is-alt'), /--lock: cdpRelock/);
  assert.match(css, /prefers-reduced-motion: reduce[^}]*::before[^}]*::after[^}]*animation: none/);
  const working = () => ['frame', 'pill'].map(name => p.part(name).classList.contains('is-working'));
  p.sendHud({ phase: 'end' });
  p.advance(699);
  assert.deepEqual(working(), [true, true]);
  p.advance(1);
  assert.deepEqual(working(), [false, false]);
  p.sendHud({ phase: 'start' });
  p.sendHud({ paused: true });
  assert.deepEqual(working(), [false, false]);
});

test('working waves, focus brackets and pulse use light blue without changing result colors', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  const frame = p.part('frame');
  const css = p.hud().shadowRoot.children[0].textContent;
  assert.ok(css.includes('.hud-spotlight, .hud-frame.is-working { --hud-edge: 59 130 246; }'));
  assert.ok(css.includes('.hud-pill.is-working { --hud-tint: 147 197 253; }'));
  const crest = css.split('--crest:')[1].split(';')[0];
  for (const color of ['96 165 250', '147 197 253', '59 130 246']) assert.ok(crest.includes(color));
  assert.match(css, /[.]hud-spotlight [{][^}]*color: rgb[(]var[(]--hud-edge[)][)]/);
  assert.match(css, /[.]hud-frame [{][^}]*--hud-edge: 16 185 129;/);
  assert.match(css, /[.]hud-frame[.]is-paused, [.]hud-frame\[data-outcome="unverified"\] [{] --hud-edge: 245 158 11;/);
  assert.match(css, /[.]hud-frame\[data-outcome="error"\] [{] --hud-edge: 244 63 94;/);
  assert.equal(frame.getAttribute('data-outcome'), '');
  p.sendHud({ phase: 'end', outcome: 'success' });
  p.advance(700);
  assert.equal(frame.getAttribute('data-outcome'), 'success');
  assert.ok(!p.part('pill').classList.contains('is-working'));
  for (const outcome of ['unverified', 'error']) {
    p.sendHud({ phase: 'end', outcome });
    assert.equal(frame.getAttribute('data-outcome'), outcome);
    assert.ok(!frame.classList.contains('is-working'));
    assert.ok(frame.classList.contains('is-visible'));
  }
  p.sendHud({ paused: true });
  assert.ok(frame.classList.contains('is-paused'));
  assert.equal(frame.getAttribute('data-outcome'), '');
});

test('rapid messages keep a fixed pill and button width and a single-line label', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start', label: '读取' });
  const css = p.hud().shadowRoot.children[0].textContent;
  const rule = name => css.split(`.hud-${name} {`)[1].split('}')[0];
  assert.match(rule('pill'), /width: 420px;/);
  assert.match(rule('pill'), /max-width: calc\(100vw - 16px\)/);
  assert.match(rule('label'), /min-width: 0;[\s\S]*white-space: nowrap;[\s\S]*text-overflow: ellipsis;/);
  assert.match(rule('btn'), /flex: 0 0 80px/);
  assert.match(rule('btn'), /min-height: 44px;/);
  assert.match(rule('btn'), /border-radius: 8px;/);
  const pill = p.part('pill');
  const label = '结果未确认，请检查页面';
  p.sendHud({ phase: 'end', outcome: 'unverified', label });
  assert.equal(p.part('pill'), pill);
  assert.equal(p.part('label').textContent, label);
});

test('per-tab markers track actual active counts, pause priority and the HUD preference', () => {
  const p = page(), other = page();
  p.init({});
  other.init({});
  assert.equal(p.observed.size, 0);
  p.sendHud({ phase: 'start', activeCount: 1 });
  p.sendHud({ phase: 'start', activeCount: 2 });
  p.sendHud({ phase: 'end', activeCount: 1 });
  assert.equal(p.document.title, '[AI 操作中] Fixture');
  assert.equal(p.context.__cdpBridgePageTitle(), 'Fixture');
  assert.equal(other.document.title, 'Fixture');
  assert.equal(p.observed.get(p.root).options.subtree, undefined);
  p.advance(150);
  assert.equal(p.document.title, '[⠋ AI 操作中] Fixture');
  p.sendHud({ paused: true });
  p.advance(900);
  assert.equal(p.document.title, '[AI 暂停] Fixture');
  assert.equal(p.timers.size, 0);
  p.sendHud({ phase: 'end', activeCount: 0 });
  assert.equal(p.document.title, '[AI 暂停] Fixture');
  p.disabled(true);
  assert.equal(p.document.title, 'Fixture');
  assert.equal(p.observed.size, 0);
  assert.ok(p.part('pill').classList.contains('is-paused'));
  p.disabled(false);
  assert.equal(p.document.title, '[AI 暂停] Fixture');
  p.sendHud({ paused: false });
  assert.equal(p.document.title, 'Fixture');
  assert.equal(p.observed.size, 0);
});

test('only the busy tab rotates, preserving the latest real title through every frame', () => {
  const p = page(), other = page();
  p.init({});
  other.init({});
  p.sendHud({ phase: 'start' });
  p.advance(149);
  assert.equal(p.document.title, '[AI 操作中] Fixture');
  p.advance(1);
  for (const frame of '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⠋') {
    assert.equal(p.document.title, `[${frame} AI 操作中] Fixture`);
    assert.equal(p.context.__cdpBridgePageTitle(), 'Fixture');
    assert.equal(p.timers.size, 1);
    p.advance(150);
  }
  assert.equal(other.document.title, 'Fixture');
  assert.equal(other.timers.size, 0);
  p.document.title = '[AI 暂停] Site';
  p.notify(p.document.head);
  p.advance(150);
  assert.equal(p.context.__cdpBridgePageTitle(), '[AI 暂停] Site');
  p.disabled(true);
  p.advance(900);
  assert.equal(p.document.title, '[AI 暂停] Site');
  assert.equal(p.timers.size, 0);
  assert.equal(p.observed.size, 0);
});

test('ending the last operation stops rotation immediately, including failed and uncertain results', () => {
  for (const outcome of ['success', 'error', 'unverified']) {
    const p = page();
    p.init({});
    p.sendHud({ phase: 'start', activeCount: 1 });
    p.advance(300);
    assert.equal(p.document.title, '[⠙ AI 操作中] Fixture');
    p.sendHud({ phase: 'end', activeCount: 0, outcome });
    assert.equal(p.document.title, '[AI 操作中] Fixture');
    p.advance(1000);
    assert.equal(p.document.title, '[AI 操作中] Fixture');
    assert.equal(p.part('pill')['data-outcome'], outcome);
    p.flushTimers();
    assert.equal(p.document.title, 'Fixture');
    assert.equal(p.timers.size, 0);
    assert.equal(p.observed.size, 0);
  }
});

test('a stacked run of marker layers is healed on the next write; a single site marker prefix survives', () => {
  const p = page();
  p.init({});
  p.document.title = '[⠇ AI 操作中] [AI 操作中] [⠙ AI 操作中] [AI 暂停] Fixture';
  p.sendHud({ phase: 'start', activeCount: 1 });
  assert.equal(p.document.title, '[AI 操作中] Fixture');
  p.advance(150);
  assert.equal(p.document.title, '[⠋ AI 操作中] Fixture');
  assert.equal(p.context.__cdpBridgePageTitle(), 'Fixture');
  const q = page();
  q.init({});
  q.document.title = '[AI 暂停] Site';
  q.sendHud({ phase: 'start', activeCount: 1 });
  assert.equal(q.document.title, '[AI 操作中] [AI 暂停] Site');
});

test('reduced motion is honored on first paint and when changed during an operation', () => {
  const p = page(content, undefined, { reduceMotion: true });
  p.init({});
  p.sendHud({ phase: 'start' });
  p.advance(900);
  assert.equal(p.document.title, '[AI 操作中] Fixture');
  assert.equal(p.timers.size, 0);
  p.motion.matches = false;
  p.motion.emit('change');
  p.advance(150);
  assert.equal(p.document.title, '[⠋ AI 操作中] Fixture');
  p.motion.matches = true;
  p.motion.emit('change');
  p.advance(900);
  assert.equal(p.document.title, '[AI 操作中] Fixture');
  assert.equal(p.timers.size, 0);
});

test('a burst of operations writes the marker just once until the final HUD result fades', () => {
  const p = page();
  p.init({});
  const titles = [];
  let title = p.document.title;
  Object.defineProperty(p.document, 'title', {
    get: () => title,
    set(value) { title = value; titles.push(value); },
  });
  for (const outcome of ['success', 'error', 'unverified', 'success']) {
    p.sendHud({ phase: 'start', activeCount: 1 });
    p.sendHud({ phase: 'end', activeCount: 0, outcome });
    assert.equal(p.context.__cdpBridgePageTitle(), 'Fixture');
    if (p.part('pill')['data-outcome'] === '') p.advance(700);
    assert.deepEqual([...p.timers.values()].map(timer => timer.ms), [p.part('pill')['data-outcome'] === 'success' ? 2200 : 5000]);
  }
  assert.deepEqual(titles, ['[AI 操作中] Fixture']);
  p.flushTimers();
  assert.deepEqual(titles, ['[AI 操作中] Fixture', 'Fixture']);
  assert.ok(!p.part('pill').classList.contains('is-visible'));
});

test('24 quick operations keep one continuous label and one preview, then show the final result', () => {
  const p = page();
  p.init({});
  const labels = [], outcomes = [], previews = [];
  function sample() {
    const push = (list, value) => { if (list.at(-1) !== value) list.push(value); };
    push(labels, p.part('label').textContent);
    push(outcomes, p.part('pill')['data-outcome']);
    push(previews, p.part('spotlight').classList.contains('is-visible'));
  }
  const bounds = { x: 5, y: 100, width: 120, height: 40 };
  for (let i = 0; i < 24; i++) {
    if (i) p.advance(60);
    p.sendHud({ phase: 'start', label: `操作 ${i}` });
    sample();
    p.sendHud({ phase: 'spotlight', bounds });
    sample();
    p.advance(20);
    p.sendHud({ phase: 'end', outcome: 'success', label: `完成 ${i}`, bounds });
    sample();
  }
  p.advance(549);
  sample();
  p.advance(1);
  sample();
  assert.deepEqual(labels, ['操作 0', 'AI 正在连续操作…', '完成 23']);
  assert.deepEqual(outcomes, ['', 'success']);
  assert.deepEqual(previews, [false, true]);
  p.advance(2199);
  assert.equal(p.part('label').textContent, '完成 23');
  assert.ok(p.part('pill').classList.contains('is-visible'));
  p.advance(1);
  assert.ok(!p.part('pill').classList.contains('is-visible'));
});

test('a trailing read keeps the last action result; takeover discards the pending display', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start', label: '点击' });
  p.sendHud({ phase: 'end', outcome: 'success', label: '已发送点击' });
  p.advance(100);
  p.sendHud({ phase: 'start' });
  p.sendHud({ phase: 'end' });
  p.advance(599);
  assert.equal(p.part('label').textContent, '点击');
  p.advance(1);
  assert.equal(p.part('label').textContent, '已发送点击');
  p.sendHud({ phase: 'start' });
  p.sendHud({ phase: 'end', outcome: 'success', label: '其他结果' });
  p.advance(699);
  assert.equal(p.part('label').textContent, '已发送点击');
  p.sendHud({ paused: true });
  assert.match(p.part('label').textContent, /已暂停/);
  p.flushTimers();
  assert.ok(p.part('pill').classList.contains('is-paused'));
  p.sendHud({ paused: false });
  assert.ok(!p.part('pill').classList.contains('is-visible'));
});

test('alerts break through a queued success and survive subsequent fast reads', () => {
  for (const outcome of ['error', 'unverified']) {
    const p = page();
    p.init({});
    p.sendHud({ phase: 'start' });
    p.sendHud({ phase: 'end', outcome: 'success' });
    p.sendHud({ phase: 'start' });
    p.sendHud({ phase: 'end', outcome, label: '检查页面' });
    for (let i = 0; i < 5; i++) {
      p.advance(100);
      p.sendHud({ phase: 'start' });
      assert.equal(p.part('label').textContent, '检查页面');
      p.sendHud({ phase: 'end' });
    }
    p.advance(4999);
    assert.equal(p.part('pill')['data-outcome'], outcome);
    assert.ok(p.part('pill').classList.contains('is-visible'));
    p.advance(1);
    assert.ok(!p.part('pill').classList.contains('is-visible'));
  }
});

test('disable and pause override a pending result fade, and resume does not revive it', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  p.sendHud({ phase: 'end', outcome: 'error' });
  p.disabled(true);
  assert.equal(p.document.title, 'Fixture');
  p.disabled(false);
  assert.equal(p.document.title, '[AI 操作中] Fixture');
  p.sendHud({ paused: true });
  p.flushTimers();
  assert.equal(p.document.title, '[AI 暂停] Fixture');
  p.sendHud({ paused: false });
  assert.equal(p.document.title, 'Fixture');
});

test('dynamic title and head changes survive monitoring, delayed repair and final restore', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  const head = p.document.head;
  p.document.title = 'Changed';
  assert.equal(p.context.__cdpBridgePageTitle(), 'Changed');
  p.notify(head);
  assert.equal(p.document.title, '[AI 操作中] Changed');
  p.notify(head);
  assert.equal(p.timers.size, 1); // Only the next animation frame.
  p.document.head = new Element();
  p.document.title = 'New head';
  p.notify(p.root);
  assert.equal(p.timers.size, 1);
  p.advance(150);
  assert.equal(p.document.title, '[⠋ AI 操作中] New head');
  assert.ok(!p.observed.has(head) && p.observed.has(p.document.head));
  p.document.title = 'Latest';
  p.notify(p.document.head);
  p.sendHud({ phase: 'end', outcome: 'success' });
  assert.equal(p.document.title, '[AI 操作中] Latest');
  assert.equal(p.context.__cdpBridgePageTitle(), 'Latest');
  p.flushTimers();
  assert.equal(p.document.title, 'Latest');
  assert.equal(p.observed.size, 0);
});

test('empty and marker-like site titles round-trip without stale history markers', () => {
  for (const title of ['', '[AI 操作中] Fixture', '[⠋ AI 操作中] Site']) {
    const p = page();
    p.document.title = title;
    p.init({});
    p.sendHud({ phase: 'start' });
    p.advance(150);
    assert.equal(p.context.__cdpBridgePageTitle(), title);
    p.window.emit('pagehide', { isTrusted: false });
    assert.equal(p.document.title, title ? `[⠋ AI 操作中] ${title}` : '[⠋ AI 操作中]');
    p.window.emit('pagehide', { isTrusted: true });
    p.advance(450);
    assert.equal(p.document.title, title);
    assert.equal(p.timers.size, 0);
    assert.equal(p.observed.size, 0);
  }
});

test('trusted pause waits for confirmation and keeps the HUD until trusted resume', async () => {
  const p = page();
  p.init({});
  p.sendHud({ type: 'cdp_bridge_hud', phase: 'start', label: 'AI 正在填写内容…' });
  const shadow = p.hud().shadowRoot;
  const btn = shadow.findByClass('hud-btn');
  const frame = shadow.findByClass('hud-frame');
  const label = shadow.findByClass('hud-label');
  assert.equal(btn.textContent, '暂停 AI');
  assert.equal(btn.getAttribute('title'), null);
  assert.match(btn.getAttribute('aria-description'), /只阻止后续操作.*不撤销.*右键.*另一侧/);

  btn.emit('click', { isTrusted: false });
  assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
  btn.emit('click', { isTrusted: true });
  btn.emit('click', { isTrusted: true });
  assert.deepEqual(p.runtimeSent.slice(1), [{ cmd: 'hud_pause_set', paused: true }]);
  assert.equal(btn['aria-disabled'], 'true');
  assert.ok(!frame.classList.contains('is-paused'));
  await tick();
  assert.ok(frame.classList.contains('is-paused'));
  assert.equal(label.textContent, '已暂停 AI · 已阻止后续操作');
  assert.equal(btn.textContent, '恢复 AI');
  assert.equal(btn.getAttribute('title'), null);
  assert.match(btn.getAttribute('aria-description'), /右键.*另一侧/);

  // Even after end timer flushes, paused HUD stays visible until resumed
  p.sendHud({ type: 'cdp_bridge_hud', phase: 'end' });
  p.flushTimers();
  assert.ok(frame.classList.contains('is-visible'));
  assert.ok(frame.classList.contains('is-paused'));

  btn.emit('click', { isTrusted: false });
  assert.equal(p.runtimeSent.length, 2);
  btn.emit('click', { isTrusted: true });
  await tick();
  assert.deepEqual({ ...p.runtimeSent.at(-1) }, { cmd: 'hud_pause_set', paused: false });
  assert.ok(!frame.classList.contains('is-paused'));
  assert.ok(!frame.classList.contains('is-visible'));
});

test('hudDisabled hides the UI without discarding operations in flight', () => {
  const p = page();
  p.init({ hudDisabled: true });
  p.sendHud({ type: 'cdp_bridge_hud', phase: 'start', label: 'AI 正在读取页面…' });
  assert.equal(p.hud(), undefined);

  p.disabled(false);
  assert.ok(p.part('frame').classList.contains('is-visible'));
  p.sendHud({ type: 'cdp_bridge_hud', phase: 'start', label: 'AI 正在读取页面…' });
  assert.ok(p.hud().shadowRoot.findByClass('hud-frame').classList.contains('is-visible'));

  p.disabled(true);
  assert.ok(!p.hud().shadowRoot.findByClass('hud-frame').classList.contains('is-visible'));
  p.sendHud({ phase: 'end' });
  p.disabled(false);
  p.flushTimers();
  assert.ok(p.part('frame').classList.contains('is-visible'));
  p.sendHud({ phase: 'end' });
  p.flushTimers();
  assert.ok(!p.part('frame').classList.contains('is-visible'));
});

test('pause restoration survives navigation, a late get, and read-only activity', async () => {
  let resolveRead;
  const p = page(content, () => new Promise(resolve => { resolveRead = resolve; }));
  p.init({ hudDisabled: true });
  p.sendHud({ paused: true });
  resolveRead(pauseReply(false));
  await tick();
  const frame = p.part('frame');
  assert.ok(frame.classList.contains('is-paused'));
  p.sendHud({ phase: 'start', label: 'AI 正在读取页面…', paused: false });
  p.sendHud({ phase: 'end', paused: false, outcome: 'success' });
  p.flushTimers();
  assert.equal(p.part('btn').textContent, '恢复 AI');
  assert.ok(frame.classList.contains('is-paused'));
  assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
  p.sendHud({ paused: false });
  assert.ok(!frame.classList.contains('is-visible'));
});

test('startup reads paused from the tab and bfcache restore discards obsolete counts', async () => {
  let paused = true;
  const p = page(content, () => pauseReply(paused));
  p.init({});
  await tick();
  assert.ok(p.part('pill').classList.contains('is-paused'));
  p.sendHud({ phase: 'start', activeCount: 3 });
  paused = false;
  p.window.emit('pageshow', { persisted: false, isTrusted: true });
  p.window.emit('pageshow', { persisted: true, isTrusted: false });
  assert.equal(p.runtimeSent.length, 1);
  p.window.emit('pageshow', { persisted: true, isTrusted: true });
  p.init({});
  await tick();
  assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }, { cmd: 'hud_pause_get' }]);
  assert.ok(!p.part('pill').classList.contains('is-visible'));
  p.sendHud({ phase: 'start' });
  p.sendHud({ phase: 'end' });
  p.flushTimers();
  assert.ok(!p.part('pill').classList.contains('is-visible'));
});

test('storage updates beat a slow initial snapshot and hidden alerts never flash', () => {
  const p = page();
  p.sendHud({ phase: 'start', label: '操作中' });
  p.disabled(false, 'sync');
  assert.equal(p.hud(), undefined);
  p.disabled(false);
  p.init({ hudDisabled: true });
  assert.equal(p.part('label').textContent, '操作中');
  p.sendHud({ phase: 'end', outcome: 'success', label: '已发送点击' });
  p.advance(700);
  assert.equal(p.part('label').textContent, '已发送点击');
  assert.equal(p.part('pill')['data-outcome'], 'success');
  p.sendHud({ phase: 'start', label: '下一项' });
  p.flushTimers();
  assert.equal(p.part('label').textContent, '下一项');
  assert.ok(p.part('pill').classList.contains('is-visible'));
});

test('a failed pause/resume never claims success; newer push wins over late reply', async () => {
  let finish;
  const p = page(content, msg => msg.cmd === 'hud_pause_get' ? pauseReply(false)
    : new Promise((resolve, reject) => { finish = { resolve, reject }; }));
  p.init({});
  p.sendHud({ phase: 'start' });
  const btn = p.part('btn');
  const click = () => btn.emit('click', { isTrusted: true });
  click();
  finish.reject(new Error('fixture'));
  await tick();
  assert.equal(btn.textContent, '暂停 AI');
  assert.match(p.part('label').textContent, /未确认/);
  assert.equal(p.part('pill')['data-outcome'], 'error');
  click();
  p.sendHud({ paused: true });
  finish.resolve(pauseReply(false));
  await tick();
  assert.equal(btn.textContent, '恢复 AI');
  assert.equal(p.part('pill')['data-outcome'], '');
  click();
  finish.resolve({ ok: true });
  await tick();
  assert.match(p.part('label').textContent, /未确认/);
  assert.ok(p.part('pill').classList.contains('is-paused'));
});

test('authoritative counts prevent a previous document end from dismissing a current operation', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start', activeCount: 2 });
  p.sendHud({ phase: 'end', activeCount: 1, outcome: 'success' });
  p.flushTimers();
  assert.ok(p.part('frame').classList.contains('is-visible'));
  assert.equal(p.part('pill')['data-outcome'], '');
  p.sendHud({ phase: 'end', activeCount: 0, outcome: 'unverified' });
  assert.equal(p.part('pill')['data-outcome'], 'unverified');
  assert.match(p.part('label').textContent, /未确认/);
  p.flushTimers();
  assert.ok(!p.part('frame').classList.contains('is-visible'));
});

test('success of an overlapping read cannot erase an action failure', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start', activeCount: 1 });
  p.sendHud({ phase: 'start', activeCount: 2 });
  p.sendHud({ phase: 'end', activeCount: 1, outcome: 'error' });
  p.flushTimers();
  assert.match(p.part('label').textContent, /失败.*其他操作进行中/);
  p.sendHud({ phase: 'end', activeCount: 0, outcome: 'success' });
  assert.equal(p.part('label').textContent, '操作失败');
  assert.equal(p.part('pill')['data-outcome'], 'error');
  p.flushTimers();
  assert.ok(!p.part('pill').classList.contains('is-visible'));
});

test('previews acknowledge before end, avoid targets synchronously and disappear on error or pause', () => {
  const p = page();
  p.init({});
  const bounds = { x: 370, y: 15, width: 80, height: 32 };
  p.sendHud({ phase: 'start' });
  const pill = p.part('pill');
  const visible = () => p.part('spotlight').classList.contains('is-visible');
  p.context.__cdpBridgeAvoidHud(bounds);
  assert.ok(pill.classList.contains('is-bottom'));
  assert.equal(visible(), false);
  assert.equal(p.sendHud({ phase: 'spotlight', bounds }).ok, true);
  assert.equal(visible(), true);
  p.sendHud({ phase: 'end', outcome: 'error', label: '操作未完成', bounds });
  assert.equal(pill['data-outcome'], 'error');
  assert.equal(p.part('label').textContent, '操作未完成');
  assert.equal(visible(), false);
  p.sendHud({ phase: 'start' });
  p.context.__cdpBridgeSpotlight({ ...bounds, height: NaN });
  assert.equal(visible(), false);
  p.context.__cdpBridgeSpotlight({ ...bounds, y: 740 });
  assert.ok(!pill.classList.contains('is-bottom'));
  assert.equal(visible(), true);
  p.sendHud({ paused: true });
  assert.equal(visible(), false);
  p.context.__cdpBridgeSpotlight(bounds);
  assert.equal(visible(), false);
  p.part('btn').emit('contextmenu', { isTrusted: true });
  assert.ok(pill.classList.contains('is-bottom'));
});

test('preview and receipt hold one lock; the next target locks without waiting for a fade', () => {
  const p = page();
  p.init({});
  const bounds = { x: 40, y: 100, width: 80, height: 32 };
  p.sendHud({ phase: 'start' });
  p.sendHud({ phase: 'spotlight', bounds });
  const spot = p.part('spotlight');
  const phase = () => spot.classList.contains('is-alt');
  const first = phase();
  p.advance(100);
  p.sendHud({ phase: 'end', outcome: 'success', bounds: { ...bounds, x: 40.1 } });
  assert.equal(phase(), first);
  p.advance(779);
  assert.ok(spot.classList.contains('is-visible'));
  p.sendHud({ phase: 'spotlight', bounds: { ...bounds, y: 150 } });
  assert.notEqual(phase(), first);
  assert.equal(spot.style.top, '146px');
  p.advance(780);
  assert.ok(!spot.classList.contains('is-visible'));
});

test('keyboard focus holds the pause entry open without blurring the page on pointer down', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  const btn = p.part('btn');
  let keptFocus = false;
  btn.emit('mousedown', { preventDefault() { keptFocus = true; } });
  assert.ok(keptFocus);
  p.hud().shadowRoot.activeElement = btn;
  p.sendHud({ phase: 'end' });
  p.flushTimers();
  assert.ok(p.part('pill').classList.contains('is-visible'));
  p.hud().shadowRoot.activeElement = null;
  btn.emit('blur');
  p.flushTimers();
  assert.ok(!p.part('pill').classList.contains('is-visible'));
});

function edit(p, el, type, props = {}) {
  p.window.emit(type, { isTrusted: true, composedPath: () => [el], ...props });
}

test('trusted edits are detected before observe without reading or persisting field contents', () => {
  const p = page();
  const editing = p.context.__cdpBridgeIsEditing;
  for (const target of [{ localName: 'input', type: 'password' }, { localName: 'textarea' },
    { localName: 'input', type: 'number' }, { isContentEditable: true }]) {
    Object.defineProperties(target, {
      value: { get() { assert.fail('read a field value'); } },
      textContent: { get() { assert.fail('read editor text'); } },
    });
    edit(p, target, 'input', { isTrusted: false });
    assert.equal(editing(target), false);
    edit(p, target, 'input');
    assert.equal(editing(target), true);
    p.advance(1499);
    assert.equal(editing(target), true);
    p.advance(1);
    assert.equal(editing(target), false);
  }
  assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
  assert.equal(p.writes.length, 0);
  assert.equal(p.hud(), undefined);
  assert.equal(p.logs.length, 0);
});

test('only editing keys and text editors engage the pre-observe guard', () => {
  const p = page();
  const editing = p.context.__cdpBridgeIsEditing;
  for (const el of [{ localName: 'input', type: 'checkbox' }, { localName: 'input', type: 'radio' },
    { localName: 'select' }, { localName: 'textarea', readOnly: true }, { localName: 'button' }]) {
    edit(p, el, 'input');
    assert.equal(editing(el), false);
  }
  const field = { localName: 'input', type: 'text' };
  for (const key of ['Tab', 'Escape', 'ArrowLeft', 'Enter']) edit(p, field, 'keydown', { key });
  edit(p, field, 'keydown', { key: 'a', ctrlKey: true });
  edit(p, field, 'keyup', { key: 'x' });
  assert.equal(editing(field), false);
  for (const key of ['x', 'Delete', 'Backspace']) {
    edit(p, field, 'keydown', { key });
    assert.equal(editing(field), true);
    p.advance(1500);
    assert.equal(editing(field), false);
  }
});

test('composition remains protected through a slow candidate and ends on commit or blur', () => {
  const p = page();
  const field = { localName: 'textarea' };
  const editing = p.context.__cdpBridgeIsEditing;
  edit(p, field, 'compositionstart');
  edit(p, field, 'input');
  p.advance(3000);
  assert.equal(editing(field), true);
  edit(p, field, 'compositionend');
  assert.equal(editing(field), true);
  p.advance(1500);
  assert.equal(editing(field), false);
  edit(p, field, 'compositionstart');
  p.advance(3000);
  edit(p, field, 'blur');
  assert.equal(editing(field), false);
});

test('native bridge edits route to the attribution callback, including cleanup on keyup', () => {
  const p = page();
  const target = { localName: 'input', type: 'email' };
  const seen = [];
  p.context.__cdpBridgeOwnEdit = (el, event) => {
    assert.equal(el, target);
    seen.push(event.type);
    return true;
  };
  for (const type of ['keydown', 'input', 'keyup']) edit(p, target, type, { key: 'x' });
  assert.deepEqual(seen, ['keydown', 'input', 'keyup']);
  assert.equal(p.context.__cdpBridgeIsEditing(target), false);
  delete p.context.__cdpBridgeOwnEdit;
  edit(p, target, 'input');
  assert.equal(p.context.__cdpBridgeIsEditing(target), true);
});

test('the HUD subscribes at document start and recovers a command already underway', async () => {
  const manifest = JSON.parse(readFileSync(join(extension, 'manifest.json'), 'utf8'));
  const hud = manifest.content_scripts.find(entry => entry.js.includes('content.js'));
  assert.equal(hud.run_at, 'document_start');
  const p = page(content, () => ({ ok: true, data: { paused: false, activeCount: 2 } }), { noRoot: true });
  p.init({});
  await tick();
  assert.equal(p.hud(), undefined);
  p.document.documentElement = p.root;
  p.document.emit('DOMContentLoaded');
  assert.ok(p.part('frame')?.classList.contains('is-working'));
  assert.match(p.document.title, /AI 操作中/);
  p.sendHud({ phase: 'end', activeCount: 1 });
  p.advance(800);
  assert.ok(p.part('pill').classList.contains('is-working'));
  p.sendHud({ phase: 'end', activeCount: 0 });
  p.flushTimers();
  assert.equal(p.document.title, 'Fixture');
  assert.ok(!p.part('frame').classList.contains('is-visible'));
});

test('a late startup count cannot revive an ended operation or override a disabled HUD', async () => {
  let resolve;
  const p = page(content, () => new Promise(done => { resolve = done; }));
  p.init({});
  p.sendHud({ phase: 'end', activeCount: 0, outcome: 'success' });
  p.flushTimers();
  const busy = { ok: true, data: { paused: false, activeCount: 1 } };
  resolve(busy);
  await tick();
  assert.ok(!p.part('frame').classList.contains('is-visible'));
  assert.equal(p.document.title, 'Fixture');
  const hidden = page(content, () => busy);
  hidden.init({ hudDisabled: true });
  await tick();
  assert.equal(hidden.hud(), undefined);
  hidden.disabled(false);
  assert.ok(hidden.part('frame').classList.contains('is-working'));
});

test('subframes stay inert; a missing root defers paused UI, not input tracking', async () => {
  const child = page(content, undefined, { subframe: true });
  assert.equal(child.window.listeners.length, 0);
  assert.deepEqual(child.runtimeSent, []);
  const p = page(content, () => pauseReply(true), { noRoot: true });
  p.init({});
  await tick();
  assert.equal(p.hud(), undefined);
  const field = { localName: 'textarea' };
  edit(p, field, 'keydown', { key: 'Enter' });
  assert.equal(p.context.__cdpBridgeIsEditing(field), true);
  p.document.documentElement = p.root;
  p.document.emit('DOMContentLoaded');
  assert.ok(p.part('pill').classList.contains('is-paused'));
});

test('alert is nonblocking and confirm never grants consent', () => {
  const { window } = page(dialogs);
  assert.equal(window.alert('notice'), undefined);
  assert.equal(window.confirm('question'), false);
});

test('prompt never submits its default', () => {
  const { window } = page(dialogs);
  assert.equal(window.prompt('question', 'example default'), null);
  assert.equal(window.prompt('question', ''), null);
});

test('dialog messages are not logged or copied into the document', () => {
  const p = page(dialogs);
  for (const name of ['alert', 'confirm', 'prompt']) p.window[name]('sample body', 'sample default');
  assert.equal(p.logs.length, 0);
  assert.equal(p.window.__cdp_bridge_console_logs?.length ?? 0, 0);
  const stack = p.document.getElementById('tmwd-dialog-stack');
  assert.equal(stack.children.length, 3);
  for (const item of stack.children) {
    assert.doesNotMatch(item.innerHTML + item.querySelector('.tmwd-dialog-message')?.textContent, /sample/);
  }
});

test('MAIN error cache matches the server reader and leaves page handlers intact', () => {
  const { window, logs } = page(dialogs + '\n' + dialogs);
  assert.equal(window.onerror, pageHandler);
  assert.equal(window.onunhandledrejection, pageHandler);
  window.emit('error', { message: 'sample error', lineno: 23,
    filename: 'https://fixture.invalid/app.js?abc#demo', error: new Error('not stored') });
  window.emit('unhandledrejection', { reason: new Error('sample rejection') });
  const entries = window.__cdp_bridge_console_logs;
  assert.ok(Array.isArray(entries));
  assert.equal(entries.length, 2);
  const [error, rejection] = entries.slice(-50);
  assert.equal(typeof error.timestamp, 'number');
  assert.deepEqual({ ...error }, { type: 'error', message: 'sample error', lineno: 23,
    filename: 'https://fixture.invalid/app.js', timestamp: error.timestamp });
  assert.deepEqual({ ...rejection }, { type: 'unhandledrejection', reason: 'sample rejection',
    timestamp: rejection.timestamp });
  assert.equal(logs.length, 0);
});

test('MAIN cache is page-local and keeps only the 50 most recent short summaries', () => {
  const { window } = page(dialogs);
  for (let i = 0; i < 56; i++) window.emit('error', { message: `event ${i}` });
  window.emit('unhandledrejection', { reason: 'headline\nextra stack detail' });
  window.emit('error', { message: 'x'.repeat(5000), filename: 'y'.repeat(5000) });
  const entries = window.__cdp_bridge_console_logs;
  assert.equal(entries?.length, 50);
  assert.equal(entries[0].message, 'event 8');
  assert.equal(entries[48].reason, 'headline');
  assert.equal(entries[49].message.length, 512);
  assert.equal(entries[49].filename.length, 512);
  assert.equal(page(dialogs).window.__cdp_bridge_console_logs.length, 0);
});

test('MAIN cache never retains rejection objects or reads their stacks', () => {
  const { window } = page(dialogs);
  let stackReads = 0;
  const reason = { message: 'failure', get stack() { stackReads++; return 'stack'; } };
  window.emit('unhandledrejection', { reason });
  window.emit('unhandledrejection', { reason: { get message() { throw new Error('unreadable'); } } });
  assert.equal(stackReads, 0);
  const entries = window.__cdp_bridge_console_logs;
  assert.equal(entries?.[0].reason, 'failure');
  assert.equal(typeof entries[1].reason, 'string');
});
