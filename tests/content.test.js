'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const extension = join(__dirname, '../src/cdp_bridge/tmwd_cdp_bridge');
const content = ['pets.js', 'effects.js', 'content.js'].map(name => readFileSync(join(extension, name), 'utf8')).join('\n');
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
  setPointerCapture(id) { this.captured = id; }
  releasePointerCapture(id) { if (id === this.captured) this.captured = null; }
  getBoundingClientRect() {
    const top = this._classes.has('is-bottom') ? 732 : 14;
    return { top, bottom: top + 54, left: 300, right: 500 };
  }
  get isConnected() { return Boolean(this.parent); }
  get transform() { return { baseVal: { consolidate: () => null } }; }
  set transform(value) { this.transformText = value; }
  setAttribute(name, value) { this[name] = value; }
  getAttribute(name) { return (name === 'transform' ? this.transformText : this[name]) ?? null; }
  addEventListener(type, callback) { this.listeners.push({ type, callback }); }
  removeEventListener(type, callback) { this.listeners = this.listeners.filter(x => x.type !== type || x.callback !== callback); }
  emit(type, props = {}) {
    const event = { type, target: this, button: 0, isPrimary: true, pointerId: 1,
      preventDefault() {}, stopPropagation() {}, ...props };
    for (const item of this.listeners) if (item.type === type) item.callback(event);
  }
  attachShadow() {
    const root = new Element();
    root.host = this;
    this.shadowRoot = root;
    return root;
  }
  appendChild(child) { this.children.push(child); child.parent = this; }
  replaceChildren(child) { this.children = []; this.appendChild(child); }
  prepend(child) { this.children.unshift(child); child.parent = this; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(el => el !== this); this.parent = null; }
  findByClass(cls) {
    for (const ch of this.children) {
      if (ch.className === cls || ch.getAttribute('class') === cls) return ch;
      const found = ch.findByClass?.(cls);
      if (found) return found;
    }
    return null;
  }
  querySelector(selector) {
    if (selector.startsWith('.') && this.children.length) return this.findByClass(selector.slice(1));
    if (!this.innerHTML?.includes(`class="${selector.slice(1)}"`)) return null;
    if (!this.parts.has(selector)) this.parts.set(selector, new Element());
    return this.parts.get(selector);
  }
}

function pageHandler() {}

const tick = () => new Promise(resolve => setImmediate(resolve));
const pauseReply = paused => ({ ok: true, data: { paused } });

function byClass(root, name) {
  const found = [];
  for (const child of root.children || []) {
    if (child.className === name || child.getAttribute?.('class') === name) found.push(child);
    found.push(...byClass(child, name));
  }
  return found;
}

function page(source = content, respond = msg => pauseReply(msg.paused ?? false), options = {}) {
  const root = new Element();
  root.parent = true;
  const policy = new Element();
  root.appendChild(policy);
  const document = Object.assign(new Element(), {
    title: 'Fixture', head: new Element(), body: root, documentElement: root, visibilityState: 'visible',
    createElement: localName => Object.assign(new Element(), { localName }),
    createElementNS: (namespaceURI, localName) => Object.assign(new Element(), { namespaceURI, localName }),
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
    id: 'fixture',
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
  window.innerWidth = 1200;
  window.onerror = window.onunhandledrejection = pageHandler;
  const frames = new Map();
  window.requestAnimationFrame = fn => { const id = nextTimerId++; frames.set(id, fn); return id; };
  window.cancelAnimationFrame = id => frames.delete(id);
  const frame = (ms=16) => {
    clock += ms;
    for (const [id,fn] of [...frames]) { frames.delete(id); fn(clock); }
  };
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
    frames, frame,
    observed, notify: node => observed.get(node)?.callback(),
    advance,
    init: values => init(values),
    sendHud(msg) {
      let ack;
      onMessage?.({ type: 'cdp_bridge_hud', ...msg }, {}, response => { ack = response; });
      return ack;
    },
    hud: () => document.getElementById('cdp-bridge-hud-root'),
    choose: id => changed({ petId: { newValue: id } }, 'local'),
    legacyVisit: direction => onMessage({ type: 'cdp_bridge_pet_visit', direction }, { id: 'fixture' }),
    visibility(state) {
      document.visibilityState = state;
      window.emit('visibilitychange', { isTrusted: true });
    },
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
  assert.ok(waves.includes('wave::after { content: none; }'),'four waves share a single crest each');
  const motion = waves.split('@keyframes cdpSwell')[1];
  assert.match(motion, /from \{[^}]*scaleY\(0\./);
  assert.match(motion, /to \{[^}]*opacity: 0;[^}]*scaleY\(1\./);
  assert.doesNotMatch(waves, /border:|box-shadow:|filter:|scale\(/);
  assert.doesNotMatch(motion, /inset:|background:|mask-image:/);
  assert.match(css, /prefers-reduced-motion: reduce[^}]*transition: none/);
});

test('HUD pet feedback and focus brackets do not move the hit targets', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  const css = p.hud().shadowRoot.children[0].textContent;
  const rule = selector => css.split(`${selector} {`)[1]?.split('}')[0] || '';
  assert.match(rule('.hud-pill button'), /pointer-events: none;/);
  assert.match(rule('.hud-pill.is-visible .hud-btn'), /pointer-events: auto;/);
  assert.match(rule('.hud-pill.is-visible .hud-pet:has([data-pet="dragon"])'), /pointer-events: auto;/);
  assert.match(rule('.hud-pill.is-visible .hud-pet .hud-dot[data-pet="sheep"] *'), /pointer-events: visiblePainted;/);
  assert.doesNotMatch(css, /[.]is-spatial/);
  assert.match(rule('.hud-pet.is-roaming .ox-calf > :not(.ox-charm)'), /visibility: hidden;/);
  assert.match(rule('.hud-pet.is-roaming .ox-charm'), /transform:/);
  assert.match(rule('.hud-pill.is-visible .hud-pet .hud-dot :is(.pet-ground, .pet-chain, .pet-hearts, .pet-hearts *, .pet-zzz, .pet-zzz *)'), /pointer-events: none;/);
  assert.match(rule('.hud-pet:hover .hud-dot'), /transform:/);
  assert.match(rule('.hud-pill.is-working .pet-brows'), /opacity: 1/);
  assert.match(rule('.hud-pill.is-paused .pet-eyes-closed'), /opacity: 1/);
  assert.match(rule('.hud-pet.is-petted .pet-heart'), /opacity: 1/);
  assert.match(rule('.hud-pill'), /transition: opacity/);
  assert.match(rule('.hud-pill.is-visible'), /transition-delay: 0s/);
  assert.doesNotMatch(rule('.hud-pill'), /transition:[^;]*(?:all|transform|top|bottom)/);
  assert.doesNotMatch(rule('.hud-spotlight'), /transform|animation/);
  assert.match(rule('.hud-spotlight.is-visible::after'), /animation: var\(--lock\)/);
  assert.match(rule('.hud-spotlight.is-alt'), /--lock: cdpRelock/);
  assert.match(rule('.is-dormant::before, .is-dormant::after'), /animation: none !important/);
  assert.match(css, /prefers-reduced-motion: reduce[^}]*::before[^}]*::after[^}]*animation: none/);
  const working = () => ['frame', 'pill'].map(name => p.part(name).classList.contains('is-working'));
  assert.deepEqual(['frame', 'pill'].map(name => p.part(name).classList.contains('is-visible')), [true, true]);
  p.sendHud({ phase: 'end' });
  p.advance(699);
  assert.deepEqual(working(), [true, true]);
  p.advance(1);
  assert.deepEqual(working(), [false, false]);
  p.sendHud({ phase: 'start' });
  p.sendHud({ paused: true });
  assert.deepEqual(working(), [false, false]);
});

