import asyncio, json, time, base64
import importlib
from pathlib import Path
from typing import Any
from contextvars import ContextVar

from mcp.server.fastmcp import FastMCP

from . import simphtml

mcp = FastMCP("tmwebdriver-bridge")

current_token: ContextVar[str] = ContextVar("current_token", default="")

from .TMWebDriver import TMWebDriver
driver: TMWebDriver | None = None


def configure_driver(websocket_port: int = 18765, multi_user: bool = False, allowed_tokens: list[str] | None = None) -> TMWebDriver:
    global driver
    if driver is None:
        driver = TMWebDriver(port=websocket_port, multi_user=multi_user, allowed_tokens=allowed_tokens)
    return driver

def get_driver():
    return configure_driver()

def _get_token() -> str | None:
    """Get the current request token from ContextVar."""
    token = current_token.get("")
    return token if token else None


def _ensure_sessions(d: TMWebDriver, token: str | None = None) -> list[dict[str, Any]]:
    sessions = d.get_all_sessions(token=token)
    if len(sessions) == 0:
        raise RuntimeError("No browser tabs connected.")
    return sessions


def _wait_sessions(d: TMWebDriver, token: str | None = None, wait: float = 6.0) -> list[dict[str, Any]]:
    """Poll for the extension handshake instead of returning an empty list.

    The WebSocket listener starts lazily on the first tool call, and the
    extension only registers tabs when it next reconnects (about every 5s) and
    sends `ext_ready`. A call made in that window used to see zero sessions and
    report "no tabs" even though the bridge was healthy.
    """
    deadline = time.time() + wait
    while True:
        sessions = d.get_all_sessions(token=token)
        if sessions or time.time() >= deadline:
            return sessions
        time.sleep(0.25)


def _normalize_tab_id(tab_id: str | int | None) -> int | None:
    if tab_id is None or tab_id == "":
        return None
    return int(tab_id)


def _require_tab(d: TMWebDriver, tab_id: str | int, token: str | None = None):
    normalized_tab_id = _normalize_tab_id(tab_id)
    if normalized_tab_id is None:
        raise ValueError("tab_id is required")
    session_id = str(normalized_tab_id)
    session = next(
        (item for item in d.get_all_sessions(token=token) if str(item.get("id")) == session_id),
        None,
    )
    if session is None:
        raise ValueError(f"Tab {session_id} not found or disconnected.")
    return session_id, session


def _select_tab(d: TMWebDriver, tab_id: str | int, token: str | None = None):
    session_id, session = _require_tab(d, tab_id, token=token)
    d.get_context(token).default_session_id = session_id
    return session_id, session


def _extension_command(d: TMWebDriver, cmd: dict[str, Any], tab_id: str | int | None = None, timeout: float = 15, token: str | None = None) -> Any:
    normalized_tab_id = _normalize_tab_id(tab_id)
    if normalized_tab_id is not None and "tabId" not in cmd:
        cmd["tabId"] = normalized_tab_id
    session_id = str(normalized_tab_id) if normalized_tab_id is not None else None
    result = d.execute_js(
        json.dumps(cmd, ensure_ascii=False),
        timeout=timeout,
        session_id=session_id,
        token=token,
    )
    return result.get("data", result)


