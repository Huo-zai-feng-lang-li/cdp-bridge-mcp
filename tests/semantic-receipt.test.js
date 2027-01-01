import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeElement, FakeInput, FakeSelect, FakeDocument, createOperation } from './semantic-fixture.js';

async function session(controls, setup = () => {}) {
  const env = createOperation(controls);
  setup(env.document, env.context);
  const observed = await env.run({ method: 'observe', limit: 150 });
  assert.equal(observed.status, 'success', observed.error);
  function action(action, value, ref = 'e1') {
    const req = { action, value, ref, page_revision: observed.page_revision };
    return (method = 'act', nativeKey) => env.run({ ...req, method, nativeKey });
  }
  return { ...env, observed, action };
}

test('full overlay blocks pointer, key and fill, without stealing focus or dispatching events', async () => {
  const input = new FakeInput('input', { type: 'text', value: 'before' });
  const overlay = new FakeElement('div');
  const { action } = await session([input], doc => { doc.elementFromPoint = () => overlay; });
  for (const kind of ['click', 'hover', 'press', 'fill']) {
    const result = await action(kind, 'x')();
    assert.equal(result.status, 'error');
    assert.equal(result.code, 'blocked');
  }
  assert.equal(input.focused, undefined);
  assert.equal(input.events.length + overlay.events.length, 0);
  assert.equal(input.value, 'before');
});

test('intersects the viewport, accepts a child hit and rechecks after the pointer moved', async () => {
  const button = new FakeElement('button', { rect: { x: -94 } });
  const child = new FakeElement('span', { parent: button });
  const { action, document } = await session([button], doc => { doc.elementFromPoint = () => child; });
  for (const kind of ['click', 'hover']) {
    const act = action(kind);
    const prep = await act();
    assert.equal(prep._native.x, 3);
    assert.equal((await act('revalidate')).status, 'success');
    assert.equal(button.events.length, 0);
    assert.equal(button.focused, undefined);
    document.elementFromPoint = () => new FakeElement('div');
    assert.equal((await act('revalidate')).code, 'blocked');
    document.elementFromPoint = () => child;
  }
  button.rect.x = -200;
  assert.equal((await action('click')()).code, 'blocked');
});

test('nested open shadow controls require actual inner hits; HUD subtree is not traversed', async () => {
  const host = new FakeElement('div');
  const inner = new FakeElement('div');
  const hud = new FakeElement('div', { id: 'cdp-bridge-hud-root' });
  const button = new FakeElement('button', { text: 'Pause' });
  host.passive = inner.passive = hud.passive = true;
  host.shadowRoot = Object.assign(new FakeDocument([inner]), { host });
  inner.shadowRoot = Object.assign(new FakeDocument([button]), { host: inner });
  hud.shadowRoot = { querySelectorAll() { throw new Error('HUD must not be read'); } };
  const { observed, action, document } = await session([host, hud]);
  assert.equal(observed.controls.length, 1);
  assert.equal(observed.controls[0].name, 'Pause');
  assert.equal((await action('click')()).status, 'success');
  const press = action('press', 'Tab');
  assert.equal((await press())._native.key, 'Tab');
  assert.equal(document.activeElement, host);
  assert.equal((await press('revalidate')).status, 'success');
  inner.shadowRoot.activeElement = null;
  assert.equal((await press('revalidate')).code, 'blocked');
  inner.shadowRoot.elementFromPoint = () => new FakeElement('div');
  assert.equal((await action('click')()).code, 'blocked');
});

test('prioritizes a hittable fixed button over covered and offscreen controls without styling plain spans', async () => {
  const passive = Array.from({ length: 6000 }, () => Object.assign(new FakeElement('span'), { passive: true }));
  const far = Array.from({ length: 350 }, (_, n) => new FakeElement('button', { rect: { y: 1000 + n } }));
  const fixed = new FakeElement('button', { text: 'Last' });
  let styles = 0;
  const { observed } = await session([...passive, ...far, new FakeElement('button'), fixed], (doc, ctx) => {
    doc.elementFromPoint = () => fixed;
    ctx.getComputedStyle = el => { styles++; return el.style; };
  });
  assert.equal(observed.controls[0].name, 'Last');
  assert.equal(observed.controls.length, 150);
  assert.equal(observed.total_controls, 352);
  assert.equal(observed.truncated, true);
  assert.ok(styles < 1000, `Unnecessary style reads: ${styles}`);
});

