'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const extension = join(__dirname, '../src/cdp_bridge/tmwd_cdp_bridge');
const source = readFileSync(join(extension, 'popup.js'), 'utf8');
const markup = readFileSync(join(extension, 'popup.html'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const confirmed = paused => ({ ok: true, data: { paused } });

function popup(respond = request => confirmed(request.paused ?? false)) {
  const controls = new Map();
  for (const [, id] of markup.matchAll(/id="([^"]+)"/g)) {
    controls.set(id, {
      get value() { return this._value ?? ''; },
      set value(value) { this._value = String(value); },
      addEventListener(type, cb) { this[type] = cb; },
      classList: { toggle() {}, remove() {} },
    });
  }
  let ready;
  const document = {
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
    storage: { local: { async get() { return {}; } } },
  };
  vm.runInNewContext(source, { chrome, document });
  ready();
  const button = controls.get('togglePause');
  return { tab, button, state: controls.get('pauseState'), calls, queries,
    click: (isTrusted = true) => button.click({ isTrusted }) };
}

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
