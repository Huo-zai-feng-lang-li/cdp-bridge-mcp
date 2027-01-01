import asyncio, functools, json, os, time, base64, math, re, weakref
from urllib.parse import urljoin, urlsplit
from threading import Event, Lock
from uuid import uuid4
from pathlib import Path
from typing import Any
from contextvars import ContextVar
from zlib import crc32

from mcp.server.fastmcp import FastMCP
from mcp.types import CallToolResult, ImageContent, TextContent

from . import simphtml

mcp = FastMCP("tmwebdriver-bridge")

current_token: ContextVar[str] = ContextVar("current_token", default="")

from .TMWebDriver import TMWebDriver
driver: TMWebDriver | None = None
_driver_lock = Lock()


def configure_driver(websocket_port: int = 18765, multi_user: bool = False, allowed_tokens: list[str] | None = None) -> TMWebDriver:
    global driver
    with _driver_lock:
        if driver is None:
            driver = TMWebDriver(port=websocket_port, multi_user=multi_user, allowed_tokens=allowed_tokens)
        return driver

def get_driver():
    return configure_driver()

def _get_token() -> str | None:
    """Get the current request token from ContextVar."""
    token = current_token.get("")
    return token if token else None


def _error_json(exc: Exception, **details) -> str:
    status = "timeout" if isinstance(exc, TimeoutError) else "error"
    message = str(exc) or type(exc).__name__
    return json.dumps({"status": status, "msg": message, "error": message, **details}, ensure_ascii=False)


def _canonical_json_str(s):
    try:
        data = json.loads(s)
    except (ValueError, TypeError):
        return s, False
    if not isinstance(data, dict) or 'status' not in data:
        return s, False
    changed = False
    if data.get('status') == 'failed':
        data['status'] = 'error'
        data.setdefault('code', 'js_error')
        changed = True
    elif data.get('status') == 'stale':
        data['status'] = 'error'
        data.setdefault('code', 'stale')
        changed = True
    out = json.dumps(data, ensure_ascii=False, default=str) if changed else s
    return out, data.get('status') != 'success'


def _tool_contract(fn):
    """Normalize tool JSON status values, bind per-session key, and set MCP isError=true on non-success."""
    @functools.wraps(fn)
    async def wrapped(*args, **kwargs):
        try:
            req_sess = mcp.get_context().session
        except Exception:
            req_sess = None
        tok = _REQUEST_SESSION_KEY.set(req_sess)
        try:
            res = await fn(*args, **kwargs)
        finally:
            _REQUEST_SESSION_KEY.reset(tok)
        if isinstance(res, CallToolResult):
            return res
        if isinstance(res, str):
            out, is_err = _canonical_json_str(res)
            if is_err:
                return CallToolResult(
                    content=[TextContent(type='text', text=out)],
                    structuredContent={'result': out},
                    isError=True,
                )
            return out
        return res
    return wrapped


_REQUEST_SESSION_KEY: ContextVar[Any] = ContextVar("cdp_bridge_session_key", default=None)
_SESSION_DEFAULTS = weakref.WeakKeyDictionary()
_SESSION_DEFAULTS_LOCK = Lock()


def _session_default_get(d, token):
    sess = _REQUEST_SESSION_KEY.get()
    if sess is not None:
        with _SESSION_DEFAULTS_LOCK:
            try:
                if sess in _SESSION_DEFAULTS:
                    return _SESSION_DEFAULTS[sess]
            except TypeError:
                pass
    return d.get_context(token).default_session_id


def _session_default_set(d, token, session_id):
    sess = _REQUEST_SESSION_KEY.get()
    if sess is not None:
        with _SESSION_DEFAULTS_LOCK:
            try:
                _SESSION_DEFAULTS[sess] = session_id
                return
            except TypeError:
                pass
    d.get_context(token).default_session_id = session_id


def _is_http_url(url):
    try:
        parts = urlsplit(url)
        return parts.scheme.lower() in ("http", "https") and bool(parts.netloc)
    except ValueError:
        return False


def _unsupported_url_error(url, allow_empty=False):
    cleaned = (url or "").strip()
    if not cleaned:
        return None if allow_empty else _error_json(ValueError("A non-empty http(s) URL is required"))
    if _is_http_url(cleaned):
        return None
    scheme = cleaned.split(":", 1)[0].lower() if ":" in cleaned else "missing"
    return _error_json(ValueError(
        f"Unsupported URL scheme ({scheme!r}): bridge tabs only support http(s) URLs"
        + (" or omitting url for a scriptable blank tab." if allow_empty else ".")
    ))


def _same_nav_url(current, expected):
    if not isinstance(current, str) or not isinstance(expected, str):
        return False
    try:
        a, b = urlsplit(current), urlsplit(expected)
    except ValueError:
        return False
    same_base = (a.scheme.lower(), a.hostname, a.port, a.path or "/", a.query) == \
                (b.scheme.lower(), b.hostname, b.port, b.path or "/", b.query)
    return same_base and (not b.fragment or a.fragment == b.fragment)