test('moving the HUD and spotlighting a fill happen before writing, not after', async () => {
  const input = new FakeInput('input', { type: 'text', value: 'before' });
  const overlay = new FakeElement('div');
  const { context, action, document } = await session([input]);
  const checks = [];
  document.elementFromPoint = () => overlay;
  context.__cdpBridgeAvoidHud = bounds => { checks.push(bounds.y); document.elementFromPoint = () => input; };
  context.__cdpBridgeSpotlight = () => checks.push(input.value);
  const fill = action('fill', 'after');
  assert.equal((await fill()).status, 'success');
  assert.equal((await fill('finalize')).status, 'success');
  assert.deepEqual(checks, [10, 'before']);
});

test('label wrapping a select excludes option text, options are bounded, readonly is independent of disabled', async () => {
  const select = new FakeSelect({ options: Array.from({ length: 60 }, (_, i) => ({ value: String(i), text: 'A'.repeat(200) })) });
  select.labels = [{ textContent: 'City AAA', childNodes: [{ nodeType: 3, textContent: 'City ' }, select], contains: el => el === select }];
  const input = new FakeInput('input', { type: 'text', readOnly: true, rect: { y: 60 } });
  const { observed } = await session([select, input]);
  const [first, second] = observed.controls;
  assert.equal(first.name, 'City');
  assert.ok(first.options.length < 60);
  assert.ok(first.options[0].label.length < 200);
  assert.equal(first.options[0].value, '0');
  assert.equal(first.options[0].disabled, false);
  assert.equal(second.readonly, true);
  assert.equal(second.disabled, false);
});

test('edits and active composition protect a field and keep other actions from stealing focus', async () => {
  const field = new FakeInput('input', { type: 'text', value: 'original' });
  const button = new FakeElement('button', { rect: { y: 50 } });
  const { action, document, run } = await session([field, button]);
  field.focus();
  field.value = 'changed';
  field.selectionStart = 1; field.selectionEnd = 3;
  document.emit('input', field);
  for (const act of [action('fill', 'replace'), action('click', '', 'e2'), action('press', 'Tab', 'e2')]) {
    assert.equal((await act()).code, 'conflict');
  }
  assert.equal(document.activeElement, field);
  assert.equal(button.focused, undefined);
  assert.equal(field.value, 'changed');
  assert.deepEqual([field.selectionStart, field.selectionEnd], [1, 3]);
  field.value = 'original'; // Equal text alone must not erase the edit signal.
  assert.equal((await action('fill', 'overwrite')()).code, 'conflict');
  document.emit('compositionstart', field);
  const retry = async () => run({ method: 'act', action: 'click', ref: 'e2', page_revision: (await run({ method: 'observe' })).page_revision });
  assert.equal((await retry()).code, 'conflict');
  document.emit('compositionend', field);
  assert.equal((await retry()).status, 'success');
});

