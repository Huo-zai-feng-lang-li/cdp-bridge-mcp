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
    this.className = options.className || '';
    this.classList = { contains: name => this.className.split(/\s+/).includes(name) };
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
    this.onClick = options.onClick || null;
    this.requestSubmitCount = 0;
  }
  getAttribute(name) { return this.attributes.has(name) ? String(this.attributes.get(name)) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  hasAttributes() { return this.attributes.size > 0 || !!this.id || !!this.className; }
  matches(selector) {
    if (selector === ':disabled') return Boolean(this.disabled || this.closest('fieldset[disabled]'));
    return false;
  }
  getRootNode() { return this.ownerDocument || { host: null }; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  closest(selector) {
    let current = this;
    while (current) {
      if (selector.includes('form') && current.tagName === 'FORM') return current;
      if (selector.includes('fieldset[disabled]') && current.tagName === 'FIELDSET' && current.hasAttribute('disabled')) return current;
      if (selector.includes('.el-') && current.hasAttribute('data-wrapper')) return current;
      if (selector.includes('#ljq-ind') && current.id === 'ljq-ind') return current;
      if (selector.includes('#cdp-bridge-hud-root') && current.id === 'cdp-bridge-hud-root') return current;
      if (selector.includes('[hidden]') && current.hasAttribute('hidden')) return current;
      if (selector.includes('[inert]') && current.hasAttribute('inert')) return current;
      if (selector.includes('aria-hidden') && current.getAttribute('aria-hidden') === 'true') return current;
      current = current.parentElement;
    }
    return null;
  }
  getBoundingClientRect() { return { ...this.rect, left: this.rect.x, top: this.rect.y, bottom: this.rect.y + this.rect.height, right: this.rect.x + this.rect.width }; }
  scrollIntoView() { if (this.onScroll) this.onScroll(this); }
  focus() {
    this.focused = true;
    for (let node = this; node; node = node.ownerDocument.host) node.ownerDocument.activeElement = node;
    this.onFocus?.(this);
  }
  dispatchEvent(event) {
    this.events.push(event);
    if (!event.target) {
      event.target = this;
      let root = this.ownerDocument;
      while (root?.host) root = root.host.ownerDocument;
      root?.emit?.(event.type, this, event);
    }
    this.onEvent?.(event);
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
    if (selector === '*') return this.controls;
    if (selector.includes('button, a[href]')) return this.controls.filter(el => !el.passive);
    return [];
  }
  elementFromPoint(x, y) {
    return this.controls.find(el => {
      const r = el.getBoundingClientRect();
      return el.isConnected && x >= r.left && y >= r.top && x < r.right && y < r.bottom;
    }) || null;
  }
  getElementById() { return null; }
}

function EventCtor(type, options = {}) {
  return { type, ...options, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
}
function createOperation(controls, overrides = {}) {
  const document = new FakeDocument(controls);
  const listeners = new Map();
  let seed = 0;
  document.emit = (type, target, metadata = {}) => {
    const event = { type, target, composedPath: () => [target], ...metadata };
    for (const fn of listeners.get(type) || []) fn(event);
  };
  const context = {
    document, location: { href: 'https://example.test/' }, innerHeight: 100, innerWidth: 100,
    console,
    crypto: { getRandomValues(bytes) { bytes.fill(++seed); return bytes; } },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    getComputedStyle(element) { return element.style; },
    HTMLInputElement: FakeInput, HTMLTextAreaElement: FakeTextArea,
    InputEvent: EventCtor, Event: EventCtor,
    ...overrides
  };
  context.globalThis = context;
  context.window = context;
  vm.createContext(context);
  new vm.Script(`${source}
this.semanticPageOperation = semanticPageOperation;`).runInContext(context);
  const run = request => context.semanticPageOperation({ native: true, ...request });
  return { context, run, document };
}

export { FakeElement, FakeInput, FakeTextArea, FakeSelect, FakeForm, FakeDocument, createOperation };