def _is_js_syntax_error(exc):
    if any(isinstance(arg, dict) and arg.get("name") == "SyntaxError" for arg in getattr(exc, "args", ())):
        return True
    text = str(exc)
    return bool(re.search(r"(?:['\"]name['\"]\s*:\s*['\"]SyntaxError['\"]|^\s*(?:Uncaught\s+)?SyntaxError\b)", text))


async def _snapshot(token):
    """Keep the reconnect wait cancellable and separate from sending any actions."""
    def connect():
        d = get_driver()
        return d, d.get_all_sessions(token=token)

    deadline = time.monotonic() + 6
    d, sessions = await asyncio.to_thread(connect)
    while not sessions and (remaining := deadline - time.monotonic()) > 0:
        await asyncio.sleep(min(0.25, remaining))
        sessions = await asyncio.to_thread(d.get_all_sessions, token=token)
    return d, sessions


async def _run_tool(operation, **error_details) -> str:
    token = _get_token()
    try:
        d, sessions = await _snapshot(token)
        return await asyncio.to_thread(operation, d, sessions, token)
    except Exception as exc:
        return _error_json(exc, **error_details)


def _active_session(d, sessions, token):
    default = str(_session_default_get(d, token))
    return next((s for s in sessions if str(s["id"]) == default), sessions[0])


def _select_tab(d, sessions, token, tab_id="", *, required=False):
    """Pin one snapshot for the whole operation; only switch/focus change the default."""
    if required and not tab_id:
        raise ValueError("tab_id is required")
    if not sessions:
        raise RuntimeError("No browser tabs connected. Open an http(s) page and check that the extension is running.")
    if tab_id:
        target = str(int(tab_id)) if str(tab_id).isdecimal() else str(tab_id)
        session = next((s for s in sessions if str(s["id"]) == target), None)
        if session is None:
            raise ValueError(f"Tab {target} not found or disconnected.")
    else:
        session = _active_session(d, sessions, token)
    return str(session["id"]), session


def _public_tabs(sessions):
    return [{k: v for k, v in s.items() if k not in ("connected_at", "type")} for s in sessions]


def _driver_data(response):
    if not isinstance(response, dict):
        raise RuntimeError("Invalid driver response")
    if response.get("timed_out"):
        raise TimeoutError(response.get("result") or "Browser command timed out")
    if response.get("closed"):
        raise ConnectionError(response.get("result") or "Tab closed before a result arrived")
    if response.get("ok") is False or response.get("success") is False:
        raise RuntimeError(response.get("error") or "Browser command failed")
    if response.get("error") or "data" not in response:
        raise RuntimeError(response.get("error") or "Missing driver result")
    return response["data"]


def _tab_confirmed(method, result, tab_id):
    if not isinstance(result, dict) or result.get("error"):
        return False
    if method == "switch":
        return result.get("ok") is True
    if method == "create":
        return result.get("id") is not None
    field = "closed_tab_id" if method == "close" else "id"
    return str(result.get(field)) == tab_id


def _extension_command(d: TMWebDriver, cmd: dict[str, Any], tab_id: str, timeout: float = 15, token: str | None = None) -> Any:
    cmd["tabId"] = int(tab_id)
    result = _driver_data(d.execute_js(
        json.dumps(cmd, ensure_ascii=False), timeout=timeout, session_id=tab_id, token=token,
    ))
    if result is None:
        raise RuntimeError("Missing extension response")
    if isinstance(result, dict) and result.get("ok") is False:
        raise RuntimeError(result.get("error") or "Extension command failed")
    if cmd["cmd"] == "tabs" and not _tab_confirmed(cmd["method"], result, tab_id):
        raise RuntimeError("Missing or mismatched tab confirmation")
    return result


@mcp.tool()
@_tool_contract
async def browser_observe(tab_id: str = "", limit: int = 80) -> str:
    """List visible interactive controls on a tab with short-lived references.

    Args:
        tab_id: Tab to observe. Uses the active MCP tab if empty.
        limit: Maximum controls to return, up to 150.

    Returns a page_revision and control refs for browser_act. Observe again after
    an action, navigation, or a stale-reference response.
    """
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token, tab_id)
        result = _extension_command(
            d, {"cmd": "semantic", "method": "observe", "limit": limit},
            tab_id=session_id, timeout=10, token=token,
        )
        return json.dumps(result, ensure_ascii=False, default=str)
    return await _run_tool(_run)


