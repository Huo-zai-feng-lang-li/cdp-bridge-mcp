;(function () {
  if (window.self !== window.top) return;
  // The background watchdog re-injects when a tab lost its context; never stack two live instances.
  if (window.__cdpBridgeHudInstalled) return;
  window.__cdpBridgeHudInstalled = true;
  installEditGuard();

  const HUD_ID = 'cdp-bridge-hud-root';
  const LABEL_HOLD_MS = 700;
  const QUIET_MS = 550;
  const FADE_OUT_MS = 2200;
  const SPOTLIGHT_MS = 780;
  const RESULTS = { success: '操作已完成', error: '操作失败', unverified: '操作结果未确认' };
  const setTabMarker = createTabMarker();

  let hostEl = null;
  let shadow = null;
  let frameEl = null;
  let pillEl = null;
  let dotEl = null;
  let labelEl = null;
  let toggleBtn = null;
  let spotlightEl = null;

  // The preference may arrive after the first activity message. Do not flash a disabled HUD.
  let hudDisabled = true;
  let preferenceVersion = 0;
  let isPaused = false;
  let pauseVersion = 0;
  let pausePending = false;
  let pauseError = '';
  let activeOps = 0;
  let activityVersion = 0;
  let activity = '';
  let outcome = '';
  let holdUntil = 0;
  let displayTimer = null;
  let latestSuccess = '';
  let busyAlert = false;
  let hideTimer = null;
  let spotlightTimer = null;

  // Track intent before the first observe, without storing characters, values, or events.
  function installEditGuard() {
    const edits = new WeakMap();
    const textTypes = new Set(['text', 'search', 'tel', 'url', 'email', 'password', 'number',
      'date', 'time', 'datetime-local', 'week', 'month']);
    const isEditor = el => el.isContentEditable || el.localName === 'textarea' ||
      (el.localName === 'input' && textTypes.has(el.type));

    function editingKey(event, el) {
      if (event.key === 'Delete' || event.key === 'Backspace') return true;
      if (event.key === 'Enter') return el.isContentEditable || el.localName === 'textarea';
      return !event.ctrlKey && !event.metaKey && !event.altKey && event.key?.length === 1;
    }

    function capture(event) {
      if (!event.isTrusted) return;
      const el = event.composedPath()[0];
      if (!el || globalThis.__cdpBridgeOwnEdit?.(el, event) || event.type === 'keyup') return;
      if (!isEditor(el) || el.disabled || el.readOnly) return;
      if (event.type === 'keydown' && !editingKey(event, el)) return;
      const composing = event.type === 'compositionstart' ||
        (event.type !== 'compositionend' && Boolean(edits.get(el)?.composing));
      edits.set(el, { at: performance.now(), composing });
    }

    const options = { capture: true, passive: true };
    for (const type of ['input', 'compositionstart', 'compositionend', 'keydown', 'keyup']) {
      window.addEventListener(type, capture, options);
    }
    window.addEventListener('blur', event => {
      if (!event.isTrusted) return;
      const edit = edits.get(event.composedPath()[0]);
      if (edit) edit.composing = false; // compositionend can be lost on focus change
    }, options);
    globalThis.__cdpBridgeIsEditing = el => {
      const edit = edits.get(el);
      return Boolean(edit && (edit.composing || performance.now() - edit.at < 1500));
    };
  }

  // Strip only our current prefix, never restore an old snapshot over a page's newer title.
  function createTabMarker() {
    const frames = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
    const frameMs = 150;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let frame = -1, timer = null;
    let prefix = '';
    let observer, watchedHead;
    let retry = null, retryAfter = 0;

    function pageTitle() {
      const title = document.title;
      if (!prefix) return title;
      if (title === prefix) return '';
      return title.startsWith(prefix + ' ') ? title.slice(prefix.length + 1) : title;
    }
    globalThis.__cdpBridgePageTitle = pageTitle;

    function refresh() {
      if (!prefix || retry !== null) return;
      if (watchedHead === document.head && pageTitle() !== document.title) return;
      // An app can enforce its own title in a mutation callback. Never fight it in a microtask loop.
      const delay = retryAfter - performance.now();
      if (delay <= 0) update(prefix);
      else if (timer === null) retry = setTimeout(() => update(prefix), delay); // A pending frame also repairs the title.
    }

    function update(next) {
      if (!prefix && (!next || !document.documentElement)) return;
      clearTimeout(retry);
      retry = null;
      let title = pageTitle();
      // Self-heal: under our own layer, a run of two or more stacked marker layers can only be
      // stale layers of our own (a site title contributes at most one marker-like prefix).
      // Strip the whole run so accumulation can never re-layer on the next write.
      {
        const MARKER = /^\[(?:[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] )?AI (?:操作中|暂停)\](?: |$)/;
        let rest = title, run = 0;
        for (let m = MARKER.exec(rest); m; m = MARKER.exec(rest)) {
          rest = rest.slice(m[0].length);
          run++;
        }
        if (run >= 2) title = rest;
      }
      const display = next && title ? `${next} ${title}` : next || title;
      if (next === prefix && document.title === display && watchedHead === document.head) return;
      observer?.disconnect();
      retryAfter = next === prefix ? performance.now() + frameMs : 0;
      if (document.title !== display) document.title = display;
      prefix = next;
      watchedHead = prefix ? document.head : null;
      if (!prefix || !document.documentElement) return;
      observer ??= new MutationObserver(refresh);
      observer.observe(document.documentElement, { childList: true });
      if (watchedHead) observer.observe(watchedHead, { childList: true, subtree: true, characterData: true });
    }

    function render(visible) {
      const spin = visible && !isPaused && activeOps > 0 && !reducedMotion?.matches;
      if (!spin) {
        clearTimeout(timer);
        timer = null;
        frame = -1;
      }
      const working = frame < 0 ? '[AI 操作中]' : `[${frames[frame]} AI 操作中]`;
      update(!visible ? '' : isPaused ? '[AI 暂停]' : working);
      // Sub-frame bursts keep one static marker instead of flashing on every start/end.
      if (spin && prefix && timer === null) {
        timer = setTimeout(() => {
          timer = null;
          frame = (frame + 1) % frames.length;
          render(true);
        }, frameMs);
      }
    }
    reducedMotion?.addEventListener('change', () => { if (prefix) render(true); });
    return render;
  }

  const CSS_TEXT = `
    :host { all: initial; }
    .hud-frame {
      --hud-edge: 16 185 129;
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 2147483646;
      overflow: clip;
      border-radius: 0;
      color: rgb(var(--hud-edge));
      outline: 1px solid rgb(var(--hud-edge) / 0.3);
      outline-offset: -1px;
      --rim: rgb(var(--hud-edge) / 0.1), rgb(var(--hud-edge) / 0.04) 45%, transparent;
      background:
        linear-gradient(to bottom, var(--rim)) top / 100% 10px,
        linear-gradient(to top, var(--rim)) bottom / 100% 10px,
        linear-gradient(to right, var(--rim)) left / 10px 100%,
        linear-gradient(to left, var(--rim)) right / 10px 100%;
      background-repeat: no-repeat;
      opacity: 0;
      visibility: hidden;
      transition: opacity 0.24s cubic-bezier(0.22, 1, 0.36, 1), visibility 0.24s linear,
        outline-color 0.25s ease;
    }
    .hud-spotlight, .hud-frame.is-working { --hud-edge: 59 130 246; }
    @media (prefers-reduced-motion: no-preference) {
      .hud-frame.is-working {
        outline: none;
        --rim: rgb(var(--hud-edge) / 0.4), rgb(var(--hud-edge) / 0.16) 35%, transparent;
      }
      /* Rotate the same shallow strip so local +X always points into the page. */
      .hud-wave {
        position: absolute;
        top: 0; left: 0;
        width: 100%; height: clamp(22px, 5vmin, 48px);
        transform-origin: 0 0;
        --phase: -0.2s;
      }
      .hud-wave.right { left: 100%; width: 100vh; transform: rotate(90deg); --phase: -1.2s; }
      .hud-wave.bottom { top: 100%; left: 100%; transform: rotate(180deg); --phase: -2.2s; }
      .hud-wave.left { top: 100%; width: 100vh; transform: rotate(-90deg); --phase: -3.2s; }
      .hud-frame.is-working .hud-wave::before, .hud-frame.is-working .hud-wave::after {
        content: "";
        position: absolute;
        inset: 0;
        transform-origin: top;
        --crest: transparent 24%, rgb(var(--hud-edge) / 0.14) 38%, rgb(96 165 250 / 0.5) 50%,
          rgb(147 197 253 / 0.7) 57%, rgb(59 130 246 / 0.4) 68%, transparent 90%;
        background:
          radial-gradient(ellipse 70% 150% at 30% -60%, var(--crest)),
          radial-gradient(ellipse 52% 105% at 76% -32%, var(--crest)),
          radial-gradient(ellipse 46% 74% at 30% 0, rgb(var(--hud-edge) / 0.45), transparent);
        mask-image: linear-gradient(to right, transparent, black 14%, black 86%, transparent);
        animation: cdpSwell 3.2s cubic-bezier(0.45, 0.05, 0.35, 0.95) var(--phase) infinite;
      }
      .hud-frame.is-working .hud-wave::after {
        scale: -1 1;
        animation-delay: calc(var(--phase) - 1.6s);
      }
      @keyframes cdpSwell {
        from { opacity: 0; transform: translateX(-2%) scaleY(0.35); }
        18% { opacity: 1; }
        38% { opacity: 0.65; transform: translateX(1.5%) scaleY(1.15); }
        58% { opacity: 0.35; transform: translateX(-1%) scaleY(0.85); }
        to { opacity: 0; transform: translateX(2%) scaleY(1.1); }
      }
    }
    .hud-frame.is-visible { opacity: 1; visibility: visible; }
    .hud-frame.is-paused, .hud-frame[data-outcome="unverified"] { --hud-edge: 245 158 11; }
    .hud-frame[data-outcome="error"] { --hud-edge: 244 63 94; }
    .hud-pill {
      --hud-tint: 110 231 183;
      position: fixed;
      top: 14px;
      left: 50%;
      z-index: 2147483647;
      display: inline-flex;
      align-items: center;
      gap: 12px;
      box-sizing: border-box;
      width: 420px;
      max-width: calc(100vw - 16px);
      padding: 5px 16px 5px 12px;
      border-radius: 999px;
      border: 1px solid rgb(var(--hud-tint) / 0.2);
      background:
        radial-gradient(180px 92px at 26px 50%, rgb(var(--hud-tint) / 0.12), transparent),
        rgb(9 14 28 / 0.9);
      color: #f8fafc;
      font: 500 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      letter-spacing: 0.01em;
      box-shadow: 0 14px 36px rgb(2 6 23 / 0.26), 0 2px 8px rgb(2 6 23 / 0.18),
        inset 0 1px 0 rgb(255 255 255 / 0.07);
      backdrop-filter: saturate(150%) blur(18px);
      -webkit-backdrop-filter: saturate(150%) blur(18px);
      pointer-events: none;
      user-select: none;
      opacity: 0;
      visibility: hidden;
      transform: translateX(-50%);
      transition: opacity 0.22s cubic-bezier(0.22, 1, 0.36, 1), visibility 0s 0.22s,
        border-color 0.25s ease;
    }
    .hud-pill.is-bottom { top: auto; bottom: 14px; }
    .hud-pill.is-visible {
      opacity: 1;
      visibility: visible;
      transition-delay: 0s;
      animation: cdpRise 0.4s cubic-bezier(0.22, 1, 0.36, 1);
    }
    @keyframes cdpRise {
      from { opacity: 0; transform: translateX(-50%) translateY(-8px); }
    }
    @starting-style { .hud-pill.is-visible { opacity: 0; } }
    .hud-pill.is-working { --hud-tint: 147 197 253; }
    .hud-pill.is-paused, .hud-pill[data-outcome="unverified"] {
      --hud-tint: 252 211 77;
      border-color: rgb(var(--hud-tint) / 0.32);
    }
    .hud-pill[data-outcome="error"] {
      --hud-tint: 253 164 175;
      border-color: rgb(var(--hud-tint) / 0.32);
    }
    .hud-dot {
      position: relative;
      display: grid;
      place-items: center;
      width: 32px;
      height: 32px;
      border-radius: 50%;
      flex: 0 0 auto;
      color: rgb(var(--hud-tint));
      background: rgb(var(--hud-tint) / 0.1);
      box-shadow: inset 0 0 0 1px rgb(var(--hud-tint) / 0.18);
      transition: background-color 0.25s ease, box-shadow 0.25s ease, color 0.25s ease;
    }
    .hud-dot::before {
      content: "";
      width: 3px;
      height: 14px;
      border-radius: 3px;
      background: currentColor;
    }
    .hud-pill:not(.is-paused)[data-outcome=""] .hud-dot::after {
      content: "";
      position: absolute;
      inset: 0;
      margin: auto;
      width: 3px;
      height: 9px;
      border-radius: 3px;
      box-shadow: -6px 0 currentColor, 6px 0 currentColor;
    }
    .hud-pill.is-working .hud-dot {
      background: rgb(var(--hud-tint) / 0.16);
      box-shadow: inset 0 0 0 1px rgb(var(--hud-tint) / 0.26), 0 0 16px rgb(var(--hud-tint) / 0.28);
    }
    .hud-pill.is-working .hud-dot::before { animation: cdpBeat 1.2s ease-in-out infinite; }
    .hud-pill.is-working .hud-dot::after { animation: cdpBeat 1.2s ease-in-out -0.6s infinite; }
    @keyframes cdpBeat { 50% { transform: scaleY(0.55); } }
    .hud-pill[data-outcome="success"] .hud-dot::before {
      width: 6px;
      height: 12px;
      background: none;
      border: solid currentColor;
      border-width: 0 2px 2px 0;
      border-radius: 1px;
      transform: translateY(-2px) rotate(45deg);
    }
    .hud-pill.is-paused .hud-dot::before {
      width: 10px;
      height: 14px;
      border-radius: 1px;
      background: linear-gradient(to right, currentColor 30%, transparent 30% 70%, currentColor 70%);
    }
    .hud-pill:is([data-outcome="error"], [data-outcome="unverified"]) .hud-dot::before {
      width: 3px;
      height: 14px;
      background: linear-gradient(currentColor 62%, transparent 62% 76%, currentColor 76%);
    }
    .hud-label {
      flex: 1 1 0;
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      line-height: 1.45;
    }
    .hud-btn {
      pointer-events: none;
      appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      box-sizing: border-box;
      white-space: nowrap;
      border: 0;
      border-block: 4px solid transparent;
      min-height: 44px;
      min-width: 72px;
      padding: 0;
      border-radius: 8px;
      background: rgb(var(--hud-tint) / 0.14) padding-box;
      box-shadow: inset 0 0 0 1px rgb(var(--hud-tint) / 0.24);
      color: #f8fafc;
      font: inherit;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 0.15s ease, transform 0.12s ease;
      flex: 0 0 80px;
    }
    .hud-pill.is-visible .hud-btn { pointer-events: auto; }
    .hud-btn::before {
      content: "";
      width: 9px;
      height: 11px;
      background: linear-gradient(to right, currentColor 2px, transparent 2px 7px, currentColor 7px);
    }
    @media (max-width: 160px) {
      .hud-pill { padding: 4px; gap: 4px; }
      .hud-dot { display: none; }
    }
    .hud-btn:hover { background-color: rgb(var(--hud-tint) / 0.22); }
    .hud-btn:focus-visible { outline: 2px solid rgb(var(--hud-tint) / 0.85); outline-offset: 2px; }
    .hud-btn[aria-disabled="true"] { cursor: wait; opacity: 0.75; }
    .hud-btn:active { transform: scale(0.98); }
    .hud-pill.is-paused .hud-btn {
      background-color: #fcd34d;
      color: #182033;
    }
    .hud-pill.is-paused .hud-btn::before {
      background: currentColor;
      clip-path: polygon(0 0, 100% 50%, 0 100%);
    }
    .hud-pill.is-paused .hud-btn:hover { background-color: #fde68a; }
    .hud-spotlight {
      position: fixed;
      box-sizing: border-box;
      top: 0; left: 0;
      width: 0; height: 0;
      z-index: 2147483646;
      pointer-events: none;
      border-radius: 8px;
      color: rgb(var(--hud-edge));
      border: 1px solid rgb(var(--hud-edge) / 0.6);
      background: rgb(var(--hud-edge) / 0.05);
      box-shadow: 0 0 0 1px rgb(var(--hud-edge) / 0.1), 0 0 18px rgb(var(--hud-edge) / 0.14);
      opacity: 0; visibility: hidden;
      transition: opacity 0.18s ease-out, visibility 0.18s linear;
      --lock: cdpLock;
    }
    .hud-spotlight.is-visible { opacity: 1; visibility: visible; transition: none; }
    .hud-spotlight::before, .hud-spotlight::after {
      content: ""; position: absolute; inset: -2px auto -2px -2px;
      width: min(12px, 50%);
      border: 2px solid; border-right: 0; border-radius: 9px 0 0 9px;
      mask: linear-gradient(#000 12px, transparent 12px calc(100% - 12px), #000 0);
    }
    .hud-spotlight::after { left: auto; right: -2px; scale: -1 1; }
    .hud-spotlight.is-visible::before, .hud-spotlight.is-visible::after {
      animation: var(--lock) 0.3s cubic-bezier(0.22, 1, 0.36, 1);
    }
    /* Alternate names to relock on a new box without forcing layout. */
    .hud-spotlight.is-alt { --lock: cdpRelock; }
    @keyframes cdpLock { from { opacity: 0.3; transform: translateX(-5px); } }
    @keyframes cdpRelock { from { opacity: 0.3; transform: translateX(-5px); } }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation: none !important; transition: none !important; }
    }
  `;

  function ensureHud() {
    if (hostEl && hostEl.isConnected) return true;
    const mount = document.documentElement || document.body;
    if (!mount) return false;

    const existing = document.getElementById(HUD_ID);
    if (existing?.shadowRoot?.querySelector('.hud-pill')) existing.remove();

    hostEl = document.createElement('div');
    hostEl.id = HUD_ID;
    hostEl.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;';

    shadow = hostEl.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS_TEXT;

    frameEl = document.createElement('div');
    frameEl.className = 'hud-frame';
    frameEl.setAttribute('aria-hidden', 'true');
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const wave = document.createElement('span');
      wave.className = 'hud-wave ' + side;
      frameEl.appendChild(wave);
    }

    spotlightEl = document.createElement('div');
    spotlightEl.className = 'hud-spotlight';
    spotlightEl.setAttribute('aria-hidden', 'true');

    pillEl = document.createElement('div');
    pillEl.className = 'hud-pill';

    dotEl = document.createElement('span');
    dotEl.className = 'hud-dot';
    dotEl.setAttribute('aria-hidden', 'true');

    labelEl = document.createElement('span');
    labelEl.className = 'hud-label';
    labelEl.setAttribute('role', 'status');
    labelEl.setAttribute('aria-live', 'polite');
    labelEl.setAttribute('aria-atomic', 'true');

    toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'hud-btn';
    toggleBtn.setAttribute('aria-description', '暂停只阻止后续操作，不撤销已开始的操作。右键可将提示移到另一侧。');
    // Pointer use should not blur an in-progress edit. Keyboard activation remains native.
    toggleBtn.addEventListener('mousedown', e => e.preventDefault());
    toggleBtn.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (e.isTrusted) pillEl.classList.toggle('is-bottom');
    });
    toggleBtn.addEventListener('blur', scheduleFadeOut);
    toggleBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!e.isTrusted || pausePending) return;
      syncPause(!isPaused);
    });

    pillEl.appendChild(dotEl);
    pillEl.appendChild(labelEl);
    pillEl.appendChild(toggleBtn);

    shadow.appendChild(style);
    shadow.appendChild(frameEl);
    shadow.appendChild(spotlightEl);
    shadow.appendChild(pillEl);

    mount.appendChild(hostEl);
    return true;
  }

  function clearHideTimer() {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function currentLabel() {
    if (pauseError) return pauseError;
    if (pausePending) return isPaused ? '正在恢复 AI…' : '正在暂停 AI…';
    if (isPaused) return '已暂停 AI · 已阻止后续操作';
    if (hudDisabled) return '';
    return busyAlert ? `${activity} · 其他操作进行中` : activity;
  }

  function renderHud() {
    setTabMarker(!hudDisabled && Boolean(isPaused || activity || outcome));
    const label = currentLabel();
    if (!label) {
      frameEl?.classList.remove('is-visible', 'is-paused', 'is-working');
      pillEl?.classList.remove('is-visible', 'is-paused', 'is-working');
      return;
    }
    if (!ensureHud()) return;
    const result = pauseError ? 'error' : (isPaused || pausePending) ? '' : outcome;
    const working = !isPaused && !result && (activeOps > 0 || displayTimer !== null);
    for (const el of [frameEl, pillEl]) {
      el.classList.toggle('is-visible', true);
      el.classList.toggle('is-paused', isPaused);
      el.classList.toggle('is-working', working);
      if (el.getAttribute('data-outcome') !== result) el.setAttribute('data-outcome', result);
    }
    if (labelEl.textContent !== label) labelEl.textContent = label;
    const buttonText = isPaused ? '恢复 AI' : '暂停 AI';
    if (toggleBtn.textContent !== buttonText) toggleBtn.textContent = buttonText;
    if (toggleBtn.getAttribute('aria-disabled') !== String(pausePending)) {
      toggleBtn.setAttribute('aria-disabled', String(pausePending));
    }
  }

  function scheduleFadeOut() {
    clearHideTimer();
    if (isPaused || activeOps > 0 || displayTimer !== null || !activity) return;
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (shadow?.activeElement === toggleBtn) return; // blur schedules another fade
      activity = outcome = '';
      renderHud();
    }, needsAttention(outcome) ? 5000 : FADE_OUT_MS);
  }

  function hideSpotlight() {
    clearTimeout(spotlightTimer);
    spotlightTimer = null;
    spotlightEl?.classList.remove('is-visible');
  }

  function avoidHud(bounds) {
    if (!bounds || !pillEl?.classList.contains('is-visible')) return;
    const { x, y, width, height } = bounds;
    const rect = pillEl.getBoundingClientRect();
    if (x >= rect.right || x + width <= rect.left || y >= rect.bottom || y + height <= rect.top) return;
    pillEl.classList.toggle('is-bottom', y + height / 2 < window.innerHeight / 2);
  }

  function showSpotlight(bounds) {
    if (hudDisabled || isPaused || !bounds) return;
    const { x, y, width: w, height: h } = bounds;
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return;
    if (!ensureHud()) return;
    avoidHud(bounds);
    clearTimeout(spotlightTimer);
    const pad = 4;
    const box = {
      left: `${Math.max(0, Math.round(x - pad))}px`, top: `${Math.max(0, Math.round(y - pad))}px`,
      width: `${Math.round(w + pad * 2)}px`, height: `${Math.round(h + pad * 2)}px`,
    };
    if (Object.keys(box).some(key => spotlightEl.style[key] !== box[key])) {
      Object.assign(spotlightEl.style, box);
      spotlightEl.classList.toggle('is-alt');
    }
    spotlightEl.classList.toggle('is-visible', true);

    spotlightTimer = setTimeout(() => {
      spotlightTimer = null;
      spotlightEl?.classList.remove('is-visible');
    }, SPOTLIGHT_MS);
  }

  function applyPause(paused) {
    // A pushed state supersedes any slow initial read or button response.
    pauseVersion++;
    pausePending = false;
    pauseError = '';
    isPaused = paused;
    if (paused) {
      hideSpotlight();
      resetActivity();
    }
    renderHud();
  }

  function restorePending(count, observedVersion) {
    // A live start/end received during the initial query is newer than its snapshot.
    if (observedVersion !== activityVersion || !Number.isSafeInteger(count) || count < 1) return;
    activeOps = count;
    resetActivity();
  }

  async function syncPause(next) {
    const observedVersion = activityVersion;
    const version = ++pauseVersion;
    const writing = typeof next === 'boolean';
    if (writing) {
      pausePending = true;
      pauseError = '';
      renderHud();
    }
    try {
      const response = await chrome.runtime.sendMessage(writing
        ? { cmd: 'hud_pause_set', paused: next } : { cmd: 'hud_pause_get' });
      if (version !== pauseVersion) return;
      const paused = response?.data?.paused;
      if (!response?.ok || typeof paused !== 'boolean' || (writing && paused !== next)) {
        throw new Error('Unconfirmed pause state');
      }
      if (!writing) restorePending(response.data.activeCount, observedVersion);
      applyPause(paused);
    } catch (_) {
      if (version !== pauseVersion) return;
      pausePending = false;
      if (writing || isPaused) pauseError = '接管状态未确认，请在扩展弹窗核对';
      renderHud();
    }
  }

  function needsAttention(result) {
    return result === 'error' || result === 'unverified';
  }

  function resetActivity() {
    clearTimeout(displayTimer);
    displayTimer = null;
    clearHideTimer();
    holdUntil = 0;
    busyAlert = false;
    latestSuccess = outcome = '';
    activity = activeOps ? 'AI 正在操作此页面…' : '';
  }

  // Coalesce only the presentation. The real count and target preview never wait.
  function displayActivity(label, result = '') {
    const urgent = needsAttention(result);
    const delay = urgent || !activity ? 0 : Math.max(holdUntil - performance.now(), activeOps ? 0 : QUIET_MS);
    function commit() {
      displayTimer = null;
      if (label !== activity || result !== outcome || urgent) holdUntil = performance.now() + LABEL_HOLD_MS;
      activity = label;
      outcome = result;
      busyAlert = urgent && activeOps > 0;
      renderHud();
      scheduleFadeOut();
    }
    if (!delay) return commit();
    displayTimer = setTimeout(commit, delay);
    renderHud();
  }

  function handleActivity(msg) {
    activityVersion++;
    const starting = msg.phase === 'start';
    const continuing = activeOps > 0 || displayTimer !== null;
    // A new document can receive an end without its start. Prefer the tab's authoritative count.
    activeOps = Number.isSafeInteger(msg.activeCount) && msg.activeCount >= 0
      ? msg.activeCount : Math.max(0, activeOps + (starting ? 1 : -1));
    if (isPaused) return resetActivity();
    clearHideTimer();
    clearTimeout(displayTimer);
    displayTimer = null;
    if (!starting && needsAttention(msg.outcome)) {
      hideSpotlight();
      return displayActivity(msg.label || RESULTS[msg.outcome], msg.outcome);
    }
    // Only a fresh operation after the reading window can supersede an alert.
    if (needsAttention(outcome) && (!starting || continuing || performance.now() < holdUntil)) {
      if (!activeOps) busyAlert = false;
      renderHud();
      scheduleFadeOut();
      return;
    }
    if (!continuing) latestSuccess = '';
    if (!starting && msg.outcome === 'success') latestSuccess = msg.label || RESULTS.success;
    if (activeOps) {
      return displayActivity(continuing ? 'AI 正在连续操作…' : msg.label || 'AI 正在操作此页面…');
    }
    if (msg.bounds) showSpotlight(msg.bounds);
    displayActivity(latestSuccess || msg.label || '本次操作已结束', latestSuccess ? 'success' : '');
  }

  function setDisabled(disabled) {
    hudDisabled = Boolean(disabled);
    if (hudDisabled) hideSpotlight();
    renderHud();
  }

  function loadState() {
    syncPause();
    const version = ++preferenceVersion;
    chrome.storage.local.get(['hudDisabled'], stored => {
      if (version === preferenceVersion) setDisabled(stored?.hudDisabled);
    });
  }

  // Only extension code in this isolated world can preview targets before writing.
  globalThis.__cdpBridgeAvoidHud = avoidHud;
  globalThis.__cdpBridgeSpotlight = showSpotlight;
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type !== 'cdp_bridge_hud') return;
    if (msg.phase === 'start' || msg.phase === 'end') handleActivity(msg);
    else if (msg.phase === 'spotlight') {
      showSpotlight(msg.bounds);
      reply?.({ ok: true });
    } else if (!msg.phase && typeof msg.paused === 'boolean') applyPause(msg.paused);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.hudDisabled) return;
    preferenceVersion++;
    setDisabled(changes.hudDisabled.newValue);
  });
  window.addEventListener('pagehide', event => {
    if (event.isTrusted) setTabMarker(false);
  });
  window.addEventListener('pageshow', event => {
    if (!event.isTrusted || !event.persisted) return;
    // The frozen document may have missed end / takeover notifications in the back-forward cache.
    activeOps = 0;
    resetActivity();
    pausePending = false;
    hideSpotlight();
    renderHud();
    loadState();
  });
  if (!document.documentElement) document.addEventListener('DOMContentLoaded', renderHud, { once: true });
  loadState();
})();