test('reuses successful edits only within their own revision, including native typing and other fields', async () => {
  const field = new FakeInput('input', { type: 'text' });
  const other = new FakeInput('input', { type: 'text', rect: { y: 60 } });
  const { action, run, document } = await session([field, other]);
  const old = (await run({ method: 'observe' })).page_revision;
  for (const value of ['first', 'second']) {
    const fill = action('fill', value);
    const ready = await fill();
    assert.equal(ready.status, 'success');
    assert.equal('_native' in ready, false);
    assert.equal('target_after' in ready, false);
    assert.equal((await fill('finalize')).target_after.value, value);
  }
  const press = action('press', 'a');
  assert.equal((await press())._native.key, 'a');
  assert.equal((await press('revalidate', { key: 'a', modifiers: 0 })).status, 'success');
  document.emit('keydown', field, { isTrusted: true, key: 'a' });
  field.value += 'a'; document.emit('input', field);
  const receipt = await press('finalize');
  assert.equal(receipt.status, 'success');
  assert.equal(receipt.target_after.value, 'seconda');
  assert.equal((await run({ method: 'act', page_revision: old, ref: 'e1', action: 'fill', value: 'stale' })).code, 'conflict');
  const next = action('fill', 'other field', 'e2');
  assert.equal((await next()).status, 'success');
  assert.equal((await next('finalize')).target_after.value, 'other field');
});

test('compares raw values even without input events, including contenteditable and the unreported tail', async () => {
  for (const field of [new FakeInput('input', { type: 'text' }), new FakeElement('div', { contentEditable: true })]) {
    const key = field.isContentEditable ? 'textContent' : 'value';
    field[key] = 'x'.repeat(200);
    const { action } = await session([field]);
    field[key] += '!';
    assert.equal((await action('fill', 'replace')()).code, 'conflict');
    assert.ok(field[key].endsWith('!'));
    assert.equal(field.focused, undefined);
  }
});

test('reusing a named field for another record blocks the old ref before writing or leaking row keys', async () => {
  for (const [tag, key, onFocus] of [['article', 'data-id', false], ['tr', 'data-row-key', true]]) {
    const row = new FakeElement(tag, { attributes: { [key]: 'row-701' } });
    const field = new FakeInput('input', { type: 'text', parent: new FakeElement('div', { parent: row }),
      attributes: { 'aria-label': '备注', 'data-id': 'field-1' } });
    const { observed, action } = await session([field]);
    const recycle = () => row.attributes.set(key, 'row-702');
    if (onFocus) field.onFocus = recycle; else recycle();
    const result = await action('fill', 'wrong record')();
    assert.deepEqual([result.code, field.value, field.events.length], ['stale', '', 0]);
    assert.equal(result.requires_observe, true);
    assert.doesNotMatch(JSON.stringify({ observed, result }), /row-70[12]/);
  }
});

test('a stable inner wrapper cannot mask an outer record key change', async () => {
  for (const key of ['data-row-key', 'data-key']) {
    const row = new FakeElement('tr', { attributes: { [key]: 'row-701' } });
    const wrapper = new FakeElement('div', { parent: row, attributes: { 'data-id': 'wrapper' } });
    const field = new FakeInput('input', { type: 'text', parent: wrapper, attributes: { 'aria-label': '备注' } });
    const { action } = await session([field]);
    row.attributes.set(key, 'row-702');
    const result = await action('fill', 'wrong record')();
    assert.deepEqual([result.code, field.value, field.events.length], ['stale', '', 0]);
  }
});

test('a stable record tolerates unrelated text, container state and position changes', async () => {
  const container = new FakeElement('div', { attributes: { 'data-status': 'loading' } });
  const row = new FakeElement('article', { text: 'Loading', parent: container, attributes: { 'data-id': 'row-801' } });
  const field = new FakeInput('input', { type: 'text', parent: row, attributes: { 'aria-label': '备注' } });
  const { action } = await session([field]);
  row.textContent = row.innerText = 'Ready';
  row.attributes.set('data-index', '3');
  container.attributes.set('data-status', 'ready');
  const fill = action('fill', 'correct');
  assert.equal((await fill()).status, 'success');
  assert.equal((await fill('finalize')).target_after.value, 'correct');
});

test('record identity is rechecked before native input and again on fill confirmation', async () => {
  for (const kind of ['click', 'press', 'fill']) {
    const row = new FakeElement('div', { attributes: { 'data-row-key': 'row-1' } });
    const field = new FakeInput('input', { type: 'text', parent: row });
    const { action } = await session([field]);
    const act = action(kind, 'x');
    assert.equal((await act()).status, 'success');
    row.attributes.delete('data-row-key');
    const result = await act(kind === 'fill' ? 'finalize' : 'revalidate');
    assert.equal(result.code, kind === 'fill' ? 'unverified' : 'stale');
    if (kind === 'fill') assert.equal(result.target_after, null);
  }
});