@mcp.tool()
@_tool_contract
async def browser_act(page_revision: str, ref: str, action: str, tab_id: str = "", value: str = "", wait_ms: int = 80) -> str:
    """Click, fill, hover, press a key, or scroll on a control returned by browser_observe.

    Args:
        page_revision: Revision returned by browser_observe.
        ref: Control reference returned by browser_observe.
        action: One of "click", "fill", "hover", "press", or "scroll".
        tab_id: Optional tab ID. Uses active tab if empty.
        value: Text for "fill" (native <select> accepts an option's value or visible label), key name (e.g. "Enter", "Escape") for "press", or direction/pixels ("top", "bottom", "300") for "scroll".
        wait_ms: Milliseconds to settle before checking the result (default 80, range 0..5000).
            Even at 0, fill briefly waits to detect a reverted value. Use browser_wait for later effects.

    References expire after 60 seconds and may become stale sooner. Observe again on stale or
    requires_observe. Click and hover work without activating the tab; background mouse movement
    can take several seconds. Check the page after a timeout or unverified action; do not replay it.
    """
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token, tab_id)
        # The extension alone knows visibility. Allow its 15s background budget plus cleanup and transport.
        settle = max(0, min(wait_ms, 5000)) / 1000
        timeout = 18 + settle if action in ("click", "hover") else max(10, 8 + settle)
        result = _extension_command(
            d, {"cmd": "semantic", "method": "act", "page_revision": page_revision,
                "ref": ref, "action": action, "value": value, "wait_ms": wait_ms},
            tab_id=session_id, timeout=timeout, token=token,
        )
        return json.dumps(result, ensure_ascii=False, default=str)
    return await _run_tool(_run)


@mcp.tool()
@_tool_contract
async def browser_new_tab(url: str = "", active: bool = False) -> str:
    """Create a new browser tab without stealing focus by default.

    Args:
        url: http(s) URL to open. Defaults to a built-in blank tab that supports script execution.
            Non-http(s) schemes (data:, javascript:, etc.) are rejected so tabs stay addressable.
        active: Activate (focus) the new tab. Defaults to False so the user's current tab keeps focus.
    """
    url = (url or "").strip()
    invalid = _unsupported_url_error(url, allow_empty=True)
    if invalid:
        return invalid
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token)
        result = _extension_command(d, {"cmd": "tabs", "method": "create", "url": url, "active": active}, session_id, 10, token)
        return json.dumps({"status": "success", "result": result}, ensure_ascii=False)
    return await _run_tool(_run)


@mcp.tool()
@_tool_contract
async def browser_close_tab(tab_id: str = "") -> str:
    """Close a browser tab.

    Args:
        tab_id: The tab ID to close. Defaults to the active MCP tab.
    """
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token, tab_id)
        result = _extension_command(d, {"cmd": "tabs", "method": "close"}, session_id, 10, token)
        return json.dumps({"status": "success", "closed_tab": session_id, "result": result}, ensure_ascii=False)
    return await _run_tool(_run)


@mcp.tool()
@_tool_contract
async def browser_get_tabs() -> str:
    """Get all open browser tabs with their IDs, URLs, and titles."""
    def _run(d, sessions, token):
        active = str(_active_session(d, sessions, token)["id"]) if sessions else None
        return json.dumps({
            "status": "success",
            "tabs": _public_tabs(sessions),
            "active_tab": active,
            "hint": None if sessions else (
                "No http(s) tab has registered. Open an http(s) page, check that the extension "
                "is loaded in this browser and connected to the bridge, then try again."
            ),
        }, ensure_ascii=False)
    return await _run_tool(_run)


@mcp.tool()
@_tool_contract
async def browser_scan(tabs_only: bool = False, switch_tab_id: str = "", text_only: bool = False) -> str:
    """Get simplified HTML content of the active tab plus tab list. The HTML is optimized for LLM consumption (stripped of scripts, styles, invisible elements).

    Args:
        tabs_only: Only return tab list without page content (saves tokens).
        switch_tab_id: Scan this tab without changing the active MCP tab.
        text_only: Return plain text instead of simplified HTML.
    """
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token, switch_tab_id)
        tabs = _public_tabs(sessions)
        for tab in tabs:
            tab["url"] = (tab.get("url") or "")[:80]
        result = {
            "status": "success",
            "metadata": {"tabs_count": len(tabs), "tabs": tabs, "active_tab": session_id},
        }
        if not tabs_only:
            result["content"] = simphtml.get_html(d, cutlist=True, maxchars=35000, text_only=text_only,
                                                 token=token, session_id=session_id)
        return json.dumps(result, ensure_ascii=False, default=str)
    return await _run_tool(_run)


