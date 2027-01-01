// This function is serialized by chrome.scripting.executeScript into the isolated world.
// Keep its helpers inside the function so they are available after serialization.
async function semanticPageOperation(request) {
  const normalize = s => (s || '').replace(/\s+/g, ' ').trim();
  const stateKey = '__cdpBridgeSemanticStateV1';
  const lifetimeMs = 60000;
  const maxStates = 8;
  // Revisions share edit counters, not values. Keep snapshots inside the isolated world.
  const loadStates = () => {
    const store = globalThis[stateKey] ??= new Map();
    if (store.edits) return store;
    store.edits = new WeakMap();
    store.composing = new WeakSet();
    store.version = 0;
    const track = event => {
      const el = event.composedPath()[0];
      store.edits.set(el, ++store.version);
      if (event.type === 'compositionstart') store.composing.add(el);
      if (event.type === 'compositionend') store.composing.delete(el);
    };
    for (const type of ['input', 'change', 'compositionstart', 'compositionend']) {
      globalThis.addEventListener(type, track, true);
    }
    globalThis.addEventListener('blur', event => store.composing.delete(event.composedPath()[0]), true);
    // A hover popup can still race the final hit test. Observe delivery, never cancel or replay it.
    const delivered = event => {
      const click = store.click;
      if (!click || !event.isTrusted || event.button !== 0) return;
      if (Date.now() > click.until) { delete store.click; return; }
      if (!event.composedPath().includes(click.el)) click.pending.hit = 'blocked';
      else if (event.type === 'click') click.pending.hit = 'success';
      if (click.pending.hit) delete store.click;
    };
    for (const type of ['pointerdown', 'click']) globalThis.addEventListener(type, delivered, { capture: true, passive: true });
    // Observe only the first trusted keydown after revalidation, including on non-editors.
    globalThis.addEventListener('keydown', event => {
      const press = store.press;
      if (!press || !event.isTrusted) return;
      delete store.press;
      if (press.matches(event.composedPath()[0], event)) press.pending.received = true;
    }, { capture: true, passive: true });
    return store;
  };
  const purgeStates = store => {
    const now = Date.now();
    if (store.click?.until < now) delete store.click;
    if (store.press?.until < now) delete store.press;
    for (const [key, value] of [...store.entries()]) if (now > value.expiresAt) store.delete(key);
    while (store.size > maxStates) store.delete(store.keys().next().value);
  };
  const roleOf = el => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'textarea' || el.isContentEditable) return 'textbox';
    if (tag === 'select') return 'combobox';
    if (tag === 'input') {
      const type = (el.type || 'text').toLowerCase();
      if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
      if (['checkbox', 'radio'].includes(type)) return type;
      if (type === 'search') return 'searchbox';
      if (type === 'number') return 'spinbutton';
      return 'textbox';
    }
    // 智能识别：如果是 div/span/i 等被赋予点击行为的元素，智能识别为 button
    if (['div', 'span', 'i', 'svg', 'li'].includes(tag)) {
      if (el.hasAttribute('onclick') || el.classList.contains('el-button') ||
          el.className.toString().includes('btn') || getComputedStyle(el).cursor === 'pointer') {
        return 'button';
      }
    }
    return tag;
  };

  const inferIconName = el => {
    const title = el.getAttribute('title') || el.getAttribute('data-title') || el.getAttribute('data-tooltip') || el.getAttribute('aria-label');
    if (title) return normalize(title);

    const svgTitle = el.querySelector('svg title')?.textContent;
    if (svgTitle) return normalize(svgTitle);

    const useEl = el.querySelector('svg use');
    if (useEl) {
      const href = useEl.getAttribute('xlink:href') || useEl.getAttribute('href') || '';
      const iconId = href.split('#').pop() || '';
      if (iconId) {
        if (/fold|collapse|unfold|expand|sidebar/i.test(iconId)) return '折叠/展开侧边栏';
        if (/search/i.test(iconId)) return '搜索';
        if (/close|clear/i.test(iconId)) return '关闭/清除';
        if (/refresh|reload/i.test(iconId)) return '刷新';
        if (/user|avatar|profile/i.test(iconId)) return '用户中心';
        if (/setting|config/i.test(iconId)) return '设置';
        if (/edit/i.test(iconId)) return '编辑';
        if (/delete|remove/i.test(iconId)) return '删除';
        return iconId.replace(/^(icon|el-icon)-?/, '');
      }
    }

    let cur = el;
    let combinedCls = '';
    for (let i = 0; i < 4 && cur && cur !== document.body; i++) {
      const cls = (cur.className?.baseVal || cur.className || '').toString();
      combinedCls += ' ' + cls;
      const dataInsp = cur.getAttribute('data-insp-path') || '';
      if (dataInsp) combinedCls += ' ' + dataInsp;
      cur = cur.parentElement;
    }
    const innerClassStr = Array.from(el.querySelectorAll('[class]')).map(c => c.className?.baseVal || c.className || '').join(' ');
    const allCls = `${combinedCls} ${innerClassStr}`.toLowerCase();
    if (/fold|collapse|unfold|expand|sidebar-toggle|collapse-btn|aside-collapse/i.test(allCls)) return '折叠/展开侧边栏';
    if (/search/i.test(allCls)) return '搜索';
    if (/close|clear/i.test(allCls)) return '关闭/清除';
    if (/refresh|reload/i.test(allCls)) return '刷新';
    if (/user|avatar|profile/i.test(allCls)) return '用户中心';
    if (/setting|config/i.test(allCls)) return '设置';
    if (/edit/i.test(allCls)) return '编辑';
    if (/delete|remove|trash/i.test(allCls)) return '删除';
    if (/download|export/i.test(allCls)) return '导出/下载';
    if (/upload|import/i.test(allCls)) return '上传/导入';
    if (/plus|add/i.test(allCls)) return '新增';
    if (/arrow-left|prev/i.test(allCls)) return '上一页';
    if (/arrow-right|next/i.test(allCls)) return '下一页';
    if (/arrow-down|caret-bottom/i.test(allCls)) return '下拉展开';
    if (/arrow-up|caret-top/i.test(allCls)) return '收起';
    return '';
  };

  const labelText = (node, control) => {
    if (!node || node === control) return '';
    if (!node.contains?.(control)) return node.textContent || '';
    return Array.from(node.childNodes, child => labelText(child, control)).join(' ');
  };
  const nameOf = el => {
    const root = el.getRootNode();
    const labelledBy = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    const labelled = labelledBy.map(id => labelText(root.getElementById?.(id), el)).join(' ');
    if (normalize(labelled)) return normalize(labelled);
    if (normalize(el.getAttribute('aria-label'))) return normalize(el.getAttribute('aria-label'));
    if (el.labels?.length) {
      const text = normalize(Array.from(el.labels, label => labelText(label, el)).join(' '));
      if (text) return text;
    }
    if (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type) && el.value) {
      return normalize(el.value);
    }
    // Editable text and option captions are values, not stable control names.
    const content = isInputLike(el) ? '' : el.innerText || el.textContent;
    const text = normalize(content || el.getAttribute('placeholder') ||
      el.getAttribute('title') || el.getAttribute('name') || '');
    if (text) return text;
    return isInputLike(el) ? '' : inferIconName(el);
  };
  const excluded = '#cdp-bridge-hud-root, #ljq-ind, [hidden], [aria-hidden="true"], [inert]';
  const parentOf = el => el.assignedSlot || el.parentElement || el.getRootNode()?.host;
  const hiddenStyle = (style, ignoreOpacity = false) => style.display === 'none' || style.visibility === 'hidden' ||
    style.visibility === 'collapse' || style.contentVisibility === 'hidden' || (!ignoreOpacity && style.opacity === '0');
  const visible = (el, initialStyle) => {
    if (!el.isConnected) return false;
    for (let node = el; node; node = node.getRootNode().host) {
      if (node.closest(excluded)) return false;
    }
    const style = initialStyle || getComputedStyle(el);
    const transparentSelect = el.tagName === 'SELECT' && style.opacity === '0';
    if (style.pointerEvents === 'none' || hiddenStyle(style, transparentSelect)) return false;
    if (typeof el.checkVisibility === 'function') {
      try {
        if (!el.checkVisibility({ checkOpacity: !transparentSelect, checkVisibilityCSS: true, contentVisibilityAuto: true })) return false;
      } catch (_) {}
    }
    // Skipping the select's own opacity must not skip transparent ancestors.
    if (transparentSelect || typeof el.checkVisibility !== 'function') {
      for (let node = parentOf(el); node; node = parentOf(node)) {
        const ancestor = getComputedStyle(node);
        if (hiddenStyle(ancestor) || (transparentSelect && ancestor.pointerEvents === 'none')) return false;
      }
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return !transparentSelect || coversSelectLabel(el, rect) ? rect : null;
  };
  const inViewport = rect => rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
  // Follow the actual hit through open roots. A host alone cannot prove an inner hit.
  const hitAt = (el, x, y) => {
    let hit = document.elementFromPoint(x, y);
    while (hit?.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    for (let node = hit; node; node = parentOf(node)) {
      if (node === el) return true;
    }
    return false;
  };
  const pointFor = (el, rect = el.getBoundingClientRect()) => {
    const left = Math.max(0, rect.left), top = Math.max(0, rect.top);
    const width = Math.min(innerWidth, rect.right) - left;
    const height = Math.min(innerHeight, rect.bottom) - top;
    if (width <= 0 || height <= 0) return null;
    for (const [fx, fy] of [[.5, .5], [.2, .2], [.8, .2], [.2, .8], [.8, .8]]) {
      const x = left + width * fx, y = top + height * fy;
      if (hitAt(el, x, y)) return { x, y };
    }
    return null;
  };
  const intersect = (a, b) => ({
    left: Math.max(a.left, b.left), top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom)
  });
  // A styled native picker must cover actual label text, not just its padding.
  const coversSelectLabel = (el, rect) => {
    if (el.multiple || el.size > 1 || isDisabled(el) || !el.labels?.length || !pointFor(el, rect)) return false;
    const range = document.createRange?.();
    if (!range?.getClientRects) return false;
    const coversText = (node, bounds) => {
      if (node.nodeType !== 3) return false;
      for (const word of node.textContent.matchAll(/\S+/g)) {
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        for (const fragment of range.getClientRects()) {
          if (pointFor(el, intersect(bounds, fragment))) return true;
        }
      }
      return false;
    };
    return Array.from(el.labels).some(label => {
      const box = label.control === el && visible(label);
      if (!box) return false;
      const bounds = intersect(rect, box);
      return Array.from(label.childNodes).some(node => {
        if (node.nodeType === 3) return coversText(node, bounds);
        // Never count the select's own options as a visible caption.
        if (node.nodeType !== 1 || isInputLike(node) || node.children.length) return false;
        const leaf = visible(node);
        return leaf && Array.from(node.childNodes).some(text => coversText(text, intersect(bounds, leaf)));
      });
    });
  };
  const isDisabled = el => Boolean((typeof el.matches === 'function' && el.matches(':disabled')) ||
    el.disabled || el.getAttribute('aria-disabled') === 'true');
  const isReadonly = el => Boolean(el.readOnly || el.hasAttribute('readonly') || el.getAttribute('aria-readonly') === 'true');
  const masked = el => el.type === 'password' || el.type === 'file';
  const optionLabel = option => normalize(option.label || option.textContent);
  let optionsLeft = 80; // Bound the whole observation, not just each select.
  const describe = (el, ref) => {
    const rect = el.getBoundingClientRect();
    const description = {
      ref,
      role: roleOf(el),
      name: nameOf(el),
      tag: el.tagName.toLowerCase(),
      disabled: isDisabled(el),
      in_viewport: inViewport(rect),
      bounds: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) }
    };
    if (isInputLike(el)) description.readonly = isReadonly(el);
    if (el.tagName === 'INPUT') {
      description.type = el.type || 'text';
      if (['checkbox', 'radio'].includes(el.type)) description.checked = el.checked;
      else if (masked(el)) description.has_value = Boolean(el.value);
      else description.value = String(el.value || '').slice(0, 160);
    } else if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      description.value = String(el.value || '').slice(0, 160);
    }
    if (el.tagName === 'SELECT') {
      description.total_options = el.options.length;
      description.options = [];
      const count = Math.min(el.options.length, 8, optionsLeft);
      for (let i = 0; i < count; i++) {
        const option = el.options[i];
        description.options.push({ label: optionLabel(option).slice(0, 64),
          value: String(option.value ?? '').slice(0, 64), disabled: isOptionDisabled(option) });
      }
      optionsLeft -= count;
    }
    return description;
  };
  // Virtual lists reuse controls. Bind explicit keys, not mutable row text or positions.
  const recordAttrs = ['data-row-key', 'data-row-id', 'data-record-id', 'data-item-id', 'data-id', 'data-key'];
  const recordKeys = el => {
    const chain = [];
    for (let node = el; node && node !== document.body; node = parentOf(node)) {
      const keys = recordAttrs.map(name => node.getAttribute(name));
      if (keys.some(Boolean)) chain.push(keys);
    }
    return chain;
  };
  const signatureOf = (el, control) => JSON.stringify([
    control?.role ?? roleOf(el), control?.name ?? nameOf(el), el.tagName, el.type || el.getAttribute('type') || '',
    el.getAttribute('href') || '', el.closest('form')?.getAttribute('action') || '', recordKeys(el)
  ]);
  const isInputLike = el => {
    const tag = el.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
  };
  const isOptionDisabled = option => Boolean(option.disabled ||
    (option.parentElement?.tagName === 'OPTGROUP' && option.parentElement.disabled));
  const matchSelectOption = (el, fillValue) => {
    const options = Array.from(el.options || []);
    const byValue = options.find(option => String(option.value ?? '') === fillValue);
    if (byValue) return { option: byValue };
    const label = normalize(fillValue);
    const byLabel = options.filter(option => optionLabel(option) === label || normalize(option.textContent) === label);
    if (byLabel.length === 1) return { option: byLabel[0] };
    return {
      error: byLabel.length ? 'Ambiguous option label in select. Use the option value instead.' : 'Option not found in select.'
    };
  };
  const setNativeValue = (el, value) => {
    const prototype = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
    if (descriptor && descriptor.set) descriptor.set.call(el, value);
    else el.value = value;
  };
  const filledValueError = (el, value) => {
    const actual = String(el.value ?? '');
    const type = String(el.type || '').toLowerCase();
    const want = String(value).trim();
    if (type === 'color') {
      if (!/^#[0-9a-f]{6}$/i.test(want) || actual.toLowerCase() !== want.toLowerCase()) return 'Color expects #rrggbb (got ' + (actual || 'empty') + ')';
      return null;
    }
    if (type === 'range') {
      const n = Number(want), got = Number(actual);
      if (!want || !Number.isFinite(n) || !Number.isFinite(got) || Math.abs(n - got) > 1e-6) return 'Range value was rejected or clamped to ' + actual;
    }
    if (want !== '' && actual === '') return 'Browser rejected value (value became empty after fill)';
    if (['text', 'search', 'url', 'tel', 'password'].includes(type) || el instanceof HTMLTextAreaElement) {
      if (actual !== String(value)) return 'Browser changed value unexpectedly.';
    }
    if (typeof el.checkValidity === 'function' && !el.checkValidity()) return 'Value fails native constraint validation';
    return null;
  };
  const applyFillValue = (el, value, isSelect, selectOption) => {
    if (isSelect) {
      const options = Array.from(el.options || []);
      const index = selectOption ? options.indexOf(selectOption) : -1;
      if (index < 0) return 'Option is no longer available.';
      el.selectedIndex = index;
      const optionValue = String(selectOption.value ?? '');
      if (el.value !== optionValue) el.value = optionValue;
      return null;
    }
    if (el.isContentEditable) { el.textContent = value; return null; }
    const previousValue = String(el.value ?? '');
    setNativeValue(el, value);
    const problem = filledValueError(el, value);
    if (problem) { setNativeValue(el, previousValue); return problem; }
    return null;
  };
  const canScrollY = node => {
    if (!node || typeof node.scrollHeight !== 'number') return false;
    const style = typeof getComputedStyle === 'function' ? (getComputedStyle(node) || {}) : (node.style || {});
    const oy = String(style.overflowY || style.overflow || '');
    return /(auto|scroll|overlay)/.test(oy) && node.scrollHeight > (node.clientHeight || 0) + 1;
  };
  const scrollContainerFor = el => {
    if (el === document.body || el === document.documentElement) return window;
    if (canScrollY(el)) return el;
    let cur = parentOf(el);
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (canScrollY(cur)) return cur;
      cur = parentOf(cur);
    }
    return window;
  };

  const candidates = limit => {
    const selector = 'button, a[href], input:not([type="hidden"]), textarea, select, summary, [role="button"], [role="link"], [role="textbox"], [role="menuitem"], [role="option"], [role="tab"], [contenteditable="true"], [tabindex]:not([tabindex="-1"]), [onclick], .el-button, [class*="-btn"], [class*="btn-"], .button, .btn';
    const container = 'button, a[href], summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], .el-button';
    const hits = [], covered = [], offscreen = [];
    let total = 0;
    const collect = (el, style) => {
      if (!isInputLike(el) && el.parentElement?.closest(container)) return;
      const rect = visible(el, style);
      if (!rect) return;
      total++;
      if (hits.length === limit) return;
      const bucket = !inViewport(rect) ? offscreen : pointFor(el, rect) ? hits : covered;
      if (bucket.length < limit) bucket.push(el);
    };
    const visit = root => {
      const explicit = new Set(root.querySelectorAll(selector));
      for (const el of explicit) collect(el);
      // Use the shadow-host walk for cursor hints too; skip plain layout/text leaves.
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot && !el.closest(excluded)) visit(el.shadowRoot);
        if (explicit.has(el) || !['DIV', 'SPAN', 'I', 'svg'].includes(el.tagName)) continue;
        if ((el.tagName === 'DIV' || el.tagName === 'SPAN') && !el.hasAttributes()) continue;
        if (el.children.length && (el.tagName !== 'SPAN' || el.textContent.length >= 30)) continue;
        const style = getComputedStyle(el);
        if (style.cursor === 'pointer') collect(el, style);
      }
    };
    visit(document);
    return { total, controls: hits.concat(covered, offscreen).slice(0, limit) };
  };
  const textLines = () => [...new Set((document.body?.innerText || '').slice(0, 20000)
    .split(/\n+/).map(normalize).filter(Boolean))];
  const pageTitle = () => globalThis.__cdpBridgePageTitle?.() ?? document.title;
  const summary = () => ({ url: location.href, title: pageTitle(), lines: textLines() });
  const prepareFill = el => {
    let fillValue = String(request.value ?? '');
    const isSelect = el.tagName === 'SELECT';
    let selectOption;
    const textInput = el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image', 'hidden'].includes(el.type);
    if (!isSelect && !textInput && !(el instanceof HTMLTextAreaElement) && !el.isContentEditable) {
      return { status: 'error', error: 'Target cannot be filled.' };
    }
    if (isReadonly(el)) {
      return { status: 'error', error: 'Target is read-only.' };
    }
    if (isSelect) {
      if (el.multiple) return { status: 'error', error: 'Multiple select is not supported for fill.' };
      const matched = matchSelectOption(el, fillValue);
      if (matched.error) return { status: 'error', error: matched.error };
      if (isOptionDisabled(matched.option)) return { status: 'error', error: 'Option is disabled.' };
      selectOption = matched.option;
    }
    if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'number') {
      const value = fillValue.trim();
      if (value && (!/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) || !Number.isFinite(Number(value)))) {
        return { status: 'error', error: 'Invalid number value.' };
      }
      fillValue = value;
    }
    const type = el.type?.toLowerCase();
    const lengthLimited = el instanceof HTMLTextAreaElement ||
      (el instanceof HTMLInputElement && ['text', 'search', 'url', 'tel', 'email', 'password'].includes(type));
    const maxLength = Number(el.maxLength);
    if (lengthLimited && Number.isInteger(maxLength) && maxLength >= 0 && fillValue.length > maxLength) {
      return { status: 'error', error: 'Value exceeds maxLength.' };
    }
    return { value: fillValue, selectOption, optionValue: selectOption?.value };
  };
  const scroll = el => {
    const val = String(request.value ?? 'down').toLowerCase().trim();
    const scrollTarget = scrollContainerFor(el);
    const winHeight = (document.documentElement && document.documentElement.scrollHeight) || (document.body && document.body.scrollHeight) || 0;
    if (val === 'top') {
      if (scrollTarget === window) window.scrollTo({ top: 0, behavior: 'instant' });
      else scrollTarget.scrollTop = 0;
    } else if (val === 'bottom') {
      if (scrollTarget === window) window.scrollTo({ top: winHeight, behavior: 'instant' });
      else scrollTarget.scrollTop = scrollTarget.scrollHeight || 0;
    } else {
      const n = Number(val);
      const px = (val !== '' && Number.isFinite(n)) ? n : (val === 'up' ? -300 : 300);
      if (scrollTarget === window) window.scrollBy({ top: px, behavior: 'instant' });
      else scrollTarget.scrollTop = (scrollTarget.scrollTop || 0) + px;
    }
  };
  const { action, ref, page_revision: revision } = request;
  let store, state, target;
  const snapshot = el => {
    if (masked(el)) return Boolean(el.value);
    if (el.tagName === 'SELECT') return `${el.selectedIndex}:${el.value}`;
    if (['checkbox', 'radio'].includes(el.type)) return el.checked;
    if (el.isContentEditable) return el.textContent;
    return isInputLike(el) ? el.value : null;
  };
  const remember = record => {
    record.value = snapshot(record.el);
    record.version = store.edits.get(record.el) || 0;
  };
  const activeElement = () => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  };
  const changed = (el, record) => {
    if (!el || !isInputLike(el)) return false;
    if (store.composing.has(el)) return true;
    const version = store.edits.get(el) || 0;
    if (!record) return version > state.version;
    return version !== record.version || snapshot(el) !== record.value;
  };
  const editing = () => {
    if (changed(target.el, target)) return true;
    const active = activeElement();
    if (active && globalThis.__cdpBridgeIsEditing?.(active)) return true;
    if (!active || active === target.el || !isInputLike(active)) return false;
    return changed(active, state.editors.get(active));
  };
  const observe = () => {
    const limit = Math.max(1, Math.min(Math.floor(Number(request.limit)) || 80, 150));
    const all = candidates(limit);
    const refs = new Map(), editors = new WeakMap();
    const controls = all.controls.map((el, index) => {
      const ref = `e${index + 1}`;
      const control = describe(el, ref);
      const record = { el, signature: signatureOf(el, control) };
      remember(record);
      refs.set(ref, record);
      if (isInputLike(el)) editors.set(el, record);
      return control;
    });
    const randomBytes = crypto.getRandomValues(new Uint8Array(16));
    const pageRevision = [...randomBytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
    store.set(pageRevision, { url: location.href, expiresAt: Date.now() + lifetimeMs, refs, editors, version: store.version });
    purgeStates(store);
    return {
      status: 'success', page_revision: pageRevision, expires_in_ms: lifetimeMs,
      url: location.href, title: pageTitle(), controls, total_controls: all.total,
      truncated: all.total > controls.length
    };
  };
  const fail = (code, error) => ({ status: 'error', code, error, requires_observe: true });
  const blocked = () => fail('blocked', 'Target is covered or outside the viewport. Observe again after it becomes reachable.');
  const current = () => target && visible(target.el) && signatureOf(target.el) === target.signature;
  const guard = (focus = false) => {
    if (!state || location.href !== state.url || Date.now() > state.expiresAt) {
      store?.delete(revision);
      return fail('stale', 'Observation expired or page changed. Call browser_observe again.');
    }
    if (!current()) return fail('stale', 'Target changed or disappeared. Call browser_observe again.');
    if (isDisabled(target.el)) return fail('disabled', 'Target is disabled.');
    if (action !== 'hover' && action !== 'scroll' && editing()) {
      return fail('conflict', 'An editor has changed. Confirm the edit and call browser_observe again.');
    }
    if (focus && activeElement() !== target.el) return fail('blocked', 'Target could not retain focus.');
    return null;
  };
  // Match one native key sequence, never a blanket grace period for the whole editor.
  const modifiersOf = event => (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) |
    (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0);
  const expectKey = (el, { key, modifiers }, pending) => {
    const until = Date.now() + 200;
    const inScope = (node, event) => node === el && Date.now() <= until && !event.isComposing;
    const matches = (node, event) => inScope(node, event) && !event.repeat &&
      event.key === key && modifiersOf(event) === modifiers;
    store.press = { until, matches, pending };
    if (!isInputLike(el)) return;
    let down = false;
    globalThis.__cdpBridgeOwnEdit = (node, event) => {
      if (!event.isTrusted) return false;
      if (!down && event.type === 'keydown' && matches(node, event)) {
        down = true;
        return true;
      }
      delete globalThis.__cdpBridgeOwnEdit;
      if (!inScope(node, event) || !down || event.type !== 'input') return false;
      return Boolean(modifiers & 7) || [...key].length > 1 || event.data === key;
    };
  };
  const revalidate = () => {
    const error = guard(action === 'press');
    if (error) return error;
    const pending = target.pending;
    if (pending?.action !== action || !pending.native) return fail('stale', 'No prepared input.');
    const native = pending.native;
    if (action === 'press') {
      if (!pointFor(target.el)) return blocked();
      if (native.key !== String(request.value || 'Enter')) return fail('stale', 'Prepared key changed.');
      if (request.nativeKey) expectKey(target.el, request.nativeKey, pending);
    } else {
      // Hover styles may nudge the target. Verify the original point, not a new center.
      const { x, y } = native;
      if (x >= innerWidth || y >= innerHeight || !hitAt(target.el, x, y)) return blocked();
      if (action === 'click') store.click = { el: target.el, pending, until: Date.now() + 500 };
    }
    return { status: 'success', _native: native, _hidden: document.hidden };
  };
  const fill = (el, plan) => {
    // Focus handlers can edit the field, remap options, or tighten constraints.
    const fresh = prepareFill(el);
    if (fresh.error) return fresh;
    if (fresh.selectOption !== plan.selectOption || fresh.optionValue !== plan.optionValue) {
      return fail('stale', 'Option changed before fill. Call browser_observe again.');
    }
    const { value, selectOption } = fresh;
    const error = applyFillValue(el, value, Boolean(selectOption), selectOption);
    if (error) return { status: 'error', error };
    const expected = snapshot(el);
    try {
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value }));
    } catch (_) {
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { expected };
  };
  const prepareInput = (control, plan) => {
    const { el } = target;
    globalThis.__cdpBridgeAvoidHud?.(control.bounds);
    const invalid = guard();
    if (invalid) return invalid;
    const point = pointFor(el);
    if (!point) return blocked();
    if (action === 'click' || action === 'hover') return { native: point };
    el.focus({ preventScroll: true });
    if (plan) globalThis.__cdpBridgeSpotlight?.(control.bounds);
    const afterFocus = guard(true);
    if (afterFocus) return afterFocus;
    if (!pointFor(el)) return blocked();
    return plan ? fill(el, plan) : { native: { key: String(request.value || 'Enter') } };
  };
  const act = () => {
    const error = guard();
    if (error) return error;
    const { el } = target;
    const plan = action === 'fill' ? prepareFill(el) : null;
    if (plan?.error) return plan;
    const before = summary();
    if (action !== 'scroll') el.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' });
    const control = describe(el, ref);
    const prepared = { status: 'success', action, target_before: control, _before_summary: before, _hidden: document.hidden };
    let pending = {};
    if (action === 'scroll') {
      globalThis.__cdpBridgeSpotlight?.(control.bounds);
      scroll(el);
    } else {
      pending = prepareInput(control, plan);
      if (pending.error) return pending;
    }
    target.pending = { action, ...pending };
    if (pending.native) prepared._native = pending.native;
    return prepared;
  };
  const confirmed = expected => {
    const { el } = target;
    // No password copy in the revision, even if finalize never arrives.
    if (el.type === 'password') return el.value === String(request.value ?? '');
    return snapshot(el) === expected;
  };
  const finalize = () => {
    // A lost revision is not proof of navigation. Let the dispatcher check the committed URL.
    if (action === 'press' && !state) return null;
    const after = summary();
    const pending = target?.pending;
    if (target) delete target.pending;
    const samePage = state?.url === after.url;
    if (!samePage) store?.delete(revision);
    const valid = samePage && pending?.action === action && current();
    const result = { status: 'success', ...after, target_after: valid ? describe(target.el, ref) : null,
      requires_observe: !valid || Date.now() > state.expiresAt };
    if (action === 'click' && pending?.hit === 'blocked') {
      return { ...result, ...fail('blocked', 'Pointer reached a different target. Inspect the page; do not retry automatically.') };
    }
    if (action === 'click' && valid && !pending.hit) {
      return { ...result, ...fail('unverified', 'Click delivery could not be confirmed. Inspect the page before continuing.') };
    }
    if (action === 'press' && samePage && !pending?.received) {
      state.refs.delete(ref);
      return { ...result, ...fail('unverified', 'Key delivery could not be confirmed. Inspect the page; do not retry automatically.') };
    }
    if (action === 'fill' && (!valid || !confirmed(pending.expected))) {
      state?.refs.delete(ref);
      return { ...result, ...fail('unverified', 'Filled value could not be confirmed. Observe the result before continuing.') };
    }
    if (!valid) state?.refs.delete(ref);
    else if (action === 'fill' || action === 'press' || action === 'click') remember(target);
    return result;
  };

  try {
    if (request.method === 'summary') return { status: 'success', ...summary() };
    store = request.method === 'observe' ? loadStates() : globalThis[stateKey];
    if (request.method === 'observe') return observe();
    state = store?.get(revision);
    target = state?.refs.get(ref);
    if (!['click', 'fill', 'press', 'scroll', 'hover'].includes(action)) {
      return fail('invalid', 'action must be click, fill, press, scroll, or hover.');
    }
    delete globalThis.__cdpBridgeOwnEdit;
    if (store) { delete store.click; delete store.press; }
    if (request.method === 'finalize') return finalize();
    if (!request.native) return fail('invalid', 'Native dispatch is required.');
    if (request.method === 'revalidate') return revalidate();
    if (request.method === 'act') return act();
    return fail('invalid', 'Unknown semantic operation.');
  } catch (_) {
    return fail('unverified', 'Page operation could not be verified. Observe the result before continuing.');
  }
}