test('focus and scroll handlers cannot change edit state, constraints, identity or URL before a write', async () => {
  for (const mutate of [
    field => { field.value = 'edited'; },
    field => { field.readOnly = true; },
    field => { field.maxLength = 1; },
    field => { field.disabled = true; },
    field => { field.isConnected = false; },
    field => { field.attributes.set('aria-label', 'Another target'); },
    (_field, ctx) => { ctx.location.href += '#elsewhere'; },
    (_field, ctx) => { ctx.document.elementFromPoint = () => null; },
    (_field, ctx) => { ctx.document.activeElement = null; }
  ]) {
    const input = new FakeInput('input', { type: 'text', value: 'old' });
    const { action, context } = await session([input]);
    input.onFocus = field => mutate(field, context);
    const result = await action('fill', 'replacement')();
    assert.equal(result.status, 'error');
    assert.notEqual(input.value, 'replacement');
    assert.equal(input.events.length, 0);
  }
  const select = new FakeSelect({ options: [{ value: 'a' }, { value: 'b' }] });
  const { action } = await session([select]);
  select.onScroll = el => { el.options[1].disabled = true; };
  assert.equal((await action('fill', 'b')()).error, 'Option is disabled.');
  assert.equal(select.value, 'a');
  assert.equal(select.events.length, 0);
});

test('revalidate checks movement and newly active editors without re-focusing or scrolling', async () => {
  const field = new FakeInput('input', { type: 'text' });
  const button = new FakeElement('button', { rect: { y: 50 } });
  let scrolls = 0; button.onScroll = () => scrolls++;
  const { action, document } = await session([field, button]);
  const click = action('click', '', 'e2');
  assert.equal((await click()).status, 'success');
  button.rect.y += .25;
  const hovering = await click('revalidate');
  assert.equal(hovering.status, 'success');
  assert.equal(hovering._native.y, 60);
  button.rect.y += 15;
  assert.equal((await click('revalidate')).code, 'blocked');
  button.rect.y = 50;
  field.focus(); document.emit('input', field);
  assert.equal((await click('revalidate')).code, 'conflict');
  assert.equal(scrolls, 1);
  assert.equal(button.focused, undefined);
  assert.equal(document.activeElement, field);
});

test('synchronous and delayed rollbacks are unverified, with final actual value and no second write', async () => {
  for (const sync of [true, false]) {
    const input = new FakeInput('input', { type: 'text', value: 'original' });
    if (sync) input.onEvent = event => { if (event.type === 'input') input.value = 'original'; };
    const { action } = await session([input]);
    const fill = action('fill', 'new value');
    const prepared = await fill();
    assert.equal(prepared.status, 'success');
    assert.equal('expected' in prepared, false);
    if (!sync) input.value = 'original'; // Occurs while the service worker waits, not inside the page.
    const result = await fill('finalize');
    assert.equal(result.status, 'error');
    assert.equal(result.code, 'unverified');
    assert.equal(result.requires_observe, true);
    assert.equal(result.target_after.value, 'original');
    assert.equal((await fill()).code, 'stale');
    assert.deepEqual(input.events.map(event => event.type), ['input', 'change']);
  }
});

test('select rollback to an option with the same value but different index is unverified', async () => {
  const select = new FakeSelect({ options: [{ value: 'x', text: 'First' }, { value: 'x', text: 'Second' }] });
  const { action } = await session([select]);
  const fill = action('fill', 'Second');
  assert.equal((await fill()).status, 'success');
  assert.equal(select.selectedIndex, 1);
  select.selectedIndex = 0;
  assert.equal((await fill('finalize')).code, 'unverified');
});

