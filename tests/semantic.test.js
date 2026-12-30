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
class FakeOption extends FakeElement {
  constructor(options = {}) {
    super('option', { text: options.text, value: options.value, disabled: options.disabled, parent: options.parent });
    this.label = options.label || '';
  }
}
class FakeSelect extends FakeElement {
  constructor(options = {}) {
    super('select', options);
    this.multiple = Boolean(options.multiple);
    this.options = (options.options || []).map(entry => {
      const option = entry instanceof FakeOption ? entry : new FakeOption(entry);
      if (!option.parentElement) option.parentElement = this;
      return option;
    });
    const selectedIndex = this.options.findIndex(option => option.value === this.value);
    this._selectedIndex = selectedIndex >= 0 ? selectedIndex : (this.options.length ? 0 : -1);
    if (selectedIndex < 0 && this._selectedIndex >= 0) this.value = this.options[this._selectedIndex].value;
  }
  get selectedIndex() { return this._selectedIndex; }
  set selectedIndex(index) {
    const option = this.options[index];
    if (option) {
      this._selectedIndex = index;
      this.value = option.value;
    }
  }
}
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
  assert.equal(result.status, 'error');
  assert.equal(result.code, 'stale');
});

test('fills a select by option value and keeps the revision usable', async () => {
  const select = new FakeSelect({ value: 'bj', options: [
    { value: 'bj', text: '北京' },
    { value: 'sh', text: '上海' },
    { value: 'gz', text: '广州' }
  ] });
  const { run, observed, result } = await observeAndAct(select, 'fill', 'sh');
  assert.equal(result.status, 'success');
  assert.equal(observed.controls[0].role, 'combobox');
  assert.equal(observed.controls[0].value, 'bj');
  assert.equal(select.value, 'sh');
  assert.equal(select.selectedIndex, 1);
  assert.deepEqual(select.events.map(event => event.type), ['input', 'change']);
  assert.equal(select.events.every(event => event.bubbles), true);
  assert.equal(select.events[0].composed, true);
  assert.equal(result.target_after.value, 'sh');
  assert.equal(result.requires_observe, false);

  const again = await run({ method: 'act', page_revision: observed.page_revision, ref: 'e1', action: 'fill', value: 'gz' });
  assert.equal(again.status, 'success');
  assert.equal(select.value, 'gz');
  assert.equal(select.selectedIndex, 2);
  assert.equal(again.target_after.value, 'gz');
  assert.deepEqual(select.events.map(event => event.type), ['input', 'change', 'input', 'change']);
});

test('fills a select by normalized option label', async () => {
  const select = new FakeSelect({ value: 'bj', options: [
    { value: 'bj', text: '北京' },
    { value: 'sh', text: ' 上海 ' }
  ] });
  const { result } = await observeAndAct(select, 'fill', '上海');
  assert.equal(result.status, 'success');
  assert.equal(select.value, 'sh');
  assert.equal(select.selectedIndex, 1);
  assert.equal(result.target_after.value, 'sh');
});

test('prefers option value over a matching option label', async () => {
  const select = new FakeSelect({ value: 'bj', options: [
    { value: 'bj', text: '北京' },
    { value: 'sh', text: '上海' },
    { value: 'other', text: 'sh' }
  ] });
  const { result } = await observeAndAct(select, 'fill', 'sh');
  assert.equal(result.status, 'success');
  assert.equal(select.value, 'sh');
  assert.equal(select.selectedIndex, 1);
});

test('rejects missing select options without changing the value', async () => {
  for (const value of ['missing', '不存在']) {
    const select = new FakeSelect({ value: 'bj', options: [
      { value: 'bj', text: '北京' },
      { value: 'sh', text: '上海' }
    ] });
    const { result } = await observeAndAct(select, 'fill', value);
    assert.equal(result.status, 'error');
    assert.equal(result.error, 'Option not found in select.');
    assert.equal(select.value, 'bj');
    assert.equal(select.events.length, 0);
  }
});