test('both HUD buttons have two-tone keyboard focus without losing the tag shadows', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  const css = p.hud().shadowRoot.children[0].textContent;
  const rule = selector => css.split(`${selector} {`)[1]?.split('}')[0] || '';
  for (const selector of ['.hud-pet:focus-visible', '.hud-btn:focus-visible']) {
    assert.match(rule(selector), /outline: 2px solid #0b1628;/);
    assert.match(rule(selector), /outline-offset: 2px;/);
    assert.match(rule(selector), /box-shadow: 0 0 0 2px #fff[,;]/);
  }
  assert.doesNotMatch(css, /:focus-visible\s*\{[^}]*outline:[^;]*--hud-tint/);
  assert.match(rule('.hud-btn:focus-visible'), /#fff, var\(--tag-shadow\)/);
  assert.match(rule('.hud-pill .hud-btn'), /--tag-shadow: 0 8px 18px/);
  assert.match(rule('.hud-pill .hud-btn'), /box-shadow: var\(--tag-shadow\);/);
  assert.match(rule('.hud-pill.is-paused .hud-btn'), /--tag-shadow: 0 9px 20px/);
  assert.doesNotMatch(rule('.hud-pill.is-paused .hud-btn'), /box-shadow:/);
});

test('working waves, focus brackets and pet use light blue without changing result colors', () => {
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

test('the pet stage is not a capsule; its bubble wraps and narrow screens keep both controls', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start', label: '读取' });
  const css = p.hud().shadowRoot.children[0].textContent;
  const rule = name => css.split(`.hud-${name} {`)[1].split('}')[0];
  assert.match(rule('pill'), /width: auto;/);
  assert.match(rule('pill'), /max-width: calc\(100vw - 16px\)/);
  assert.match(rule('pill'), /border-radius: 0;/);
  assert.match(rule('pill'), /background: none;/);
  assert.match(rule('pill'), /pointer-events: none;/);
  assert.doesNotMatch(rule('pill'), /width: 420px/);
  assert.match(rule('stage'), /flex: none;/);
  assert.match(rule('stage'), /flex-direction: column;/);
  assert.match(rule('stage'), /width: min[(]108px, calc[(]100vw - 24px[)][)];/);
  assert.match(rule('stage:has([data-pet="sheep"])'), /width: min[(]154px, calc[(]100vw - 24px[)][)];/);
  assert.match(rule('pet'), /aspect-ratio: 1;/);
  assert.match(rule('btn'), /position: relative;/);
  assert.match(rule('bubble'), /flex: 0 1 200px/);
  assert.match(rule('bubble'), /pointer-events: none;/);
  assert.match(rule('label'), /min-width: 0;[\s\S]*white-space: normal;[\s\S]*overflow-wrap: anywhere;/);
  assert.match(css, /[.]hud-pill [.]hud-btn [{][^}]*min-width: 94px;[^}]*min-height: 44px;/);
  assert.match(rule('btn::before'), /box-shadow: 7px 0/);
  assert.match(rule('pill.is-paused .hud-btn::before'), /clip-path: polygon/);
  const tiny = css.slice(css.indexOf('@media (max-width: 620px) {'), css.indexOf('    .hud-spotlight {'));
  assert.match(tiny, /width: calc\(100vw - 24px\); max-width: 228px; margin-top: 0/);
  assert.ok(tiny.includes('flex-direction: column;') && tiny.includes('.hud-bubble::before'));
  assert.match(tiny, /gap: 12px;/);
  assert.doesNotMatch(css, /[.]hud-pet[^{}]*[{][^}]*display:\s*none/);
  const pill = p.part('pill');
  const label = '结果未确认，请检查页面';
  p.sendHud({ phase: 'end', outcome: 'unverified', label });
  assert.equal(p.part('pill'), pill);
  assert.equal(p.part('label').textContent, label);
});

test('both pets leave a 10px gap between controls, and their chains reach the noninteractive ring', () => {
  for (const petId of ['dragon', 'sheep']) {
    const p = page();
    p.init({ petId });
    p.sendHud({ phase: 'start' });
    const css = p.hud().shadowRoot.children[0].textContent;
    const rule = name => css.split(`.hud-${name} {`)[1].split('}')[0];
    const px = (name, prop) => parseFloat(rule(name).split(`${prop}: `)[1]);
    const gap = px('stage', 'gap');
    assert.equal(gap, 10);
    assert.equal(px('btn', 'min-height'), 44);
    assert.equal(px('btn', 'min-width'), 94);
    assert.match(rule('btn::after'), /pointer-events: none;/);
    assert.match(rule('pet'), /overflow: visible;/);
    assert.match(rule('pet .hud-dot'), /overflow: visible;/);
    assert.match(rule('pet .hud-dot'), /bottom: 0;/);
    assert.match(rule('pet .hud-dot'), /height: 100%;/);
    assert.match(rule('pet .hud-dot[data-pet="sheep"]'), /height: min[(]164px, 100%[)]/);
    const ringTop = gap + px('btn', 'border') + px('btn::after', 'top');
    assert.ok(ringTop > 0, 'ring must clear the paws');
    const dot = p.part('dot');
    const height = Number(dot.getAttribute('viewBox').split(' ')[3]);
    const end = Number(dot.findByClass('pet-chain').getAttribute('d').split(' ').at(-1));
    assert.equal(end, 127);
    for (const width of [1536, 621, 620, 390, 320, 280, 160, 140]) {
      const stage = Math.min(petId === 'sheep' ? 154 : 108, width - 24);
      const bubble = width <= 620 ? Math.min(228, width - 24) : 200;
      const row = width <= 620 ? Math.max(stage, bubble) : stage + bubble + px('pill', 'gap');
      assert.ok(row <= width - 16);
      const scale = stage / height;
      const reach = (end - height) * scale;
      assert.ok(reach - 2 >= ringTop && reach < gap, `${width} ${petId} chain reaches ring through hover lift`);
      assert.ok(stage >= px('btn', 'min-width'));
    }
  }
});

function checkPetSvg(svg) {
  assert.equal(svg['aria-hidden'], 'true');
  assert.equal(svg.focusable, 'false');
  function visit(node) {
    assert.ok(['svg', 'g', 'circle', 'ellipse', 'path'].includes(node.localName));
    assert.equal(node.getAttribute('href'), null);
    if (node.localName === 'path') assert.match(node.d, /^M/);
    for (const [key, value] of Object.entries(node)) {
      if (typeof value !== 'object') assert.doesNotMatch(String(value), /NaN|Infinity|undefined/, key);
    }
    for (const child of node.children) visit(child);
  }
  visit(svg);
}

// The head and tail use absolute coordinates. The control hull bounds every curve,
// including the round stroke, in both the main SVG and the smaller canvas crops.
function checkArtBounds(group, left, top, right, bottom) {
  for (const node of group.children) {
    if (node.localName === 'g') checkArtBounds(node, left, top, right, bottom);
    if (node.localName !== 'path') continue;
    const xy = node.d.replace(/[MLQCZ]/g, ' ').trim().split(/\s+/).map(Number);
    const pad = node.stroke === 'none' ? 0 : node['stroke-width'] / 2;
    for (let i = 0; i < xy.length; i += 2) {
      const x = xy[i], y = xy[i + 1];
      assert.ok(x >= left + pad && x <= right - pad && y >= top + pad && y <= bottom - pad,
        `${node.class || group.class} control (${x}, ${y}) outside the artwork`);
    }
  }
}

test('the default and migrated dragon is a small ox calf with accessible transformation controls', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  for (const value of [undefined, null, 'invalid', 1, {}, ['sheep']]) {
    p.choose(value);
    const pet = p.part('pet');
    assert.equal(pet.getAttribute('aria-label'), '小金牛');
    assert.match(pet.getAttribute('aria-description'), /变身.*喷火.*锁链.*穿屏.*飞完变回小金牛.*不会暂停或恢复 AI/);
    assert.doesNotMatch(pet.getAttribute('aria-description'), /小金龙/);
    assert.doesNotMatch(pet.getAttribute('aria-description'), /分身|双龙|巡游/);
    assert.equal(p.part('dot').getAttribute('viewBox'), '0 0 120 120');
    assert.equal(p.part('dot').getAttribute('data-pet'), 'dragon');
  }
  const face = p.part('dot');
  checkPetSvg(face);
  const calf = face.findByClass('dragon').findByClass('ox-calf');
  for (const part of ['ox-head', 'ox-hooves', 'ox-horn', 'ox-tail', 'ox-charm', 'ox-muzzle']) assert.ok(calf.findByClass(part), part);
  for (const part of ['pet-eyes-open', 'pet-eyes-closed', 'pet-zzz', 'pet-chain']) assert.ok(face.findByClass(part), part);
  for (const part of ['dragon-whiskers', 'cub-whiskers', 'pet-whiskers']) assert.equal(face.findByClass(part), null, part);
  for (const part of ['dragon-coil', 'dragon-fangs']) assert.equal(face.findByClass(part), null, part);
  const pets = p.context.__cdpBridgePets;
  assert.equal(pets.createFace(undefined)['data-pet'], 'dragon');
  assert.equal(pets.createFace('cat')['data-pet'], 'sheep');
  const css = p.hud().shadowRoot.children[0].textContent;
  const media = css.split('@media (prefers-reduced-motion: no-preference) {').slice(1);
  for (const motion of ['calfBreathe', 'calfWag']) {
    assert.ok(media.some(block => block.includes(`animation: ${motion} `) && block.includes(`@keyframes ${motion} {`)), motion);
  }
});

test('the transformed dragon retains the full four-clawed artwork and coiled silhouette', () => {
  const p = page();
  const face = p.context.__cdpBridgePets.createLongDragon();
  assert.equal(face.viewBox, '0 0 336 168');
  assert.equal(face.findByClass('ox-calf'), null);
  for (const part of ['head', 'antler', 'mane', 'whiskers', 'spines', 'scales', 'claw', 'coil', 'tail', 'pearl', 'cloud']) {
    assert.ok(face.findByClass(`dragon-${part}`), part);
  }
  for (const part of ['eyes-closed', 'eyes-open']) assert.ok(face.findByClass(`pet-${part}`), part);
  assert.equal(face.findByClass('dragon').getAttribute('transform'), 'translate(336 0) scale(-1 1)');
  const coils = byClass(face, 'dragon-coil');
  assert.equal(coils.length, 4);
  // Read the generated dorsal contours rather than accepting a class on a short icon.
  const spans = coils.map(coil => {
    const points = [...coil.d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(m => [+m[1], +m[2]]);
    assert.ok(points.length >= 40 && points.every(([x, y]) => x >= 0 && x <= 336 && y >= 0 && y <= 168));
    return [points[0], points[points.length / 2 - 1]];
  }).sort((a, b) => a[0][0] - b[0][0]);
  assert.ok(spans.at(-1)[1][0] - spans[0][0][0] > 210);
  assert.deepEqual(spans.map(([[, start], [, end]]) => Math.sign(end - start)), [1, -1, 1, -1]);
  assert.ok(spans.every(([[, start], [, end]]) => Math.abs(start - end) >= 30));
  assert.equal(byClass(face, 'dragon-antler').length, 2);
  checkArtBounds(face.findByClass('dragon-head'), 0, 0, 143, 105);
  checkArtBounds(face.findByClass('dragon-tail'), 268, 4, 336, 80);
  assert.equal(byClass(face, 'dragon-talons').length, 4);
  for (const side of ['front', 'hind', 'far-front', 'far-hind']) {
    const foot = face.findByClass('dragon-' + side).findByClass('dragon-claw');
    assert.equal(foot.findByClass('dragon-talons').d.match(/[MZ]/g).join(''), 'MZMZMZMZ', side);
    assert.ok(foot.findByClass('dragon-toes').d.length > 100);
  }
  for (const part of ['spines', 'scales', 'plates', 'belly']) assert.equal(byClass(face, 'dragon-' + part).length, 4);
  // Two staggered rows per bend, two arcs per closed scale: 74 scales total.
  assert.deepEqual(byClass(face, 'dragon-scales').map(s => s.d.match(/Q/g).length), [32, 40, 44, 32]);
  assert.equal(byClass(face, 'dragon-lock').length, 3);
  assert.equal(byClass(face, 'dragon-links').length, 4);
  assert.ok(face.findByClass('dragon-tail').findByClass('dragon-flame'));
  assert.ok(face.findByClass('dragon-head').findByClass('dragon-fangs'));
  assert.ok(face.findByClass('dragon-wave').findByClass('dragon-haunch'));
  checkPetSvg(face);
  const css = p.context.__cdpBridgePets.css;
  const dragonMedia = css.split('@media (prefers-reduced-motion: no-preference) {').find(s => s.includes('animation: dragonSwim'));
  for (const motion of ['dragonSwim', 'dragonFlick', 'dragonFan', 'dragonFloat', 'dragonShine', 'dragonDoze', 'dragonWave', 'dragonCurl', 'dragonBurst']) {
    assert.ok(dragonMedia.includes(`animation: ${motion} `) && dragonMedia.includes(`@keyframes ${motion} {`));
  }
});

test('pet preference updates preserve button focus, placement, activity and pause across storage races', () => {
  const p = page();
  p.choose('sheep');
  p.init({ petId: 'dragon' });
  assert.equal(p.hud(), undefined);
  p.sendHud({ phase: 'start', label: 'working' });
  const pet = p.part('pet'), tag = p.part('btn'), label = p.part('label');
  assert.ok(pet.findByClass('pet-sheep'));
  pet.emit('contextmenu', { isTrusted: true });
  p.hud().shadowRoot.activeElement = pet;
  p.changed({ petId: { newValue: 'dragon' } }, 'sync');
  assert.ok(pet.findByClass('pet-sheep'));
  p.choose('bad stored value');
  assert.ok(pet.findByClass('dragon'));
  assert.equal(pet.findByClass('pet-sheep'), null);
  assert.equal(p.part('pet'), pet);
  assert.equal(p.part('btn'), tag);
  assert.equal(p.part('label'), label);
  assert.equal(label.textContent, 'working');
  assert.equal(p.hud().shadowRoot.activeElement, pet);
  for (const cls of ['is-visible', 'is-working', 'is-bottom']) assert.ok(p.part('pill').classList.contains(cls));
  p.sendHud({ paused: true });
  p.choose('sheep');
  assert.equal(pet.getAttribute('aria-label'), '摸摸瑞羊');
  assert.equal(tag.textContent, '恢复 AI');
  assert.ok(p.part('pill').classList.contains('is-paused'));
  assert.equal(p.document.title, '[AI 暂停] Fixture');
  assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
});

test('manual fire and chains stay local and clean up without a replay', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  p.advance(30000);
  assert.equal(p.document.getElementById('cdp-bridge-patrol'), undefined);
  assert.equal(p.part('chains'), null);
  assert.equal(p.timers.size, 1, 'only the title marker');
  p.part('pet').emit('click', { isTrusted: true });
  const chains = p.part('chains');
  checkPetSvg(chains);
  assert.equal(byClass(chains, 'dragon-lock').length, 2);
  assert.ok(chains.classList.contains('is-clashing'));
  const css = p.hud().shadowRoot.children[0].textContent;
  assert.match(css, /[.]hud-chains [{][^}]*opacity: [.]17;/);
  assert.match(css, /[.]hud-chains[.]is-clashing [{][^}]*opacity: [.]34;/);
  assert.doesNotMatch(css, /:has[(][^{}]+~ [.]hud-chains [{][^}]*opacity:/);
  chains.emit('animationend', { animationName: 'sparkFlash' });
  assert.ok(!chains.classList.contains('is-clashing'));
  assert.equal(p.document.getElementById('cdp-bridge-patrol'), undefined);
  assert.equal(byClass(p.hud().shadowRoot, 'dragon').length, 1);
  assert.equal(p.timers.size, 3, 'title, feedback and breath');
  p.part('pet').emit('click', { isTrusted: true });
  assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
  p.advance(2650);
  assert.equal(p.part('chains'), null, 'chains leave with the breath, not the flight');
  assert.equal(p.timers.size, 1);
  p.sendHud({ phase: 'end' });
  p.advance(700);
  p.sendHud({ phase: 'start' });
  p.advance(30000);
  assert.equal(p.part('fire'), null);
  assert.equal(p.part('chains'), null);
  assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
});

// Keep the real SVG material walk, mount, painting and frame lifecycle; only skip rasterization.
function canvasPage(hasContext = true) {
  const p = page();
  p.window.Path2D = p.context.Path2D = class {
    moveTo() {} lineTo() {} arc() {} closePath() {} bezierCurveTo() {} quadraticCurveTo() {}
  };
  const create = p.document.createElement;
  const gradient = () => ({ addColorStop() {} });
  p.document.createElement = name => {
    const el = create(name);
    if (name === 'canvas') el.getContext = () => hasContext ? {
      save() {}, restore() {}, setTransform() {}, translate() {}, scale() {}, rotate() {},
      fill() {}, stroke() {}, arc() {}, beginPath() {}, lineTo() {}, closePath() {}, fillRect() {}, clearRect() {},
      createLinearGradient: gradient, createRadialGradient: gradient,
      createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width*height*4) }),
      putImageData(image) { el.image = image.data.slice(); },
      drawImage() { el.paints = (el.paints || 0) + 1; },
    } : null;
    return el;
  };
  return p;
}

