import asyncio, json, os, time, base64, math
from threading import Event, Lock
from uuid import uuid4
from pathlib import Path
from typing import Any
from contextvars import ContextVar
from zlib import crc32

from mcp.server.fastmcp import FastMCP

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
    default = str(d.get_context(token).default_session_id)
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
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token, tab_id)
        result = _extension_command(
            d, {"cmd": "semantic", "method": "act", "page_revision": page_revision,
                "ref": ref, "action": action, "value": value, "wait_ms": wait_ms},
            tab_id=session_id, timeout=max(10, min(wait_ms, 5000) / 1000 + 8), token=token,
        )
        return json.dumps(result, ensure_ascii=False, default=str)
    return await _run_tool(_run)


@mcp.tool()
async def browser_new_tab(url: str = "about:blank") -> str:
    """Create and open a new browser tab.

    Args:
        url: The URL to open in the new tab (defaults to "about:blank").
    """
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token)
        result = _extension_command(d, {"cmd": "tabs", "method": "create", "url": url}, session_id, 10, token)
        return json.dumps({"status": "success", "result": result}, ensure_ascii=False)
    return await _run_tool(_run)


@mcp.tool()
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
async def browser_get_tabs() -> str:
    """Get all open browser tabs with their IDs, URLs, and titles."""
    def _run(d, sessions, token):
        active = str(_active_session(d, sessions, token)["id"]) if sessions else None
        return json.dumps({
            "tabs": _public_tabs(sessions),
            "active_tab": active,
            "hint": None if sessions else (
                "No http(s) tab has registered. Open an http(s) page, check that the extension "
                "is loaded in this browser and connected to the bridge, then try again."
            ),
        }, ensure_ascii=False)
    return await _run_tool(_run)


@mcp.tool()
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
async def browser_execute_js(script: str, switch_tab_id: str = "", no_monitor: bool = False) -> str:
    """Execute JavaScript in the browser and capture results plus DOM changes.

    Args:
        script: JavaScript code to execute (or JSON command for CDP operations).
        switch_tab_id: Execute on this tab without changing the active MCP tab.
        no_monitor: Skip DOM change monitoring (faster, less info).
    """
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
        result = simphtml.execute_js_rich(code, d, no_monitor=no_monitor, token=token,
                                        session_id=session_id, cancel_event=cancel_event)
        return json.dumps(result, ensure_ascii=False, default=str)
    try:
        return await _run_tool(_run)
    except asyncio.CancelledError:
        cancel_event.set()
        raise


@mcp.tool()
async def browser_switch_tab(tab_id: str) -> str:
    """Switch the active MCP browser tab without changing the visible Chrome tab.

    Args:
        tab_id: The tab ID to switch to (from browser_get_tabs).
    """
    def _run(d, sessions, token):
        session_id, session = _select_tab(d, sessions, token, tab_id, required=True)
        d.get_context(token).default_session_id = session_id
        return json.dumps({
            "status": "success", "active_tab": session_id, "url": session.get("url", ""),
        }, ensure_ascii=False, default=str)
    return await _run_tool(_run)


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
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token, tab_id, required=True)
        try:
            result = _extension_command(d, {"cmd": "tabs", "method": "switch"}, session_id, 10, token)
        except TimeoutError as exc:
            return _error_json(exc, focused_tab=session_id)
        d.get_context(token).default_session_id = session_id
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
        raw = _extension_command(d, {"cmd": "batch", "commands": commands}, session_id, remaining, token)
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


@mcp.tool()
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
    deadline = time.monotonic() + (timeout or 0.2)
    try:
        d, sessions = await asyncio.wait_for(_snapshot(token), timeout or 0.2)
        session_id, _ = _select_tab(d, sessions, token, switch_tab_id)
    except asyncio.TimeoutError:
        return _error_json(TimeoutError("Timed out waiting for a browser tab"), attempts=0, value=None)
    except Exception as exc:
        return _error_json(exc)
    script = _condition_script(condition_js)
    attempts = 0
    value = error = None
    while (remaining := deadline - time.monotonic()) > 0:
        attempts += 1
        try:
            probe = asyncio.to_thread(d.execute_js, script, timeout=min(remaining, 5), token=token, session_id=session_id)
            value, error = _driver_data(await asyncio.wait_for(probe, remaining)), None
            # Unlike Python, JavaScript considers empty arrays and objects truthy.
            if (isinstance(value, (dict, list)) or value) and time.monotonic() <= deadline:
                return json.dumps({"status": "success", "value": value, "attempts": attempts, "tab_id": session_id},
                                  ensure_ascii=False, default=str)
        except Exception as exc:
            value, error = None, str(exc) or type(exc).__name__
        remaining = deadline - time.monotonic()
        if timeout == 0 or remaining <= 0:
            break
        await asyncio.sleep(min(max(interval, 0.1), remaining))
    return json.dumps({"status": "timeout", "value": value, "error": error, "attempts": attempts,
                       "tab_id": session_id}, ensure_ascii=False, default=str)


