'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const extension = join(__dirname, '../src/cdp_bridge/tmwd_cdp_bridge');
const content = readFileSync(join(extension, 'content.js'), 'utf8');
const dialogs = readFileSync(join(extension, 'disable_dialogs.js'), 'utf8');

// Only the DOM surface used by the badge and dialog notifications.
class Element {
  style = {};
  listeners = [];
  parts = new Map();
  children = [];
  classList = { add() {}, remove() {} };
  setAttribute(name, value) { this[name] = value; }
  addEventListener(type, callback) { this.listeners.push({ type, callback }); }
  emit(type, props = {}) {
    const event = { type, target: this, button: 0, isPrimary: true, pointerId: 1,
      preventDefault() {}, stopPropagation() {}, ...props };
    for (const item of this.listeners) if (item.type === type) item.callback(event);
  }
  setPointerCapture(id) { this.captured = id; }
  getBoundingClientRect() {
    return { left: parseFloat(this.style.left) || 0, top: parseFloat(this.style.top) || 0 };
  }
  appendChild(child) { this.children.push(child); child.parent = this; }
  prepend(child) { this.children.unshift(child); child.parent = this; }
  remove() { this.parent.children = this.parent.children.filter(el => el !== this); }
  querySelector(selector) {
    if (!this.innerHTML?.includes(`class="${selector.slice(1)}"`)) return null;
    if (!this.parts.has(selector)) this.parts.set(selector, new Element());
    return this.parts.get(selector);
  }
}

function pageHandler() {}

function page(source = content) {
  const root = new Element();
  const policy = new Element();
  root.appendChild(policy);
  const document = Object.assign(new Element(), {
    title: 'Fixture', head: root, body: root, documentElement: root,
    createElement: () => new Element(),
    getElementById: id => root.children.find(el => el.id === id),
    querySelectorAll: selector => selector.startsWith('meta') ? [policy] :
      root.children.filter(el => el.className === selector.slice(1)),
  });
  const writes = [], logs = [];
  let init, changed;
  const storage = {
    local: { get(_, cb) { init = cb; }, set(values) { writes.push({ ...values }); } },
    onChanged: { addListener(cb) { changed = cb; } },
  };
  const window = new Element();
  window.onerror = window.onunhandledrejection = pageHandler;
  window.self = window.top = window;
  vm.runInNewContext(source, {
    window, document, chrome: { storage }, location: { href: 'https://fixture.invalid/example' },
    MutationObserver: class { observe() {} }, console: { log: (...args) => logs.push(args) },
    requestAnimationFrame(cb) { cb(); }, setTimeout() {},
  });
  return { window, document, root, policy, logs, writes, init, changed,
    badge: () => document.getElementById('ljq-ind'),
    hidden: (value, area = 'local') => changed({ badgeHidden: { newValue: value } }, area),
  };
}

test('content leaves page policy metadata intact', () => {
  const p = page();
  assert.ok(p.root.children.includes(p.policy));
});

