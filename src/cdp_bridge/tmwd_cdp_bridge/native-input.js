// CDP input runs under the same per-tab lock as standalone and batched debugger commands.
const keyNames = new Map([
  ['Enter', 13], ['Tab', 9], ['Backspace', 8], ['Escape', 27], ['Space', 32],
  ['PageUp', 33], ['PageDown', 34], ['End', 35], ['Home', 36], ['Insert', 45], ['Delete', 46],
  ['ArrowLeft', 37], ['ArrowUp', 38], ['ArrowRight', 39], ['ArrowDown', 40],
]);
const modifierBits = new Map([
  ['alt', 1], ['ctrl', 2], ['control', 2], ['meta', 4], ['command', 4], ['cmd', 4], ['shift', 8],
]);
const modifierKeys = new Map([
  [1, ['Alt', 18]], [2, ['Control', 17]], [4, ['Meta', 91]], [8, ['Shift', 16]],
]);

function modifierKey(modifiers) {
  const [key, windowsVirtualKeyCode] = modifierKeys.get(modifiers);
  const spec = { key, code: key + 'Left', windowsVirtualKeyCode, location: 1 };
  return { down: { ...spec, type: 'rawKeyDown', modifiers }, up: { ...spec, type: 'keyUp', modifiers: 0 } };
}

// Physical keys use the US layout; other printable code points carry text, not an invented key code.
const printableKeys = new Map();
for (const [base, upper, code, vk] of [
  ...Array.from('0123456789', (c, i) => [c, ')!@#$%^&*('[i], 'Digit' + c, 48 + i]),
  [';', ':', 'Semicolon', 186], ['=', '+', 'Equal', 187], [',', '<', 'Comma', 188],
  ['-', '_', 'Minus', 189], ['.', '>', 'Period', 190], ['/', '?', 'Slash', 191],
  ['`', '~', 'Backquote', 192], ['[', '{', 'BracketLeft', 219], ['\\', '|', 'Backslash', 220],
  [']', '}', 'BracketRight', 221], ["'", '"', 'Quote', 222],
]) {
  printableKeys.set(base, { base, upper, code, vk });
  printableKeys.set(upper, { base, upper, code, vk });
}

function printableKey(key, modifiers) {
  if (/^[a-z]$/i.test(key)) {
    const upper = key.toUpperCase();
    if (!modifiers && key === upper) modifiers = 8;
    return { key: modifiers & 8 ? upper : key.toLowerCase(), code: 'Key' + upper, vk: upper.charCodeAt(0), modifiers };
  }
  const physical = printableKeys.get(key);
  if (physical) {
    const { base, upper, code, vk } = physical;
    if (key === upper) modifiers |= 8;
    return { key: modifiers & 8 ? upper : base, code, vk, modifiers };
  }
  if (!modifiers && /^\P{C}$/u.test(key)) return { key, code: '', vk: 0, modifiers };
  return null;
}

function nativeChord(value) {
  let modifiers = 0;
  while (value.includes('+') && value !== '+') {
    const i = value.indexOf('+');
    const bit = modifierBits.get(value.slice(0, i).toLowerCase());
    if (!bit || (modifiers & bit)) return null;
    modifiers |= bit;
    value = value.slice(i + 1);
  }
  return { value, modifiers };
}

function parseNativeKey(value) {
  if (typeof value !== 'string' || !value || value.length > 64) return null;
  const bit = modifierBits.get(value.toLowerCase());
  if (bit) return modifierKey(bit);
  const chord = nativeChord(value);
  if (!chord) return null;
  const { modifiers } = chord;
  value = chord.value;
  if (value === 'Esc') value = 'Escape';
  if (value === ' ' || value === 'Spacebar') value = 'Space';
  const named = keyNames.has(value);
  const spec = named ? { key: value === 'Space' ? ' ' : value, code: value, vk: keyNames.get(value), modifiers }
    : printableKey(value, modifiers);
  if (!spec) return null;
  return keyEvents(spec, named);
}

function keyEvents(spec, named) {
  const text = named && spec.code !== 'Space' ? (spec.code === 'Enter' ? '\r' : '') : spec.key;
  const key = { key: spec.key, code: spec.code, windowsVirtualKeyCode: spec.vk, modifiers: spec.modifiers };
  // Ctrl/Alt/Meta shortcuts must not insert the printable key as literal text.
  const down = text && !(spec.modifiers & 7)
    ? { ...key, type: 'keyDown', text, unmodifiedText: text }
    : { ...key, type: 'rawKeyDown' };
  return { down, up: { ...key, type: 'keyUp' } };
}

function nativeInputPlan(action, native, value) {
  if (action === 'press') {
    if (native?.key !== (value || 'Enter')) return null;
    const keys = parseNativeKey(native.key);
    return keys && { method: 'Input.dispatchKeyEvent', ...keys };
  }
  const { x, y } = native || {};
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) return null;
  const method = 'Input.dispatchMouseEvent';
  const move = { type: 'mouseMoved', x, y, buttons: 0 };
  if (action === 'hover') return { method, move };
  if (action !== 'click') return null;
  const button = { x, y, button: 'left', clickCount: 1 };
  return { method, move,
    down: { ...button, type: 'mousePressed', buttons: 1 },
    up: { ...button, type: 'mouseReleased', buttons: 0 } };
}

