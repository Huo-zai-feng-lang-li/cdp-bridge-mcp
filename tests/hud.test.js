'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const extension = join(__dirname, '../src/cdp_bridge/tmwd_cdp_bridge');
const source = ['pets.js', 'popup.js'].map(name => readFileSync(join(extension, name), 'utf8')).join('\n');
const markup = readFileSync(join(extension, 'popup.html'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const confirmed = paused => ({ ok: true, data: { paused } });

function popup(respond = request => confirmed(request.paused ?? false), stored = {}, failWrite = false) {
  const controls = new Map();
  for (const [, id] of markup.matchAll(/id="([^"]+)"/g)) {
    controls.set(id, {
      get value() { return this._value ?? ''; },
      set value(value) { this._value = String(value); },
      addEventListener(type, cb) { this[type] = cb; },
      classList: { toggle() {}, remove() {} },
    });
  }
  const choices = [...markup.matchAll(/<input type="radio" name="petId" value="([^"]+)"/g)].map(([, value]) => ({
    name: 'petId', value, after(svg) { this.icon = svg; },
  }));
  const group = controls.get('pets');
  group.querySelectorAll = () => choices;
  const writes = [];
  const element = () => ({ children: [], appendChild(child) { this.children.push(child); }, setAttribute(key, value) { this[key] = value; } });
  let ready;
  const document = {
    createElementNS: element, createElement: element, head: element(),
    addEventListener(type, cb) { if (type === 'DOMContentLoaded') ready = cb; },
    getElementById(id) { return controls.get(id); },
  };
  const calls = [], queries = [];
  const tab = { id: 7 };
  const chrome = {
    tabs: { async query(query) {
      queries.push({ ...query });
      if (!tab.id) return [];
      return [new Proxy(tab, { get(target, key) {
        assert.equal(key, 'id', 'popup must access only the active tab ID');
        return target.id;
      } })];
    } },
    runtime: { async sendMessage(msg) {
      if (msg.cmd === 'bridge_config_get') return {};
      calls.push({ ...msg });
      return respond(msg);
    } },
    storage: { local: {
      async get() { return { ...stored }; },
      async set(values) {
        if (failWrite) throw new Error('Failed');
        Object.assign(stored, values);
        writes.push({ ...values });
      },
    } },
  };
  vm.runInNewContext(source, { chrome, document });
  ready();
  const button = controls.get('togglePause');
  return { tab, button, state: controls.get('pauseState'), calls, queries,
    group, sound: controls.get('chainSound'), choices, writes, status: controls.get('state'),
    click: (isTrusted = true) => button.click({ isTrusted }) };
}

