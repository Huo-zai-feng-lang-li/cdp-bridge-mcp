// Keep preparation, native input and the final snapshot in one tab transaction.
function formatSemanticHudLabel(msg) {
  if (msg.method === 'observe') return 'AI 正在读取页面…';
  if (msg.method !== 'act') return 'AI 正在操作页面…';
  const map = {
    click: 'AI 正在点击元素…',
    fill: 'AI 正在填写内容…',
    hover: 'AI 正在悬停查看…',
    press: 'AI 正在按键操作…',
    scroll: 'AI 正在滚动页面…',
  };
  return map[msg.action] || 'AI 正在操作页面…';
}

function semanticWaitMs(msg) {
  const value = Number(msg.wait_ms ?? 80);
  return Math.max(msg.action === 'fill' ? 45 : 0, Math.min(5000, Number.isFinite(value) ? value : 80));
}

function actionError(code, error) {
  return { status: 'error', code, error, requires_observe: true, target_after: null };
}

function unverified() {
  return actionError('unverified', 'Action outcome is unverified. Observe the page before continuing; do not replay this action.');
}

function semanticOutcome(data) {
  if (data?.code === 'unverified') return { outcome: 'unverified', label: '结果未确认，请检查页面' };
  if (data?.status !== 'success') return { outcome: 'error', label: '操作未完成' };
  const labels = { click: '已发送点击', press: '已发送按键', hover: '已移动指针', fill: '已核对填写结果', scroll: '已发送滚动' };
  return { outcome: 'success', label: labels[data.action] };
}

function hasSummary(data) {
  return typeof data?.url === 'string' && typeof data.title === 'string' && Array.isArray(data.lines);
}

function semanticDiff(before, after) {
  const beforeLines = new Set(before.lines);
  const afterLines = new Set(after.lines);
  return {
    url_changed: before.url !== after.url,
    title_changed: before.title !== after.title,
    added_text: after.lines.filter(line => !beforeLines.has(line)).slice(0, 10),
    removed_text: before.lines.filter(line => !afterLines.has(line)).slice(0, 10)
  };
}

async function pageOperation(ctx, method, down) {
  const request = { ...ctx.request, method };
  if (method === 'revalidate' && request.action === 'press') {
    request.nativeKey = { key: down.key, modifiers: down.modifiers };
  }
  const target = { tabId: ctx.tabId };
  // Do not revalidate against a replacement document. Finalize must see the new page after navigation.
  if (method === 'revalidate' && ctx.documentId) target.documentIds = [ctx.documentId];
  const results = await beforeDeadline(ctx.deadline, method === 'observe' ? 9000 : 2000, () =>
    chrome.scripting.executeScript({
      target, world: 'ISOLATED', func: semanticPageOperation, args: [request]
    }));
  const frame = results?.[0];
  if (method === 'act') ctx.documentId = frame?.documentId;
  return frame?.result;
}

async function missingFinalReceipt(ctx, data, before, allowNavigation) {
  data.requires_observe = true;
  data.target_after = null;
  try {
    const tab = await beforeDeadline(ctx.deadline, 500, () => chrome.tabs.get(ctx.tabId));
    if (tab?.url) {
      data.url_after = tab.url;
      data.diff = { url_changed: before.url !== tab.url };
      // A committed destination is independent evidence, unlike a pending URL or a timeout.
      const committed = tab.status === 'complete' && (!tab.pendingUrl || tab.pendingUrl === tab.url);
      if (allowNavigation && data.action !== 'fill' && data.diff.url_changed && committed) {
        return { ...data, status: 'success' };
      }
    }
  } catch (_) {}
  return { ...data, ...unverified() };
}

async function finalReceipt(ctx, prepared) {
  const before = prepared._before_summary;
  const data = { action: ctx.request.action, target_before: prepared.target_before };
  if (Date.now() + ctx.waitMs >= ctx.deadline) return { ...data, ...unverified() };
  await new Promise(resolve => setTimeout(resolve, ctx.waitMs));
  let after;
  try {
    after = await pageOperation(ctx, 'finalize');
  } catch (error) {
    return missingFinalReceipt(ctx, data, before, !(error instanceof DeadlineError));
  }
  if (!after) return missingFinalReceipt(ctx, data, before, true);
  if (after.status === 'error' && !hasSummary(after)) {
    return { ...data, ...pageFailure(after), requires_observe: true, target_after: null };
  }
  if (!hasSummary(after) || !('target_after' in after) || typeof after.requires_observe !== 'boolean') {
    return missingFinalReceipt(ctx, data, before, false);
  }
  data.diff = semanticDiff(before, after);
  data.url_after = after.url;
  data.target_after = data.diff.url_changed ? null : after.target_after ?? null;
  data.requires_observe = data.diff.url_changed || !data.target_after || after.requires_observe;
  if (after.status === 'error') return { ...data, status: 'error', code: after.code, error: after.error };
  if (after.status !== 'success' || (data.action === 'fill' && !data.target_after)) return { ...data, ...unverified() };
  return { ...data, status: 'success' };
}