test('rejects ambiguous select option labels without changing the value', async () => {
  const select = new FakeSelect({ value: 'bj', options: [
    { value: 'bj', text: '北京' },
    { value: 'sh1', text: '上海' },
    { value: 'sh2', text: ' 上海 ' }
  ] });
  const { result } = await observeAndAct(select, 'fill', '上海');
  assert.equal(result.status, 'error');
  assert.match(result.error, /value/i);
  assert.equal(select.value, 'bj');
  assert.equal(select.selectedIndex, 0);
  assert.equal(select.events.length, 0);
});

test('rejects disabled select options without changing the value', async () => {
  const optionCases = [
    { value: 'sh', text: '上海', disabled: true },
    { value: 'sh', text: '上海', parent: new FakeElement('optgroup', { disabled: true }) }
  ];
  for (const option of optionCases) {
    const select = new FakeSelect({ value: 'bj', options: [
      { value: 'bj', text: '北京' },
      option
    ] });
    const { result } = await observeAndAct(select, 'fill', 'sh');
    assert.equal(result.status, 'error');
    assert.equal(result.error, 'Option is disabled.');
    assert.equal(select.value, 'bj');
    assert.equal(select.selectedIndex, 0);
    assert.equal(select.events.length, 0);
  }
});

test('rejects fill on a disabled select', async () => {
  const select = new FakeSelect({ value: 'bj', disabled: true, options: [
    { value: 'bj', text: '北京' },
    { value: 'sh', text: '上海' }
  ] });
  const { observed, result } = await observeAndAct(select, 'fill', 'sh');
  assert.equal(observed.controls[0].disabled, true);
  assert.equal(result.status, 'error');
  assert.equal(result.error, 'Target is disabled.');
  assert.equal(select.value, 'bj');
  assert.equal(select.selectedIndex, 0);
  assert.equal(select.events.length, 0);
});

test('rejects multiple select fills without changing the selection', async () => {
  const select = new FakeSelect({ value: 'bj', multiple: true, options: [
    { value: 'bj', text: '北京' },
    { value: 'sh', text: '上海' }
  ] });
  const { result } = await observeAndAct(select, 'fill', 'sh');
  assert.equal(result.status, 'error');
  assert.equal(result.error, 'Multiple select is not supported for fill.');
  assert.equal(select.value, 'bj');
  assert.equal(select.selectedIndex, 0);
  assert.equal(select.events.length, 0);
});

test('selects the matched duplicate-value option by index', async () => {
  const select = new FakeSelect({ value: 'bj', options: [
    { value: 'bj', text: '北京' },
    { value: 'sh', text: '上海' },
    { value: 'sh', text: '沪' }
  ] });
  const { result } = await observeAndAct(select, 'fill', '沪');
  assert.equal(result.status, 'success');
  assert.equal(select.selectedIndex, 2);
  assert.equal(select.value, 'sh');
  assert.equal(result.target_after.value, 'sh');
});

test('keeps plain text input fill behavior unchanged', async () => {
  const input = new FakeInput('input', { type: 'text', value: 'old' });
  const { result } = await observeAndAct(input, 'fill', 'new');
  assert.equal(result.status, 'success');
  assert.equal(input.value, 'new');
  assert.deepEqual(input.events.map(event => event.type), ['input', 'change']);
  assert.equal(input.events[0].composed, true);
  assert.equal(result.target_after.value, 'new');
});

function normalizingInput(type, initial, normalize) {
  const input = new FakeInput('input', { type, value: initial });
  let cur = initial;
  Object.defineProperty(input, 'value', {
    configurable: true,
    get() { return cur; },
    set(v) { cur = normalize(String(v)); }
  });
  return input;
}
const firedFormEvents = el => el.events.filter(e => e.type === 'input' || e.type === 'change');