@mcp.tool()
@_tool_contract
async def browser_execute_js(script: str, switch_tab_id: str = "", no_monitor: bool = False, max_chars: int = 100000) -> str:
    """Execute JavaScript in the browser and capture results plus DOM changes.

    Args:
        script: JavaScript code to execute (or JSON command for CDP operations).
        switch_tab_id: Execute on this tab without changing the active MCP tab.
        no_monitor: Skip the DOM diff and transient text collection for faster reads. By default,
            monitor during execution and for about 80ms afterward. Use browser_wait for later changes.
        max_chars: Maximum returned result characters (1000..500000, default 100000); larger values are truncated with truncated=true.
    """
    if not isinstance(max_chars, int) or isinstance(max_chars, bool) or max_chars < 1000 or max_chars > 500000:
        return _error_json(ValueError("max_chars must be an integer between 1000 and 500000"))
    cancel_event = Event()

    def _run(d, sessions, token):
        target = switch_tab_id
        code = script
        if script.lstrip().startswith("{"):
            try:
                command = json.loads(script)
            except json.JSONDecodeError:
                command = None
            if isinstance(command, dict) and "tabId" in command:
                inner = int(str(command["tabId"]))
                if target and int(target) != inner:
                    raise ValueError("switch_tab_id conflicts with command tabId")
                target = str(inner)
                command["tabId"] = inner
                code = json.dumps(command, ensure_ascii=False)
        session_id, _ = _select_tab(d, sessions, token, target)
        code = _wrap_literal_script(code)
        result = simphtml.execute_js_rich(code, d, no_monitor=no_monitor, token=token,
                                         session_id=session_id, cancel_event=cancel_event)
        result = _cap_js_result(result, max_chars)
        return json.dumps(result, ensure_ascii=False, default=str)
    try:
        return await _run_tool(_run)
    except asyncio.CancelledError:
        cancel_event.set()
        raise


def _cap_js_result(result, max_chars):
    if not isinstance(result, dict):
        return result
    val = result.get('js_return')
    if isinstance(val, str):
        if len(val) > max_chars:
            result['original_chars'] = len(val)
            result['js_return'] = val[:max_chars]
            result['truncated'] = True
    elif val is not None:
        serialized = json.dumps(val, ensure_ascii=False, default=str)
        if len(serialized) > max_chars:
            result['original_chars'] = len(serialized)
            result['js_return'] = serialized[:max_chars]
            result['truncated'] = True
            result['js_return_serialized'] = True
    return result


def _wrap_literal_script(code):
    # Pure JSON arrays and plain objects are JS values, not extension command envelopes.
    stripped = code.lstrip()
    if not stripped.startswith(("{", "[")):
        return code
    try:
        parsed = json.loads(code)
    except ValueError:
        return code
    if isinstance(parsed, list):
        return f"({code})"
    if isinstance(parsed, dict) and not parsed.get("cmd"):
        return f"({code})"
    return code


@mcp.tool()
@_tool_contract
async def browser_switch_tab(tab_id: str) -> str:
    """Switch the active MCP browser tab without changing the visible Chrome tab.

    Args:
        tab_id: The tab ID to switch to (from browser_get_tabs).
    """
    def _run(d, sessions, token):
        session_id, session = _select_tab(d, sessions, token, tab_id, required=True)
        _session_default_set(d, token, session_id)
        return json.dumps({
            "status": "success", "active_tab": session_id, "url": session.get("url", ""),
        }, ensure_ascii=False, default=str)
    return await _run_tool(_run)


@mcp.tool()
@_tool_contract
async def browser_focus_tab(tab_id: str) -> str:
    """Bring a Chrome tab to the foreground: activate the tab AND focus its window.

    Unlike browser_switch_tab (which only changes the MCP-side active session
    without touching the visible Chrome UI), this actually makes the tab visible
    to the user. Use this when the user can't find the tab the agent is working
    on (e.g. across many windows / Spaces / minimized windows).

    Goes through chrome.tabs.update + chrome.windows.update (extension-native
    APIs), avoiding the chrome.debugger CDP "Not allowed" restriction on
    Target.activateTarget.

    Args:
        tab_id: The tab ID to focus (from browser_get_tabs).
    """
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token, tab_id, required=True)
        try:
            result = _extension_command(d, {"cmd": "tabs", "method": "switch"}, session_id, 10, token)
        except TimeoutError as exc:
            return _error_json(exc, focused_tab=session_id)
        _session_default_set(d, token, session_id)
        return json.dumps({
            "status": "success", "focused_tab": session_id, "extension_response": result,
        }, ensure_ascii=False, default=str)
    return await _run_tool(_run)


def _batch_error(command, item):
    if not isinstance(item, dict) or "ok" not in item:
        return "Invalid batch result"
    if item["ok"] is not True:
        return item.get("error") or "Command failed"
    data = item.get("data")
    if not isinstance(data, dict):
        return None
    if command.get("cmd") == "semantic" and data.get("status") in ("error", "stale"):
        return data.get("error") or data["status"]
    if command.get("cmd") == "cdp" and data.get("exceptionDetails"):
        return data["exceptionDetails"]
    return None