test('a masked field never exposes its value in observations, prepared actions, errors or final state', async () => {
  const field = new FakeInput('input', { type: 'password', value: 'fixture-A' });
  const { action, observed, context } = await session([field]);
  const record = context.__cdpBridgeSemanticStateV1.get(observed.page_revision).refs.get('e1');
  assert.equal(record.value, true);
  const fill = action('fill', 'fixture-B');
  const prepared = await fill();
  assert.equal(record.pending.expected, true);
  field.value = 'fixture-C';
  const result = await fill('finalize');
  assert.equal(result.code, 'unverified');
  assert.equal(record.pending, undefined);
  assert.equal(result.target_after.has_value, true);
  assert.doesNotMatch(JSON.stringify({ observed, prepared, result }), /fixture-/);
});

test('visibility is live at preparation and remains internal to act', async () => {
  const { action, observed, document, run } = await session([new FakeElement('button')]);
  assert.equal('_hidden' in observed, false);
  for (const hidden of [true, false]) {
    document.hidden = hidden;
    const hover = action('hover');
    const prepared = await hover();
    assert.equal(prepared._hidden, hidden);
    for (const result of [prepared._before_summary, await run({ method: 'summary' }), await hover('finalize')]) {
      assert.equal('_hidden' in result, false);
    }
  }
});

test('a newly hidden tab revalidates the original point and still rejects an overlay', async () => {
  for (const kind of ['click', 'hover', 'press']) {
    const { action, document } = await session([new FakeElement('button')]);
    document.hidden = false;
    const act = action(kind, 'Enter');
    const prepared = await act();
    assert.equal(prepared._hidden, false);
    document.hidden = true;
    const check = await act('revalidate');
    assert.equal(check.status, 'success');
    assert.deepEqual(check._native, prepared._native);
    if (kind === 'hover') assert.equal(check._hidden, true);
    document.elementFromPoint = () => new FakeElement('div');
    assert.equal((await act('revalidate')).code, 'blocked');
  }
});

test('HUD title prefixes do not change semantic receipts or mask real SPA title updates', async () => {
  let pageTitle = '';
  const { run, observed, action, document, context } = await session([new FakeElement('button')], (doc, ctx) => {
    doc.title = '[⠋ AI 操作中]';
    ctx.__cdpBridgePageTitle = () => pageTitle;
  });
  assert.equal(observed.title, '');
  assert.equal((await run({ method: 'summary' })).title, '');
  const hover = action('hover');
  const before = (await hover())._before_summary;
  document.title = '[⠹ AI 操作中]';
  assert.equal((await hover('finalize')).title, before.title);
  pageTitle = 'Library';
  document.title = '[⠸ AI 操作中] Library';
  const prior = (await hover())._before_summary;
  assert.equal(prior.title, 'Library');
  context.location.href += '#details';
  pageTitle = 'Details'; document.title = '[⠴ AI 操作中] Details';
  const after = await hover('finalize');
  assert.equal(after.title, 'Details');
  assert.notEqual(after.title, prior.title);
  assert.equal(after.requires_observe, true);
});

test('summary falls back to the literal document title without the HUD helper', async () => {
  const { run, document } = await session([]);
  document.title = '[AI] Page-authored title';
  assert.equal((await run({ method: 'summary' })).title, document.title);
});

