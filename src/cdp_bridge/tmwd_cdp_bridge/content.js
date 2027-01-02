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
  const PREVIEW_LIMIT_MS = 20000; // Lost receipt: 15 s background action budget + up to 5 s settle time.
  const RESULTS = { success: '操作已完成', error: '操作失败', unverified: '操作结果未确认' };
  const pets = globalThis.__cdpBridgePets;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const setTabMarker = createTabMarker();
  const chains = createChainRig();
  const fire = createBreath();

  let hostEl = null;
  let shadow = null;
  let frameEl = null;
  let pillEl = null;
  let petBtn = null;
  let faceEl, flight, positioning, point = null;
  let petId = pets.normalize();
  let feedbackTimer = null;
  let petVersion = 0;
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
  let waitOnly = false;
  let activityVersion = 0;
  let activity = '';
  let outcome = '';
  let holdUntil = 0;
  let displayTimer = null;
  let latestSuccess = '';
  let busyAlert = false;
  let hideTimer = null;
  let spotlightTimer = null;
  let awaitingReceipt = false;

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
      const spin = visible && !isPaused && activeOps > 0 && !waitOnly && !reducedMotion?.matches;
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
      /* One crest per edge. Keep the second reflection still, not another four layers. */
      .hud-frame.is-working .hud-wave::after { content: none; }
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
      --pet-gold: #eac475;
      position: fixed;
      top: 10px;
      left: 50%;
      z-index: 2147483647;
      display: flex;
      align-items: flex-start;
      gap: 14px;
      direction: ltr;
      box-sizing: border-box;
      width: auto;
      max-width: calc(100vw - 16px);
      padding: 0;
      border: 0;
      border-radius: 0;
      background: none;
      color: #f8fafc;
      font: 500 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      letter-spacing: 0.01em;
      pointer-events: none;
      user-select: none;
      opacity: 0;
      visibility: hidden;
      transform: translateX(-50%);
      transition: opacity 0.22s cubic-bezier(0.22, 1, 0.36, 1), visibility 0s 0.22s;
    }
    .hud-pill.is-bottom { top: auto; bottom: 10px; }
    .hud-pill.is-visible {
      opacity: 1;
      visibility: visible;
      transition-delay: 0s;
    }
    @starting-style { .hud-pill.is-visible { opacity: 0; } }
    .hud-pill.is-working { --hud-tint: 147 197 253; }
    .hud-pill.is-paused, .hud-pill[data-outcome="unverified"] { --hud-tint: 252 211 77; }
    .hud-pill[data-outcome="error"] { --hud-tint: 253 164 175; }
    .hud-pill button {
      appearance: none;
      border: 0;
      padding: 0;
      margin: 0;
      background: none;
      color: inherit;
      font: inherit;
      cursor: pointer;
      touch-action: manipulation;
      pointer-events: none;
      -webkit-tap-highlight-color: transparent;
    }
    /* Both forms share the same button, so transforming never moves the pause tag. */
    .hud-stage {
      position: relative;
      display: flex;
      flex: none;
      flex-direction: column;
      align-items: center;
      width: min(108px, calc(100vw - 24px));
      gap: 10px;
    }
    .hud-pet {
      position: relative;
      display: block;
      width: 100%;
      aspect-ratio: 1;
      overflow: visible;
      border-radius: 28px;
      color: rgb(var(--hud-tint));
    }
    .hud-pet .hud-dot {
      position: absolute;
      bottom: 0;
      inset-inline: 0;
      margin: auto;
      display: block;
      width: 100%;
      height: 100%;
      overflow: visible;
      pointer-events: none;
      transition: transform 0.18s ease;
      transform-box: view-box;
      transform-origin: center;
    }
    .hud-pet .hud-dot[data-pet="sheep"] { height: min(164px, 100%); width: auto; }
    .hud-pill.is-placed { top: 0; left: 0; bottom: auto; transform: none; animation: none; }
    .hud-pill .hud-pet { touch-action: none; cursor: grab; -webkit-user-select: none; }
    .hud-pill.is-visible .hud-pet:has([data-pet="dragon"]) { pointer-events: auto; }
    :host(.is-cruising) .hud-wave::before, :host(.is-cruising) .hud-dot * { animation: none !important; }
    :host(.is-cruising) .hud-frame .hud-wave::before { content: none; }
    :host(.is-lean) .hud-chains:not(.is-clashing) { --chain-rise: 0px; --chain-fall: 0px; }
    :host(.is-lean) .hud-wave::before { content: none !important; }
    .hud-stage:has([data-pet="sheep"]) { width: min(154px, calc(100vw - 24px)); }
    .hud-pet.is-roaming .ox-calf > :not(.ox-charm) { visibility: hidden; }
    .hud-pet.is-roaming .ox-charm { transform-origin: 60px 95px; transform: translateY(-4px) scale(1.3); }
    .hud-pet.is-unfurled .hud-dot { left: auto; height: auto; }
    .hud-pet.is-unfurled.is-mirrored .hud-dot { left: 0; right: auto; scale: -1 1; }
    .hud-pet.is-unfurled .pet-chain { opacity: 0; }
    .hud-pet:has([data-pet="sheep"])::after {
      content: ""; position: absolute; left: calc(50% + 13px); bottom: -2px; width: 16px; height: 10px;
      background: radial-gradient(circle, #ffd58b 1px, transparent 1.2px) 0 0/5px 5px #212539;
      border: 2px solid #212539; border-radius: 5px; box-shadow: 0 0 0 1px #b48143;
    }
    .hud-pill.is-dragging .hud-pet { cursor: grabbing; }
    .hud-pill.is-dragging .hud-dot { transform: scale(.97); transition: none; }
    .hud-pill.is-dragging :is(.hud-bubble) { border-color: #f1c675; }
    .hud-pill.is-dragging *, .hud-pill.is-paused * { animation: none !important; transition: none !important; }
    .hud-pill.is-dragging ~ .hud-chains * { animation-play-state: paused; }
    .hud-pill.is-dragging ~ :is(.hud-chains) { opacity: .18; }
    .hud-pill.is-dragging .dragon-charge { opacity: 0 !important; }
    .hud-pill.is-visible .hud-pet .hud-dot[data-pet="sheep"] * { pointer-events: visiblePainted; }
    .hud-pet:hover .hud-dot { transform: translateY(-2px) rotate(-1.5deg); }
    .hud-pet:active .hud-dot { transform: translateY(0) scale(0.975); }
    .hud-pet:focus-visible {
      outline: 2px solid #0b1628;
      outline-offset: 2px;
      box-shadow: 0 0 0 2px #fff;
    }
    .hud-pill .hud-btn {
      position: relative;
      z-index: 2;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      box-sizing: border-box;
      min-width: 94px;
      min-height: 44px;
      padding: 0 14px;
      border: 1px solid rgb(var(--hud-tint) / 0.48);
      border-radius: 15px;
      background: linear-gradient(180deg, rgb(27 42 65 / 0.96), rgb(10 18 32 / 0.96));
      --tag-shadow: 0 8px 18px rgb(2 6 23 / 0.28), inset 0 1px 0 rgb(255 255 255 / 0.14), 0 0 0 3px rgb(6 12 24 / 0.18);
      box-shadow: var(--tag-shadow);
      color: #f8fafc;
      font-size: 13px;
      font-weight: 600;
      line-height: 1.2;
      white-space: nowrap;
      transition: transform 0.12s ease, filter 0.12s ease, border-color 0.15s ease;
    }
    .hud-pill.is-visible .hud-btn { pointer-events: auto; }
    .hud-btn::before {
      content: "";
      flex: none;
      width: 3px;
      height: 12px;
      margin-right: 5px;
      border-radius: 2px;
      background: currentColor;
      box-shadow: 7px 0 currentColor;
    }
    .hud-btn::after {
      content: "";
      position: absolute;
      top: -10px;
      left: 50%;
      width: 9px;
      height: 9px;
      transform: translateX(-50%);
      pointer-events: none;
      border: 2px solid var(--pet-gold);
      border-radius: 50%;
      background: #17253a;
      box-shadow: 0 1px 2px rgb(2 6 23 / 0.45);
    }
    .hud-btn:hover { filter: brightness(1.08); }
    .hud-btn:active { filter: brightness(0.97); transform: translateY(1px) scale(0.985); }
    .hud-pill.is-paused .hud-btn {
      border-color: rgb(255 255 255 / 0.36);
      background: linear-gradient(180deg, #ffe39b, #f4c35e);
      --tag-shadow: 0 9px 20px rgb(2 6 23 / 0.3), inset 0 1px 0 rgb(255 255 255 / 0.55), 0 0 18px rgb(250 204 91 / 0.22);
      color: #253044;
    }
    .hud-btn:focus-visible {
      outline: 2px solid #0b1628;
      outline-offset: 2px;
      box-shadow: 0 0 0 2px #fff, var(--tag-shadow);
    }
    .hud-pill.is-paused .hud-btn::before {
      width: 10px;
      margin-right: 0;
      box-shadow: none;
      clip-path: polygon(8% 0, 100% 50%, 8% 100%);
    }
    .hud-pill.is-paused .hud-btn::after { background: #fff0c6; }
    .hud-pill.is-paused .hud-btn:hover { filter: brightness(1.04); }
    .hud-btn[aria-disabled="true"] { cursor: wait; filter: saturate(0.7) brightness(0.95); }
    .hud-bubble {
      position: relative;
      flex: 0 1 200px;
      box-sizing: border-box;
      width: 200px;
      min-width: 0;
      margin-top: 42px;
      padding: 8px 12px;
      border: 1px solid rgb(var(--hud-tint) / 0.3);
      border-radius: 15px;
      background: rgb(11 19 34 / 0.94);
      box-shadow: 0 10px 24px rgb(2 6 23 / 0.2), inset 0 1px 0 rgb(255 255 255 / 0.08);
      background-color: rgb(11 19 34 / .97);
      pointer-events: none;
      transition: border-color 0.2s ease;
    }
    .hud-bubble::before {
      content: "";
      position: absolute;
      top: 15px;
      left: -8px;
      width: 0;
      height: 0;
      border-style: solid;
      border-width: 7px 8px 7px 0;
      border-color: transparent rgb(11 19 34 / 0.94) transparent transparent;
    }
    .hud-pill.is-paused .hud-bubble, .hud-pill[data-outcome="unverified"] .hud-bubble { border-color: rgb(var(--hud-tint) / 0.46); }
    .hud-pill[data-outcome="error"] .hud-bubble { border-color: rgb(var(--hud-tint) / 0.48); }
    .hud-label {
      display: -webkit-box;
      min-width: 0;
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 3;
      white-space: normal;
      overflow-wrap: anywhere;
      text-overflow: ellipsis;
      line-height: 1.45;
    }
    ${pets.css}
    .is-dormant, .is-dormant *, .is-dormant *::before, .is-dormant *::after, .is-dormant::before, .is-dormant::after { animation: none !important; transition: none !important; }
    .hud-pill.is-visible .hud-pet .hud-dot :is(.pet-ground, .pet-chain, .pet-hearts, .pet-hearts *, .pet-zzz, .pet-zzz *) { pointer-events: none; }
    .hud-pill.is-working .pet-brows { opacity: 1; }
    .hud-pill.is-paused .pet-eyes-open { opacity: 0; }
    .hud-pill.is-paused .pet-eyes-closed { opacity: 1; }
    .hud-pill.is-paused .pet-zzz { opacity: 1; }
    .hud-pill[data-outcome="success"] .pet-eyes-open { opacity: 0; }
    .hud-pill[data-outcome="success"] .pet-eyes-happy { opacity: 1; }
    .hud-pill[data-outcome="success"] .pet-blush { opacity: 0.8; }
    .hud-pill[data-outcome="success"] .pet-brows { opacity: 0; }
    .hud-pill[data-outcome="error"] .pet-brows-worry, .hud-pill[data-outcome="unverified"] .pet-brows-worry { opacity: 1; }
    .hud-pill[data-outcome="error"] .pet-mouth, .hud-pill[data-outcome="unverified"] .pet-mouth { opacity: 0; }
    .hud-pill[data-outcome="error"] .pet-mouth-sad, .hud-pill[data-outcome="unverified"] .pet-mouth-sad { opacity: 1; }
    .hud-pet.is-petted .pet-eyes-open, .hud-pet.is-petted .pet-eyes-closed { opacity: 0; }
    .hud-pet.is-petted .pet-eyes-happy { opacity: 1; }
    .hud-pet.is-petted .pet-brows, .hud-pet.is-petted .pet-brows-worry { opacity: 0; }
    .hud-pet.is-petted .pet-mouth-sad { opacity: 0; }
    .hud-pet.is-petted .pet-mouth { opacity: 1; }
    .hud-pet.is-petted .pet-blush { opacity: 0.9; }
    .hud-pet.is-petted .pet-heart { opacity: 1; }
    .hud-pet.is-petted .pet-zzz { opacity: 0; }
    @media (prefers-reduced-motion: no-preference) {
      .hud-pill.is-working .pet-sheep { animation: petBreathe 2.8s ease-in-out infinite alternate; }
      .hud-pill.is-working .pet-eyes-open { animation: petBlink 5.6s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
      .hud-pill.is-paused .pet-sheep { animation: petSleep 4.2s ease-in-out infinite alternate; }
      .hud-pill.is-paused .pet-zzz { animation: petZzz 2.4s ease-in-out infinite; }
      .hud-pet.is-petted .pet-zzz { animation: none; }
      .hud-pet.is-petted .pet-heart { animation: petHeart 0.72s cubic-bezier(0.2, 0.8, 0.2, 1) both; transform-box: fill-box; transform-origin: center; }
      .hud-pet.is-petted .pet-hearts g:last-child .pet-heart { animation-delay: -0.12s; }
    }
    @keyframes petBreathe { from { transform: scaleY(0.992); } to { transform: scaleY(1.016); } }
    @keyframes petBlink { 0%, 91%, 97%, 100% { transform: scaleY(1); } 94% { transform: scaleY(0.1); } }
    @keyframes petSleep { from { transform: scaleY(0.985) translateY(1px); } to { transform: scaleY(1.008); } }
    @keyframes petZzz { 0%, 100% { opacity: 0.35; transform: translateY(1.5px); } 50% { opacity: 1; transform: translateY(-2.5px); } }
    @keyframes petHeart { 0% { opacity: 0; transform: translateY(3px) scale(0.65); } 30% { opacity: 1; } 100% { opacity: 1; transform: translateY(-5px) scale(1); } }
    @media (max-width: 620px) {
      .hud-pill { flex-direction: column; align-items: center; gap: 12px; }
      .hud-bubble { flex: 0 0 auto; align-self: center; width: calc(100vw - 24px); max-width: 228px; margin-top: 0; padding: 6px 9px; }
      .hud-bubble::before { top: -7px; left: 50%; margin-left: -7px; border-width: 0 7px 8px 7px; border-color: transparent transparent rgb(11 19 34 / 0.94) transparent; }
    }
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

  function createHudButton(name, activate) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = name;
    // Pointer use should not blur an in-progress edit. Keyboard activation remains native.
    button.addEventListener('mousedown', e => e.preventDefault());
    button.addEventListener('blur', scheduleFadeOut);
    button.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      if (e.isTrusted) activate(e);
    });
    return button;
  }

  function canAnimateDragon() {
    return petId === 'dragon' && !positioning?.dragging && !hudDisabled && !isPaused && !pausePending && !reducedMotion?.matches;
  }

  // Hit-test a bounded grid; never walk the page or inspect any field's contents.
  function scorchTargets() {
    const targets = [], seen = new Set();
    const blocked = 'input,textarea,select,option,button,iframe,[contenteditable],[role=textbox],[role=combobox]';
    const { innerWidth: w, innerHeight: h } = window;
    for (const row of [.44, .7, .3, .86, .56, .16]) {
      for (const col of [.5, .18, .82, .34, .66, .08, .92]) {
        const el = document.elementFromPoint?.(w*col, h*row);
        if (!el || seen.has(el) || el === hostEl) continue;
        seen.add(el);
        if (!el.matches('p,li,div,span,article,section,h1,h2,h3,h4,h5,h6,td,th,img,a,figcaption,pre,code')) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 38 || r.height < 16 || r.width > Math.min(640, w*.85) || r.height > Math.min(240,h*.38)) continue;
        if (r.left < 0 || r.right > w || r.top < 0 || r.bottom > h || el.childElementCount > 16) continue;
        if (el.isContentEditable || el.closest(blocked) || el.querySelector(blocked)) continue;
        if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        if (targets.some(({ rect: b }) => b.left < r.right && r.left < b.right && b.top < r.bottom && r.top < b.bottom)) continue;
        const radius = parseFloat(window.getComputedStyle?.(el).borderTopLeftRadius) || 0;
        targets.push({ el, rect: r, radius: Math.min(radius, r.width/2, r.height/2) });
        if (targets.length === 6) return targets;
      }
    }
    return targets;
  }

  function charElement({ el, delay, origin, rect }) {
    // Add a shallow heat curl without detaching the element from the flame front.
    const tilt = origin < rect.width/2 ? 1 : -1;
    return el.animate([
      { filter: 'none', transform: 'none' },
      { filter: 'sepia(.62) saturate(1.7) brightness(1.15)', transform: `skewX(${-tilt*.55}deg)`, offset: .16 },
      { filter: 'sepia(.85) brightness(.77) contrast(1.12)', transform: `perspective(850px) rotateX(4deg) skewX(${tilt*.85}deg) scale(.992)`, offset: .54 },
      { filter: 'none', transform: 'none' },
    ], { duration: 1680, delay, easing: 'ease-in-out', composite: 'accumulate' });
  }

  function createChainRig() {
    let layer = null, context = null, sample = null;
    let audible = true, version = 0;

    // Seven irregular, inharmonic impacts with short noise attacks, one 380 ms mono sample.
    function rattle(ctx) {
      const rate = ctx.sampleRate, buffer = ctx.createBuffer(1, Math.ceil(rate*.38), rate);
      const pcm = buffer.getChannelData(0);
      for (const offset of [0, .027, .073, .089, .153, .206, .271]) {
        const f = 2*Math.PI*(810 + Math.random()*890), start = Math.floor(rate*offset);
        for (let i = 0; i < rate*.106; i++) {
          const t = i/rate, p = t*f;
          const metal = Math.sin(p) + .75*Math.sin(2.46*p) + .48*Math.sin(3.67*p);
          pcm[start+i] += .115*(metal*Math.exp(-54*t) + (Math.random()-.5)*4*Math.exp(-240*t));
        }
      }
      return buffer;
    }

    function silence() {
      try { context?.close().catch(() => {}); } catch (_) {}
      context = sample = null;
    }

    // The chain overlay shares the lifetime of a user-triggered breath.
    function strike() {
      layer = pets.createChains();
      layer.classList.add('is-clashing');
      layer.addEventListener('animationend', e => {
        if (e.animationName === 'sparkFlash') layer?.classList.remove('is-clashing');
      });
      shadow.appendChild(layer);
      playSound();
    }

    async function playSound() {
      if (!audible || !window.AudioContext || !document.hasFocus?.()) return;
      let ctx;
      try {
        ctx = context ??= new window.AudioContext();
        if (ctx.state === 'suspended') await ctx.resume();
        if (ctx !== context || ctx.state !== 'running') return;
        sample ??= rattle(ctx);
        const grant = await chrome.runtime.sendMessage({ cmd: 'hud_chain_sound' });
        if (!grant?.ok || !(grant.expires - Date.now() >= 400) || ctx !== context || !audible ||
            !canAnimateDragon() || document.visibilityState !== 'visible' || !document.hasFocus()) return;
        const source = ctx.createBufferSource(), gain = ctx.createGain();
        source.buffer = sample;
        gain.gain.value = .38;
        source.connect(gain);
        gain.connect(ctx.destination);
        source.start();
      } catch (_) {
        if (ctx === context) silence(); // A late rejection must not close a newer strike.
      }
    }

    function stop() {
      layer?.remove();
      layer = null;
      silence();
    }

    function setSound(enabled, expected = version) {
      if (expected !== version) return;
      version++;
      audible = enabled !== false;
      if (!audible) silence();
    }
    return { strike, silence, stop, setSound, get version() { return version; } };
  }

  function createBreath() {
    const scorches = [];
    let timer = null, layer = null;
    const allowed = () => canAnimateDragon() && document.visibilityState === 'visible' &&
      hostEl?.isConnected && pillEl.classList.contains('is-visible');

    function stop() {
      clearTimeout(timer);
      timer = null;
      if (!layer) return;
      flight?.burn(null);
      for (const animation of scorches.splice(0)) animation.cancel();
      chains.stop();
      window.removeEventListener('scroll', stop, true);
      window.removeEventListener('resize', stop);
      layer.remove();
      layer = null;
      petBtn.classList.remove('is-firing');
    }

    function breathe() {
      if (!allowed() || layer) return;
      try {
        const targets = scorchTargets();
        layer = pets.createFire(petBtn.getBoundingClientRect(), targets, petBtn.classList.contains('is-mirrored'));
        if (flight?.flying) flight.burn(layer, targets);
        for (const hit of targets) {
          try { scorches.push(charElement(hit)); } catch (_) {} // The overlay also works without WAAPI.
        }
        chains.strike();
        shadow.appendChild(layer);
        petBtn.classList.add('is-firing');
        window.addEventListener('scroll', stop, { capture: true, passive: true });
        window.addEventListener('resize', stop);
        timer = setTimeout(stop, 2650);
      } catch (_) { stop(); } // Decorations must never block pause or a receipt.
    }
    return { breathe, stop, release: () => layer?.classList.add('is-released') };
  }

  function resetFeedback() {
    clearTimeout(feedbackTimer);
    feedbackTimer = null;
    petBtn?.classList.remove('is-petted', 'is-flipping');
    if (petBtn?.classList.contains('is-unfurled')) {
      petBtn.classList.remove('is-unfurled', 'is-mirrored');
      petBtn.replaceChildren(faceEl);
    }
  }

  // Keep the requested anchor per-document. A CDP preview may borrow a different lane.
  function positionHud() {
    let press=null, frame=0, suppress=false, borrowed=false;
    const limit=(v,end)=>Math.max(8,Math.min(end,v));
    function dimensions() {
      const r=pillEl.getBoundingClientRect();
      const vp=window.visualViewport;
      return { x:r.left, y:r.top, width:r.right-r.left, height:r.bottom-r.top,
        left:vp?.offsetLeft||0, top:vp?.offsetTop||0,
        maxX:(vp?.width||window.innerWidth)-(r.right-r.left)-8,
        maxY:(vp?.height||window.innerHeight)-(r.bottom-r.top)-8 };
    }
    function place(x,y,d,remember=true) {
      x=limit(x-d.left,d.maxX); y=limit(y-d.top,d.maxY);
      if(remember) {
        borrowed=false;
        point={ x:(x-8)/Math.max(1,d.maxX-8), y:(y-8)/Math.max(1,d.maxY-8) };
      }
      pillEl.classList.add('is-placed');
      pillEl.style.translate=`${Math.round(x+d.left)}px ${Math.round(y+d.top)}px`;
    }
    function restore() {
      if(!point || press) return;
      const d=dimensions();
      place(d.left+8+point.x*(d.maxX-8), d.top+8+point.y*(d.maxY-8), d, false);
      borrowed=false;
    }
    function flush() {
      frame=0;
      if(!press?.moved) return;
      const d=press.d;
      place(d.x+press.dx,d.y+press.dy,d);
    }
    function down(e) {
      if(!e.isTrusted || press || !e.isPrimary || e.button!==0) return;
      suppress=false;
      try { petBtn.setPointerCapture(e.pointerId); } catch (_) { return; }
      e.preventDefault(); e.stopPropagation();
      press={ id:e.pointerId, x:e.clientX, y:e.clientY, d:dimensions() };
      clearHideTimer();
    }
    function move(e) {
      if(!e.isTrusted || !press || press.id!==e.pointerId) return;
      press.dx=e.clientX-press.x; press.dy=e.clientY-press.y;
      if(!press.moved) {
        if(press.dx**2+press.dy**2<25) return;
        press.moved=suppress=true;
        pillEl.classList.add('is-dragging');
        resetFeedback(); fire.stop(); flight?.dock(); chains.silence();
      }
      e.stopPropagation();
      if(e.type==='pointermove' && !frame) frame=window.requestAnimationFrame(flush);
    }
    function finish(e) {
      if(!press || (e && (!e.isTrusted || press.id!==e.pointerId))) return;
      if(e?.type==='pointerup') move(e);
      if(frame) window.cancelAnimationFrame(frame);
      flush();
      const {id}=press; press=null;
      if(e?.type!=='pointerup') suppress=true;
      try { petBtn.releasePointerCapture(id); } catch (_) {}
      pillEl.classList.remove('is-dragging');
      scheduleFadeOut();
    }
    function key(e) {
      if(!e.isTrusted || press || e.altKey || e.ctrlKey || e.metaKey) return;
      const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
      if(!dir) return;
      e.preventDefault(); e.stopPropagation();
      const d=dimensions(), step=e.shiftKey?32:10;
      place(d.x+dir[0]*step,d.y+dir[1]*step,d);
      fire.release(); flight?.dock();
    }
    function swap(e) {
      e.preventDefault();
      if(!e.isTrusted || press || (suppress && e.pointerType==='touch')) return;
      const d=dimensions();
      const bottom=point ? d.y+d.height/2 < window.innerHeight/2 : !pillEl.classList.contains('is-bottom');
      pillEl.classList.toggle('is-bottom', bottom);
      if(point) place(d.x,d.top+(bottom?d.maxY:8),d);
      fire.release(); flight?.dock();
    }
    function avoid(bottom) {
      if(press) return;
      pillEl.classList.toggle('is-bottom',bottom);
      if(point) {
        const d=dimensions(); borrowed=true;
        place(d.x,d.top+(bottom?d.maxY:8),d,false);
      }
      if(flight?.flying) flight.retarget();
      else fire.release();
    }
    function resize() {
      finish(); restore(); flight?.dock();
    }
    const blur=()=>{ finish(); chains.silence(); };
    petBtn.addEventListener('pointerdown',down);
    petBtn.addEventListener('pointermove',move);
    for(const type of ['pointerup','pointercancel','lostpointercapture']) petBtn.addEventListener(type,e=>finish(e));
    petBtn.addEventListener('keydown',key);
    window.addEventListener('blur',blur);
    window.addEventListener('resize',resize);
    window.visualViewport?.addEventListener('resize',resize);
    window.visualViewport?.addEventListener('scroll',resize);
    const observer=window.ResizeObserver && new window.ResizeObserver(()=>{
      if(!press && !borrowed && point) restore();
    });
    observer?.observe(pillEl);
    return { swap, avoid, restore, cancel:finish,
      blocked:e=>Boolean(press || (suppress && (e.detail>0 || e.pointerType))),
      get held(){ return !!press; }, get dragging(){ return !!press?.moved; },
      release(){ if(borrowed){ restore(); flight?.retarget(); } },
      dispose(){
        finish(); observer?.disconnect();
        window.removeEventListener('blur',blur); window.removeEventListener('resize',resize);
        window.visualViewport?.removeEventListener('resize',resize); window.visualViewport?.removeEventListener('scroll',resize);
      }
    };
  }

  function stopFlight() {
    flight?.destroy();
    flight = null;
  }

  function transformDragon() {
    if (flight) return flight.launch();
    const adult = pets.createLongDragon();
    if (window.Path2D) {
      try { flight = globalThis.__cdpBridgeFlight?.mount(shadow, petBtn, adult, syncPets); }
      catch (_) { stopFlight(); }
    }
    if (flight) return flight.launch();

    // Without canvas, show the full SVG for the same feedback window, without resizing the controls.
    const { left, right } = petBtn.getBoundingClientRect();
    const mirrored = right < 216 && window.innerWidth - left > right;
    adult.style.width = `${Math.min(216, mirrored ? window.innerWidth - left : right)}px`;
    petBtn.classList.toggle('is-mirrored', mirrored);
    petBtn.classList.add('is-unfurled');
    petBtn.replaceChildren(adult);
  }

  function syncPets() {
    const hidden = document.visibilityState !== 'visible';
    // The receipt can fade before a user-launched flight docks.
    const dormant = hidden || reducedMotion?.matches || isPaused || pausePending || hudDisabled
      || (!flight?.flying && !pillEl?.classList.contains('is-visible'));
    for (const el of [pillEl, frameEl, spotlightEl]) el?.classList.toggle('is-dormant', hidden || isPaused || pausePending);
    if (dormant) { resetFeedback(); positioning?.cancel(); stopFlight(); }
    if (positioning?.dragging) return;
    if (dormant || petId !== 'dragon') fire.stop();
  }

  function updatePet() {
    if (!petBtn) return;
    const sheep = petId === 'sheep';
    petBtn.setAttribute('aria-label', sheep ? '摸摸瑞羊' : '小金牛');
    const guide = '按住拖动或用方向键移动，右键换边。';
    petBtn.setAttribute('title', (sheep ? '' : '点击化龙 · ') + '按住拖动 · 方向键微移 · 右键换边');
    petBtn.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown ArrowLeft ArrowRight');
    petBtn.setAttribute('aria-description', guide + (sheep ? '点击或按 Enter 唤三阳开泰，再点踏云腾跃；不会暂停或恢复 AI。' :
      '点击或按 Enter 变身赤瞳露齿的四爪金龙，触发喷火、锁链和穿屏特效，飞完变回小金牛。不会暂停或恢复 AI。'));
    faceEl = pets.createFace(petId);
    petBtn.replaceChildren(faceEl);
  }

  function setPet(id) {
    const next = pets.normalize(id);
    if (next === petId) return;
    positioning?.cancel();
    resetFeedback();
    stopFlight();
    petId = next;
    updatePet();
    positioning?.restore();
    syncPets();
  }

  function createPet() {
    petBtn = createHudButton('hud-pet', e => {
      if (positioning?.blocked(e)) return;
      if (document.visibilityState !== 'visible' || !pillEl.classList.contains('is-visible')) return;
      if (petBtn.classList.contains('is-flipping') || (petId === 'dragon' && !canAnimateDragon())) return;
      if ((feedbackTimer !== null || flight?.flying) && !isPaused && !pausePending && !reducedMotion?.matches) {
        petBtn.classList.add('is-flipping');
        fire.release();
        flight?.launch(true);
      } else if (petId === 'dragon') {
        transformDragon();
        fire.breathe();
      }
      clearTimeout(feedbackTimer);
      petBtn.classList.add('is-petted');
      feedbackTimer = setTimeout(resetFeedback, petId === 'dragon' ? 1600 : 700);
    });
    updatePet();
  }

  function ensureHud() {
    if (hostEl && hostEl.isConnected) return true;
    const mount = document.documentElement || document.body;
    if (!mount) return false;
    // A page can remove the host mid-flight. Dispose while the old controls are still bound.
    if (hostEl) {
      positioning?.dispose();
      stopPetEffects();
    }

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

    const stageEl = document.createElement('div');
    stageEl.className = 'hud-stage';
    createPet();

    labelEl = document.createElement('span');
    labelEl.className = 'hud-label';
    labelEl.setAttribute('role', 'status');
    labelEl.setAttribute('aria-live', 'polite');
    labelEl.setAttribute('aria-atomic', 'true');

    toggleBtn = createHudButton('hud-btn', () => {
      if (!pausePending) syncPause(!isPaused);
    });
    toggleBtn.setAttribute('aria-description', '暂停只阻止后续操作，不撤销已开始的操作。右键可将提示移到另一侧。');
    positioning = positionHud();
    for (const btn of [petBtn, toggleBtn]) btn.addEventListener('contextmenu', positioning.swap);

    stageEl.appendChild(petBtn);
    stageEl.appendChild(toggleBtn);
    const bubbleEl = document.createElement('div');
    bubbleEl.className = 'hud-bubble';
    bubbleEl.appendChild(labelEl);
    pillEl.appendChild(stageEl);
    pillEl.appendChild(bubbleEl);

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
      syncPets();
      return;
    }
    if (!ensureHud()) return;
    // A held success label must not mask new work.
    const working = !isPaused && !pausePending && !pauseError && !needsAttention(outcome)
      && (activeOps > 0 || displayTimer !== null);
    const result = pauseError ? 'error' : (isPaused || pausePending || working) ? '' : outcome;
    for (const el of [frameEl, pillEl]) {
      el.classList.toggle('is-visible', true);
      el.classList.toggle('is-paused', isPaused);
      el.classList.toggle('is-working', working);
      if (el.getAttribute('data-outcome') !== result) el.setAttribute('data-outcome', result);
    }
    syncPets();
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
      if (positioning?.held || shadow?.activeElement === toggleBtn || shadow?.activeElement === petBtn) return; // release or blur reschedules
      activity = outcome = '';
      renderHud();
    }, needsAttention(outcome) ? 5000 : FADE_OUT_MS);
  }

  function hideSpotlight() {
    clearTimeout(spotlightTimer);
    spotlightTimer = null;
    awaitingReceipt = false;
    spotlightEl?.classList.remove('is-visible');
    positioning?.release();
  }

  function avoidHud(bounds) {
    if (!bounds || !pillEl?.classList.contains('is-visible')) return;
    const { x, y, width, height } = bounds;
    const rect = pillEl.getBoundingClientRect();
    if (x >= rect.right || x + width <= rect.left || y >= rect.bottom || y + height <= rect.top) return;
    const bottom = y + height / 2 < window.innerHeight / 2;
    positioning.avoid(bottom);
  }

  function showSpotlight(bounds, preview = false) {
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
    awaitingReceipt = preview;
    spotlightTimer = setTimeout(hideSpotlight, preview ? PREVIEW_LIMIT_MS : SPOTLIGHT_MS);
  }

  function finishSpotlight(msg) {
    // Native actions serialize per tab and end with an outcome; concurrent reads do not.
    if (!msg.outcome && activeOps) return;
    if (needsAttention(msg.outcome)) return hideSpotlight();
    if (msg.bounds) showSpotlight(msg.bounds);
    if (awaitingReceipt) hideSpotlight(); // No valid final target.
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

  function restorePending(data, observedVersion) {
    // A live start/end received during the initial query is newer than its snapshot.
    const count = data.activeCount;
    if (observedVersion !== activityVersion || !Number.isSafeInteger(count) || count < 1) return;
    activeOps = count;
    waitOnly = data.waitOnly === true;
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
      if (!writing) restorePending(response.data, observedVersion);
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
    waitOnly = activeOps > 0 && msg.waitOnly === true;
    if (isPaused) return resetActivity();
    clearHideTimer();
    clearTimeout(displayTimer);
    displayTimer = null;
    if (!starting) finishSpotlight(msg);
    if (!starting && needsAttention(msg.outcome)) {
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
    const selected = ++petVersion;
    const soundVersion = chains.version;
    chrome.storage.local.get(['hudDisabled', 'petId', 'chainSound'], stored => {
      chains.setSound(stored?.chainSound, soundVersion);
      if (selected === petVersion) setPet(stored?.petId);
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
      showSpotlight(msg.bounds, activeOps > 0);
      reply?.({ ok: true });
    } else if (!msg.phase && typeof msg.paused === 'boolean') applyPause(msg.paused);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.chainSound) chains.setSound(changes.chainSound.newValue);
    if (changes.petId) {
      petVersion++;
      setPet(changes.petId.newValue);
    }
    if (!changes.hudDisabled) return;
    preferenceVersion++;
    setDisabled(changes.hudDisabled.newValue);
  });
  function stopPetEffects() {
    stopFlight();
    fire.stop();
    resetFeedback();
  }

  window.addEventListener('visibilitychange', event => { if (event.isTrusted) syncPets(); });
  reducedMotion?.addEventListener('change', syncPets);
  window.addEventListener('pagehide', event => {
    if (!event.isTrusted) return;
    positioning?.cancel();
    clearHideTimer();
    stopPetEffects();
    setTabMarker(false);
  });
  window.addEventListener('pageshow', event => {
    if (!event.isTrusted || !event.persisted) return;
    // The frozen document may have missed end / takeover notifications in the back-forward cache.
    activeOps = 0;
    waitOnly = false;
    resetActivity();
    pausePending = false;
    hideSpotlight();
    renderHud();
    loadState();
  });
  if (!document.documentElement) document.addEventListener('DOMContentLoaded', renderHud, { once: true });
  loadState();
})();