@mcp.tool()
@_tool_contract
async def browser_batch(commands: list[dict[str, Any]], tab_id: str = "", timeout: float = 20) -> str:
    """Run multiple extension/CDP commands in one request.

    Args:
        commands: Command objects supported by the extension, such as
            {"cmd":"cdp","method":"DOM.getDocument","params":{"depth":1}}.
        tab_id: Optional tab ID inherited by commands that omit tabId.
        timeout: Seconds to wait for the batch result.
    """
    if not math.isfinite(timeout) or timeout <= 0:
        return _error_json(ValueError("timeout must be a positive finite number"), results=[])
    deadline = time.monotonic() + timeout

    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token, tab_id)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("Batch timed out before dispatch")
        raw = _extension_command(d, {"cmd": "batch", "commands": commands, "budgetMs": int(timeout * 1000)}, session_id, remaining, token)
        rows = raw.get("results", raw.get("data")) if isinstance(raw, dict) else raw
        if not isinstance(rows, list) or len(rows) != len(commands):
            return _error_json(RuntimeError("Incomplete or invalid batch results"), results=rows if isinstance(rows, list) else [])
        failures = []
        for index, (command, item) in enumerate(zip(commands, rows)):
            error = _batch_error(command, item)
            if error:
                failures.append({"index": index, "error": error})
        payload = {"status": "partial" if failures else "success", "results": rows}
        if failures:
            payload["failures"] = failures
            payload["error"] = f"{len(failures)} of {len(rows)} command(s) failed"
        return json.dumps(payload, ensure_ascii=False, default=str)
    try:
        return await asyncio.wait_for(_run_tool(_run, results=[]), timeout)
    except asyncio.TimeoutError:
        return _error_json(TimeoutError("Batch timed out"), results=[])


def _condition_script(script):
    # The extension otherwise routes JSON arrays/objects as commands, not JS values.
    if script.lstrip().startswith(("[", "{")):
        try:
            json.loads(script)
        except json.JSONDecodeError:
            return script
        return f"({script})"
    return script


async def _select_tab_when_ready(d, sessions, token, tab_id, deadline, timeout, interval):
    """Refresh sessions until a requested tab registers, or raise its selection error."""
    while True:
        try:
            return d, _select_tab(d, sessions, token, tab_id)[0]
        except ValueError as exc:
            remaining = deadline - time.monotonic()
            if timeout == 0 or not tab_id or remaining <= 0:
                raise exc from None
            await asyncio.sleep(min(max(interval, 0.1), remaining))
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise exc from None
            try:
                d, sessions = await asyncio.wait_for(_snapshot(token), remaining)
            except asyncio.TimeoutError:
                raise exc from None


@mcp.tool()
@_tool_contract
async def browser_wait(condition_js: str, timeout: float = 10, interval: float = 0.5, switch_tab_id: str = "") -> str:
    """Wait until JavaScript condition returns a truthy value.

    Args:
        condition_js: JavaScript expression or script. The return value is tested for truthiness.
        timeout: Maximum seconds to wait. Zero makes one probe with a 0.2s budget.
        interval: Seconds between checks.
        switch_tab_id: Poll this tab without changing the active MCP tab.
    """
    if not math.isfinite(timeout) or timeout < 0 or not math.isfinite(interval) or not condition_js.strip():
        return _error_json(ValueError("A condition, finite interval and non-negative finite timeout are required"))
    token = _get_token()
    # Tab discovery/registration and condition polling have separate budgets so tiny poll timeouts still probe.
    setup_budget = max(timeout, 0.5) if timeout > 0 else 0.2
    setup_deadline = time.monotonic() + setup_budget
    try:
        d, sessions = await asyncio.wait_for(_snapshot(token), timeout=setup_budget)
        d, session_id = await _select_tab_when_ready(d, sessions, token, switch_tab_id, setup_deadline, timeout, interval)
    except asyncio.TimeoutError:
        return _error_json(TimeoutError("Timed out waiting for a browser tab"), attempts=0, value=None)
    except Exception as exc:
        return _error_json(exc)

    def hud_ms(seconds):
        # Bound only the display timers, before scaling very large finite values.
        return max(1, math.ceil(min(seconds, 2_147_483_647 / 1000) * 1000))

    interval = max(interval, 0.1)
    hud_wait = {"id": uuid4().hex, "intervalMs": hud_ms(interval)} if timeout > 0 else None
    deadline = time.monotonic() + (timeout or 0.2)
    script = _condition_script(condition_js)
    attempts = 0
    value = error = None
    while True:
        remaining = deadline - time.monotonic()
        if attempts > 0 and (timeout == 0 or remaining <= 0):
            break
        # Guarantee one probe once a tab is pinned, even when setup used up a tiny positive budget.
        probe_timeout = max(min(remaining, 5), 0.001) if remaining > 0 else max(timeout or 0.2, 0.001)
        attempts += 1
        try:
            kwargs = {"timeout": probe_timeout, "token": token, "session_id": session_id}
            if hud_wait:
                kwargs["hud_wait"] = {**hud_wait, "remainingMs": hud_ms(remaining)}
            probe = asyncio.to_thread(d.execute_js, script, **kwargs)
            value, error = _driver_data(await asyncio.wait_for(probe, timeout=max(probe_timeout + 0.1, 0.2))), None
            # Unlike Python, JavaScript considers empty arrays and objects truthy.
            if (isinstance(value, (dict, list)) or value) and (timeout == 0 or time.monotonic() <= deadline):
                return json.dumps({"status": "success", "value": value, "attempts": attempts, "tab_id": session_id},
                                  ensure_ascii=False, default=str)
        except Exception as exc:
            value, error = None, str(exc) or type(exc).__name__
            if _is_js_syntax_error(exc):
                return json.dumps({"status": "error", "value": None, "error": error, "attempts": attempts, "tab_id": session_id},
                                  ensure_ascii=False, default=str)
        remaining = deadline - time.monotonic()
        if timeout == 0 or remaining <= 0:
            break
        await asyncio.sleep(min(interval, remaining))
    return json.dumps({"status": "timeout", "value": value, "error": error, "attempts": attempts,
                       "tab_id": session_id}, ensure_ascii=False, default=str)