test('finalize uses the final URL, title, text and target after a delayed navigation or replacement', async () => {
  for (const reason of ['url', 'detached', 'renamed', 'document']) {
    for (const actionName of ['click', 'fill']) {
      const input = new FakeInput('input', { type: 'text' });
      const { action, document, context } = await session([input]);
      const act = action(actionName, 'once');
      const prepared = await act();
      assert.equal(prepared.status, 'success');
      assert.equal(prepared._before_summary.title, 'Test');
      document.title = 'Updated'; document.body.innerText = 'Final state';
      if (reason === 'url') context.location.href += '#next';
      if (reason === 'detached') input.isConnected = false;
      if (reason === 'renamed') input.attributes.set('aria-label', 'Redirect');
      if (reason === 'document') context.__cdpBridgeSemanticStateV1 = undefined;
      const result = await act('finalize');
      assert.equal(result.status, actionName === 'click' ? 'success' : 'error');
      if (actionName === 'fill') assert.equal(result.code, 'unverified');
      assert.equal(result.target_after, null, `${actionName}/${reason}`);
      assert.equal(result.requires_observe, true);
      assert.equal(result.url, context.location.href);
      assert.equal(result.title, 'Updated');
      assert.equal(result.lines[0], 'Final state');
      assert.equal((await act()).code, 'stale');
    }
  }
});

test('native action requires an authorized dispatcher and verifies focus before returning a key', async () => {
  const button = new FakeElement('button');
  const { run, observed, action } = await session([button]);
  const unsafe = await run({ native: false, method: 'act', action: 'click', ref: 'e1', page_revision: observed.page_revision });
  assert.equal(unsafe.status, 'error');
  button.focus = () => {};
  const result = await action('press', 'Enter')();
  assert.equal(result.code, 'blocked');
  assert.equal('_native' in result, false);
  assert.equal(button.events.length, 0);
});

test('trusted edits predating the first observation protect the active editor until it settles', async () => {
  const field = new FakeInput('input', { type: 'text', value: 'in progress' });
  const button = new FakeElement('button', { rect: { y: 50 } });
  let elapsed = 0;
  const { action, run, document } = await session([field, button], (_doc, ctx) => {
    field.focus();
    ctx.__cdpBridgeIsEditing = el => el === field && elapsed < 1500;
  });
  assert.equal((await action('click', '', 'e2')()).code, 'conflict');
  assert.equal(document.activeElement, field);
  const retry = async () => run({ method: 'act', ref: 'e1', action: 'fill', value: 'settled',
    page_revision: (await run({ method: 'observe' })).page_revision });
  elapsed = 1499;
  assert.equal((await retry()).code, 'conflict');
  assert.equal(field.value, 'in progress');
  elapsed = 1501;
  assert.equal((await retry()).status, 'success');
  assert.equal(field.value, 'settled');
});

test('automated native typing consumes just its own trusted key and input; a later edit remains protected', async () => {
  const field = new FakeInput('input', { type: 'text' });
  const { run, observed, context, document } = await session([field]);
  let editing = false;
  context.__cdpBridgeIsEditing = el => el === field && editing;
  const emit = (type, extra) => {
    const event = { type, isTrusted: true, ...extra };
    const own = context.__cdpBridgeOwnEdit?.(field, event);
    if (!own && event.isTrusted) editing = true;
    document.emit(type, field, event);
    return !!own;
  };
  for (const key of ['a', 'B']) {
    const req = { page_revision: observed.page_revision, ref: 'e1', action: 'press', value: key };
    const shiftKey = key === 'B';
    assert.equal((await run({ ...req, method: 'act' })).status, 'success');
    const ready = await run({ ...req, method: 'revalidate', nativeKey: { key, modifiers: shiftKey ? 8 : 0 } });
    assert.equal(ready.status, 'success');
    assert.equal(emit('keydown', { key, shiftKey }), true);
    field.value += key;
    assert.equal(emit('input', { inputType: 'insertText', data: key }), true);
    assert.equal(context.__cdpBridgeOwnEdit, undefined);
    assert.equal((await run({ ...req, method: 'finalize' })).status, 'success');
  }
  assert.equal(field.value, 'aB');
  assert.equal(emit('input', { inputType: 'insertText', data: 'B' }), false);
  const latest = await run({ method: 'observe' });
  const blocked = await run({ method: 'act', page_revision: latest.page_revision, ref: 'e1', action: 'fill', value: 'other' });
  assert.equal(blocked.code, 'conflict');
});

