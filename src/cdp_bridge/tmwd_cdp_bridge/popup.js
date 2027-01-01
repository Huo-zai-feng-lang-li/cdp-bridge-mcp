const DEFAULT_CONFIG = {
  bridgeHost: '127.0.0.1',
  bridgePort: 18765,
  bridgeToken: '__default__',
};

document.addEventListener('DOMContentLoaded', () => {
  bindPauseControl();
  bindPetControl();
  document.getElementById('saveBridge').addEventListener('click', saveBridgeConfig);
  document.getElementById('genToken').addEventListener('click', generateToken);
  document.getElementById('toggleBadge').addEventListener('click', toggleBadge);
  for (const id of ['bridgeHost', 'bridgePort']) {
    document.getElementById(id).addEventListener('input', updatePreview);
  }
  loadBridgeConfig();
  loadBadgeState();
});

async function bindPetControl() {
  const pets = globalThis.__cdpBridgePets;
  const group = document.getElementById('pets');
  const choices = group.querySelectorAll('input[name=petId]');
  const style = document.createElement('style');
  style.textContent = pets.css;
  document.head.appendChild(style);
  let saved;
  const select = id => {
    saved = pets.normalize(id);
    for (const radio of choices) radio.checked = radio.value === saved;
  };
  for (const radio of choices) {
    radio.after(pets.createFace(radio.value));
  }
  const sound = document.getElementById('chainSound');
  try {
    const stored = await chrome.storage.local.get(['petId', 'chainSound']);
    select(stored.petId);
    sound.checked = stored.chainSound !== false;
  } catch (_) {
    document.getElementById('state').textContent = '宠物偏好读取失败，请重新打开弹窗';
    return;
  }
  group.disabled = false;
  sound.addEventListener('change', async event => {
    if (!event.isTrusted) return;
    sound.disabled = true;
    try {
      await chrome.storage.local.set({ chainSound: sound.checked });
    } catch (_) {
      sound.checked = !sound.checked;
      document.getElementById('state').textContent = '铁链声设置保存失败，请重试';
    } finally { sound.disabled = false; }
  });
  let revision = 0;
  group.addEventListener('change', async event => {
    const radio = event.target;
    if (!event.isTrusted || radio.name !== 'petId' || !radio.checked) return;
    const petId = pets.normalize(radio.value);
    const version = ++revision;
    const state = document.getElementById('state');
    try {
      await chrome.storage.local.set({ petId });
      saved = petId;
      if (version === revision) state.textContent = '操作宠物已更新';
    } catch (_) {
      if (version !== revision) return;
      select(saved);
      state.textContent = '宠物偏好保存失败，请重试';
    }
  });
}

async function requestPauseState(request) {
  const response = await chrome.runtime.sendMessage(request);
  const paused = response?.data?.paused;
  if (!response?.ok || typeof paused !== 'boolean' || ('paused' in request && paused !== request.paused)) {
    throw new Error('Unconfirmed pause state');
  }
  return paused;
}

function bindPauseControl() {
  const button = document.getElementById('togglePause');
  const state = document.getElementById('pauseState');
  let current;

  async function sync() {
    button.disabled = true;
    try {
      // Revalidate the active tab on every click. Never toggle a different tab or guess its state.
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const tabId = tab?.id;
      if (!Number.isSafeInteger(tabId) || tabId <= 0) throw new Error('No active tab');
      const writing = current?.tabId === tabId;
      const request = writing
        ? { cmd: 'hud_pause_set', tabId, paused: !current.paused }
        : { cmd: 'hud_pause_get', tabId };
      state.textContent = writing ? '正在更新…' : '正在查询…';
      const paused = await requestPauseState(request);
      current = { tabId, paused };
      state.textContent = paused ? '已暂停 AI · 已阻止后续操作' : 'AI 操作未暂停';
      button.textContent = paused ? '恢复 AI' : '暂停 AI';
      button.classList.toggle('paused', paused);
    } catch (_) {
      current = undefined;
      state.textContent = '接管状态未确认，请重试';
      button.textContent = '重新查询';
      button.classList.remove('paused');
    } finally {
      button.disabled = false;
    }
  }

  button.addEventListener('click', event => {
    if (event.isTrusted && !button.disabled) sync();
  });
  sync();
}

async function loadBridgeConfig() {
  const resp = await chrome.runtime.sendMessage({ cmd: 'bridge_config_get' });
  const config = resp?.data || DEFAULT_CONFIG;
  document.getElementById('bridgeHost').value = config.bridgeHost || DEFAULT_CONFIG.bridgeHost;
  document.getElementById('bridgePort').value = config.bridgePort ?? DEFAULT_CONFIG.bridgePort;
  document.getElementById('bridgeToken').value = config.bridgeToken || '';
  updatePreview();
}

function readBridgeConfig() {
  const bridgeHost = normalizeBridgeHost(document.getElementById('bridgeHost').value.trim() || DEFAULT_CONFIG.bridgeHost);
  const rawPort = document.getElementById('bridgePort').value.trim();
  const bridgeToken = document.getElementById('bridgeToken').value.trim();
  return {
    bridgeHost,
    bridgePort: normalizeBridgePort(bridgeHost, rawPort),
    bridgeToken,
  };
}

function normalizeBridgeHost(host) {
  return host.replace(/^wss?:\/\//, '').replace(/\/+$/, '');
}

function normalizeBridgePort(host, port) {
  const parsedPort = Number(port);
  if (Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535) return parsedPort;
  return isLocalBridge(host) ? DEFAULT_CONFIG.bridgePort : '';
}

function isLocalBridge(host) {
  return /^(127\.0\.0\.1|localhost)$/.test(host);
}

function buildWsUrl(config) {
  return config.bridgePort ? `ws://${config.bridgeHost}:${config.bridgePort}` : `ws://${config.bridgeHost}`;
}

function updatePreview() {
  document.getElementById('wsPreview').textContent = buildWsUrl(readBridgeConfig());
}

async function saveBridgeConfig() {
  const state = document.getElementById('state');
  const config = readBridgeConfig();
  const resp = await chrome.runtime.sendMessage({ cmd: 'bridge_config_set', config });
  if (resp?.data?.bridgeToken) {
    document.getElementById('bridgeToken').value = resp.data.bridgeToken;
  }
  state.textContent = 'Bridge config saved';
}

function updateBadgeButton(visible) {
  const btn = document.getElementById('toggleBadge');
  btn.textContent = visible ? '关闭提醒' : '开启提醒';
}

async function loadBadgeState() {
  const stored = await chrome.storage.local.get(['hudDisabled']);
  updateBadgeButton(!stored.hudDisabled);
}

async function toggleBadge() {
  const stored = await chrome.storage.local.get(['hudDisabled']);
  const newDisabled = !stored.hudDisabled;
  await chrome.storage.local.set({ hudDisabled: newDisabled });
  updateBadgeButton(!newDisabled);
}

function generateToken() {
  const arr = new Uint8Array(12);
  crypto.getRandomValues(arr);
  const token = Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
  document.getElementById('bridgeToken').value = token;
}
