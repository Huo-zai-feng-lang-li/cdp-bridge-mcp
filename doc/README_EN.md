<p align="center">
  <img src="../images/icon.png" alt="CDP Bridge MCP Icon" width="120" height="120" />
</p>

<h1 align="center">CDP Bridge MCP</h1>

<div align="center">

[![Python](https://img.shields.io/badge/Python-3.10%2B-blue)](https://www.python.org/)
[![MCP](https://img.shields.io/badge/MCP-Browser%20Bridge-green)](https://modelcontextprotocol.io/)
[![Version](https://img.shields.io/badge/version-0.1.29-blue)](https://github.com/Huo-zai-feng-lang-li/cdp-bridge-mcp)
[![GitHub](https://img.shields.io/badge/GitHub-Huo--zai--feng--lang--li%2Fcdp--bridge--mcp-black)](https://github.com/Huo-zai-feng-lang-li/cdp-bridge-mcp)

</div>

<p align="center">A bridge service between MCP clients and real browser sessions. Through a Chromium extension it reuses already-open pages, login state and rendered results, so AI clients can read pages, operate controls, execute JavaScript, take screenshots and navigate.</p>

<p align="center"><a href="../README.md">中文</a> | English · Current version: 0.1.29</p>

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
- Multiple MCP clients can share the master bridge (`18765` / `18766`); later instances may proxy it in remote mode. Pass an explicit target tab for concurrent work; commands with lost replies are never replayed automatically.
- Only connect trusted MCP clients. `browser_reload_extension` reloads the browser extension but does not update the Python MCP process; `uvx cdp-bridge@latest` does not read the current workspace.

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