test('a native key grant expires and is revoked on mismatch, keyup, cancellation or finalize', async () => {
  const field = new FakeInput('input', { type: 'text' });
  const other = new FakeInput('input', { type: 'text', rect: { y: 50 } });
  const { run, observed, context } = await session([field, other]);
  let now = Date.now(); context.Date = { now: () => now };
  const request = { page_revision: observed.page_revision, ref: 'e1', action: 'press', value: 'k' };
  const key = { type: 'keydown', key: 'k', isTrusted: true };
  const arm = async () => {
    assert.equal((await run({ ...request, method: 'act' })).status, 'success');
    const checked = await run({ ...request, method: 'revalidate', nativeKey: { key: 'k', modifiers: 0 } });
    assert.equal(checked.status, 'success');
  };
  for (const [node, event] of [[other, key], [field, { ...key, key: 'j' }], [field, { ...key, altKey: true }],
    [field, { ...key, type: 'keyup' }], [field, { ...key, type: 'input' }]]) {
    await arm();
    assert.equal(context.__cdpBridgeOwnEdit(node, event), false);
    assert.equal(context.__cdpBridgeOwnEdit, undefined);
  }
  await arm(); now += 300;
  assert.equal(context.__cdpBridgeOwnEdit(field, key), false);
  await arm();
  assert.equal(context.__cdpBridgeOwnEdit(field, key), true);
  assert.equal(context.__cdpBridgeOwnEdit(field, { isTrusted: true, type: 'input', data: 'other' }), false);
  await arm();
  await run({ ...request, method: 'finalize' });
  assert.equal(context.__cdpBridgeOwnEdit, undefined);
});

test('press without matching trusted keydown never reports delivery or retries', async () => {
  for (const scenario of ['missing', 'synthetic', 'wrong target', 'wrong key', 'modifier', 'keyup', 'repeat', 'composing', 'expired', 'detached']) {
    const field = new FakeInput('input', { type: 'text', value: 'unchanged' });
    const other = new FakeElement('button');
    const { action, context, document } = await session([field]);
    let now = Date.now(); context.Date = { now: () => now };
    const press = action('press', 'Backspace');
    assert.equal((await press()).status, 'success');
    assert.equal((await press('revalidate', { key: 'Backspace', modifiers: 0 })).status, 'success');
    if (scenario === 'expired') now += 2000;
    if (scenario === 'detached') field.isConnected = false;
    else if (scenario !== 'missing') {
      document.emit(scenario === 'keyup' ? 'keyup' : 'keydown', scenario === 'wrong target' ? other : field, {
        isTrusted: scenario !== 'synthetic', key: scenario === 'wrong key' ? 'Delete' : 'Backspace',
        shiftKey: scenario === 'modifier', repeat: scenario === 'repeat', isComposing: scenario === 'composing'
      });
    }
    const result = await press('finalize');
    assert.equal(result.code, 'unverified', scenario);
    assert.equal(result.status, 'error');
    assert.equal(result.requires_observe, true);
    assert.equal(context.__cdpBridgeOwnEdit, undefined);
    assert.equal(field.events.length, 0);
    assert.equal(field.value, 'unchanged');
  }
});

test('press accepts keydown at 200 ms but rejects it at 201 ms and invalidates the old ref', async () => {
  for (const delay of [200, 201]) {
    const field = new FakeInput('input', { type: 'text' });
    const { action, context, document } = await session([field]);
    let now = Date.now(); context.Date = { now: () => now };
    const press = action('press', 'Enter');
    assert.equal((await press()).status, 'success');
    assert.equal((await press('revalidate', { key: 'Enter', modifiers: 0 })).status, 'success');
    now += delay;
    document.emit('keydown', field, { isTrusted: true, key: 'Enter' });
    const receipt = await press('finalize');
    assert.equal(receipt.status, delay === 200 ? 'success' : 'error');
    assert.equal(receipt.requires_observe, delay === 201);
    if (delay === 201) {
      assert.equal(receipt.code, 'unverified');
      const stale = await press();
      assert.equal(stale.code, 'stale');
      assert.equal(stale.requires_observe, true);
    }
  }
});