// per-tab 串行化 attach/send/detach：超时的败者仍会跑完，但不会拆掉并发请求刚 attach 的会话
const debuggerChains = new Map();
function withDebuggerLock(tabId, task) {
  const prev = debuggerChains.get(tabId) || Promise.resolve();
  const next = prev.then(task, task);
  const marker = next.then(() => {}, () => {});
  debuggerChains.set(tabId, marker);
  marker.then(() => {
    if (debuggerChains.get(tabId) === marker) debuggerChains.delete(tabId);
  });
  return next;
}
async function withDebuggerLocks(tabIds, task) {
  const ids = [...new Set(tabIds.filter(id => Number.isInteger(id) && id > 0))].sort((a, b) => a - b);
  const step = async i => (i >= ids.length ? task() : withDebuggerLock(ids[i], () => step(i + 1)));
  return step(0);
}

async function safeDetach(tabId) {
  try { await chrome.debugger.detach({ tabId }); } catch (_) {}
}

function withTimeout(promise, ms) {
  let timer;
  const limit = new Promise(resolve => {
    timer = setTimeout(() => resolve({ timedOut: true }), ms);
  });
  return Promise.race([
    Promise.resolve(promise).then(value => ({ value }), error => ({ error })),
    limit,
  ]).finally(() => clearTimeout(timer));
}

class DeadlineError extends Error {}

async function beforeDeadline(deadline, limit, operation) {
  const ms = Math.min(limit, deadline - Date.now());
  if (ms <= 0) throw new DeadlineError('Operation deadline expired');
  const result = await withTimeout(operation(), ms);
  if (result.timedOut) throw new DeadlineError('Operation timed out');
  if ('error' in result) throw result.error;
  return result.value;
}

async function sendNative(tabId, method, params, deadline, limit = 1500) {
  const result = await beforeDeadline(deadline, limit, () => chrome.debugger.sendCommand({ tabId }, method, params));
  if (result?.error) throw new Error('Input command failed');
}

async function commitNative(tabId, plan, deadline, moveLimit) {
  if (!plan.down) return sendNative(tabId, plan.method, plan.move, deadline, moveLimit);
  if (Date.now() >= deadline) throw new Error('Input deadline expired before down');
  // Once a down may have reached Chrome, release once even on pause, timeout or a rejected ack.
  try {
    await sendNative(tabId, plan.method, plan.down, deadline);
  } finally {
    await sendNative(tabId, plan.method, plan.up, Date.now() + 1000);
  }
}

async function attachFreshDebugger(tabId) {
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch (e) {
    const message = e?.message || String(e);
    if (!/already attached/i.test(message)) throw e;
    await safeDetach(tabId);
    await chrome.debugger.attach({ tabId }, '1.3');
  }
}

// Called INSIDE withDebuggerLock: timeout detaches and returns inside the task, so the lock chain always settles.
async function runLockedCdp(tabId, method, params, timeoutMs, enqueuedAt, queueBudgetMs) {
  if (pausedTabs.has(tabId)) return pausedErrorResponse(tabId);
  if (Date.now() - enqueuedAt > queueBudgetMs) {
    return { ok: false, error: 'CDP command timed out in debugger queue before attach' };
  }
  // Attach is also bounded and awaited inside the lock so no late attach/detach races a later session.
  const att = await withTimeout(attachFreshDebugger(tabId), 3000);
  if (att.timedOut === true) {
    await safeDetach(tabId);
    return { ok: false, error: 'chrome.debugger.attach timed out' };
  }
  if ('error' in att) return { ok: false, error: att.error?.message || String(att.error) };
  try {
    if (pausedTabs.has(tabId)) return pausedErrorResponse(tabId);
    const out = await withTimeout(chrome.debugger.sendCommand({ tabId }, method, params || {}), timeoutMs);
    if (out.timedOut === true) {
      return { ok: false, error: `CDP command timed out in extension after ${timeoutMs}ms` };
    }
    if ('error' in out) return { ok: false, error: out.error?.message || String(out.error) };
    return { ok: true, data: out.value };
  } finally {
    await safeDetach(tabId);
  }
}

function formatCdpHudLabel(method) {
  if (method === 'Page.captureScreenshot') return 'AI 正在截图…';
  if (method === 'Runtime.evaluate') return 'AI 正在执行脚本…';
  return 'AI 正在控制页面…';
}

async function handleCDP(msg, sender) {
  const tabId = Number(msg.tabId === undefined ? sender?.tab?.id : msg.tabId);
  if (!tabId) return { ok: false, error: 'no tabId' };
  if (pausedTabs.has(tabId)) return pausedErrorResponse(tabId);
  const n = Number(msg.timeoutMs);
  const timeoutMs = Number.isFinite(n) && n > 0 ? Math.min(n, 30000) : CDP_EXEC_TIMEOUT_MS;
  const enqueuedAt = Date.now();
  notifyTabHud(tabId, { phase: 'start', label: formatCdpHudLabel(msg.method) });
  try {
    return await withDebuggerLock(tabId, () => runLockedCdp(tabId, msg.method, msg.params || {}, timeoutMs, enqueuedAt, timeoutMs + 5000));
  } finally {
    notifyTabHud(tabId, { phase: 'end' });
  }
}