test('one trusted click draws a long dragon, then docks back to the same calf without an idle canvas', () => {
  const p = canvasPage();
  const pets = p.context.__cdpBridgePets, create = pets.createLongDragon;
  let adults = 0;
  pets.createLongDragon = () => { adults++; return create(); };
  p.init({});
  p.sendHud({ phase: 'start' });
  const pet = p.part('pet'), cub = p.part('dot');
  pet.getBoundingClientRect = () => ({ left: 800, right: 908, top: 10, bottom: 118 });
  pet.emit('pointerenter', { isTrusted: true });
  pet.emit('click', { isTrusted: false });
  assert.equal(adults, 0);
  assert.equal(p.part('flight'), null);
  assert.equal(p.frames.size, 0);
  pet.emit('click', { isTrusted: true });
  const canvas = p.part('flight');
  assert.equal(adults, 1);
  assert.ok(canvas?.inert && canvas.paints > 0);
  assert.match(canvas.style.cssText, /pointer-events:none/);
  assert.equal(canvas['aria-hidden'], 'true');
  assert.ok(pet.classList.contains('is-roaming'));
  assert.equal(p.part('dot'), cub);
  assert.ok(p.part('fire') && p.part('chains'));
  assert.equal(p.part('btn').textContent, '暂停 AI');
  assert.equal(p.document.getElementById('cdp-bridge-patrol'), undefined);
  p.advance(300); p.frame();
  const painted = canvas.paints;
  p.advance(3600); p.frame();
  assert.equal(p.part('fire'), null);
  assert.ok(canvas.paints > painted && canvas.isConnected, 'flight outlasts the fire');
  p.advance(4000); p.frame();
  assert.equal(p.part('flight'), null);
  assert.equal(p.frames.size, 0);
  assert.ok(!pet.classList.contains('is-roaming'));
  assert.ok(!p.hud().classList.contains('is-cruising'));
  assert.equal(p.part('dot'), cub);
  assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
});