NAVIGATE_READY_SECONDS = 10.0


def _probe_nav_ready(d, session_id, remaining, token):
    budget = max(0.1, min(2.0, remaining))
    expression = """(() => {
        const info = {href: location.href, ready: document.readyState};
        try {
            const nav = performance.getEntriesByType('navigation')[0];
            if (nav) { info.nav_url = nav.name; info.http_status = nav.responseStatus; }
        } catch {}
        return info;
    })()"""
    res = _extension_command(d, {
        "cmd": "cdp", "method": "Runtime.evaluate",
        "params": {"expression": expression, "returnByValue": True},
    }, session_id, budget, token)
    inner = res.get("result") if isinstance(res, dict) else None
    info = inner.get("value") if isinstance(inner, dict) else None
    return info if isinstance(info, dict) else {}


def _navigation_http_status(info, base_url):
    # On reload or a fragment-only change, a ready probe can still see the old document.
    if not base_url or _same_nav_url(base_url, info["href"].partition("#")[0]):
        return None
    code = info.get("http_status")
    if info.get("nav_url") == info["href"] and type(code) is int and 100 <= code <= 599:
        return code
    return None


def _wait_navigation_ready(d, session_id, base_url, url, token):
    expected = urljoin(base_url or "", url)
    deadline = time.monotonic() + NAVIGATE_READY_SECONDS
    current_url, last_error = None, None
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        try:
            info = _probe_nav_ready(d, session_id, remaining, token)
            current_url = info.get("href")
            last_error = None
            if _same_nav_url(current_url, expected) and info.get("ready") in ("interactive", "complete"):
                return info
        except Exception as exc:
            last_error = (str(exc) or type(exc).__name__)[:200]
        time.sleep(min(0.15, max(0.01, deadline - time.monotonic())))
    if last_error:
        return _error_json(RuntimeError(f"Navigation failed to load target page: {last_error}"), tab_id=session_id)
    return _error_json(TimeoutError("Navigation did not reach target URL before deadline"), tab_id=session_id, current_url=current_url)


@mcp.tool()
@_tool_contract
async def browser_navigate(url: str, tab_id: str = "") -> str:
    """Navigate the active tab or a specified tab to a URL.

    Success means the document is ready, not necessarily HTTP 2xx. http_status is null when unknown.

    Args:
        url: http(s) URL to navigate to. Returns success only after the target URL commits and is ready.
        tab_id: Optional tab ID to navigate. Uses active tab if empty.
    """
    url = (url or "").strip()
    invalid = _unsupported_url_error(url, allow_empty=False)
    if invalid:
        return invalid
    def _run(d, sessions, token):
        session_id, session = _select_tab(d, sessions, token, tab_id)
        base_url = session.get("url")
        # A lost reply does not mean navigation failed. Choose the transport before sending.
        legacy = session.get("type") == "http"
        try:
            if legacy:
                result = _driver_data(d.jump(url, timeout=10, token=token, session_id=session_id))
            else:
                cmd = {"cmd": "tabs", "method": "navigate", "url": url}
                result = _extension_command(d, cmd, session_id, 10, token)
        except Exception as exc:
            return _error_json(exc, tab_id=session_id)
        ready = _wait_navigation_ready(d, session_id, base_url, url, token)
        if isinstance(ready, str):
            return ready
        if not legacy or (isinstance(result, dict) and "url" in result):
            result = {**result, "url": ready["href"]}
        return json.dumps({
            "status": "success", "msg": f"Navigated tab {session_id} to {ready['href']}",
            "http_status": _navigation_http_status(ready, base_url),
            "tab_id": session_id, "data": result,
        }, ensure_ascii=False)
    return await _run_tool(_run)