function pageFailure(data) {
  if (!data) return actionError('no_page_response', 'No response from page. Observe the page again.');
  const { code, error, requires_observe } = data;
  return { status: 'error', code, error, requires_observe };
}

function inputFailure(stage, error) {
  // Browser errors can include page URLs or text. Expose only fixed diagnostic categories.
  const message = String(error?.message || '');
  let reason = 'rejected';
  if (error instanceof DeadlineError) reason = 'timeout';
  else if (/detached|not attached|target closed/i.test(message)) reason = 'detached';
  else if (/document|frame|tab (?:was )?closed/i.test(message)) reason = 'document_unavailable';
  else if (/permission|cannot access|not allowed/i.test(message)) reason = 'not_allowed';
  else if (/invalid parameter|invalid argument/i.test(message)) reason = 'invalid_parameters';
  const data = stage === 'commit' ? unverified() : actionError('input_' + stage + '_' + reason,
    `Native input ${stage} failed (${reason}). Observe the page again.`);
  return { ok: true, data: { ...data, stage, reason } };
}

// A hidden tab can take ~5s to acknowledge mouseMoved. Never focus it or replay a late move.
async function checkPointerTab(ctx, hidden = false) {
  const { tabId, deadline } = ctx;
  try {
    const tab = await beforeDeadline(deadline, 500, () => chrome.tabs.get(tabId));
    if (pausedTabs.has(tabId)) return pausedErrorResponse(tabId);
    if (typeof tab?.active !== 'boolean') throw new Error('Missing tab state');
    if (Date.now() >= deadline) throw new DeadlineError('Pointer input deadline expired');
    if (hidden || !tab.active) {
      ctx.moveLimit = 8000;
      ctx.deadline = ctx.backgroundDeadline;
    }
    return null;
  } catch (error) {
    return inputFailure('visibility', error);
  }
}

async function deliverInput(ctx, prepared, plan) {
  const { tabId, request } = ctx;
  const bounds = prepared.target_before?.bounds;
  if (bounds) await withTimeout(notifyTabHud(tabId, { phase: 'spotlight', bounds }), 100);
  if (pausedTabs.has(tabId)) return pausedErrorResponse(tabId);
  if (request.action === 'click') {
    const denied = await checkPointerTab(ctx);
    if (denied) return denied;
    try { await sendNative(tabId, plan.method, plan.move, ctx.deadline, ctx.moveLimit); }
    catch (error) { return inputFailure('move', error); }
  }
  // Moving the pointer can synchronously open a menu over the candidate.
  let check;
  try { check = await pageOperation(ctx, 'revalidate', plan.down); }
  catch (error) { return inputFailure('revalidate', error); }
  if (check?.status !== 'success') return { ok: true, data: pageFailure(check) };
  const point = check._native;
  const same = plan.move ? point?.x === plan.move.x && point?.y === plan.move.y : point?.key === prepared._native.key;
  if (!same) return { ok: true, data: actionError('blocked', 'Target changed before dispatch. Observe the page again.') };
  if (pausedTabs.has(tabId)) return pausedErrorResponse(tabId);
  if (plan.move) {
    const denied = await checkPointerTab(ctx, check._hidden);
    if (denied) return denied;
  }
  try {
    await commitNative(tabId, plan, ctx.deadline, ctx.moveLimit);
  } catch (error) {
    return inputFailure('commit', error);
  }
  return null;
}

async function dispatchInput(ctx, prepared, plan) {
  const { tabId } = ctx;
  if (pausedTabs.has(tabId)) return pausedErrorResponse(tabId);
  if (plan.move) {
    const denied = await checkPointerTab(ctx, prepared._hidden);
    if (denied) return denied;
  }
  const budget = Math.min(2000, ctx.deadline - Date.now());
  if (budget <= 0) return { ok: false, error: 'Native input deadline expired' };
  const attach = await withTimeout(chrome.debugger.attach({ tabId }, '1.3'), budget);
  if ('error' in attach) return { ok: false, error: 'Unable to attach debugger for native input' };
  try {
    if (attach.timedOut) return { ok: false, error: 'Native input attach timed out' };
    return await deliverInput(ctx, prepared, plan);
  } catch (error) {
    return inputFailure('preview', error);
  } finally {
    await withTimeout(safeDetach(tabId), 1000);
  }
}