test('pet radios render shared previews, migrate invalid values, save only petId and restore on reopen', async () => {
  assert.match(markup, /html,body[{]width:420px;/);
  assert.match(markup, /overflow-x:hidden;overflow-y:auto/);
  assert.ok(markup.indexOf('src="pets.js"') < markup.indexOf('src="popup.js"'));
  for (const petId of [undefined, 'obsolete', null]) {
    const stored = { petId };
    const p = popup(undefined, stored);
    await tick();
    assert.equal(p.group.disabled, false);
    assert.deepEqual(p.choices.map(r => r.value), ['dragon', 'sheep']);
    assert.deepEqual(p.choices.map(r => r.checked), [true, false]);
    assert.ok(p.choices.every(r => r.icon['data-pet'] === r.value && r.icon['aria-hidden'] === 'true'));
    const sheep = p.choices[1];
    sheep.checked = true;
    await p.group.change({ isTrusted: false, target: sheep });
    assert.equal(p.writes.length, 0);
    await p.group.change({ isTrusted: true, target: sheep });
    assert.deepEqual(p.writes, [{ petId: 'sheep' }]);
    const restored = popup(undefined, stored);
    await tick();
    assert.deepEqual(restored.choices.map(r => r.checked), [false, true]);
    assert.deepEqual(p.calls, [{ cmd: 'hud_pause_get', tabId: 7 }]);
  }
});

test('popup previews the idle ox calf and sheep at the same size with native focusable choices', async () => {
  const p = popup();
  await tick();
  const [dragon, sheep] = p.choices.map(radio => radio.icon);
  assert.equal(dragon.viewBox, '0 0 120 120');
  assert.equal(sheep.viewBox, '0 0 120 120');
  const classes = node => [node.class, ...node.children.flatMap(classes)];
  const parts = classes(dragon);
  assert.ok(parts.includes('dragon'));
  for (const part of ['ox-calf', 'ox-head', 'ox-hooves', 'ox-tail', 'ox-horn', 'ox-charm', 'ox-muzzle']) assert.ok(parts.includes(part), part);
  for (const part of ['dragon-cub', 'cub-head', 'cub-paws', 'cub-tail', 'cub-antler', 'cub-pearl', 'cub-whiskers', 'dragon-whiskers']) assert.ok(!parts.includes(part), part);
  for (const part of ['dragon-coil', 'dragon-fangs']) assert.ok(!parts.includes(part), part);
  assert.ok(classes(sheep).includes('pet-sheep'));
  for (const text of ['小金牛（默认）', '变身', '三爪', '喷火、锁链和穿屏', '焦化后自行恢复', '瑞羊', '三阳开泰']) {
    assert.ok(markup.includes(text), text);
  }
  assert.doesNotMatch(markup, /双龙|分身|巡游|翻跟斗/);
  assert.match(markup, /label:has\(:focus-visible\).*outline:3px/);
  assert.match(markup, /max-height:600px/);
  assert.match(markup, /[.]choices [.]hud-dot[{][^}]*width:44px;height:42px/);
  assert.doesNotMatch(markup, /[.]choices [.]hud-dot\[data-pet=[^}]+width:/);
});

test('legacy pet preferences select the auspicious sheep; trusted sound toggles persist separately', async () => {
  const stored = { petId: 'cat' };
  const p = popup(undefined, stored);
  await tick();
  assert.equal(p.choices[1].checked, true);
  assert.equal(p.sound.checked, true);
  p.sound.checked = false;
  await p.sound.change({ isTrusted: false });
  assert.deepEqual(p.writes, []);
  await p.sound.change({ isTrusted: true });
  assert.deepEqual(p.writes, [{ chainSound: false }]);
  const reopened = popup(undefined, stored);
  await tick();
  assert.equal(reopened.sound.checked, false);
  assert.equal(reopened.choices[1].checked, true);
});

test('a failed pet preference write restores the confirmed choice', async () => {
  const p = popup(undefined, { petId: 'sheep' }, true);
  await tick();
  p.choices[0].checked = true;
  await p.group.change({ isTrusted: true, target: p.choices[0] });
  assert.deepEqual(p.choices.map(r => r.checked), [false, true]);
  assert.match(p.status.textContent, /保存失败/);
});

test('popup checks only the active ID, confirms pause and resume, and blocks double clicks', async () => {
  const p = popup();
  assert.equal(p.button.disabled, true);
  await tick();
  assert.deepEqual(p.calls, [{ cmd: 'hud_pause_get', tabId: 7 }]);
  assert.equal(p.button.textContent, '暂停 AI');
  p.click(false);
  assert.equal(p.button.disabled, false);
  p.click();
  p.click();
  assert.equal(p.button.disabled, true);
  await tick();
  assert.equal(p.button.textContent, '恢复 AI');
  assert.match(p.state.textContent, /已阻止后续操作/);
  p.click();
  await tick();
  assert.deepEqual(p.calls.slice(1), [
    { cmd: 'hud_pause_set', tabId: 7, paused: true },
    { cmd: 'hud_pause_set', tabId: 7, paused: false },
  ]);
  assert.equal(p.queries.length, 3);
  for (const query of p.queries) assert.deepEqual(query, { active: true, currentWindow: true });
  assert.equal(p.button.textContent, '暂停 AI');
});

test('popup rechecks rather than toggling a changed tab and recovers from no tab', async () => {
  const p = popup(() => confirmed(true));
  await tick();
  assert.equal(p.button.textContent, '恢复 AI');
  p.tab.id = 12;
  p.click();
  await tick();
  assert.deepEqual(p.calls.at(-1), { cmd: 'hud_pause_get', tabId: 12 });
  p.tab.id = null;
  p.click();
  await tick();
  assert.equal(p.button.textContent, '重新查询');
  assert.equal(p.calls.length, 2);
  p.tab.id = 12;
  p.click();
  await tick();
  assert.deepEqual(p.calls.at(-1), { cmd: 'hud_pause_get', tabId: 12 });
  assert.equal(p.button.textContent, '恢复 AI');
});

test('popup never reports an unconfirmed takeover or retries a write automatically', async () => {
  const p = popup(msg => {
    if (msg.cmd === 'hud_pause_set') return { ok: false };
    return confirmed(false);
  });
  await tick();
  p.click();
  await tick();
  assert.match(p.state.textContent, /未确认/);
  assert.equal(p.button.textContent, '重新查询');
  assert.equal(p.calls.length, 2);
  p.click();
  await tick();
  assert.deepEqual(p.calls.at(-1), { cmd: 'hud_pause_get', tabId: 7 });
  assert.equal(p.button.textContent, '暂停 AI');
});