test('visibility cycles leave no document input listeners or duplicate badges', () => {
  const p = page();
  p.init({});
  for (let i = 0; i < 100; i++) {
    p.hidden(true);
    assert.equal(p.badge(), undefined);
    p.hidden(false);
    p.hidden(false);
  }
  assert.equal(p.document.listeners.length, 0);
  assert.match(p.document.getElementById('ljq-ind-style').textContent, /#ljq-ind\s*\{[^}]*touch-action:\s*none/);
  assert.equal(p.root.children.filter(el => el.id === 'ljq-ind').length, 1);
});

test('only user close writes hidden; changes are local and restore the position', () => {
  const p = page();
  p.init({ badgePosition: { left: 10, top: 20 } });
  p.hidden(true, 'sync');
  assert.equal(p.badge()?.style.left, '10px');
  p.badge().querySelector('.ljq-ind-close').emit('click');
  p.hidden(true);
  assert.equal(p.badge(), undefined);
  p.changed({ badgePosition: { newValue: { left: 35, top: 42 } } }, 'local');
  p.hidden(false);
  assert.deepEqual(p.writes, [{ badgeHidden: true }]);
  assert.equal(p.badge().style.top, '42px');
});

test('local storage changes never write back, even when repeated', () => {
  const p = page();
  p.init({ badgeHidden: true, badgePosition: { left: 11, top: 22 } });
  p.hidden(false);
  p.hidden(true);
  p.hidden(false);
  assert.equal(p.writes.length, 0);
  assert.equal(p.badge().style.top, '22px');
});

test('a primary pointer drag captures only on the badge and persists exactly once', () => {
  const p = page();
  p.init({ badgePosition: { left: 10, top: 20 } });
  const badge = p.badge();
  const down = { clientX: 50, clientY: 60 };
  badge.emit('pointerdown', { ...down, target: badge.querySelector('.ljq-ind-close') });
  badge.emit('pointerdown', { ...down, button: 2 });
  assert.equal(badge.captured, undefined);
  badge.emit('pointerdown', down);
  assert.equal(badge.captured, 1);
  badge.emit('pointermove', { clientX: 52, clientY: 62 });
  assert.equal(badge.style.left, '10px');
  badge.emit('pointermove', { pointerId: 2, clientX: 80, clientY: 70 });
  assert.equal(badge.style.left, '10px');
  badge.emit('pointermove', { clientX: 56, clientY: 72 });
  badge.emit('pointerup');
  badge.emit('lostpointercapture');
  badge.emit('click');
  assert.equal(p.document.querySelectorAll('.tmwd-bridge-notice').length, 0);
  assert.equal(p.writes.length, 1);
  assert.deepEqual({ ...p.writes[0].badgePosition }, { left: 16, top: 32 });
});

test('cancelled or interrupted drags never save or prevent a new click', () => {
  const p = page();
  p.init({});
  const badge = p.badge();
  for (const event of ['pointercancel', 'lostpointercapture']) {
    badge.emit('pointerdown', { clientX: 10, clientY: 20 });
    badge.emit('pointermove', { clientX: 15, clientY: 30 });
    badge.emit(event);
    badge.emit('pointerup');
  }
  assert.equal(p.writes.length, 0);
  badge.emit('pointerdown', { clientX: 10, clientY: 20 });
  badge.emit('pointerup');
  badge.emit('click');
  assert.equal(p.document.querySelectorAll('.tmwd-bridge-notice').length, 1);
});

test('new visibility and position changes win over an old initial read', () => {
  const p = page();
  p.hidden(true);
  p.changed({ badgePosition: { newValue: { left: 12, top: 19 } } }, 'local');
  p.init({ badgeHidden: false, badgePosition: { left: 40, top: 50 } });
  assert.equal(p.badge(), undefined);
  p.hidden(false);
  assert.equal(p.badge().style.left, '12px');
  assert.equal(p.writes.length, 0);
});

test('badge labels and click notice do not claim connectivity or echo the URL', () => {
  const p = page();
  p.init({});
  const badge = p.badge();
  badge.emit('click');
  const [notice] = p.document.querySelectorAll('.tmwd-bridge-notice');
  const text = [badge.title, badge['aria-label'], notice.innerHTML,
    notice.querySelector('.tmwd-bridge-notice-message')?.textContent].join(' ');
  assert.doesNotMatch(text, /connected|已连接|会话活跃|fixture\.invalid/i);
});

test('showing a badge notice never removes same-class page content', () => {
  const p = page();
  p.init({});
  const existing = new Element();
  existing.className = 'tmwd-bridge-notice';
  p.root.appendChild(existing);
  p.badge().emit('click');
  p.badge().emit('click');
  const notices = p.document.querySelectorAll('.tmwd-bridge-notice');
  assert.ok(notices.includes(existing));
  assert.equal(notices.length, 2);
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
