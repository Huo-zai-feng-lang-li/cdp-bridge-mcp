// This function is serialized by chrome.scripting.executeScript into the isolated world.
// Keep its helpers inside the function so they are available after serialization.
async function semanticPageOperation(request) {
  try {
    const normalize = s => (s || '').replace(/\s+/g, ' ').trim();
    const stateKey = '__cdpBridgeSemanticStateV1';
  const lifetimeMs = 60000;
  if (!globalThis.__cdp_bridge_console_logs) {
    globalThis.__cdp_bridge_console_logs = [];
    globalThis.addEventListener('error', e => {
      globalThis.__cdp_bridge_console_logs.push({
        type: 'error',
        message: e.message || String(e),
        filename: e.filename,
        lineno: e.lineno,
        timestamp: Date.now()
      });
      if (globalThis.__cdp_bridge_console_logs.length > 50) globalThis.__cdp_bridge_console_logs.shift();
    });
    globalThis.addEventListener('unhandledrejection', e => {
      globalThis.__cdp_bridge_console_logs.push({
        type: 'unhandledrejection',
        reason: String(e.reason?.stack || e.reason || e),
        timestamp: Date.now()
      });
      if (globalThis.__cdp_bridge_console_logs.length > 50) globalThis.__cdp_bridge_console_logs.shift();
    });
  }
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

  const nameOf = el => {
    const root = el.getRootNode();
    const labelledBy = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    const labelled = labelledBy.map(id => root.getElementById?.(id)?.textContent || '').join(' ');
    if (normalize(labelled)) return normalize(labelled);
    if (normalize(el.getAttribute('aria-label'))) return normalize(el.getAttribute('aria-label'));
    if (el.labels?.length) return normalize([...el.labels].map(label => label.textContent).join(' '));
    if (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type) && el.value) {
      return normalize(el.value);
    }
    const text = normalize(el.innerText || el.textContent || el.getAttribute('placeholder') ||
      el.getAttribute('title') || el.getAttribute('name') || '');
    if (text) return text;
    const inferred = inferIconName(el);
    if (inferred) return inferred;
    return '';
  };
  const visible = el => {
    if (!el.isConnected || el.closest('[hidden], [aria-hidden="true"]')) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const describe = (el, ref) => {
    const rect = el.getBoundingClientRect();
    const description = {
      ref,
      role: roleOf(el),
      name: nameOf(el),
      tag: el.tagName.toLowerCase(),
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      in_viewport: rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth,
      bounds: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) }
    };
    if (el.tagName === 'INPUT') {
      description.type = el.type || 'text';
      if (['checkbox', 'radio'].includes(el.type)) description.checked = el.checked;
      else if (el.type === 'password') description.has_value = Boolean(el.value);
      else description.value = String(el.value || '').slice(0, 160);
    } else if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      description.value = String(el.value || '').slice(0, 160);
    }
    return description;
  };
  const signatureOf = el => [
    roleOf(el), nameOf(el), el.tagName, el.getAttribute('type') || '',
    el.getAttribute('href') || '', el.closest('form')?.getAttribute('action') || ''
  ].join('|');
  const isInputLike = el => {
    const tag = el.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
  };

  const candidates = () => {
    const selector = 'button, a[href], input:not([type="hidden"]), textarea, select, summary, [role="button"], [role="link"], [role="textbox"], [role="menuitem"], [role="tab"], [contenteditable="true"], [tabindex]:not([tabindex="-1"]), [onclick], .el-button, [class*="-btn"], [class*="btn-"], .button, .btn';
    const found = [];
    const seen = new Set();
    const visit = root => {
      for (const el of root.querySelectorAll(selector)) {
        if (!seen.has(el) && visible(el)) {
          // 如果子元素并非输入框，且祖先已经是可点击容器，则跳过子元素
          if (!isInputLike(el)) {
            const parentInteractive = el.parentElement?.closest('button, a[href], summary, [role="button"], [role="link"], [role="tab"], .el-button');
            if (parentInteractive) continue;
          }
          seen.add(el);
          found.push(el);
        }
      }
      for (const el of root.querySelectorAll('div, span, i, svg')) {
        if (seen.has(el) || !visible(el)) continue;
        // 关键过滤：若子元素位于可交互按钮/链接/Tab内部，绝不独立作为候选控件
        if (el.closest('button, a, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], .el-button, [class*="-btn"], [class*="btn-"]')) {
          continue;
        }
        if (el.children.length === 0 || (el.tagName === 'SPAN' && el.textContent.trim().length < 30)) {
          try {
            const style = getComputedStyle(el);
            if (style.cursor === 'pointer') {
              seen.add(el);
              found.push(el);
            }
          } catch (_) {}
        }
      }
      for (const el of root.querySelectorAll('*')) if (el.shadowRoot) visit(el.shadowRoot);
    };
    visit(document);

    // 最终过滤：消除父子双重包含（若父子都在 found 中且父是按钮/链接，去除子）
    return found.filter(el => {
      if (isInputLike(el)) return true;
      const ancestor = el.parentElement?.closest('button, a, summary, [role="button"], [role="link"], [role="tab"]');
      return !(ancestor && found.includes(ancestor));
    });
  };
  const textLines = () => [...new Set((document.body?.innerText || '').slice(0, 20000)
    .split(/\n+/).map(normalize).filter(Boolean))];
  const summary = () => ({ url: location.href, title: document.title, lines: textLines() });
  const diff = (before, after) => {
    const beforeLines = new Set(before.lines);
    const afterLines = new Set(after.lines);
    return {
      url_changed: before.url !== after.url,
      title_changed: before.title !== after.title,
      added_text: after.lines.filter(line => !beforeLines.has(line)).slice(0, 10),
      removed_text: before.lines.filter(line => !afterLines.has(line)).slice(0, 10)
    };
  };

  if (request.method === 'summary') return { status: 'success', ...summary() };

  if (request.method === 'observe') {
    const limit = Math.max(1, Math.min(Number(request.limit) || 80, 150));
    const all = candidates();
    const refs = new Map();
    const controls = all.slice(0, limit).map((el, index) => {
      const ref = `e${index + 1}`;
      const control = describe(el, ref);
      refs.set(ref, { el, signature: signatureOf(el) });
      return control;
    });
    const randomBytes = crypto.getRandomValues(new Uint8Array(16));
    const pageRevision = [...randomBytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
    globalThis[stateKey] = { pageRevision, url: location.href, expiresAt: Date.now() + lifetimeMs, refs };
    return {
      status: 'success', page_revision: pageRevision, expires_in_ms: lifetimeMs,
      url: location.href, title: document.title, controls, total_controls: all.length,
      truncated: all.length > controls.length
    };
  }

  if (request.method !== 'act') return { status: 'error', error: 'Unknown semantic operation' };
  const state = globalThis[stateKey];
  if (!state || request.page_revision !== state.pageRevision ||
      location.href !== state.url || Date.now() > state.expiresAt) {
    return { status: 'stale', error: 'Observation expired or page changed. Call browser_observe again.' };
  }
  const target = state.refs.get(request.ref);
  if (!target || !visible(target.el) || signatureOf(target.el) !== target.signature) {
    return { status: 'stale', error: 'Target changed or disappeared. Call browser_observe again.' };
  }
  const el = target.el;
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') {
    return { status: 'error', error: 'Target is disabled.' };
  }
  if (!['click', 'fill', 'press', 'scroll', 'hover'].includes(request.action)) {
    return { status: 'error', error: 'action must be click, fill, press, scroll, or hover.' };
  }
  if (request.action === 'fill') {
    const textInput = el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image', 'hidden'].includes(el.type);
    if (!textInput && !(el instanceof HTMLTextAreaElement) && !el.isContentEditable) {
      return { status: 'error', error: 'Target cannot be filled.' };
    }
  }

  const before = summary();
  const targetBefore = describe(el, request.ref);
  try {
    const rect = el.getBoundingClientRect();
    const clientX = Math.round(rect.left + rect.width / 2);
    const clientY = Math.round(rect.top + rect.height / 2);
    const mouseOpts = { bubbles: true, cancelable: true, clientX, clientY, view: window };

    if (request.action === 'click') {
      try { el.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' }); } catch (_) {}
      if (typeof el.focus === 'function') {
        try { el.focus(); } catch (_) {}
      }
      
      // 复合组件穿透：若是 el-range-editor/el-select/el-date-editor 内部的 input，同时触发外层容器 wrapper
      const compWrapper = el.closest('.el-range-editor, .el-date-editor, .el-select__wrapper, .el-select');
      if (compWrapper && compWrapper !== el) {
        compWrapper.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
        compWrapper.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
        compWrapper.dispatchEvent(new MouseEvent('click', mouseOpts));
      }

      el.dispatchEvent(new PointerEvent('pointerdown', mouseOpts));
      el.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
      el.dispatchEvent(new PointerEvent('pointerup', mouseOpts));
      el.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
      el.click();
    } else if (request.action === 'hover') {
      try { el.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' }); } catch (_) {}
      el.dispatchEvent(new PointerEvent('pointerover', mouseOpts));
      el.dispatchEvent(new MouseEvent('mouseover', mouseOpts));
      el.dispatchEvent(new PointerEvent('pointerenter', mouseOpts));
      el.dispatchEvent(new MouseEvent('mouseenter', mouseOpts));
      el.dispatchEvent(new PointerEvent('pointermove', mouseOpts));
      el.dispatchEvent(new MouseEvent('mousemove', mouseOpts));
      // 为 Element Plus 折叠菜单浮层留出 180ms 挂载时间
      await new Promise(r => setTimeout(r, 180));
    } else if (request.action === 'press') {
      const key = String(request.value || 'Enter');
      try { el.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' }); } catch (_) {}
      if (typeof el.focus === 'function') el.focus();
      const keyCodeMap = { 'Enter': 13, 'Escape': 27, 'Tab': 9, 'Backspace': 8, 'ArrowDown': 40, 'ArrowUp': 38, 'Space': 32 };
      const keyCode = keyCodeMap[key] || (key.length === 1 ? key.charCodeAt(0) : 0);
      const keyOpts = { key, code: key, which: keyCode, keyCode, bubbles: true, cancelable: true, view: window };
      el.dispatchEvent(new KeyboardEvent('keydown', keyOpts));
      el.dispatchEvent(new KeyboardEvent('keypress', keyOpts));
      el.dispatchEvent(new KeyboardEvent('keyup', keyOpts));
      if (key === 'Enter') {
        const form = el.closest('form');
        if (form && typeof form.requestSubmit === 'function') {
          try { form.requestSubmit(); } catch (_) {}
        }
      }
      await new Promise(r => setTimeout(r, 100));
    } else if (request.action === 'scroll') {
      const val = String(request.value || 'down').toLowerCase();
      const scrollTarget = (el === document.body || el === document.documentElement) ? window : el;
      if (val === 'top') {
        if (scrollTarget === window) window.scrollTo({ top: 0, behavior: 'instant' });
        else scrollTarget.scrollTop = 0;
      } else if (val === 'bottom') {
        if (scrollTarget === window) window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
        else scrollTarget.scrollTop = scrollTarget.scrollHeight;
      } else {
        const px = parseInt(val, 10) || (val === 'up' ? -300 : 300);
        if (scrollTarget === window) window.scrollBy({ top: px, behavior: 'instant' });
        else scrollTarget.scrollTop += px;
      }
      await new Promise(r => setTimeout(r, 100));
    } else {
      const value = String(request.value ?? '');
      try { el.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' }); } catch (_) {}
      if (typeof el.focus === 'function') el.focus();
      if (el.isContentEditable) {
        el.textContent = value;
        try {
          el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value }));
        } catch (_) {
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        const prototype = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
        if (descriptor && descriptor.set) {
          descriptor.set.call(el, value);
        } else {
          el.value = value;
        }
        try {
          el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value }));
        } catch (_) {
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    // A click can navigate immediately; waiting in the page would lose the result.
    if (request.action === 'fill') await new Promise(resolve => setTimeout(resolve, 80));
    const after = summary();
    const urlChanged = before.url !== after.url;
    // 如果 URL 改变，说明发生了页面跳转，销毁 state；如果只是在当前页填写或点击，保留有效引用支持流水线操作！
    if (urlChanged) {
      delete globalThis[stateKey];
    } else {
      // 保持引用有效，更新该元素的 signature 避免由于输入内容改变被自身拦截
      target.signature = signatureOf(el);
    }
    const recentErrors = (globalThis.__cdp_bridge_console_logs || [])
      .filter(item => Date.now() - item.timestamp < 3000)
      .map(e => e.message || e.reason);
    return {
      status: 'success', action: request.action, target_before: targetBefore,
      target_after: el.isConnected ? describe(el, request.ref) : null,
      diff: diff(before, after), requires_observe: urlChanged, _before_summary: before,
      console_errors: recentErrors.length ? recentErrors : undefined
    };
  } catch (error) {
    return { status: 'error', error: error.message || String(error), requires_observe: true };
  }
  } catch (fatalErr) {
    return { status: 'error', error: `Internal semantic error: ${fatalErr.message || String(fatalErr)}`, stack: fatalErr.stack };
  }
}

