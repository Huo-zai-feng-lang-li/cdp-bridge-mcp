// Keep dialogs nonblocking without granting consent or exposing page text.
(function() {
  // browser_console_messages reads MAIN, not the isolated semantic script's cache.
  if (!window.__cdp_bridge_console_logs) {
    const logs = window.__cdp_bridge_console_logs = [];
    const summary = value => typeof value === 'string' ? value.slice(0, 512).split(/[\r\n]/, 1)[0] : '';
    function record(entry) {
      if (logs.length >= 50) logs.shift();
      logs.push({ ...entry, timestamp: Date.now() });
    }
    window.addEventListener('error', event => {
      record({
        type: 'error',
        message: summary(event.message) || 'Script error',
        filename: summary(event.filename).split(/[?#]/, 1)[0],
        lineno: Number.isInteger(event.lineno) ? event.lineno : 0
      });
    });
    window.addEventListener('unhandledrejection', event => {
      let reason = summary(event.reason);
      // Rejections can be arbitrary objects, including ones with throwing getters.
      if (!reason && event.reason) {
        try { reason = summary(event.reason.message); } catch {}
      }
      record({ type: 'unhandledrejection', reason: reason || 'Unhandled rejection' });
    });
  }

  function ensureStyle() {
    if (document.getElementById('tmwd-dialog-style')) return;
    const style = document.createElement('style');
    style.id = 'tmwd-dialog-style';
    style.textContent = `
      #tmwd-dialog-stack{position:fixed;top:14px;right:14px;z-index:2147483647;display:flex;flex-direction:column;gap:10px;width:min(380px,calc(100vw - 28px));pointer-events:none;}
      .tmwd-dialog-toast{display:grid;grid-template-columns:26px 1fr;gap:10px;align-items:start;padding:12px 13px;border:1px solid rgba(18,24,38,.10);border-radius:12px;background:rgba(255,255,255,.95);color:#182033;box-shadow:0 10px 28px rgba(18,24,38,.14);font:400 13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;letter-spacing:0;opacity:0;transform:translateY(-6px);transition:opacity .18s ease,transform .18s ease;backdrop-filter:saturate(140%) blur(10px);-webkit-backdrop-filter:saturate(140%) blur(10px);}
      .tmwd-dialog-toast.is-visible{opacity:1;transform:translateY(0);}
      .tmwd-dialog-icon{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:#eef8f3;color:#168456;font:700 13px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;}
      .tmwd-dialog-title{color:#182033;font-weight:650;margin:0 0 3px;}
      .tmwd-dialog-message{color:#4c566a;margin:0;max-height:96px;overflow:hidden;word-break:break-word;}
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function ensureStack() {
    let stack = document.getElementById('tmwd-dialog-stack');
    if (stack) return stack;
    stack = document.createElement('div');
    stack.id = 'tmwd-dialog-stack';
    (document.body || document.documentElement).appendChild(stack);
    return stack;
  }

  function toast(label) {
    try {
      ensureStyle();
      const stack = ensureStack();
      const d = document.createElement('div');
      d.className = 'tmwd-dialog-toast';
      d.innerHTML =
        '<div class="tmwd-dialog-icon">!</div>' +
        '<div>' +
          '<div class="tmwd-dialog-title">CDP Bridge</div>' +
          '<p class="tmwd-dialog-message"></p>' +
        '</div>';
      d.querySelector('.tmwd-dialog-message').textContent = label;
      stack.prepend(d);
      requestAnimationFrame(() => d.classList.add('is-visible'));
      setTimeout(() => { d.classList.remove('is-visible'); }, 3200);
      setTimeout(() => { d.remove(); if (!stack.children.length) stack.remove(); }, 3450);
    } catch(e) {}
  }
  window.alert = function() { toast('已跳过提示框 (alert)'); };
  window.confirm = function() { toast('已取消确认框 (confirm)'); return false; };
  window.prompt = function() { toast('已取消输入框 (prompt)'); return null; };
})();