@mcp.tool()
async def browser_observe(tab_id: str = "", limit: int = 80) -> str:
    """List visible interactive controls on a tab with short-lived references.

    Args:
        tab_id: Tab to observe. Uses the active MCP tab if empty.
        limit: Maximum controls to return, up to 150.

    Returns a page_revision and control refs for browser_act. Observe again after
    an action, navigation, or a stale-reference response.
    """
    token = _get_token()
    def _run():
        d = get_driver()
        sessions = _ensure_sessions(d, token=token)
        try:
            if tab_id:
                session_id, _ = _require_tab(d, tab_id, token=token)
            else:
                active_id = d.get_context(token).default_session_id
                session_id = str(active_id) if any(str(s.get("id")) == str(active_id) for s in sessions) else str(sessions[0]["id"])
            result = _extension_command(
                d, {"cmd": "semantic", "method": "observe", "limit": limit},
                tab_id=session_id, timeout=10, token=token,
            )
            return json.dumps(result, ensure_ascii=False, default=str)
        except ValueError as e:
            return json.dumps({"status": "error", "error": str(e)}, ensure_ascii=False)
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_act(page_revision: str, ref: str, action: str, tab_id: str = "", value: str = "", wait_ms: int = 300) -> str:
    """Click, fill, hover, press a key, or scroll on a control returned by browser_observe.

    Args:
        page_revision: Revision returned by browser_observe.
        ref: Control reference returned by browser_observe.
        action: One of "click", "fill", "hover", "press", or "scroll".
        tab_id: Optional tab ID. Uses active tab if empty.
        value: Text for "fill", key name (e.g. "Enter", "Escape") for "press", or direction/pixels ("top", "bottom", "300") for "scroll".
        wait_ms: Milliseconds to wait after action for DOM updates (default 300ms, up to 5000ms).

    References remain valid within 60 seconds on the same page, supporting fluent multi-step form pipelines.
    A stale result means the page navigated or the target disappeared; call browser_observe again.
    """
    token = _get_token()
    def _run():
        d = get_driver()
        try:
            target_tab_id = tab_id
            if not target_tab_id:
                sessions = _ensure_sessions(d, token=token)
                active_id = d.get_context(token).default_session_id
                target_tab_id = str(active_id) if any(str(s.get("id")) == str(active_id) for s in sessions) else (str(sessions[0]["id"]) if sessions else "")
            session_id, _ = _require_tab(d, target_tab_id, token=token)
            result = _extension_command(
                d,
                {"cmd": "semantic", "method": "act", "page_revision": page_revision,
                 "ref": ref, "action": action, "value": value, "wait_ms": wait_ms},
                tab_id=session_id, timeout=max(10, int(wait_ms / 1000) + 8), token=token,
            )
            return json.dumps(result, ensure_ascii=False, default=str)
        except ValueError as e:
            return json.dumps({"status": "error", "error": str(e)}, ensure_ascii=False)
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_new_tab(url: str = "about:blank") -> str:
    """Create and open a new browser tab.

    Args:
        url: The URL to open in the new tab (defaults to "about:blank").
    """
    token = _get_token()
    def _run():
        d = get_driver()
        try:
            sessions = _ensure_sessions(d, token=token)
            sample_tab_id = str(sessions[0]["id"])
            result = _extension_command(
                d,
                {"cmd": "tabs", "method": "create", "url": url},
                tab_id=sample_tab_id,
                timeout=10,
                token=token,
            )
            return json.dumps({"status": "success", "result": result}, ensure_ascii=False)
        except Exception as e:
            return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_close_tab(tab_id: str = "") -> str:
    """Close a browser tab.

    Args:
        tab_id: The tab ID to close. Defaults to the active MCP tab.
    """
    token = _get_token()
    def _run():
        d = get_driver()
        try:
            sessions = _ensure_sessions(d, token=token)
            if tab_id:
                session_id, _ = _require_tab(d, tab_id, token=token)
            else:
                active_id = d.get_context(token).default_session_id
                session_id = str(active_id) if any(str(s.get("id")) == str(active_id) for s in sessions) else str(sessions[0]["id"])
            result = _extension_command(
                d,
                {"cmd": "tabs", "method": "close", "tabId": int(session_id)},
                tab_id=session_id,
                timeout=10,
                token=token,
            )
            return json.dumps({"status": "success", "closed_tab": session_id, "result": result}, ensure_ascii=False)
        except Exception as e:
            return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_get_tabs() -> str:
    """Get all open browser tabs with their IDs, URLs, and titles."""
    token = _get_token()
    def _run():
        d = get_driver()
        ctx = d.get_context(token)
        sessions = _wait_sessions(d, token=token)
        for s in sessions:
            s.pop('connected_at', None)
            s.pop('type', None)
        return json.dumps({
            "tabs": sessions,
            "active_tab": ctx.default_session_id,
            "hint": None if sessions else (
                "Bridge is listening on 127.0.0.1:18765 but no extension has registered an "
                "http(s) tab yet. The browser extension retries every ~5s; wait a moment and "
                "call again. If it never connects, check that the extension is loaded in the "
                "browser you are actually using and that no other cdp_bridge instance owns 18765."
            ),
        }, ensure_ascii=False)
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_scan(tabs_only: bool = False, switch_tab_id: str = "", text_only: bool = False) -> str:
    """Get simplified HTML content of the active tab plus tab list. The HTML is optimized for LLM consumption (stripped of scripts, styles, invisible elements).

    Args:
        tabs_only: Only return tab list without page content (saves tokens).
        switch_tab_id: Switch to this tab before scanning.
        text_only: Return plain text instead of simplified HTML.
    """
    token = _get_token()
    def _run():
        d = get_driver()
        ctx = d.get_context(token)
        session_id = None
        if len(d.get_all_sessions(token=token)) == 0:
            return json.dumps({"status": "error", "msg": "No browser tabs connected. Ensure Chrome extension is running."}, ensure_ascii=False)

        if switch_tab_id:
            try:
                session_id, _ = _select_tab(d, switch_tab_id, token=token)
            except ValueError as e:
                return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)

        tabs = []
        for sess in d.get_all_sessions(token=token):
            sess.pop('connected_at', None)
            sess.pop('type', None)
            sess['url'] = sess.get('url', '')[:80]
            tabs.append(sess)

        result = {
            "status": "success",
            "metadata": {"tabs_count": len(tabs), "tabs": tabs, "active_tab": ctx.default_session_id}
        }
        if not tabs_only:
            importlib.reload(simphtml)
            result["content"] = simphtml.get_html(d, cutlist=True, maxchars=35000, text_only=text_only, token=token, session_id=session_id)
        return json.dumps(result, ensure_ascii=False, default=str)
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_execute_js(script: str, switch_tab_id: str = "", no_monitor: bool = False) -> str:
    """Execute JavaScript in the browser and capture results plus DOM changes.

    Args:
        script: JavaScript code to execute (or JSON command for CDP operations).
        switch_tab_id: Switch to this tab before executing.
        no_monitor: Skip DOM change monitoring (faster, less info).
    """
    token = _get_token()
    def _run():
        d = get_driver()
        session_id = None
        if len(d.get_all_sessions(token=token)) == 0:
            return json.dumps({"status": "error", "msg": "No browser tabs connected."}, ensure_ascii=False)
        if switch_tab_id:
            try:
                session_id, _ = _select_tab(d, switch_tab_id, token=token)
            except ValueError as e:
                return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)
        importlib.reload(simphtml)
        result = simphtml.execute_js_rich(script, d, no_monitor=no_monitor, token=token, session_id=session_id)
        return json.dumps(result, ensure_ascii=False, default=str)
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_switch_tab(tab_id: str) -> str:
    """Switch the active MCP browser tab without changing the visible Chrome tab.

    Args:
        tab_id: The tab ID to switch to (from browser_get_tabs).
    """
    token = _get_token()
    def _run():
        d = get_driver()
        _ensure_sessions(d, token=token)
        try:
            session_id, session = _select_tab(d, tab_id, token=token)
        except ValueError as e:
            return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)
        return json.dumps({
            "status": "success",
            "active_tab": session_id,
            "url": session.get('url', ''),
        }, ensure_ascii=False, default=str)
    return await asyncio.to_thread(_run)