async function runAction(ctx) {
  const { action, value } = ctx.request;
  const native = ['click', 'hover', 'press'].includes(action);
  if (action === 'press' && !parseNativeKey(value === undefined || value === '' ? 'Enter' : value)) {
    return { ok: true, data: actionError('unsupported_key', 'Unsupported key or modifier combination.') };
  }
  let prepared;
  try { prepared = await pageOperation(ctx, 'act'); }
  catch (error) { return native ? inputFailure('prepare', error) : { ok: true, data: unverified() }; }
  if (!prepared && !native) return { ok: true, data: unverified() };
  if (prepared?.status !== 'success') return { ok: true, data: pageFailure(prepared) };
  if (!hasSummary(prepared._before_summary)) return { ok: true, data: unverified() };
  if (native) {
    const plan = nativeInputPlan(action, prepared._native, value);
    if (!plan) return { ok: true, data: actionError('blocked', 'No valid native input target.') };
    const failure = await dispatchInput(ctx, prepared, plan);
    if (failure) return failure;
  }
  return { ok: true, data: await finalReceipt(ctx, prepared) };
}

async function addConsoleErrors(ctx, data) {
  try {
    const result = await beforeDeadline(ctx.deadline, 500, () => chrome.scripting.executeScript({
      target: { tabId: ctx.tabId }, world: 'MAIN',
      func: () => { try { return (window.__cdp_bridge_console_logs || []).slice(-10); } catch (_) { return []; } }
    }));
    const logs = result?.[0]?.result;
    if (!Array.isArray(logs)) return;
    const recent = logs.filter(item => Date.now() - (item?.timestamp || 0) < 5000)
      .map(item => item?.message || item?.reason).filter(Boolean).slice(-5);
    if (recent.length) data.console_errors = recent;
  } catch (_) {}
}

async function runSemantic(ctx) {
  const { tabId, request, deadline } = ctx;
  const act = request.method === 'act';
  if (act && pausedTabs.has(tabId)) return pausedErrorResponse(tabId);
  if (Date.now() + ctx.waitMs >= deadline) return { ok: false, error: 'Semantic request expired in queue' };
  notifyTabHud(tabId, { phase: 'start', label: formatSemanticHudLabel(request) });
  let data;
  try {
    const res = act ? await runAction(ctx) : { ok: true, data: await pageOperation(ctx, 'observe') };
    if (!res.ok) return res;
    data = res.data;
    if (!data) return { ok: false, error: 'No response from page' };
    data.tab_id = String(tabId);
    if (act) await addConsoleErrors(ctx, data);
    return res;
  } catch (_) {
    return { ok: false, error: 'Unable to complete semantic operation. Observe again before continuing.' };
  } finally {
    const end = act ? semanticOutcome(data) : {};
    if (data?.target_after?.bounds) end.bounds = data.target_after.bounds;
    notifyTabHud(tabId, { phase: 'end', ...end });
  }
}

async function handleSemantic(msg, sender, batchDeadline) {
  const tabId = Number(msg.tabId === undefined ? sender?.tab?.id : msg.tabId);
  if (!Number.isInteger(tabId) || tabId <= 0) return { ok: false, error: 'No valid tabId provided' };
  const { method, limit, action, page_revision, ref, value } = msg;
  if (method !== 'observe' && method !== 'act') return { ok: false, error: 'Unknown semantic operation' };
  if (method === 'act' && pausedTabs.has(tabId)) return pausedErrorResponse(tabId);
  const request = method === 'observe' ? { method, limit } : { method, limit, action, page_revision, ref, value, native: true };
  const waitMs = method === 'act' ? semanticWaitMs(msg) : 0;
  const start = Date.now();
  const deadline = Math.min(batchDeadline ?? Infinity, start + waitMs + (method === 'act' ? 8000 : 9500));
  const backgroundDeadline = Math.min(batchDeadline ?? Infinity, start + waitMs + 15000);
  const run = () => runSemantic({ tabId, request, deadline, backgroundDeadline, waitMs });
  // A batch already owns all its write locks in ascending tab order.
  return batchDeadline !== undefined || method === 'observe' ? run() : withDebuggerLock(tabId, run);
}
