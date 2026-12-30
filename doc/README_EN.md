<p align="center">
  <img src="../images/icon.png" alt="CDP Bridge MCP Icon" width="120" height="120" />
</p>

<h1 align="center">CDP Bridge MCP</h1>

<div align="center">

[![Python](https://img.shields.io/badge/Python-3.10%2B-blue)](https://www.python.org/)
[![MCP](https://img.shields.io/badge/MCP-Browser%20Bridge-green)](https://modelcontextprotocol.io/)
[![Version](https://img.shields.io/badge/version-0.1.31-blue)](https://github.com/Huo-zai-feng-lang-li/cdp-bridge-mcp)
[![GitHub](https://img.shields.io/badge/GitHub-Huo--zai--feng--lang--li%2Fcdp--bridge--mcp-black)](https://github.com/Huo-zai-feng-lang-li/cdp-bridge-mcp)

</div>

<p align="center">A bridge service between MCP clients and real browser sessions. Through a Chromium extension it reuses already-open pages, login state and rendered results, so AI clients can read pages, operate controls, execute JavaScript, take screenshots and navigate.</p>

<p align="center"><a href="../README.md">中文</a> | English · Current version: 0.1.31</p>

## Why CDP Bridge MCP

- **Reuse your logged-in session**: drive tabs that are already open and signed in inside your current Chrome / Chromium browser, reusing existing cookies, page state and rendered results. No cookie export, re-login or account migration.
- **Small extension, no bundled browser**: the v0.1.31 extension package is about 150 KB and runs in the browser you already use. No Selenium / Playwright, no extra headless browser download and no remote-debugging port.
- **Fewer tokens for models**: `browser_scan` returns simplified HTML or plain text; `browser_observe` returns structured controls (role, name, state, bounds and short-lived refs). Everyday reading, clicking and filling use DOM semantics instead of image recognition.
- **One bridge, multiple concurrent clients**: several MCP clients can share the local master bridge, with requests isolated by ID and scoped to tabs. Local benchmark (Chrome, two test tabs, 24 concurrent requests × 3 rounds): 72/72 correct, per-round median latency 78–119 ms; hot control discovery on a 3,200-node page took about 11–17 ms.
- **Local and safe by default**: the bridge communicates over loopback only; browser dialogs are non-blocking and cancel by default instead of confirming on your behalf. Connect only MCP clients you trust.

> Benchmark figures come from one machine, one browser and fixed test pages. Actual speed depends on page complexity, browser environment and network.

## Quick start

Requirements: Python 3.10+, Chrome or another Chromium browser, and an MCP client.

1. Open `chrome://extensions/`, enable Developer mode, click "Load unpacked" and select the `src/cdp_bridge/tmwd_cdp_bridge` folder.
2. Install `uv`, then configure the server in your MCP client:

```json
{
  "mcpServers": {
    "cdp-bridge": {
      "command": "uvx",
      "args": ["cdp-bridge@latest"]
    }
  }
}
```

Claude Code / Codex shortcuts:

```bash
claude mcp add cdp-bridge uvx cdp-bridge@latest
codex mcp add cdp-bridge uvx cdp-bridge@latest
```

For other clients, use `uvx cdp-bridge@latest` as the local MCP command.

3. Start the client and call any tool. The extension retries about every 5 seconds; an initial `ERR_CONNECTION_REFUSED` is normal until the MCP server is running (default port `18765`).

> `uvx cdp-bridge@latest` runs the package published on PyPI. To run the latest code from this repository's `src/`, use the local command below.

## Available tools

| Group | Tools |
| --- | --- |
| Tabs | `browser_get_tabs`, `browser_new_tab`, `browser_close_tab`, `browser_switch_tab`, `browser_focus_tab` |
| Page reading | `browser_scan`, `browser_execute_js`, `browser_wait` |
| Page interaction | `browser_observe`, `browser_act` |
| Navigation and batch | `browser_navigate`, `browser_batch` |
| Screenshots and diagnostics | `browser_screenshot`, `browser_save_image`, `browser_network_requests`, `browser_console_messages` |
| Extension | `browser_reload_extension` |

`browser_act` uses references returned by `browser_observe` and supports click, fill, hover, key press and scroll. Pass `tab_id` / `switch_tab_id` to scope a call to a specific tab.

## Notes

- `browser_observe` references normally stay valid for 60 seconds on the same page, with the latest 8 `page_revision` sets retained. One call returns at most 150 controls. After `stale`, navigation or a control change, observe again.
- Browser dialogs are non-blocking: `alert` shows a short toast, `confirm` is cancelled and returns `false`, and `prompt` is cancelled and returns `null`.
- `browser_batch` may return `partial` and `failures`; inspect each result. A timeout means no reply arrived before the deadline; commands may already have been delivered, so do not blindly replay clicks, fills or navigation.
- `browser_console_messages` returns a bounded cache of recent `error` / `unhandledrejection` entries (up to 50), not the complete DevTools Console history.
- Multiple MCP clients can share the master bridge (`18765` / `18766`); later instances may proxy it in remote mode. **Under concurrent multi-client work always pass an explicit `tab_id` / `switch_tab_id` on every call** (the implicit default tab is shared across sessions and races); commands with lost replies are never replayed automatically.
- Only connect trusted MCP clients. `browser_reload_extension` reloads the browser extension but does not update the Python MCP process; restart the Python MCP/master bridge process after changing `server.py`, `simphtml.py` or `TMWebDriver.py`. `uvx cdp-bridge@latest` does not read the current workspace.
- When `url` is omitted, `browser_new_tab` opens the master local HTTP server's `/blank` page (immediately scriptable). Both `browser_new_tab` and `browser_navigate` accept only `http(s)` URLs; other schemes return `error` without creating or navigating a tab.
- `browser_navigate` returns `success` only after the target URL commits and `document.readyState` reaches at least `interactive` (up to ~10s); unreachable/error pages or timeouts return a non-`success` status without re-sending navigation. Hash navigation uses native browser behavior without duplicate synthetic events.
- `browser_execute_js` defaults to `no_monitor=false` (DOM change monitoring, typically >1s overhead per call); pass `no_monitor: true` for fast loops. Pure JSON array/object strings are evaluated as JS literals; JSON objects with `cmd` are routed as extension/CDP commands.
- `browser_act` `fill` reads back and validates the written value; browser-wiped/clamped values or native constraint failures roll back to the prior value, emit no `input`/`change` events and return `error`. Single-select `fill` accepts option value or label. `scroll` scrolls the target element, its nearest scrollable ancestor, or the window. `click`/`hover`/`press` dispatch untrusted synthetic events (no CSS `:hover`; `press` does not insert text characters—use `fill` for text).
- `browser_wait` returns `status: "error"` immediately on JavaScript `SyntaxError`, and `status: "timeout"` when the condition stays falsy. Once a tab is pinned it always probes at least once (`timeout=0` still means one probe).
- JSON `status` values remain tool-specific: `success` / `error`, plus `failed` (`execute_js`), `partial` (`batch`), `stale` (`act`), and `timeout` (`wait`/`navigate`/`batch`). MCP `isError` is generally `false` for handled tool failures (it is `true` for schema validation errors or unknown tools), so inspect the JSON `status` in the text payload.
- Privacy: neither `browser_scan` (HTML or plain text) nor `browser_observe` exposes `password` input values. On strict CSP pages where `unsafe-eval` is blocked, script tools automatically fall back to CDP `Runtime.evaluate`.

## Run locally and test

Offline regression (does not start a browser or bridge service):

```bash
./.venv/Scripts/python.exe -B -c "import sys,unittest; sys.path.insert(0,'src'); suite=unittest.defaultTestLoader.discover('tests', pattern='test*.py'); result=unittest.TextTestRunner(verbosity=2).run(suite); raise SystemExit(not result.wasSuccessful())"
node --test --test-isolation=none tests/*.test.js
```

Start the local MCP service from the current `src`:

```bash
./.venv/Scripts/python.exe -B -c "import sys; sys.path.insert(0,'src'); from cdp_bridge import main; main()"
```

`tests/fixture.html` can be used for manual page-interaction checks in an isolated environment.

## Acknowledgements

Thanks to the upstream author of [Unagi-cq/cdp-bridge-mcp](https://github.com/Unagi-cq/cdp-bridge-mcp) for the open-source contribution.

The browser extension and parts of the code are based on and adapted from [GenericAgent](https://github.com/lsdefine/GenericAgent); thanks to the original author.
