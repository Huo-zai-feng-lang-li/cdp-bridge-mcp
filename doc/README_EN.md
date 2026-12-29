<p align="center">
  <img src="../images/icon.png" alt="CDP Bridge MCP Icon" width="120" height="120" />
</p>

<h1 align="center">CDP Bridge MCP</h1>

<div align="center">

[![PyPI](https://img.shields.io/pypi/v/cdp-bridge?label=PyPI)](https://pypi.org/project/cdp-bridge/)
[![Python](https://img.shields.io/badge/Python-3.10%2B-blue)](https://www.python.org/)
[![MCP](https://img.shields.io/badge/MCP-Browser%20Bridge-green)](https://modelcontextprotocol.io/)
[![GitHub](https://img.shields.io/badge/GitHub-Unagi--cq%2Fcdp--bridge--mcp-black)](https://github.com/Unagi-cq/cdp-bridge-mcp)

</div>

<p align="center">
CDP Bridge MCP is a bridge service that connects MCP clients to real browser sessions. Through its companion Chromium extension, model clients can access browser pages, list tabs, scan page content, execute JavaScript, capture screenshots, and navigate pages.
</p>

<p align="center">
<a href="../README.md">中文</a> | English
</p>

## Demo Videos

| Search Anthropic updates on Xiaohongshu | Read CSDN author analytics |
| --- | --- |
| [Watch video](https://www.bilibili.com/video/BV1RDRQBrEY7/?p=2) | [Watch video](https://www.bilibili.com/video/BV1RDRQBrEY7/) |

# Introduction

CDP Bridge MCP is designed for scenarios where large language models need to work with a real browser. **Unlike stateless HTTP fetching, it connects to browser pages that are already open and already logged in, so it can reuse the browser's login state, cookies, page state, and rendered frontend result.**

Repository: <https://github.com/Unagi-cq/cdp-bridge-mcp>

> This project is written and distributed in Python.

## Why CDP Bridge MCP?

**Why use CDP Bridge MCP instead of Playwright MCP or Chrome DevTools MCP?**

Playwright MCP and Chrome DevTools MCP are both powerful, but they are more oriented toward workflows such as automated testing, debugging protocols, or newly launched browser instances. CDP Bridge MCP has a different goal: it focuses on letting an LLM directly work with the real browser session you are already using.

- **Reuse real login state**: CDP Bridge MCP connects to browser tabs that are already open and logged in. It can directly use existing cookies, login state, page context, and rendered frontend output. For many account-based websites, there is no need to log in again or manually transfer cookies.
- **Better for everyday browser collaboration**: Playwright is a strong fit for repeatable and scriptable automation workflows. CDP Bridge MCP is better suited for interactive tasks on the user's current page, such as reading, analyzing, checking before clicking, executing scripts, and taking screenshots.
- **Page content is optimized for LLMs**: `browser_scan` simplifies page HTML by filtering scripts, styles, and invisible elements while keeping useful text, controls, and structure, reducing token waste.
- **Lightweight startup flow**: Once published to PyPI, the server can be started with `uvx cdp-bridge`. The browser side only needs the extension to be loaded. There is no need to write Playwright scripts or configure debug parameters for each browser instance.

If your goal is to let a model control a dedicated automation browser, Playwright MCP is a good fit. If your goal is to debug Chrome or work closely with the DevTools protocol, Chrome DevTools MCP is a good fit. If your goal is to let a model read and operate on the real browser page you are currently using, CDP Bridge MCP is closer to that scenario.

## Available Tools

The MCP server currently exposes these tools:

| Tool | Description |
| --- | --- |
| `browser_observe` | List interactive controls on the current or specified tab and return short-lived references |
| `browser_act` | Click, fill, hover, press a key, or scroll using a `browser_observe` reference |
| `browser_new_tab` | Create and open a new browser tab |
| `browser_close_tab` | Close the active MCP tab or a specified tab |
| `browser_get_tabs` | Get connected tabs and the current MCP active tab |
| `browser_scan` | Scan the current tab or a `switch_tab_id` tab as simplified HTML or plain text |
| `browser_execute_js` | Execute JavaScript in the current tab or a `switch_tab_id` tab |
| `browser_switch_tab` | Change the MCP default tab without changing the user's visible Chrome tab |
| `browser_focus_tab` | Activate a specified tab and focus its Chrome window so it is visible to the user |
| `browser_batch` | Run extension/CDP commands in one request; may report `partial` and per-command failures |
| `browser_wait` | Poll a JavaScript condition in the current or `switch_tab_id` tab until true or timeout |
| `browser_navigate` | Navigate the current or specified tab to a URL |
| `browser_screenshot` | Capture a PNG screenshot of the current or specified tab |
| `browser_save_image` | Save `browser_screenshot` JSON/base64 data to an image file |
| `browser_network_requests` | Read Resource Timing requests from the current or specified page |
| `browser_console_messages` | Read cached page errors and unhandled Promise rejections (not the full DevTools Console history) |
| `browser_reload_extension` | Reload the Chrome extension scripts; it does not update the Python MCP process |

Except for `browser_get_tabs`, `browser_new_tab`, `browser_save_image`, and `browser_reload_extension`, `tab_id` or `switch_tab_id` explicitly scopes a call; when omitted, the tool uses that MCP client's active tab. `browser_switch_tab` changes only the MCP default tab, while `browser_focus_tab` also activates the tab and focuses its window. `switch_tab_id` on `browser_scan`, `browser_execute_js`, and `browser_wait` applies only to that call and does not change the default tab. In `browser_batch`, `tab_id` is inherited only by commands that do not provide an explicit `tabId`.

# Usage

## Installation Steps

1. Load the browser extension folder `src/cdp_bridge/tmwd_cdp_bridge` into Chrome or another Chromium-based browser.
2. Configure CDP Bridge MCP in your MCP client.

After that, the MCP server can be used normally. The detailed steps are listed below.

## Load the Browser Extension

In Chrome or another Chromium-based browser:

1. Open `chrome://extensions/`.
2. Enable "Developer mode".
3. Click "Load unpacked".
4. Select the `src/cdp_bridge/tmwd_cdp_bridge` folder.

By default, the extension connects to the local service at `127.0.0.1:18765`.

## Configure MCP

First, install `uv` on your computer.

> `uvx` was officially introduced in uv 0.2.0. If your uv version is lower than 0.2.0, the `uvx` command may not be available. In older versions, similar functionality can be used through `uv tool run`, which is also the underlying behavior of `uvx`.

### Script Test

```bash
uvx cdp-bridge # uv >= 0.2.0
uv tool run # uv < 0.2.0
```

### Standard Configuration

You can configure it in an MCP client like this:

```json
{
  "mcpServers": {
    "cdp-bridge": {
      "command": "uvx",
      "args": ["cdp-bridge"]
    }
  }
}
```

### Claude Code

```bash
claude mcp add cdp-bridge uvx cdp-bridge
```

### Codex

```bash
codex mcp add cdp-bridge uvx cdp-bridge
```

### opencode

Configure it in `~/.config/opencode/opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "cdp-bridge": {
      "type": "local",
      "command": [
        "uvx",
        "cdp-bridge"
      ],
      "enabled": true
    }
  }
}
```

### OpenClaw

You can write the MCP configuration with the OpenClaw CLI:

```bash
openclaw mcp set cdp-bridge '{"command":"uvx","args":["cdp-bridge@latest"]}'
```

Equivalent configuration shape:

```json
{
  "mcp": {
    "servers": {
      "cdp-bridge": {
        "command": "uvx",
        "args": ["cdp-bridge@latest"]
      }
    }
  }
}
```

### Notes

- This project requires Python 3.10 or newer.
- The browser extension has automatic reconnect: after an initial failure it probes the WebSocket service about every five seconds and reconnects after the MCP server is ready. If you see `ERR_CONNECTION_REFUSED`, wait a few seconds.
- Browser automation runs in your real browser session, so only connect MCP clients that you trust.
- References returned by `browser_observe` normally remain valid for 60 seconds on the same page, with the most recent 8 `page_revision` reference sets retained. After navigation, expiry, a changed control, or a `stale` response, call `browser_observe` again. One observe call returns at most 150 controls and may set `truncated: true`.
- Browser dialogs are non-blocking: `alert` becomes a short toast, `confirm` is cancelled and returns `false`, and `prompt` is cancelled and returns `null`. Do not treat them as synchronous user-confirmation dialogs.
- `browser_console_messages` exposes only the extension's cached page `error`/`unhandledrejection` entries (up to 50), not the complete DevTools Console history.
- `browser_batch` may return `status: "partial"`, `failures`, or an overall `error`. Inspect `results` and failed indexes before acting; do not blindly replay a whole batch after a timeout or partial failure. A timeout only means no result arrived before the deadline; writes and navigations may already have been delivered.
- With multiple clients, a later instance may proxy the existing master in remote mode. If the master connection is refused, the process may promote a local listener when the port is available, but a command whose reply was lost is never replayed automatically. Confirm page state before retrying.
- `uvx cdp-bridge@latest` runs the published Python package, not the current workspace `src`. Use the local commands below for workspace regression. `browser_reload_extension` reloads the loaded Chrome extension only; after changing Python MCP source, restart the MCP process.

### Troubleshooting

- **`browser_act` returns `stale`**: the observation expired, the page navigated, or the control changed. Call `browser_observe` again instead of reusing the old `page_revision`/`ref`.
- **`browser_batch` returns `partial` or times out**: this reports per-command results or a transport deadline; it does not mean every command failed. Read `results`, `failures`, and the error text, then retry only items confirmed safe and not already executed. Do not replay a batch containing clicks, fills, or navigation blindly.
- **Extension changes are not visible**: call `browser_reload_extension` or reload the unpacked extension in the extensions page. This does not update the Python MCP process; restart the local MCP process after editing `src/cdp_bridge`. `uvx cdp-bridge@latest` remains the published package.
- **Remote master is unavailable**: if you see `TMWebDriver master unavailable; command was not retried`, check the master and tab connection first. Recovery may promote a local listener, but a lost reply is not automatically resent.
- **Multiple MCP clients**: the master listens on 18765 and 18766. If 18766 accepts connections, a later instance forwards requests through `/link`. If only 18765 is taken, startup reports a port conflict. Check the MCP launch command and service logs.

### Offline regression (current workspace only)

These commands discover and run only stub tests in the current workspace's `tests/` directory, with `src` explicitly added to Python's import path; they do not start a real browser or bridge service:

```bash
./.venv/Scripts/python.exe -B -c "import sys,unittest; sys.path.insert(0,'src'); suite=unittest.defaultTestLoader.discover('tests', pattern='test*.py'); result=unittest.TextTestRunner(verbosity=2).run(suite); raise SystemExit(not result.wasSuccessful())"
node --test --test-isolation=none tests/*.test.js
```

Workspace service startup (uses the current `src`, not the published package):

```bash
./.venv/Scripts/python.exe -B -c "import sys; sys.path.insert(0,'src'); from cdp_bridge import main; main()"
```

This starts the local MCP service; do not run it for offline stub tests. `browser_wait` with `timeout=0` performs one probe within 0.2 seconds and does not enter polling.

For a manual page interaction check, open `tests/fixture.html` on an isolated local HTTP page. It is optional and does not require listing or controlling user processes.

## Acknowledgements

The browser extension and parts of the code in this project are based on and adapted from [GenericAgent](https://github.com/lsdefine/GenericAgent). Thanks to the original author for the open-source work.