test('fill restores date/time values wiped by browser normalization and emits no events', async () => {
  const cases = [['date', '2026-12-29', 'not-a-date', /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/], ['time', '12:30', '25:99', /^([01]\d|2[0-3]):[0-5]\d$/]];
  for (const [type, initial, bad, re] of cases) {
    const input = normalizingInput(type, initial, v => re.test(v) ? v : '');
    const { result } = await observeAndAct(input, 'fill', bad);
    assert.equal(result.status, 'error');
    assert.equal(input.value, initial);
    assert.equal(firedFormEvents(input).length, 0);
  }
});

test('fill accepts valid date/time and uppercase hex color normalization', async () => {
  const d = normalizingInput('date', '', v => v);
  assert.equal((await observeAndAct(d, 'fill', '2027-01-02')).result.status, 'success');
  assert.equal(d.value, '2027-01-02');
  const c = normalizingInput('color', '#336699', v => /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : '#336699');
  assert.equal((await observeAndAct(c, 'fill', '#FF0000')).result.status, 'success');
  assert.equal(c.value, '#ff0000');
});

test('fill rejects clamped range values and restores prior value without events', async () => {
  for (const bad of ['9999', '-10', 'not-a-number']) {
    const r = normalizingInput('range', '10', v => Number.isNaN(Number(v)) ? '50' : String(Math.min(100, Math.max(0, Number(v)))));
    const { result } = await observeAndAct(r, 'fill', bad);
    assert.equal(result.status, 'error');
    assert.equal(r.value, '10');
    assert.equal(firedFormEvents(r).length, 0);
  }
  const ok = normalizingInput('range', '10', v => String(Number(v)));
  assert.equal((await observeAndAct(ok, 'fill', '42')).result.status, 'success');
  assert.equal(ok.value, '42');
});

test('fill rejects invalid email/url failing checkValidity and restores previous value', async () => {
  const email = new FakeInput('input', { type: 'email', value: 'ok@example.com' });
  email.checkValidity = () => email.value.includes('@') && !email.value.includes(' ');
  const { result } = await observeAndAct(email, 'fill', 'bad email');
  assert.equal(result.status, 'error');
  assert.equal(email.value, 'ok@example.com');
  assert.equal(firedFormEvents(email).length, 0);
});

test('scroll on a plain button ref scrolls the window and supports zero pixels', async () => {
  const btn = new FakeElement('button', { text: 'Scroll me' });
  const { context, run } = createOperation([btn]);
  context.document.documentElement = { scrollHeight: 4000 };
  context.scrollY = 0;
  context.scrollTo = ({ top }) => { context.scrollY = top; };
  context.scrollBy = ({ top }) => { context.scrollY += top; };
  const obs = await run({ method: 'observe', limit: 5 });
  assert.equal((await run({ method: 'act', page_revision: obs.page_revision, ref: 'e1', action: 'scroll', value: 'bottom' })).status, 'success');
  assert.equal(context.scrollY, 4000);
  await run({ method: 'act', page_revision: obs.page_revision, ref: 'e1', action: 'scroll', value: '0' });
  assert.equal(context.scrollY, 4000);
  await run({ method: 'act', page_revision: obs.page_revision, ref: 'e1', action: 'scroll', value: '-300' });
  assert.equal(context.scrollY, 3700);
  assert.equal(btn.scrollTop || 0, 0);
});

test('scroll on a button inside a scroll container scrolls nearest scrollable ancestor', async () => {
  const box = new FakeElement('div', { style: { overflowY: 'auto' } });
  box.scrollHeight = 2200; box.clientHeight = 200; box.scrollTop = 0;
  const btn = new FakeElement('button', { text: 'Inner button', parent: box });
  const { context, run } = createOperation([btn]);
  context.scrollY = 0;
  context.scrollTo = ({ top }) => { context.scrollY = top; };
  context.scrollBy = ({ top }) => { context.scrollY += top; };
  const obs = await run({ method: 'observe', limit: 5 });
  await run({ method: 'act', page_revision: obs.page_revision, ref: 'e1', action: 'scroll', value: 'bottom' });
  assert.equal(box.scrollTop, 2200);
  assert.equal(context.scrollY, 0);
});