test('a manual dragon finishes its flight even if the AI result fades before landing', () => {
  for (const phase of ['working', 'success', 'error']) {
    const p = canvasPage();
    p.init({});
    p.sendHud({ phase: 'start' });
    if (phase === 'success') {
      p.sendHud({ phase: 'end', outcome: 'success' });
      p.advance(2700); // Tap with only 200 ms left on the result.
    }
    const pet = p.part('pet');
    for (const type of ['pointerdown', 'pointerup', 'click']) {
      pet.emit(type, { isTrusted: true, clientX: 340, clientY: 50 });
    }
    const canvas = p.part('flight');
    assert.ok(canvas?.paints);
    if (phase !== 'success') p.sendHud({ phase: 'end', outcome: phase === 'error' ? 'error' : 'success' });
    p.advance(2400); p.frame(0);
    assert.ok(p.part('fire') && p.part('chains'), 'a late tap still gets the full breath');
    const painted = canvas.paints;
    p.advance(4249); p.frame(0);
    assert.equal(p.document.title, 'Fixture');
    assert.ok(!p.part('pill').classList.contains('is-visible'));
    assert.ok(p.part('flight') === canvas && canvas.paints > painted, phase);
    p.frame(1); // 1650 ms breath + 4800 ms travel + 200 ms retraction.
    assert.equal(p.part('flight'), null);
    assert.ok(!pet.classList.contains('is-roaming'));
    assert.equal(p.frames.size, 0);
    assert.equal(p.timers.size, 0);
  }
});

test('receipt avoidance and restore keep the original flight without hiding the next operation', () => {
  const p = canvasPage();
  p.init({});
  p.sendHud({ phase: 'start' });
  const pet = p.part('pet'), pill = p.part('pill');
  pet.emit('keydown', { key: 'ArrowRight', isTrusted: true });
  const origin = pill.style.translate;
  pet.emit('click', { isTrusted: true });
  const canvas = p.part('flight');
  p.sendHud({ phase: 'end', outcome: 'success', bounds: { x: 350, y: 25, width: 18, height: 18 } });
  assert.notEqual(pill.style.translate, origin);
  assert.ok(canvas && p.part('flight') === canvas);
  p.advance(800); p.frame(0);
  assert.equal(pill.style.translate, origin);
  assert.ok(p.part('flight') === canvas);
  p.advance(2200); p.frame(0);
  assert.ok(!pill.classList.contains('is-visible'));
  p.sendHud({ phase: 'start' });
  assert.ok(p.part('flight') === canvas);
  p.advance(3650); p.frame(0);
  assert.equal(p.part('flight'), null);
  assert.ok(pill.classList.contains('is-working'));
});

test('missing Path2D or a missing 2D context briefly reveals the adult SVG then restores the same calf', () => {
  for (const p of [page(), canvasPage(false)]) {
    p.init({});
    p.sendHud({ phase: 'start' });
    const pet = p.part('pet'), cub = p.part('dot');
    pet.emit('click', { isTrusted: true });
    const adult = p.part('dot');
    assert.equal(adult.viewBox, '0 0 336 168');
    assert.ok(adult.findByClass('dragon-coil') && adult.findByClass('dragon-fangs'));
    assert.ok(pet.classList.contains('is-unfurled'));
    assert.equal(p.part('flight'), null);
    assert.equal(p.frames.size, 0);
    p.sendHud({ phase: 'end', outcome: 'error' });
    p.advance(1599);
    assert.equal(p.part('dot'), adult);
    assert.ok(pet.classList.contains('is-petted'));
    p.advance(1);
    assert.equal(p.part('dot'), cub);
    assert.ok(!pet.classList.contains('is-unfurled') && !pet.classList.contains('is-petted'));
  }
});

test('legacy visits during work do not create dragons, effects or replies', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  const dragon = p.part('dot');
  for (const direction of [1, -1]) {
    p.legacyVisit(direction);
    assert.equal(p.document.getElementById('cdp-bridge-patrol'), undefined);
    assert.equal(p.part('dot'), dragon);
    assert.equal(byClass(p.hud().shadowRoot, 'dragon').length, 1);
    assert.equal(p.part('fire'), null);
    assert.equal(p.part('chains'), null);
    assert.equal(p.timers.size, 1, 'only the title marker');
  }
  assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
});

test('rapid Enter activates only the original dragon, even with legacy visits', () => {
  const p = canvasPage();
  p.init({});
  p.sendHud({ phase: 'start' });
  const tap = () => p.part('pet').emit('click', { detail: 0, isTrusted: true });
  tap();
  const fire = p.part('fire'), canvas = p.part('flight');
  assert.ok(fire && canvas);
  p.advance(500);
  p.part('pet').emit('click', { isTrusted: false });
  assert.equal(p.part('pet').classList.contains('is-flipping'), false);
  for (let i = 0; i < 50; i++) { tap(); p.legacyVisit(-1); }
  assert.ok(p.part('pet').classList.contains('is-flipping'));
  assert.equal(p.part('fire'), fire);
  assert.equal(p.part('flight'), canvas);
  assert.equal(p.frames.size, 1);
  assert.equal(p.document.getElementById('cdp-bridge-patrol'), undefined);
  assert.equal(byClass(p.hud().shadowRoot, 'dragon').length, 1);
  assert.equal(p.timers.size, 3, 'title, feedback and breath');
  assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
  p.advance(2150);
  assert.equal(p.timers.size, 1);
  p.frame();
  tap();
  assert.ok(p.part('pet').classList.contains('is-flipping'));
  assert.equal(p.part('flight'), canvas);
  assert.equal(p.part('fire'), null, 'a mid-flight tap rolls without restarting the breath');
});

test('moving the button docks the dragon and leaves the original calf ready to launch again', () => {
  const p = canvasPage();
  p.init({});
  p.sendHud({ phase: 'start' });
  const pet = p.part('pet'), cub = p.part('dot');
  const emit = (type, props) => pet.emit(type, { isTrusted: true, ...props });
  const drag = () => {
    emit('pointerdown', { clientX: 300, clientY: 50 });
    emit('pointermove', { clientX: 400, clientY: 50 });
    emit('pointerup', { clientX: 400, clientY: 50 });
  };
  for (const move of [drag, () => emit('keydown', { key: 'ArrowLeft' }), () => emit('contextmenu')]) {
    emit('click', { detail: 0 });
    assert.ok(p.part('flight'));
    p.advance(2700); p.frame();
    move();
    assert.equal(p.part('flight'), null);
    assert.equal(p.frames.size, 0);
    assert.ok(!pet.classList.contains('is-roaming'));
    assert.equal(p.part('dot'), cub);
  }
});

test('hover, press, focus and pause use the same mounted dragon without global motion handlers', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  const css = p.hud().shadowRoot.children[0].textContent;
  assert.match(css, /:hover[^{}]*:focus-visible[^{}]*[.]ox-head [{][^}]*transform:/);
  assert.match(css, /[.]hud-pet:active [.]ox-head [{][^}]*transform:/);
  assert.ok(p.window.listeners.every(({ type }) => type !== 'pointermove'));
  assert.doesNotMatch(content, /setInterval/);
  const dragon = p.part('dot');
  p.part('pet').emit('click', { isTrusted: true });
  assert.ok(p.part('pet').classList.contains('is-unfurled'));
  p.sendHud({ paused: true });
  assert.equal(p.part('fire'), null);
  assert.equal(p.part('dot'), dragon);
  assert.ok(!p.part('pet').classList.contains('is-unfurled'));
  assert.equal(p.part('btn').textContent, '恢复 AI');
  p.advance(1600);
  assert.equal(p.part('pet').classList.contains('is-petted'), false);
});