@mcp.tool()
async def browser_navigate(url: str, tab_id: str = "") -> str:
    """Navigate the active tab or a specified tab to a URL.

    Args:
        url: The URL to navigate to.
        tab_id: Optional tab ID to navigate. Uses active tab if empty.
    """
    def _run(d, sessions, token):
        session_id, session = _select_tab(d, sessions, token, tab_id)
        # A lost reply does not mean navigation failed. Choose the transport before sending.
        try:
            if session.get("type") == "http":
                result = _driver_data(d.jump(url, timeout=10, token=token, session_id=session_id))
            else:
                cmd = {"cmd": "tabs", "method": "navigate", "url": url}
                result = _extension_command(d, cmd, session_id, 10, token)
        except Exception as exc:
            return _error_json(exc, tab_id=session_id)
        return json.dumps({
            "status": "success", "msg": f"Navigating tab {session_id} to {url}",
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


@mcp.tool()
async def browser_screenshot(tab_id: str = "") -> str:
    """Take a screenshot of the active tab (returns base64 PNG).

    Args:
        tab_id: Optional tab ID to screenshot. Uses active tab if empty.
    """
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token, tab_id)
        cmd = {"cmd": "cdp", "method": "Page.captureScreenshot", "params": {"format": "png"}}
        data = _extension_command(d, cmd, session_id, token=token)
        payload = data.get("data") if isinstance(data, dict) else None
        image_format, _ = _decode_screenshot(payload)
        return json.dumps({"status": "success", "format": image_format, "base64": payload}, ensure_ascii=False)
    return await _run_tool(_run)


@mcp.tool()
async def browser_save_image(screenshot_json_str_or_file: str, output_path: str = "") -> str:
    """Save base64 screenshot data as PNG or legacy JPEG.

    Args:
        screenshot_json_str_or_file: JSON output from browser_screenshot tool, or path to a JSON file containing the screenshot data.
        output_path: Output PNG file path or directory. Behavior:
            - Existing directory: save with a unique timestamped filename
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
            if not content.lstrip().startswith(("{", "[")):
                candidate = Path(content).expanduser()
                try:
                    if candidate.is_file():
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

            image_format, img_data = _decode_screenshot(data.get("base64"))

            # Determine output path
            env_dir = os.environ.get("CDP_BRIDGE_SCREENSHOT_DIR")
            default_dir = Path(env_dir).expanduser() if env_dir else (Path.cwd() / "cdp_bridge_screenshots")
            default_dir.mkdir(parents=True, exist_ok=True)
            timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            generated = True
            if output_path:
                output_candidate = Path(output_path).expanduser()
                if not output_candidate.is_absolute():
                    output_candidate = default_dir / output_candidate
                save_path = output_candidate.resolve()
                generated = save_path.is_dir()
                if not generated and not save_path.parent.exists():
                    return json.dumps({
                        "status": "error", "msg": f"Parent directory does not exist: {save_path.parent}"
                    }, ensure_ascii=False)
            else:
                save_path = default_dir.resolve()
            if generated:
                save_path /= f"cdp_screenshot_{timestamp}_{uuid4().hex[:12]}.{image_format}"
            with open(save_path, "xb" if generated else "wb") as f:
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
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token, tab_id)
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
        data = _driver_data(d.execute_js(js_code, session_id=session_id, token=token))
        if not isinstance(data, list):
            raise RuntimeError("Invalid network timing response")
        return json.dumps({"status": "success", "count": len(data), "requests": data}, ensure_ascii=False)
    return await _run_tool(_run)


@mcp.tool()
async def browser_console_messages(tab_id: str = "") -> str:
    """Get console messages and uncaught runtime errors from the active tab.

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
                total_errors: logs.length
            };
        })()"""
        data = _driver_data(d.execute_js(js_code, session_id=session_id, token=token))
        if not isinstance(data, dict):
            raise RuntimeError("Invalid console response")
        return json.dumps({"status": "success", "data": data}, ensure_ascii=False)
    return await _run_tool(_run)


@mcp.tool()
async def browser_reload_extension() -> str:
    """Reload the Chrome extension to apply updated background/semantic scripts immediately.
    """
    def _run(d, sessions, token):
        session_id, _ = _select_tab(d, sessions, token)
        res = _extension_command(d, {"cmd": "reload"}, session_id, timeout=5, token=token)
        return json.dumps(res, ensure_ascii=False)
    return await _run_tool(_run)


if __name__ == "__main__":
    mcp.run()
