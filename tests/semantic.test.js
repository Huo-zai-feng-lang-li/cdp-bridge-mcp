import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/cdp_bridge/tmwd_cdp_bridge/semantic.js', import.meta.url), 'utf8');

class FakeElement {
  constructor(tagName = 'button', options = {}) {
    this.tagName = tagName.toUpperCase();
    this.type = options.type || '';
    this.id = options.id || '';
    this.textContent = options.text || '';
    this.innerText = options.text || '';
    this.value = options.value || '';
    this.maxLength = options.maxLength ?? -1;
    this.attributes = new Map(Object.entries(options.attributes || {}));
    this.style = { display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto', ...(options.style || {}) };
    this.rect = { x: 0, y: 10, width: 100, height: 20, ...(options.rect || {}) };
    this.parentElement = options.parent || null;
    this.ownerDocument = options.document || null;
    this.isConnected = options.isConnected !== false;
    this.disabled = Boolean(options.disabled);
    this.readOnly = Boolean(options.readOnly);
    this.isContentEditable = Boolean(options.contentEditable);
    this.labels = [];
    this.children = [];
    this.events = [];
    this.onScroll = options.onScroll || null;
    this.onKeydown = options.onKeydown || null;
    this.onKeypress = options.onKeypress || null;
    this.onClick = options.onClick || null;
    this.requestSubmitCount = 0;
  }
  getAttribute(name) { return this.attributes.has(name) ? String(this.attributes.get(name)) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  matches(selector) {
    if (selector === ':disabled') return Boolean(this.disabled || this.closest('fieldset[disabled]'));
    return false;
  }
  getRootNode() { return this.ownerDocument || { host: null }; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  closest(selector) {
    let current = this.parentElement;
    while (current) {
      if (selector.includes('form') && current.tagName === 'FORM') return current;
      if (selector.includes('fieldset[disabled]') && current.tagName === 'FIELDSET' && current.hasAttribute('disabled')) return current;
      if (selector.includes('.el-') && current.hasAttribute('data-wrapper')) return current;
      if (selector.includes('#ljq-ind') && current.id === 'ljq-ind') return current;
      if (selector.includes('[hidden]') && current.hasAttribute('hidden')) return current;
      if (selector.includes('[inert]') && current.hasAttribute('inert')) return current;
      if (selector.includes('aria-hidden') && current.getAttribute('aria-hidden') === 'true') return current;
      current = current.parentElement;
    }
    return null;
  }
  getBoundingClientRect() { return { ...this.rect, left: this.rect.x, top: this.rect.y, bottom: this.rect.y + this.rect.height, right: this.rect.x + this.rect.width }; }
  scrollIntoView() { if (this.onScroll) this.onScroll(this); }
  focus() { this.focused = true; }
  dispatchEvent(event) {
    this.events.push(event);
    if (event.type === 'keydown' && this.onKeydown) this.onKeydown(event);
    if (event.type === 'keypress' && this.onKeypress) this.onKeypress(event);
    if (event.type === 'click' && this.onClick) this.onClick(event);
    if (event.bubbles && this.parentElement) this.parentElement.dispatchEvent(event);
    return true;
  }
  click() { this.dispatchEvent({ type: 'click', bubbles: true }); }
}
class FakeInput extends FakeElement {}
class FakeTextArea extends FakeElement {}
class FakeForm extends FakeElement {
  constructor(options = {}) { super('form', options); this.requestSubmitCount = 0; }
  requestSubmit() { this.requestSubmitCount += 1; }
}
class FakeDocument {
  constructor(controls) {
    this.controls = controls; this.title = 'Test';
    this.body = { innerText: 'Test page', querySelectorAll: () => [] };
    for (const control of controls) control.ownerDocument = this;
  }
  querySelectorAll(selector) {
    if (selector.includes('button') || selector.includes('input') || selector.includes('[role=') || selector.includes('[onclick]')) return this.controls;
    return [];
  }
  getElementById() { return null; }
}

function EventCtor(type, options = {}) {
  return { type, ...options, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
}
function createOperation(controls, overrides = {}) {
  const document = new FakeDocument(controls);
  const context = {
    document, location: { href: 'https://example.test/' }, innerHeight: 100, innerWidth: 100,
    setTimeout, clearTimeout, console,
    crypto: { getRandomValues(bytes) { bytes.fill(7); return bytes; } },
    addEventListener() {}, getComputedStyle(element) { return element.style; },
    HTMLInputElement: FakeInput, HTMLTextAreaElement: FakeTextArea,
    PointerEvent: EventCtor, MouseEvent: EventCtor, KeyboardEvent: EventCtor, InputEvent: EventCtor, Event: EventCtor,
    ...overrides
  };
  context.globalThis = context;
  context.window = context;
  vm.createContext(context);
  new vm.Script(`${source}
this.semanticPageOperation = semanticPageOperation;`).runInContext(context);
  return { context, run: request => context.semanticPageOperation(request) };
}

async function observeAndAct(control, action, value) {
  const { run } = createOperation([control]);
  const observed = await run({ method: 'observe', limit: 10 });
  const result = await run({ method: 'act', page_revision: observed.page_revision, ref: 'e1', action, value }); return { run, observed, result };
}

test('does not expose controls under a transparent ancestor', async () => {
  const parent = new FakeElement('div', { style: { opacity: '0' } });
  const button = new FakeElement('button', { text: 'Hidden action', parent });
  const { run } = createOperation([button]);
  const result = await run({ method: 'observe', limit: 10 });
  assert.equal(result.controls.length, 0);
});

test('does not expose controls with pointer-events disabled', async () => {
  const button = new FakeElement('button', { text: 'Blocked action', style: { pointerEvents: 'none' } });
  const { run } = createOperation([button]);
  const result = await run({ method: 'observe', limit: 10 });
  assert.equal(result.controls.length, 0);
});

test('allows a pointer-events auto descendant', async () => {
  const parent = new FakeElement('div', { style: { pointerEvents: 'none' } });
  const button = new FakeElement('button', { text: 'Allowed action', parent, style: { pointerEvents: 'auto' } });
  const { run } = createOperation([button]);
  const result = await run({ method: 'observe', limit: 10 });
  assert.equal(result.controls.length, 1);
});

test('does not expose controls inside inert content', async () => {
  const parent = new FakeElement('div', { attributes: { inert: '' } });
  const button = new FakeElement('button', { text: 'Inert action', parent });
  const { run } = createOperation([button]);
  const result = await run({ method: 'observe', limit: 10 });
  assert.equal(result.controls.length, 0);
});

test('does not expose controls inside the extension container', async () => {
  const parent = new FakeElement('div', { id: 'ljq-ind' });
  const button = new FakeElement('button', { text: 'Extension action', parent });
  const { run } = createOperation([button]);
  const result = await run({ method: 'observe', limit: 10 });
  assert.equal(result.controls.length, 0);
});

test('honors shadow host visibility', async () => {
  const host = new FakeElement('div', { style: { opacity: '0' } });
  const button = new FakeElement('button', { text: 'Shadow action' });
  const { run } = createOperation([button]);
  button.ownerDocument = { host };
  const result = await run({ method: 'observe', limit: 10 });
  assert.equal(result.controls.length, 0);
});

test('rejects read-only fills without changing the value', async () => {
  const input = new FakeInput('input', { type: 'text', value: 'old', readOnly: true });
  const { result } = await observeAndAct(input, 'fill', 'new');
  assert.equal(result.status, 'error');
  assert.equal(input.value, 'old');
});

test('rejects invalid number fills without clearing the value', async () => {
  for (const value of ['abc', '1.', '1e999']) {
    const input = new FakeInput('input', { type: 'number', value: '42' });
    const { result } = await observeAndAct(input, 'fill', value);
    assert.equal(result.status, 'error');
    assert.equal(input.value, '42');
  }
});

test('normalizes valid number fills without browser sanitization loss', async () => {
  for (const [value, expected] of [['1.0', '1.0'], ['1e3', '1e3'], [' 42 ', '42']]) {
    const input = new FakeInput('input', { type: 'number', value: '0' });
    const { result } = await observeAndAct(input, 'fill', value);
    assert.equal(result.status, 'success');
    assert.equal(input.value, expected);
  }
});

test('rejects maxLength overflow for text and textarea without writing', async () => {
  for (const [Control, tag] of [[FakeInput, 'input'], [FakeTextArea, 'textarea']]) {
    const control = new Control(tag, { type: 'text', value: 'old', maxLength: 3 });
    const { result } = await observeAndAct(control, 'fill', 'abcd');
    assert.equal(result.status, 'error');
    assert.equal(control.value, 'old');
  }
});

test('uses UTF-16 maxLength boundaries and leaves default unlimited', async () => {
  const zero = new FakeInput('input', { type: 'text', value: 'old', maxLength: 0 });
  const zeroResult = await observeAndAct(zero, 'fill', 'x');
  assert.equal(zeroResult.result.status, 'error');
  assert.equal(zero.value, 'old');

  const utf16 = new FakeInput('input', { type: 'text', value: 'old', maxLength: 2 });
  const utf16Result = await observeAndAct(utf16, 'fill', '😀a');
  assert.equal(utf16Result.result.status, 'error');
  assert.equal(utf16.value, 'old');

  const unlimited = new FakeInput('input', { type: 'text', value: 'old', maxLength: -1 });
  const unlimitedResult = await observeAndAct(unlimited, 'fill', 'abcdef');
  assert.equal(unlimitedResult.result.status, 'success');
  assert.equal(unlimited.value, 'abcdef');
});

test('fill emits composed input and change events', async () => {
  const input = new FakeInput('input', { type: 'text', value: 'old' });
  const { result } = await observeAndAct(input, 'fill', 'new');
  assert.equal(result.status, 'success');
  assert.equal(input.events.some(event => event.type === 'input' && event.composed), true);
  assert.equal(input.events.some(event => event.type === 'change'), true);
});

test('rejects clicks inside a disabled fieldset', async () => {
  const fieldset = new FakeElement('fieldset', { attributes: { disabled: '' } });
  const button = new FakeElement('button', { text: 'Disabled action', parent: fieldset });
  const { run } = createOperation([button]);
  const observed = await run({ method: 'observe', limit: 10 });
  assert.equal(observed.controls[0].disabled, true);
  const result = await run({ method: 'act', page_revision: observed.page_revision, ref: 'e1', action: 'click' });
  assert.equal(result.status, 'error');
  assert.equal(button.events.length, 0);
});

test('keeps first legend controls enabled in a disabled fieldset', async () => {
  const fieldset = new FakeElement('fieldset', { attributes: { disabled: '' } });
  const legend = new FakeElement('legend', { parent: fieldset });
  const button = new FakeElement('button', { text: 'Legend action', parent: legend });
  button.matches = selector => selector === ':disabled' ? false : false;
  const { run } = createOperation([button]);
  const observed = await run({ method: 'observe', limit: 10 });
  assert.equal(observed.controls[0].disabled, false);
  const result = await run({ method: 'act', page_revision: observed.page_revision, ref: 'e1', action: 'click' });
  assert.equal(result.status, 'success');
});

test('does not submit a form when Enter was prevented', async () => {
  const form = new FakeForm();
  const input = new FakeInput('input', { type: 'text', parent: form, onKeydown: event => event.preventDefault() });
  const { result } = await observeAndAct(input, 'press', 'Enter');
  assert.equal(result.status, 'success');
  assert.equal(form.requestSubmitCount, 0);
  assert.equal(input.events.find(event => event.type === 'keydown').composed, true);
  assert.equal(input.events.some(event => event.type === 'keypress'), false);
});

test('does not submit textarea Enter or canceled keypress', async () => {
  const textareaForm = new FakeForm();
  const textarea = new FakeTextArea('textarea', { parent: textareaForm });
  const textareaRun = createOperation([textarea]);
  const textareaObserved = await textareaRun.run({ method: 'observe', limit: 10 });
  const textareaResult = await textareaRun.run({ method: 'act', page_revision: textareaObserved.page_revision, ref: 'e1', action: 'press', value: 'Enter' });
  assert.equal(textareaResult.status, 'success');
  assert.equal(textareaForm.requestSubmitCount, 0);

  const inputForm = new FakeForm();
  const input = new FakeInput('input', { type: 'text', parent: inputForm, onKeypress: event => event.preventDefault() });
  const inputRun = createOperation([input]);
  const inputObserved = await inputRun.run({ method: 'observe', limit: 10 });
  const inputResult = await inputRun.run({ method: 'act', page_revision: inputObserved.page_revision, ref: 'e1', action: 'press', value: 'Enter' });
  assert.equal(inputResult.status, 'success');
  assert.equal(inputForm.requestSubmitCount, 0);
});

test('keeps only eight semantic revisions', async () => {
  let seed = 0;
  const button = new FakeElement('button', { text: 'Revision action' });
  const { run, context } = createOperation([button], { crypto: { getRandomValues(bytes) { bytes.fill(seed++); return bytes; } } });
  for (let i = 0; i < 9; i++) await run({ method: 'observe', limit: 10 });
  assert.equal(context.__cdpBridgeSemanticStateV1.size, 8);
});

test('does not duplicate select wrapper clicks', async () => {
  let wrapperClicks = 0;
  const wrapper = new FakeElement('div', { attributes: { 'data-wrapper': '' }, onClick: () => { wrapperClicks += 1; } });
  const input = new FakeInput('input', { type: 'text', parent: wrapper });
  const { result } = await observeAndAct(input, 'click');
  assert.equal(result.status, 'success');
  assert.equal(wrapperClicks, 1);
});

test('recomputes pointer coordinates after scrolling an observed target', async () => {
  const button = new FakeElement('button', { text: 'Far action', rect: { y: 1000 }, onScroll: element => { element.rect.y = 10; } });
  const { run } = createOperation([button]);
  const observed = await run({ method: 'observe', limit: 10 });
  const result = await run({ method: 'act', page_revision: observed.page_revision, ref: 'e1', action: 'click' });
  assert.equal(result.status, 'success');
  const down = button.events.find(event => event.type === 'mousedown');
  assert.equal(down.clientY, 20);
});

test('rejects an observed target after it is disconnected', async () => {
  const button = new FakeElement('button', { text: 'Disposable action' });
  const { run } = createOperation([button]);
  const observed = await run({ method: 'observe', limit: 10 });
  button.isConnected = false;
  const result = await run({ method: 'act', page_revision: observed.page_revision, ref: 'e1', action: 'click' });
  assert.equal(result.status, 'stale');
});