test('pause, hide, disable, sheep and reduced motion cancel and suppress dragon effects', () => {
  const chooseSheep = p => p.choose('sheep');
  for (const cancel of [p => p.sendHud({ paused: true }), p => p.disabled(true), p => p.visibility('hidden'),
    chooseSheep, p => { p.motion.matches = true; p.motion.emit('change'); }]) {
    const p = canvasPage();
    p.init({});
    p.sendHud({ phase: 'start' });
    const pet = p.part('pet'), cub = p.part('dot');
    pet.emit('click', { isTrusted: true });
    assert.ok(p.part('fire') && p.part('flight'));
    cancel(p);
    assert.equal(p.part('fire'), null);
    assert.equal(p.part('flight'), null);
    assert.equal(p.frames.size, 0);
    assert.ok(!pet.classList.contains('is-roaming'));
    if (cancel === chooseSheep) assert.ok(pet.findByClass('pet-sheep'));
    else assert.equal(p.part('dot'), cub);
    pet.emit('click', { isTrusted: true });
    assert.equal(p.part('flight'), null);
    assert.equal(p.part('fire'), null);
    assert.equal(p.part('chains'), null);
    assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
  }
});

test('legacy visits never create an idle overlay or queue one for a hidden page', () => {
  const p = page();
  p.init({});
  p.legacyVisit(1);
  assert.equal(p.root.children.length, 1);
  p.visibility('hidden');
  p.legacyVisit(-1);
  assert.equal(p.timers.size, 0);
  p.visibility('visible');
  assert.equal(p.hud(), undefined);
  assert.equal(p.document.getElementById('cdp-bridge-patrol'), undefined);
  assert.equal(p.root.children.length, 1);
  assert.equal(p.timers.size, 0);
  assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
});

