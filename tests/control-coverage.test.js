import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeElement, FakeSelect, createOperation } from './semantic-fixture.js';

test('exposes a hittable listbox option without a pointer cursor or a tab stop', async () => {
  const list = new FakeElement('div', { attributes: { role: 'listbox' } });
  const options = ['Plain', 'Pointer', 'Focusable'].map((text, i) => new FakeElement('div', {
    text, parent: list, rect: { y: 10 + 25 * i },
    attributes: { role: 'option', tabindex: i === 2 ? '0' : '-1' },
    style: { cursor: i === 1 ? 'pointer' : 'auto' }
  }));
  const { run, document } = createOperation(options);
  // FakeDocument otherwise returns every control for the candidate selector, hiding omissions.
  document.querySelectorAll = selector => selector === '*' || /\[role=["']?option["']?\]/.test(selector)
    ? options : options.filter(el => selector.includes('[tabindex]') && el.getAttribute('tabindex') === '0');
  const { controls, page_revision } = await run({ method: 'observe' });
  assert.deepEqual(Array.from(controls, c => c.name).sort(), ['Focusable', 'Plain', 'Pointer']);
  const plain = controls.find(c => c.name === 'Plain');
  assert.equal(plain.role, 'option');
  const click = await run({ method: 'act', action: 'click', ref: plain.ref, page_revision });
  assert.equal(click.status, 'success');
  assert.equal(document.elementFromPoint(click._native.x, click._native.y), options[0]);
});

test('does not duplicate a role=option as its clickable caption', async () => {
  const option = new FakeElement('div', { text: 'English', attributes: { role: 'option' } });
  const caption = new FakeElement('span', { parent: option, text: 'English', attributes: { tabindex: '0' } });
  const closest = option.closest.bind(option);
  option.closest = selector => selector.includes('[role="option"]') ? option : closest(selector);
  const { controls } = await createOperation([option, caption]).run({ method: 'observe' });
  assert.deepEqual(Array.from(controls, c => c.role), ['option']);
});

test('option discovery still excludes hidden, inert and collapsed choices', async () => {
  const options = [{ attributes: { hidden: '' } }, { attributes: { 'aria-hidden': 'true' } },
    { attributes: { inert: '' } }, { style: { opacity: '0' } }].map(config => new FakeElement('div', {
    parent: new FakeElement('div', config), attributes: { role: 'option', tabindex: '-1' }
  }));
  options.push(new FakeElement('div', { attributes: { role: 'option' }, rect: { height: 0 } }));
  assert.equal((await createOperation(options).run({ method: 'observe' })).total_controls, 0);
});

function languagePicker(wrapping = true) {
  const shell = new FakeElement('div');
  const label = new FakeElement('label', { parent: shell, text: 'English', attributes: { for: 'lang' } });
  const caption = new FakeElement('span', { parent: label, text: 'English' });
  const select = new FakeSelect({
    parent: wrapping ? label : shell, id: 'lang', attributes: { 'aria-label': 'Language' },
    style: { position: 'absolute', opacity: '0' },
    options: [{ value: 'en', text: 'English' }, { value: 'fr', text: 'French' }]
  });
  shell.childNodes = shell.children = wrapping ? [label] : [label, select];
  label.childNodes = label.children = wrapping ? [caption, select] : [caption];
  label.contains = node => label.children.includes(node);
  label.control = select;
  select.checkVisibility = ({ checkOpacity, opacityProperty } = {}) => !checkOpacity && !opacityProperty;
  select.textContent = select.innerText = 'EnglishFrench';
  if (wrapping) label.textContent = label.innerText = caption.textContent + select.textContent;
  for (const node of [shell, label, caption, select]) node.nodeType = 1;
  select.labels = [label];
  const env = createOperation([select]);
  caption.childNodes = [{ nodeType: 3, textContent: 'English', rects: [{ left: 5, right: 49, top: 13, bottom: 27 }] }];
  env.document.createRange = () => ({
    setStart(node, offset) { this.node = node; this.start = offset; },
    setEnd(node, offset) { this.end = offset; },
    getClientRects() {
      return this.node.rects ?? [{ left: this.start * 8, right: this.end * 8, top: 13, bottom: 27 }];
    }
  });
  return { label, caption, select, ...env };
}

test('a transparent native select over a visible language label can be observed and filled', async () => {
  const { run, document, select } = languagePicker();
  assert.equal(document.elementFromPoint(50, 20), select);
  const { controls, page_revision } = await run({ method: 'observe' });
  assert.equal(controls.length, 1);
  assert.equal(controls[0].role, 'combobox');
  const request = { action: 'fill', value: 'fr', page_revision, ref: controls[0].ref };
  assert.equal((await run({ ...request, method: 'act' })).status, 'success');
  assert.equal((await run({ ...request, method: 'finalize' })).target_after.value, 'fr');
  assert.equal(select.value, 'fr');
});

test('a small associated label at the left edge and the select must both hit the native picker', async () => {
  const { run, context, document, label, select } = languagePicker(false);
  Object.assign(context, { innerWidth: 1536, innerHeight: 682 });
  select.rect = { x: 869, y: 482, width: 110, height: 24 };
  label.rect = { x: 877, y: 482, width: 17, height: 24 };
  label.children = [];
  label.childNodes = [{ nodeType: 3, textContent: 'EN', rects: [{ left: 877, right: 894, top: 487, bottom: 501 }] }];
  const hit = document.elementFromPoint.bind(document);
  assert.equal(hit(924, 494), select);
  assert.equal(hit(885.5, 494), select);
  assert.equal((await run({ method: 'observe' })).total_controls, 1);
  document.elementFromPoint = (x, y) => x < 900 ? null : hit(x, y);
  assert.equal((await run({ method: 'observe' })).total_controls, 0, 'label covered');
  document.elementFromPoint = (x, y) => x > 889 ? null : hit(x, y);
  assert.equal((await run({ method: 'observe' })).total_controls, 0, 'only the label center is reachable');
});

test('a transparent select over only the blank part of a wide label stays hidden', async () => {
  const { run, context, document, label, select } = languagePicker(false);
  context.innerWidth = 320;
  label.rect.width = 300;
  label.children = [];
  label.childNodes = [{ nodeType: 3, textContent: 'EN', rects: [{ left: 0, right: 17, top: 13, bottom: 27 }] }];
  select.rect = { x: 120, y: 10, width: 60, height: 20 };
  assert.equal(document.elementFromPoint(150, 20), select);
  assert.equal((await run({ method: 'observe' })).total_controls, 0);
});

test('select hits on whitespace or padding do not substitute for a hit on the text', async () => {
  const { run, caption, document, select } = languagePicker();
  caption.style.whiteSpace = 'pre';
  caption.childNodes = [{ nodeType: 3, textContent: 'EN          ' }];
  document.elementFromPoint = x => x >= 20 ? select : null;
  assert.equal((await run({ method: 'observe' })).total_controls, 0);
});

test('an offscreen text-indent cannot turn a blank caption into a visible select', async () => {
  const { run, caption } = languagePicker();
  caption.style.textIndent = '-9999px';
  caption.childNodes[0].rects = [{ left: -9999, right: -9955, top: 13, bottom: 27 }];
  assert.equal((await run({ method: 'observe' })).total_controls, 0);
});

test('moving the text outside the picker invalidates a previous observation before fill', async () => {
  const { run, caption, select } = languagePicker();
  const { page_revision, controls } = await run({ method: 'observe' });
  caption.childNodes[0].rects = [];
  const result = await run({ method: 'act', action: 'fill', value: 'fr', page_revision, ref: controls[0].ref });
  assert.equal(result.code, 'stale');
  assert.equal(select.value, 'en');
  assert.equal(select.events.length, 0);
});

test('an associated label must still be visible when filling a transparent select', async () => {
  const { run, label, select } = languagePicker(false);
  delete select.checkVisibility;
  const { controls, page_revision } = await run({ method: 'observe' });
  assert.equal(controls.length, 1);
  label.style.opacity = '0';
  const result = await run({ method: 'act', action: 'fill', value: 'fr', page_revision, ref: controls[0].ref });
  assert.equal(result.status, 'error');
  assert.equal(select.value, 'en');
  assert.equal(select.events.length, 0);
});

test('transparent selects still require a visible wrapper and a real hit', async () => {
  for (const [reason, change] of Object.entries({
    bare: ({ select }) => { select.parentElement = null; select.labels = []; },
    noTextGeometry: ({ document }) => { delete document.createRange; },
    unrelated: ({ label }) => { label.control = null; },
    multiple: ({ select }) => { select.multiple = true; },
    listbox: ({ select }) => { select.size = 3; },
    disabled: ({ select }) => { select.disabled = true; },
    transparentAncestor: ({ label }) => { label.parentElement.style.opacity = '0'; },
    pointerlessAncestor: ({ label }) => { label.parentElement.style.pointerEvents = 'none'; },
    ownTextOnly: ({ label, select }) => {
      label.childNodes = label.children = [select];
      label.textContent = label.innerText = select.textContent;
    },
    hiddenCaption: ({ label, caption, select }) => {
      caption.style.visibility = 'hidden';
      label.innerText = select.innerText;
    },
    disjoint: ({ label, caption }) => { label.rect.x = caption.rect.x = 150; },
    hidden: ({ label }) => { label.attributes.set('aria-hidden', 'true'); },
    transparent: ({ label }) => { label.style.opacity = '0'; },
    inert: ({ label }) => { label.attributes.set('inert', ''); },
    invisible: ({ select }) => { select.style.visibility = 'hidden'; },
    unclickable: ({ select }) => { select.style.pointerEvents = 'none'; },
    covered: ({ document }) => { document.elementFromPoint = () => new FakeElement('div'); }
  })) {
    const env = languagePicker();
    change(env);
    assert.equal((await env.run({ method: 'observe' })).total_controls, 0, reason);
  }
});

test('a visible label does not expose other transparent controls', async () => {
  const label = new FakeElement('label', { text: 'Confirm' });
  const button = new FakeElement('button', { parent: label, text: 'Confirm', style: { opacity: '0' } });
  button.labels = [label];
  assert.equal((await createOperation([button]).run({ method: 'observe' })).total_controls, 0);
});