@mcp.tool()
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
    token = _get_token()
    def _run():
        d = get_driver()
        _ensure_sessions(d, token=token)
        try:
            session_id, _ = _require_tab(d, tab_id, token=token)
        except ValueError as e:
            return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)
        result = _extension_command(
            d,
            {"cmd": "tabs", "method": "switch"},
            tab_id=session_id,
            timeout=10,
            token=token,
        )
        # User asked us to bring this tab to the front — they will most likely
        # operate on it next, so sync the MCP-side active session too.
        d.get_context(token).default_session_id = session_id
        return json.dumps({
            "status": "success",
            "focused_tab": session_id,
            "extension_response": result,
        }, ensure_ascii=False, default=str)
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_batch(commands: list[dict[str, Any]], tab_id: str = "", timeout: float = 20) -> str:
    """Run multiple extension/CDP commands in one request.

    Args:
        commands: Command objects supported by the extension, such as
            {"cmd":"cdp","method":"DOM.getDocument","params":{"depth":1}}.
        tab_id: Optional tab ID inherited by commands that omit tabId.
        timeout: Seconds to wait for the batch result.
    """
    token = _get_token()
    def _run():
        d = get_driver()
        sessions = _ensure_sessions(d, token=token)
        target_tab_id = tab_id
        if not target_tab_id:
            active_id = d.get_context(token).default_session_id
            target_tab_id = str(active_id) if any(str(s.get("id")) == str(active_id) for s in sessions) else (str(sessions[0]["id"]) if sessions else "")
        elif target_tab_id:
            try:
                _require_tab(d, target_tab_id, token=token)
            except ValueError as e:
                return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)
        raw = _extension_command(d, {"cmd": "batch", "commands": commands}, tab_id=target_tab_id, timeout=timeout, token=token)
        if isinstance(raw, dict) and "results" in raw:
            results_data = raw["results"]
        else:
            results_data = raw.get("data", raw) if isinstance(raw, dict) else raw
        return json.dumps({"status": "success", "results": results_data}, ensure_ascii=False, default=str)
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_wait(condition_js: str, timeout: float = 10, interval: float = 0.5, switch_tab_id: str = "") -> str:
    """Wait until JavaScript condition returns a truthy value.

    Args:
        condition_js: JavaScript expression or script. The return value is tested for truthiness.
        timeout: Maximum seconds to wait.
        interval: Seconds between checks.
        switch_tab_id: Optional tab ID to make active before waiting.
    """
    token = _get_token()
    def _run():
        d = get_driver()
        ctx = d.get_context(token)
        session_id = None
        _ensure_sessions(d, token=token)
        if switch_tab_id:
            try:
                session_id, _ = _select_tab(d, switch_tab_id, token=token)
            except ValueError as e:
                return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)
        deadline = time.time() + max(timeout, 0)
        last_value = None
        last_error = None
        attempts = 0
        while True:
            attempts += 1
            try:
                response = d.execute_js(condition_js, timeout=min(max(interval, 0.2), 5), token=token, session_id=session_id)
                last_value = response.get("data", response.get("result"))
                last_error = None
                if last_value:
                    return json.dumps({
                        "status": "success",
                        "value": last_value,
                        "attempts": attempts,
                        "tab_id": session_id if session_id is not None else ctx.default_session_id,
                    }, ensure_ascii=False, default=str)
            except Exception as e:
                last_error = str(e)
            if time.time() >= deadline:
                return json.dumps({
                    "status": "timeout",
                    "value": last_value,
                    "error": last_error,
                    "attempts": attempts,
                    "tab_id": session_id if session_id is not None else ctx.default_session_id,
                }, ensure_ascii=False, default=str)
            time.sleep(max(interval, 0.1))
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_navigate(url: str, tab_id: str = "") -> str:
    """Navigate the active tab or a specified tab to a URL.

    Args:
        url: The URL to navigate to.
        tab_id: Optional tab ID to navigate. Uses active tab if empty.
    """
    token = _get_token()
    def _run():
        d = get_driver()
        try:
            sessions = _ensure_sessions(d, token=token)
        except RuntimeError as e:
            return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)
        session_id = None
        if tab_id:
            try:
                session_id, _ = _select_tab(d, tab_id, token=token)
            except ValueError as e:
                return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)
        else:
            active_id = d.get_context(token).default_session_id
            session_id = str(active_id) if any(str(s.get("id")) == str(active_id) for s in sessions) else str(sessions[0]["id"])

        try:
            result = _extension_command(
                d,
                {"cmd": "tabs", "method": "navigate", "url": url},
                tab_id=session_id,
                timeout=10,
                token=token,
            )
            return json.dumps({
                "status": "success",
                "msg": f"Navigating tab {session_id} to {url}",
                "tab_id": session_id,
                "data": result,
            }, ensure_ascii=False)
        except Exception:
            d.jump(url, timeout=10, token=token, session_id=session_id)
            return json.dumps({
                "status": "success",
                "msg": f"Navigating tab {session_id} to {url} (fallback)",
                "tab_id": session_id
            }, ensure_ascii=False)
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_screenshot(tab_id: str = "") -> str:
    """Take a screenshot of the active tab (returns base64 PNG).

    Args:
        tab_id: Optional tab ID to screenshot. Uses active tab if empty.
    """
    token = _get_token()
    def _run():
        d = get_driver()
        if len(d.get_all_sessions(token=token)) == 0:
            return json.dumps({"status": "error", "msg": "No browser tabs connected."}, ensure_ascii=False)
        cmd = {"cmd": "cdp", "method": "Page.captureScreenshot", "params": {"format": "png"}}
        if tab_id:
            try:
                _require_tab(d, tab_id, token=token)
            except ValueError as e:
                return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)
        data = _extension_command(d, cmd, tab_id=tab_id, token=token)
        if isinstance(data, dict) and 'data' in data:
            return json.dumps({"status": "success", "format": "png", "base64": data['data']}, ensure_ascii=False)
        return json.dumps({"status": "success", "data": data}, ensure_ascii=False, default=str)
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_save_image(screenshot_json_str_or_file: str, output_path: str = "") -> str:
    """Save base64 screenshot data to PNG file.

    Args:
        screenshot_json_str_or_file: JSON output from browser_screenshot tool, or path to a JSON file containing the screenshot data.
        output_path: Output PNG file path or directory. Behavior:
            - Existing directory: save as {directory}/screenshot_{timestamp}.png
            - File path with existing parent dir: save directly to that file
            - File path with non-existing parent dir: return error
            - Empty/not provided: auto-generate based on input path or timestamp

    Returns:
        JSON with status, saved_path, and size_bytes.
    """
    def _run():
        try:
            from datetime import datetime

            # Determine if input is a file path or JSON string
            content = screenshot_json_str_or_file
            input_path = None
            if not content.lstrip().startswith(("{", "[")):
                candidate = Path(content).expanduser()
                try:
                    if candidate.is_file():
                        input_path = candidate
                        content = candidate.read_text(encoding="utf-8")
                except OSError:
                    # Non-path input (for example, a very large JSON string).
                    pass

            # Parse the screenshot JSON result
            data = json.loads(content)

            # Handle nested result structure: {"status": "success", "result": "{...}"}
            result_str = data.get("result", "")
            if isinstance(result_str, str) and result_str.startswith("{"):
                data = json.loads(result_str)

            # Extract base64 data
            b64_data = data.get("base64", "")
            if not b64_data:
                return json.dumps({"status": "error", "msg": "No base64 data found in screenshot JSON"}, ensure_ascii=False)

            # Decode base64
            img_data = base64.b64decode(b64_data, validate=True)

            # Determine output path
            default_dir = Path(r"D:\Desktop\Super-File\playwright-report")
            default_dir.mkdir(parents=True, exist_ok=True)
            timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")

            if output_path:
                output_candidate = Path(output_path).expanduser()
                if not output_candidate.is_absolute():
                    output_candidate = default_dir / output_candidate
                output_path_obj = output_candidate.resolve()
                if output_path_obj.is_dir():
                    save_path = output_path_obj / f"cdp_screenshot_{timestamp}.png"
                elif not output_path_obj.parent.exists():
                    return json.dumps({
                        "status": "error",
                        "msg": f"Parent directory does not exist: {output_path_obj.parent}"
                    }, ensure_ascii=False)
                else:
                    save_path = output_path_obj
            else:
                save_path = default_dir / f"cdp_screenshot_{timestamp}.png"

            # Ensure parent directory exists
            save_path.parent.mkdir(parents=True, exist_ok=True)

            # Resolve to absolute path
            save_path = save_path.resolve()

            # Save the image
            with open(save_path, "wb") as f:
                f.write(img_data)

            return json.dumps({
                "status": "success",
                "saved_path": str(save_path),
                "size_bytes": len(img_data)
            }, ensure_ascii=False)

        except json.JSONDecodeError as e:
            return json.dumps({"status": "error", "msg": f"Invalid JSON: {e}"}, ensure_ascii=False)
        except base64.binascii.Error as e:
            return json.dumps({"status": "error", "msg": f"Invalid base64 data: {e}"}, ensure_ascii=False)
        except Exception as e:
            return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)

    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_network_requests(filter: str = "", limit: int = 50, tab_id: str = "") -> str:
    """Get network requests made by the page using W3C Resource Timing API.

    Args:
        filter: Substring filter to match request URLs (e.g. '/api/', '.json').
        limit: Max number of requests to return (default 50).
        tab_id: Optional tab ID. Uses active tab if empty.
    """
    token = _get_token()
    def _run():
        d = get_driver()
        sessions = _ensure_sessions(d, token=token)
        target_tab_id = tab_id
        if not target_tab_id:
            active_id = d.get_context(token).default_session_id
            target_tab_id = str(active_id) if any(str(s.get("id")) == str(active_id) for s in sessions) else (str(sessions[0]["id"]) if sessions else "")
        js_code = f"""(() => {{
            const entries = performance.getEntriesByType('resource');
            const filterStr = {json.dumps(filter.lower())};
            const results = [];
            for (let i = entries.length - 1; i >= 0 && results.length < {limit}; i--) {{
                const e = entries[i];
                if (filterStr && !e.name.toLowerCase().includes(filterStr)) continue;
                results.push({{
                    url: e.name,
                    type: e.initiatorType,
                    duration_ms: Math.round(e.duration),
                    transfer_size: e.transferSize || 0,
                    start_time: Math.round(e.startTime)
                }});
            }}
            return results.reverse();
        }})()"""
        try:
            res = d.execute_js(js_code, session_id=target_tab_id, token=token)
            data = res.get('data', [])
            return json.dumps({"status": "success", "count": len(data), "requests": data}, ensure_ascii=False)
        except Exception as e:
            return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_console_messages(tab_id: str = "") -> str:
    """Get console messages and uncaught runtime errors from the active tab.

    Args:
        tab_id: Optional tab ID. Uses active tab if empty.
    """
    token = _get_token()
    def _run():
        d = get_driver()
        sessions = _ensure_sessions(d, token=token)
        target_tab_id = tab_id
        if not target_tab_id:
            active_id = d.get_context(token).default_session_id
            target_tab_id = str(active_id) if any(str(s.get("id")) == str(active_id) for s in sessions) else (str(sessions[0]["id"]) if sessions else "")
        js_code = """(() => {
            const logs = window.__cdp_bridge_console_logs || [];
            return {
                title: document.title,
                url: location.href,
                cached_errors: logs.slice(-50),
                total_errors: logs.length
            };
        })()"""
        try:
            res = d.execute_js(js_code, session_id=target_tab_id, token=token)
            return json.dumps({"status": "success", "data": res.get('data', {})}, ensure_ascii=False)
        except Exception as e:
            return json.dumps({"status": "error", "msg": str(e)}, ensure_ascii=False)
    return await asyncio.to_thread(_run)


@mcp.tool()
async def browser_reload_extension() -> str:
    """Reload the Chrome extension to apply updated background/semantic scripts immediately.
    """
    token = _get_token()
    def _run():
        d = get_driver()
        try:
            res = _extension_command(d, {"cmd": "reload"}, timeout=5, token=token)
            return json.dumps(res, ensure_ascii=False)
        except Exception as e:
            return json.dumps({"status": "error", "error": str(e)}, ensure_ascii=False)
    return await asyncio.to_thread(_run)


if __name__ == "__main__":
    mcp.run()