def _png_checksums_match(image):
    # Check encoded bytes without decompressing pixels or copying large IDAT chunks.
    view = memoryview(image)
    offset = 8
    has_data = False
    while offset + 12 <= len(view):
        end = offset + 8 + int.from_bytes(view[offset:offset + 4], "big")
        if end + 4 > len(view) or crc32(view[offset + 4:end]) != int.from_bytes(view[end:end + 4], "big"):
            return False
        has_data |= view[offset + 4:offset + 8] == b"IDAT"
        offset = end + 4
    return has_data and offset == len(view)


def _decode_screenshot(payload):
    if not isinstance(payload, str) or not payload:
        raise ValueError("Missing screenshot data")
    image = base64.b64decode(payload, validate=True)
    if (image.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
            and image.endswith(b"\x00\x00\x00\x00IEND\xaeB`\x82") and _png_checksums_match(image)):
        return "png", image
    # Older extensions forced JPEG even when PNG was requested.
    if image.startswith(b"\xff\xd8\xff") and b"\xff\xda" in image and image.endswith(b"\xff\xd9"):
        return "jpeg", image
    raise ValueError("Unknown or truncated screenshot format")


def _write_image_bytes(img_data, image_format, output_path):
    from datetime import datetime
    env_dir = os.environ.get("CDP_BRIDGE_SCREENSHOT_DIR")
    default_dir = Path(env_dir).expanduser() if env_dir else (Path.cwd() / "cdp_bridge_screenshots")
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    generated = True
    if output_path:
        output_candidate = Path(output_path).expanduser()
        if not output_candidate.is_absolute():
            default_dir.mkdir(parents=True, exist_ok=True)
            output_candidate = default_dir / output_candidate
        save_path = output_candidate.resolve()
        generated = save_path.is_dir()
        if not generated and not save_path.parent.exists():
            return {"status": "error", "msg": f"Parent directory does not exist: {save_path.parent}"}
    else:
        default_dir.mkdir(parents=True, exist_ok=True)
        save_path = default_dir.resolve()
    if generated:
        save_path /= f"cdp_screenshot_{timestamp}_{uuid4().hex[:12]}.{image_format}"
    with open(save_path, "xb" if generated else "wb") as f:
        f.write(img_data)
    return {"status": "success", "saved_path": str(save_path), "size_bytes": len(img_data)}


@mcp.tool()
@_tool_contract
async def browser_screenshot(tab_id: str = "", include_base64: bool = False, save_path: str = "") -> CallToolResult:
    """Take a PNG screenshot. Default returns an MCP image block plus small JSON metadata (no base64 text flood).

    Args:
        tab_id: Optional tab ID to screenshot. Uses active tab if empty.
        include_base64: Also include base64 in text/structured metadata (for browser_save_image round-trip).
        save_path: Optional output PNG file path or existing directory to save directly on the server.
    """
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token, tab_id)
        cmd = {"cmd": "cdp", "method": "Page.captureScreenshot", "params": {"format": "png"}}
        data = _extension_command(d, cmd, session_id, token=token)
        payload = data.get("data") if isinstance(data, dict) else None
        image_format, img_data = _decode_screenshot(payload)
        summary = {"status": "success", "format": image_format, "size_bytes": len(img_data), "tab_id": session_id}
        if save_path:
            written = _write_image_bytes(img_data, image_format, save_path)
            if written.get("status") != "success":
                return {"summary": written, "b64": None, "ok": False}
            summary["saved_path"] = written["saved_path"]
        if include_base64:
            summary["base64"] = payload
        return {"summary": summary, "b64": payload, "ok": True}
    try:
        raw = await _run_tool(_run)
    except Exception as exc:
        raw = {"status": "error", "msg": str(exc) or type(exc).__name__, "error": str(exc) or type(exc).__name__}
    payload = json.loads(raw) if isinstance(raw, str) else raw
    if not isinstance(payload, dict) or not payload.get('ok'):
        err = payload if isinstance(payload, dict) else {"status": "error", "msg": str(raw)}
        if err.get('status') == 'success':
            err['status'] = 'error'
        text = json.dumps(err, ensure_ascii=False, default=str)
        return CallToolResult(content=[TextContent(type='text', text=text)], structuredContent=err, isError=True)
    summary = payload['summary']
    text = json.dumps(summary, ensure_ascii=False, default=str)
    mime = 'image/png' if summary.get('format') == 'png' else 'image/jpeg'
    blocks = [ImageContent(type='image', data=payload['b64'], mimeType=mime), TextContent(type='text', text=text)]
    return CallToolResult(content=blocks, structuredContent=summary, isError=False)