test('press confirms a normalized key on the exact target, even when canceled or focus moves, only once', async () => {
  const button = new FakeElement('button');
  const { action, document, context } = await session([button]);
  const press = action('press', 'Shift+Tab');
  const arm = async () => {
    assert.equal((await press()).status, 'success');
    assert.equal((await press('revalidate', { key: 'Tab', modifiers: 8 })).status, 'success');
  };
  const key = { isTrusted: true, key: 'Tab', shiftKey: true, defaultPrevented: true };
  await arm();
  document.emit('keydown', button, key);
  document.activeElement = null;
  assert.equal((await press('finalize')).status, 'success');
  document.emit('keydown', button, key);
  await arm();
  assert.equal((await press('finalize')).code, 'unverified');
  assert.equal(context.__cdpBridgeOwnEdit, undefined);
});

test('evicted press revisions defer to the dispatcher instead of claiming success', async () => {
  const { action, run, observed, context } = await session([new FakeElement('button')]);
  const press = action('press', 'Enter');
  assert.equal((await press()).status, 'success');
  assert.equal((await press('revalidate', { key: 'Enter', modifiers: 0 })).status, 'success');
  for (let i = 0; i < 8; i++) await run({ method: 'observe' });
  assert.equal(context.__cdpBridgeSemanticStateV1.has(observed.page_revision), false);
  assert.equal(await press('finalize'), null);
  assert.equal(context.__cdpBridgeSemanticStateV1.press, undefined);
});

test('a press followed by navigation still reports the new page and requires observation', async () => {
  const { action, context } = await session([new FakeElement('button')]);
  const press = action('press', 'Enter');
  assert.equal((await press()).status, 'success');
  assert.equal((await press('revalidate', { key: 'Enter', modifiers: 0 })).status, 'success');
  context.location.href += '#next';
  const result = await press('finalize');
  assert.equal(result.status, 'success');
  assert.equal(result.target_after, null);
  assert.equal(result.requires_observe, true);
});

test('final click receipt requires a trusted hit, rejects retargeting, and tolerates navigation', async () => {
  for (const scenario of ['child', 'differentDown', 'differentClick', 'missing', 'expired', 'navigation', 'removed']) {
    const button = new FakeElement('button', { text: 'Once' });
    const child = new FakeElement('span', { parent: button });
    const other = new FakeElement('div');
    const { action, document, context } = await session([button]);
    let now = Date.now(); context.Date = { now: () => now };
    const click = action('click');
    assert.equal((await click()).status, 'success');
    assert.equal((await click('revalidate')).status, 'success');
    const deliver = (type, hit) => document.emit(type, hit, { isTrusted: true, button: 0,
      composedPath: () => hit === child ? [child, button] : [other] });
    if (scenario === 'expired') now += 2000;
    deliver('pointerdown', scenario === 'differentDown' ? other : child);
    if (scenario === 'missing') document.emit('click', button, { isTrusted: false, button: 0 });
    else deliver('click', scenario === 'differentClick' ? other : child);
    if (scenario === 'child') button.disabled = true;
    if (scenario === 'navigation') context.location.href += '#next';
    if (scenario === 'removed') button.isConnected = false;
    const receipt = await click('finalize');
    if (scenario.startsWith('different')) {
      assert.equal(receipt.status, 'error');
      assert.equal(receipt.code, 'blocked');
    } else if (scenario === 'missing' || scenario === 'expired') {
      assert.equal(receipt.status, 'error');
      assert.equal(receipt.code, 'unverified');
    } else {
      assert.equal(receipt.status, 'success');
      if (scenario === 'child') assert.equal(receipt.target_after.disabled, true);
      else assert.equal(receipt.target_after, null);
    }
    assert.equal(receipt.requires_observe, scenario !== 'child');
    assert.equal(context.__cdpBridgeSemanticStateV1.click, undefined);
    assert.equal(button.events.length, 0);
  }
});