test('a hidden, unloaded or reduced-motion document does not send decorative messages', () => {
  const p = page();
  p.init({});
  p.visibility('hidden');
  p.sendHud({ phase: 'start' });
  p.part('pet').emit('click', { isTrusted: true });
  assert.equal(p.part('fire'), null);
  p.visibility('visible');
  assert.equal(p.part('fire'), null);
  p.part('pet').emit('click', { isTrusted: true });
  assert.ok(p.part('fire'));
  p.window.emit('pagehide', { isTrusted: true });
  assert.equal(p.part('fire'), null);
  assert.equal(p.part('chains'), null);
  assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
  const reduced = page(content, undefined, { reduceMotion: true });
  reduced.init({});
  reduced.sendHud({ phase: 'start' });
  reduced.part('pet').emit('click', { isTrusted: true });
  reduced.advance(12000);
  assert.equal(reduced.runtimeSent.length, 1);
  assert.equal(reduced.timers.size, 0);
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
  p.init({ petId: 'sheep' });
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

function recordTitles(p) {
  const titles = [];
  let title = p.document.title;
  Object.defineProperty(p.document, 'title', {
    get: () => title,
    set(value) { title = value; titles.push(value); },
  });
  return titles;
}

test('wait-only work keeps the HUD busy but writes the title only on show and fade', () => {
  const p = page();
  p.init({});
  const titles = recordTitles(p);
  p.sendHud({ phase: 'start', activeCount: 1, waitOnly: true });
  p.advance(5000);
  assert.ok(p.part('frame').classList.contains('is-working'));
  assert.ok(p.part('pill').classList.contains('is-working'));
  p.sendHud({ phase: 'end', activeCount: 0 });
  p.flushTimers();
  assert.deepEqual(titles, ['[AI 操作中] Fixture', 'Fixture']);
});

test('restored wait-only work rotates the title only while a regular operation overlaps', async () => {
  const restore = () => ({ ok: true, data: { paused: false, activeCount: 1, waitOnly: true } });
  const p = page(content, restore);
  p.init({});
  await tick();
  p.advance(900);
  assert.equal(p.document.title, '[AI 操作中] Fixture');
  assert.ok(p.part('frame').classList.contains('is-working'));
  p.sendHud({ phase: 'start', activeCount: 2 });
  p.advance(150);
  assert.equal(p.document.title, '[⠋ AI 操作中] Fixture');
  p.sendHud({ phase: 'end', activeCount: 1, waitOnly: true, outcome: 'success' });
  assert.equal(p.document.title, '[AI 操作中] Fixture');
  p.advance(900);
  assert.equal(p.timers.size, 0);
  assert.ok(p.part('pill').classList.contains('is-working'));

  const newer = page(content, restore);
  newer.init({});
  newer.sendHud({ phase: 'start', activeCount: 2 });
  await tick();
  newer.advance(150);
  assert.equal(newer.document.title, '[⠋ AI 操作中] Fixture');
});

test('a burst of operations writes the marker just once until the final HUD result fades', () => {
  const p = page();
  p.init({});
  const titles = recordTitles(p);
  for (const outcome of ['success', 'error', 'unverified', 'success']) {
    p.sendHud({ phase: 'start', activeCount: 1 });
    p.sendHud({ phase: 'end', activeCount: 0, outcome });
    assert.equal(p.context.__cdpBridgePageTitle(), 'Fixture');
    if (p.part('pill')['data-outcome'] === '') p.advance(700);
    const expected = p.part('pill')['data-outcome'] === 'success' ? [2200] : [5000];
    assert.deepEqual([...p.timers.values()].map(timer => timer.ms).sort(), expected);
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

test('short clicks and reads 900 ms apart resume work while the previous success label is held', () => {
  const p = page();
  p.init({});
  function check(label, working, outcome = '') {
    assert.equal(p.part('label').textContent, label);
    for (const part of ['frame', 'pill']) {
      assert.equal(p.part(part).classList.contains('is-working'), working, part);
      assert.equal(p.part(part).getAttribute('data-outcome'), outcome, part);
    }
  }
  p.sendHud({ phase: 'start', label: '点击 1' });
  check('点击 1', true);
  p.advance(20);
  p.sendHud({ phase: 'end', outcome: 'success', label: '已发送点击 1' });
  p.advance(900 - 20);
  check('已发送点击 1', false, 'success');
  for (const [label, receipt] of [
    ['点击 2', { outcome: 'success', label: '已发送点击 2' }],
    ['读取页面', { label: '读取结束' }],
  ]) {
    const held = p.part('label').textContent;
    p.sendHud({ phase: 'start', label });
    check(held, true);
    p.advance(20);
    p.sendHud({ phase: 'end', ...receipt });
    check(held, true);
    p.advance(549);
    check(held, true);
    p.advance(1);
    check(receipt.label, false, receipt.outcome);
    p.advance(900 - 20 - 550);
  }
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
      assert.equal(p.part('pill')['data-outcome'], outcome);
      assert.ok(!p.part('frame').classList.contains('is-working'));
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
  p.init({ petId: 'sheep' });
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

test('the sheep is a separate native button with local, repeatable feedback even when paused', async () => {
  const p = page(content, undefined, { reduceMotion: true });
  p.init({ petId: 'sheep' });
  p.sendHud({ phase: 'start' });
  const pet = p.part('pet');
  const toggle = p.part('btn');
  assert.equal(pet.localName, 'button');
  assert.equal(pet.type, 'button');
  assert.equal(pet.getAttribute('aria-label'), '摸摸瑞羊');
  assert.equal(pet.parent, toggle.parent);
  assert.equal(p.part('dot').parent, pet);
  assert.equal(p.part('dot').namespaceURI, 'http://www.w3.org/2000/svg');
  assert.ok(pet.findByClass('pet-heart'));
  const happy = () => pet.classList.contains('is-petted');
  pet.emit('click', { isTrusted: false });
  assert.ok(!happy());
  let stopped = false;
  pet.emit('click', { isTrusted: true, pointerType: 'touch', stopPropagation() { stopped = true; } });
  assert.ok(stopped && happy());
  p.advance(500);
  pet.emit('click', { isTrusted: true, detail: 0 });
  p.advance(699);
  assert.ok(happy());
  p.advance(1);
  assert.ok(!happy());
  assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
  toggle.emit('click', { isTrusted: true });
  pet.emit('click', { isTrusted: true });
  assert.equal(toggle['aria-disabled'], 'true');
  await tick();
  pet.emit('click', { isTrusted: true });
  assert.ok(happy());
  p.flushTimers();
  assert.equal(toggle.textContent, '恢复 AI');
  assert.deepEqual(p.runtimeSent.slice(1), [{ cmd: 'hud_pause_set', paused: true }]);
  assert.equal(p.timers.size, 0);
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
  assert.ok(!frame.classList.contains('is-working'));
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
  assert.ok(!p.part('pill').classList.contains('is-working'));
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

test('native preview waits for the action receipt, not a concurrent read or the old 780 ms timeout', () => {
  const p = page();
  p.init({});
  const bounds = { x: 40, y: 100, width: 80, height: 32 };
  p.sendHud({ phase: 'start', activeCount: 1 });
  p.sendHud({ phase: 'spotlight', bounds });
  const visible = () => p.part('spotlight').classList.contains('is-visible');
  p.sendHud({ phase: 'start', activeCount: 2 });
  p.sendHud({ phase: 'end', activeCount: 1 });
  p.advance(5250);
  assert.ok(visible(), 'target must still be marked on mouse down');
  p.sendHud({ phase: 'start', activeCount: 2 });
  p.sendHud({ phase: 'end', activeCount: 1, outcome: 'success', bounds: { ...bounds, y: 120 } });
  assert.equal(p.part('spotlight').style.top, '116px');
  p.sendHud({ phase: 'end', activeCount: 0 });
  p.advance(779);
  assert.ok(visible());
  p.advance(1);
  assert.ok(!visible());
});

test('native preview clears without a final target, on disable and if the receipt is lost', () => {
  const p = page();
  p.init({});
  const visible = () => p.part('spotlight').classList.contains('is-visible');
  const preview = () => {
    p.sendHud({ phase: 'start', activeCount: 1 });
    p.sendHud({ phase: 'spotlight', bounds: { x: 80, y: 20, width: 80, height: 32 } });
    assert.ok(visible());
  };
  preview();
  p.sendHud({ phase: 'end', activeCount: 0, outcome: 'success' });
  assert.ok(!visible());
  preview();
  p.disabled(true);
  assert.ok(!visible());
  p.disabled(false);
  preview();
  p.advance(20000);
  assert.ok(!visible());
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

for (const name of ['pet', 'btn']) test(`focus holds ${name} open without blurring an editor on mouse down`, () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  const btn = p.part(name);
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
test('the whole badge is a full sitting sheep with a collar tag and speech bubble', () => {
  const p = page();
  p.init({ petId: 'cat' });
  p.sendHud({ phase: 'start', label: 'AI 正在读取页面…' });
  const pill = p.part('pill'), stage = p.part('stage'), pet = p.part('pet'), btn = p.part('btn');
  const bubble = p.part('bubble'), label = p.part('label'), dot = p.part('dot');
  assert.ok(pill && stage && pet && btn && bubble && label && dot);
  assert.deepEqual(pill.children.map(node => node.className), ['hud-stage', 'hud-bubble']);
  assert.deepEqual(stage.children.map(node => node.className), ['hud-pet', 'hud-btn']);
  assert.equal(pet.parent, stage);
  assert.equal(btn.parent, stage);
  assert.equal(bubble.children[0], label);
  assert.equal(label.textContent, 'AI 正在读取页面…');
  assert.equal(label.role, 'status');
  assert.equal(label['aria-live'], 'polite');
  assert.equal(dot.getAttribute('viewBox'), '0 0 120 120');
  assert.equal(dot.getAttribute('aria-hidden'), 'true');
  assert.equal(dot.namespaceURI, 'http://www.w3.org/2000/svg');
  assert.equal(pet.getAttribute('aria-label'), '摸摸瑞羊');
  assert.match(pet.getAttribute('aria-description'), /不会暂停或恢复 AI/);
  assert.equal(byClass(pet, 'pet-ground').length, 1);
  for (const [name, count] of [
    ['sheep-sun', 3], ['sheep-rays', 3], ['sheep-wool', 1], ['sheep-fleece', 1],
    ['sheep-cloud', 1], ['pet-head', 1], ['sheep-ear', 2], ['sheep-spiral', 2],
    ['sheep-hoof', 2], ['sheep-knot', 1], ['sheep-sash', 1], ['pet-chain', 1], ['sheep-jade', 1],
    ['pet-eyes-open', 1], ['pet-eyes-closed', 1], ['pet-eyes-happy', 1],
    ['pet-brows', 1], ['pet-brows-worry', 1], ['pet-mouth', 1], ['pet-mouth-sad', 1],
    ['pet-hearts', 1], ['pet-heart', 2], ['pet-zzz', 1], ['pet-blush', 2], ['sheep-tear', 1]
  ]) assert.equal(byClass(pet, name).length, count, name);
  assert.equal(p.part('label'), label);
  p.sendHud({ phase: 'end', outcome: 'success' });
  assert.equal(p.part('label'), label);
  assert.equal(p.part('bubble').children[0], label);
});

test('the pet breathes, blinks and sways with restrained stateful motion and reduced-motion fallback', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  const css = p.hud().shadowRoot.children[0].textContent;
  const keyAt = css.indexOf('@keyframes petBreathe');
  const motionStart = css.lastIndexOf('@media (prefers-reduced-motion: no-preference) {', keyAt);
  assert.ok(motionStart > 0 && keyAt > motionStart);
  const motion = css.slice(motionStart, keyAt);
  for (const rule of [
    '.hud-pill.is-working .pet-sheep { animation: petBreathe 2.8s ease-in-out infinite alternate; }',
    '.hud-pill.is-working .pet-eyes-open { animation: petBlink 5.6s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }',
    '.hud-pill.is-paused .pet-sheep { animation: petSleep 4.2s ease-in-out infinite alternate; }',
    '.hud-pill.is-paused .pet-zzz { animation: petZzz 2.4s ease-in-out infinite; }',
    '.hud-pet.is-petted .pet-heart { animation: petHeart 0.72s cubic-bezier(0.2, 0.8, 0.2, 1) both; transform-box: fill-box; transform-origin: center; }'
  ]) assert.ok(motion.includes(rule), rule);
  assert.ok(motion.indexOf('.hud-pet.is-petted .pet-zzz { animation: none; }') >
    motion.indexOf('.hud-pill.is-paused .pet-zzz { animation: petZzz'), 'petting overrides animated Zzz only while petted');
  for (const name of ['petBreathe', 'driftCloud', 'sunrise', 'sheepLeap', 'swayJade', 'petBlink', 'petSleep', 'petZzz', 'petHeart']) {
    assert.ok(css.includes(`@keyframes ${name} {`), name);
  }
  assert.ok(!css.slice(0, motionStart).includes('animation: petBreathe'), 'working animation must be guarded by no-preference');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{ animation: none !important; transition: none !important; \}/);
  for (const state of [
    '.hud-pill.is-working .pet-brows { opacity: 1; }',
    '.hud-pill.is-paused .pet-eyes-open { opacity: 0; }',
    '.hud-pill.is-paused .pet-eyes-closed { opacity: 1; }',
    '.hud-pill.is-paused .pet-zzz { opacity: 1; }',
    '.hud-pill[data-outcome="success"] .pet-eyes-happy { opacity: 1; }',
    '.hud-pill[data-outcome="error"] .pet-brows-worry, .hud-pill[data-outcome="unverified"] .pet-brows-worry { opacity: 1; }',
    '.hud-pet.is-petted .pet-eyes-happy { opacity: 1; }',
    '.hud-pet.is-petted .pet-heart { opacity: 1; }',
    '.hud-pet.is-petted .pet-zzz { opacity: 0; }'
  ]) assert.ok(css.includes(state), state);
});

function fireFixture(opts = {}) {
  const p = opts.canvas ? canvasPage() : page(content, undefined, opts);
  p.init({});
  p.sendHud({ phase: 'start' });
  const samples = [], animations = [];
  const pageAnimation = { cancelled: false, cancel() { this.cancelled = true; } };
  let probes = 0;
  p.document.elementFromPoint = () => samples[probes++ % samples.length];
  for (const [i, tag] of ['input','textarea','select','button','div','p','article',...Array(11).fill('li')].entries()) {
    const element = p.document.createElement(tag);
    const x = (i%6)*165, y = Math.floor(i/6)*120;
    Object.assign(element, {
      textContent: 'original ' + i, value: 'unchanged', style: { color: 'navy' }, childElementCount: 0,
      getBoundingClientRect: () => ({ left: x, top: y, width: 144, height: 80, right: x+144, bottom: y+80 }),
      matches: selectors => selectors.split(',').includes(tag),
      closest: selectors => i === 4 && selectors.includes('[contenteditable]') ? element : null,
      querySelector: selectors => i === 5 && selectors.includes('input') ? element : null,
      checkVisibility: () => i !== 6,
      getAnimations: () => [pageAnimation, ...animations.filter(a => a.element === element)],
      animate(frames, options) {
        const animation = { element, frames, options, cancelled: 0, cancel() { this.cancelled++; } };
        animations.push(animation);
        return animation;
      },
    });
    p.root.appendChild(element);
    samples.push(element);
  }
  samples.splice(5, 0, p.hud());
  const tap = () => p.part('pet').emit('click', { isTrusted: true, detail: 0 });
  return { p, tap, animations, pageAnimation, samples, probes: () => probes };
}

test('a trusted breath hits six distinct visible non-editors and cancels exactly its own effects', () => {
  const { p, tap, animations, pageAnimation, samples, probes } = fireFixture();
  const snapshot = () => samples.map(el => [el.parent === p.root, el.textContent, el.value, JSON.stringify(el.style)]);
  const before = snapshot(), root = p.hud().shadowRoot;
  const count = el => 1 + el.children.reduce((n, child) => n + count(child), 0);
  const steady = count(root);
  p.part('pet').emit('click', { isTrusted: false });
  assert.equal(probes(), 0);
  tap();
  const fire = p.part('fire');
  assert.ok(fire.inert && fire.parent === root && count(fire) <= 40);
  assert.ok(fire.findByClass('fire-beam').style.cssText.includes('rotate:'));
  const marks = byClass(fire, 'hud-scorch');
  assert.equal(marks.length, 6);
  assert.equal(new Set(animations.map(a => a.element)).size, 6);
  assert.ok(probes() <= 42);
  for (const [i, a] of animations.entries()) {
    assert.equal(a.element.localName, 'li');
    assert.ok(a.options.duration < 2000 && !a.options.fill);
    assert.equal(a.options.composite, 'accumulate');
    assert.match(a.frames[2].filter, /brightness/);
    assert.match(a.frames[2].transform, /rotateX/);
    const { left, top, width, height } = a.element.getBoundingClientRect();
    assert.equal(marks[i].style.cssText, `left:${left}px;top:${top}px;width:${width}px;height:${height}px`);
    assert.ok(marks[i].findByClass('fire-lick'));
  }
  assert.deepEqual(snapshot(), before);
  p.advance(400);
  for (let i=0; i<50; i++) tap();
  assert.equal(p.part('fire'), fire);
  assert.ok(p.part('pet').classList.contains('is-flipping'));
  assert.equal(animations.length, 6);
  p.advance(2249);
  assert.equal(p.part('fire'), fire);
  p.advance(1);
  assert.equal(p.part('fire'), null);
  assert.ok(animations.every(a => a.cancelled === 1));
  assert.equal(pageAnimation.cancelled, false);
  assert.deepEqual(snapshot(), before);
  assert.equal(count(root), steady);
});

test('manual fire: six targets ignite in waves and finish within one breath', () => {
  const { tap, animations } = fireFixture();
  tap();
  assert.equal(animations.length, 6);
  for (const { options: { delay, duration } } of animations) {
    assert.ok(Number.isFinite(delay) && delay > 0);
    assert.ok(Number.isFinite(duration) && duration > 0);
    assert.ok(delay + duration <= 2650);
  }
  const delays = animations.map(a => a.options.delay);
  assert.ok(new Set(delays).size >= 3, `expected staggered ignition, got ${delays} ms`);
});

test('manual fire: without WAAPI the dragon still paints, then stops cleanly on pause', () => {
  const { p, tap, samples, animations } = fireFixture({ canvas: true });
  for (const el of samples) { delete el.animate; delete el.getAnimations; }
  tap();
  assert.equal(animations.length, 0);
  const marks = byClass(p.part('fire'), 'hud-scorch');
  assert.equal(marks.length, 6);
  assert.ok(marks.every(mark => mark.findByClass('fire-lick')));
  assert.equal(p.frames.size, 1);
  const canvas = p.part('flight'), painted = canvas.paints;
  for (let i=0; i<16; i++) p.frame(18);
  assert.ok(canvas.paints > painted);
  const beam = p.part('fire').findByClass('fire-beam');
  assert.ok(beam.image.some(Boolean));
  const flame = marks[0].findByClass('fire-lick');
  assert.equal(flame.image, undefined, 'nothing burns ahead of the jet');
  p.frame(825);
  const first = flame.image;
  assert.ok(first.some(Boolean));
  p.frame(55);
  assert.ok(first.some((v,i) => flame.image[i] !== v), 'heat moves even while the dragon holds its pose');
  assert.equal(p.frames.size, 1);
  p.sendHud({ paused: true });
  assert.equal(p.part('fire'), null);
  assert.equal(p.part('flight'), null);
  assert.equal(p.frames.size, 0);
});

test('work, hover, focus changes and receipts never trigger full-screen effects or sample the page', () => {
  for (const outcome of ['success', 'error', 'unverified']) {
    const { p, animations, probes } = fireFixture();
    p.part('pet').emit('pointerenter', { isTrusted: true });
    p.advance(30000);
    p.visibility('hidden'); p.visibility('visible');
    p.sendHud({ phase: 'end', outcome });
    assert.equal(p.part('chains'), null);
    assert.equal(p.part('fire'), null);
    assert.equal(p.document.getElementById('cdp-bridge-patrol'), undefined);
    p.advance(30000);
    assert.equal(probes(), 0);
    assert.equal(animations.length, 0);
    assert.deepEqual(p.runtimeSent, [{ cmd: 'hud_pause_get' }]);
    assert.equal(p.timers.size, 0);
  }
});

test('manual fire: pause, navigation, storage, motion or scroll restore on cancellation', () => {
  for (const stop of [p => p.sendHud({ paused: true }), p => p.visibility('hidden'), p => p.choose('sheep'),
    p => p.disabled(true), p => p.window.emit('pagehide', { isTrusted: true }), p => p.window.emit('scroll'),
    p => { p.motion.matches = true; p.motion.emit('change'); }]) {
    const { p, animations, pageAnimation, tap } = fireFixture();
    tap();
    p.sendHud({ phase: 'end', outcome: 'unverified' });
    assert.equal(animations.length, 6);
    p.sendHud({ phase: 'end', outcome: 'error' });
    assert.equal(animations.length, 6);
    stop(p);
    assert.equal(p.part('fire'), null);
    assert.ok(animations.every(a => a.cancelled === 1));
    assert.equal(pageAnimation.cancelled, false);
    assert.ok(!p.window.listeners.some(x => (x.type === 'scroll' || x.type === 'resize') && x.callback.name === 'stop'));
    assert.equal(p.window.listeners.filter(x=>x.type==='resize').length,1,'one placement observer, no orphaned fire handlers');
  }
});

test('reduced motion or a sheep never samples DOM; the sheep leaps and never calls a relay', () => {
  for (const reduceMotion of [false, true]) {
    const { p, tap, probes } = fireFixture({ reduceMotion });
    if (!reduceMotion) p.choose('cat'); // old preferences map to sheep
    tap(); tap();
    assert.equal(p.part('pet').classList.contains('is-flipping'), !reduceMotion);
    p.advance(22000);
    assert.equal(probes(), 0);
    assert.equal(p.part('fire'), null);
    assert.equal(p.part('chains'), null);
    assert.equal(p.runtimeSent.length, 1);
  }
});

test('four curved blades per limb, metal highlights, locks and a bounded full-screen rig behind the tag', () => {
  const { p, tap } = fireFixture();
  tap();
  const face = p.part('dot'), rig = p.part('chains');
  assert.equal(byClass(face, 'dragon-shackle').length, 4);
  assert.equal(byClass(face, 'dragon-lock').length, 3);
  for (const name of ['dragon-pupil','dragon-iris','dragon-fangs','dragon-rust','dragon-link-glints','dragon-steel']) assert.ok(face.findByClass(name));
  for (const claw of byClass(face, 'dragon-talons')) assert.equal(claw.d.match(/Q[^Z]+Z/g).length, 4);
  assert.equal(byClass(rig, 'dragon-links').length, 2);
  assert.ok(byClass(rig, 'dragon-links').every(el => el.d.match(/M/g).length > 100));
  const css = p.hud().shadowRoot.children[0].textContent;
  const rule = name => css.split(`.hud-${name} {`)[1].split('}')[0];
  for (const layer of ['fire','chains']) {
    assert.match(rule(layer), /pointer-events: none/);
    assert.ok(+rule(layer).match(/z-index: (\d+)/)[1] < +rule('pill').match(/z-index: (\d+)/)[1]);
  }
});

test('chain audio unlocks only on gesture, decays, rate limits and closes on mute or hide', async () => {
  const { p, tap } = fireFixture();
  let focused = true;
  p.document.hasFocus = () => focused;
  p.context.chrome.runtime.sendMessage = async msg => ({ ok: msg.cmd === 'hud_chain_sound', expires: Date.now()+560 });
  const played = [], closed = [];
  p.window.AudioContext = class {
    state = 'running'; sampleRate = 24000;
    createBuffer(_, size) { const pcm = new Float32Array(size); return { getChannelData: () => pcm }; }
    createBufferSource() { return { connect() {}, start() { played.push(this.buffer.getChannelData()); } }; }
    createGain() { return { gain: {}, connect() {} }; }
    async close() { closed.push(this); }
  };
  p.part('pet').emit('pointerenter', { isTrusted: true });
  assert.equal(p.part('chains'), null);
  focused = false; tap(); await tick();
  assert.equal(played.length, 0);
  focused = true; p.advance(2650); tap(); tap(); await tick();
  assert.equal(played.length, 1);
  assert.ok(played[0].length <= 24000*.4 && played[0].some(x => Math.abs(x) > .05));
  p.advance(3000); await tick();
  assert.equal(played.length, 1, 'no idle chain sound after the effect ends');
  assert.equal(closed.length, 1);
  tap(); await tick();
  assert.equal(played.length, 2);
  p.changed({ chainSound: { newValue: false } }, 'local');
  assert.equal(closed.length, 2);
  p.advance(3000); tap(); await tick();
  assert.equal(played.length, 2);
  p.changed({ chainSound: { newValue: true } }, 'local');
  p.advance(3000); tap(); await tick();
  assert.equal(played.length, 3);
  p.visibility('hidden');
  assert.equal(closed.length, 3);
});

test('right-click on the pet body or the collar tag moves the whole badge', () => {
  const p = page();
  p.init({});
  p.sendHud({ phase: 'start' });
  const pill = p.part('pill');
  p.part('btn').emit('contextmenu', { isTrusted: true });
  assert.ok(pill.classList.contains('is-bottom'));
  p.part('pet').emit('contextmenu', { isTrusted: true });
  assert.ok(!pill.classList.contains('is-bottom'));
  p.part('pet').emit('contextmenu', { isTrusted: false });
  assert.ok(!pill.classList.contains('is-bottom'));
});

function dragFixture(petId='dragon', reduceMotion=false) {
  const p=page(content,undefined,{reduceMotion});
  p.init({petId}); p.sendHud({phase:'start'});
  const pet=p.part('pet'), pill=p.part('pill');
  let reads=0;
  pill.getBoundingClientRect=()=>{
    reads++;
    const [left,top] = (pill.style.translate || '330px 10px').split(' ').map(parseFloat);
    return {left,right:left+360,top,bottom:top+166};
  };
  const ptr=(type,clientX=380,clientY=40,extra={})=>pet.emit(type,{clientX,clientY,isTrusted:true,pointerType:'mouse',...extra});
  return {p,pet,pill,ptr,reads:()=>reads};
}

test('drag threshold preserves taps and captures only trusted primary pointers',()=>{
  const {p,pet,ptr}=dragFixture();
  for (const props of [{button:2},{isTrusted:false},{isPrimary:false}]) {
    ptr('pointerdown',380,40,props); assert.equal(pet.captured,undefined);
  }
  ptr('pointerdown'); assert.equal(pet.captured,1);
  ptr('pointermove',384,41); assert.equal(p.frames.size,0);
  ptr('pointerup',384,41); ptr('click',384,41,{detail:1});
  assert.ok(p.part('fire')); assert.equal(pet.captured,null);
  assert.equal(p.part('btn').textContent,'暂停 AI');
});

test('drag is frame-coalesced, bounded, and never triggers fire, a relay, takeover or a second trick',()=>{
  for(const pointerType of ['mouse','touch','pen']) {
    const {p,pet,pill,ptr,reads}=dragFixture();
    ptr('pointerdown',380,40,{pointerType});
    ptr('pointermove',381,50,{pointerId:3}); assert.equal(p.frames.size,0);
    for(let i=5;i<=160;i++) ptr('pointermove',380+i,40+i,{pointerType});
    assert.equal(p.frames.size,1); assert.equal(reads(),1);
    p.frame(); assert.equal(pill.style.translate,'490px 170px');
    assert.equal(reads(),1); p.advance(4200);
    ptr('pointerup',9000,9000,{pointerType}); ptr('click',9000,9000,{pointerType,detail:1});
    assert.equal(pill.style.translate,'832px 626px'); assert.equal(pet.captured,null);
    assert.equal(pet.classList.contains('is-petted'),false); assert.equal(p.part('fire'),null);
    assert.equal(p.runtimeSent.length,1); assert.equal(p.frames.size,0);
    assert.equal(pill.classList.contains('is-dragging'),false);
    assert.equal(p.writes.length,0);
    p.sendHud({phase:'end',outcome:'success'}); p.advance(4000); p.sendHud({phase:'start'});
    assert.equal(pill.style.translate,'832px 626px');
    ptr('click',0,0,{detail:0,pointerType:''}); assert.ok(p.part('fire'),'subsequent Enter remains available');
  }
});

test('losing capture, hiding, BFCache and blur cannot strand a drag or a scheduled paint',()=>{
  for(const cancel of [({ptr})=>ptr('pointercancel'),({ptr})=>ptr('lostpointercapture'),
    ({p})=>p.visibility('hidden'),({p})=>p.window.emit('blur'),({p})=>p.window.emit('pagehide',{isTrusted:true})]) {
    const f=dragFixture('sheep'); const {ptr,p,pet,pill}=f;
    ptr('pointerdown'); ptr('pointermove',500,200); cancel(f);
    assert.equal(pet.captured,null); assert.equal(p.frames.size,0);
    assert.ok(!pill.classList.contains('is-dragging'));
    ptr('click',500,200,{detail:1}); assert.ok(!pet.classList.contains('is-petted'));
  }
});

test('keyboard, viewport resize, temporary spotlight and right-click preserve manual placement',()=>{
  const {p,pet,pill,ptr}=dragFixture('sheep',true);
  assert.match(pet['aria-description'],/拖动.*方向键/);
  ptr('keydown',0,0,{key:'ArrowRight'}); ptr('keydown',0,0,{key:'ArrowDown',shiftKey:true});
  assert.equal(pill.style.translate,'340px 42px');
  p.context.__cdpBridgeSpotlight({x:358,y:52,width:20,height:20});
  assert.equal(pill.style.translate,'340px 626px'); p.advance(800);
  assert.equal(pill.style.translate,'340px 42px');
  ptr('contextmenu'); assert.equal(pill.style.translate,'340px 626px');
  p.window.innerHeight=300; p.window.emit('resize'); assert.equal(pill.style.translate,'340px 126px');
  p.choose('dragon'); assert.equal(pill.style.translate,'340px 126px');
  assert.equal(p.runtimeSent.length,1); assert.equal(p.writes.length,0);
});

test('spatial path has two visible parts separated by a submerged section with distinct perspective',()=>{
  const code=readFileSync(join(extension,'effects.js'),'utf8').replace('globalThis.__cdpBridgeFlight={ mount };','globalThis.project={ pathFor, entry, exit, trail };');
  const sandbox={window:{}}; vm.runInNewContext(code,sandbox);
  const {pathFor,entry,exit,trail}=sandbox.project;
  const path=pathFor(1360,780,{left:510,right:650,top:10,bottom:120});
  const body=Array.from({length:81},(_,i)=>path.at(.502-trail*i/80));
  assert.ok(body[0].z>0 && body.at(-1).z>0);
  assert.ok(body.some(p=>p.z<-.2));
  assert.ok(Math.max(...body.map(p=>p.k))/Math.min(...body.map(p=>p.k))>1.6);
  assert.ok(path.at(entry).x-path.at(exit).x>500);
  assert.ok(Math.abs(path.at(0).x-path.at(1).x)<.01);
  const dock=Array.from({length:101},(_,i)=>path.at(-trail*i/100));
  const length=dock.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p.x-dock[i].x,p.y-dock[i].y),0);
  assert.ok(length>=500 && length<900);
  assert.ok(dock.every(p=>Number.isFinite(p.x+p.y) && p.z>0));
});

test('dragon fire starts at the mirrored mouth after a left-side drop',()=>{
  const {p}=dragFixture();
  const scene=p.context.__cdpBridgePets;
  const r={left:80,right:220,top:0,bottom:100};
  const l=scene.createFire(r,[],true).findByClass('fire-beam').style.cssText;
  const right=scene.createFire(r,[]).findByClass('fire-beam').style.cssText;
  assert.ok(parseFloat(l.split('rotate:')[1])>Math.PI/2);
  assert.ok(parseFloat(right.split('rotate:')[1])<Math.PI/2);
});

test('a revoked, expired or blurred audio grant cannot start a pending impact',async()=>{
  for(const mode of ['blur','mute','hidden','pause','reduce','expired','denied']) {
    const {p,tap}=fireFixture();
    let end,started=0;
    p.document.hasFocus=()=>true;
    p.window.AudioContext=class {
      state='running'; sampleRate=24000;
      createBuffer(_,size) { return {getChannelData:()=>new Float32Array(size)}; }
      createBufferSource() { return {connect(){},start(){started++;}}; }
      createGain() { return {gain:{},connect(){}}; }
      async close() {}
    };
    p.context.chrome.runtime.sendMessage=msg=>msg.cmd==='hud_chain_sound'?new Promise(r=>{end=r;}):{};
    tap();
    if(mode==='blur') p.window.emit('blur');
    if(mode==='mute') p.changed({chainSound:{newValue:false}},'local');
    if(mode==='hidden') p.visibility('hidden');
    if(mode==='pause') p.sendHud({paused:true});
    if(mode==='reduce') {p.motion.matches=true; p.motion.emit('change');}
    end({ok:mode!=='denied',expires:Date.now()+(mode==='expired'?100:560)});
    await tick(); assert.equal(started,0,mode);
  }
});