@mcp.tool()
@_tool_contract
async def browser_save_image(screenshot_json_str_or_file: str, output_path: str = "") -> str:
    """Save base64 screenshot JSON (from browser_screenshot with include_base64=True) or a JSON file path as PNG/JPEG."""
    def _run():
        try:
            content = screenshot_json_str_or_file
            if not content.lstrip().startswith(("{", "[")):
                candidate = Path(content).expanduser()
                try:
                    if candidate.is_file():
                        content = candidate.read_text(encoding="utf-8")
                except OSError:
                    pass
            data = json.loads(content)
            result_str = data.get("result", "") if isinstance(data, dict) else ""
            if isinstance(result_str, str) and result_str.startswith("{"):
                data = json.loads(result_str)
            if not isinstance(data, dict) or not data.get("base64"):
                return json.dumps({
                    "status": "error",
                    "msg": "Missing base64 in screenshot JSON. Use browser_screenshot(include_base64=True) or browser_screenshot(save_path=...)."
                }, ensure_ascii=False)
            image_format, img_data = _decode_screenshot(data.get("base64"))
            return json.dumps(_write_image_bytes(img_data, image_format, output_path), ensure_ascii=False)
        except json.JSONDecodeError as e:
            return json.dumps({"status": "error", "msg": f"Invalid JSON: {e}"}, ensure_ascii=False)
        except base64.binascii.Error as e:
            return json.dumps({"status": "error", "msg": f"Invalid base64 data: {e}"}, ensure_ascii=False)
        except Exception as e:
            return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)

    return await asyncio.to_thread(_run)


@mcp.tool()
@_tool_contract
async def browser_network_requests(filter: str = "", limit: int = 50, tab_id: str = "") -> str:
    """Get network requests with HTTP status codes (Resource Timing responseStatus), main document navigation, and URL filter.

    Args:
        filter: Substring filter to match request URLs (e.g. '/api/', '.json').
        limit: Max number of most recent requests to return (1..2000, default 50).
        tab_id: Optional tab ID. Uses active tab if empty.
    """
    safe_limit = max(0, min(int(limit), 2000)) if isinstance(limit, (int, float)) and math.isfinite(limit) else 50
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token, tab_id)
        js_code = f"""(() => {{
            try {{ if (performance.setResourceTimingBufferSize) performance.setResourceTimingBufferSize(2000); }} catch (_) {{}}
            const filterStr = {json.dumps(filter.lower())};
            const limit = {safe_limit};
            if (limit <= 0) return [];
            const match = u => !filterStr || String(u || '').toLowerCase().includes(filterStr);
            const statusOf = e => (typeof e.responseStatus === 'number' && e.responseStatus > 0) ? e.responseStatus : null;
            const all = [];
            for (const n of (performance.getEntriesByType('navigation') || [])) {{
                if (match(n.name)) all.push({{ url: n.name, type: 'navigation', status: statusOf(n), duration_ms: Math.round(n.duration), transfer_size: n.transferSize || 0, start_time: Math.round(n.startTime) }});
            }}
            for (const e of (performance.getEntriesByType('resource') || [])) {{
                if (match(e.name)) all.push({{ url: e.name, type: e.initiatorType || 'resource', status: statusOf(e), duration_ms: Math.round(e.duration), transfer_size: e.transferSize || 0, start_time: Math.round(e.startTime) }});
            }}
            all.sort((a, b) => a.start_time - b.start_time);
            return all.slice(Math.max(0, all.length - limit));
        }})()"""
        data = _driver_data(d.execute_js(js_code, session_id=session_id, token=token))
        if not isinstance(data, list):
            raise RuntimeError("Invalid network timing response")
        return json.dumps({"status": "success", "count": len(data), "requests": data}, ensure_ascii=False)
    return await _run_tool(_run)


@mcp.tool()
@_tool_contract
async def browser_console_messages(tab_id: str = "") -> str:
    """Get recent uncaught errors, unhandled rejections and console.error calls from the tab (up to 50 cached, true total_errors).

    Args:
        tab_id: Optional tab ID. Uses active tab if empty.
    """
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token, tab_id)
        js_code = """(() => {
            const logs = window.__cdp_bridge_console_logs || [];
            return {
                title: document.title,
                url: location.href,
                cached_errors: logs.slice(-50),
                total_errors: (window.__cdp_bridge_console_total || logs.length)
            };
        })()"""
        data = _driver_data(d.execute_js(js_code, session_id=session_id, token=token))
        if not isinstance(data, dict):
            raise RuntimeError("Invalid console response")
        title = data.get("title")
        if isinstance(title, str):
            # Match background.js: remove just one marker, even on a tab with no title.
            marker = r"^\[(?:(?:[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] )?AI 操作中|AI 暂停)\](?: |\Z)"
            data = {**data, "title": re.sub(marker, "", title, count=1)}
        return json.dumps({"status": "success", "data": data}, ensure_ascii=False)
    return await _run_tool(_run)


@mcp.tool()
@_tool_contract
async def browser_reload_extension() -> str:
    """Reload the Chrome extension to apply updated background/semantic scripts immediately.
    """
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token)
        res = _extension_command(d, {"cmd": "reload"}, session_id, timeout=5, token=token)
        return json.dumps({"status": "success", "result": res}, ensure_ascii=False)
    return await _run_tool(_run)


if __name__ == "__main__":
    mcp.run()
