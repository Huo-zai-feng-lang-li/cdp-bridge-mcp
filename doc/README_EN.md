<p align="center">
  <img src="../images/icon.png" alt="CDP Bridge MCP Icon" width="120" height="120" />
</p>

<h1 align="center">CDP Bridge MCP</h1>

<div align="center">

[![Python](https://img.shields.io/badge/Python-3.10%2B-blue)](https://www.python.org/)
[![MCP](https://img.shields.io/badge/MCP-Browser%20Bridge-green)](https://modelcontextprotocol.io/)
[![Version](https://img.shields.io/badge/version-0.1.42-blue)](https://github.com/Huo-zai-feng-lang-li/cdp-bridge-mcp)
[![GitHub](https://img.shields.io/badge/GitHub-Huo--zai--feng--lang--li%2Fcdp--bridge--mcp-black)](https://github.com/Huo-zai-feng-lang-li/cdp-bridge-mcp)

</div>

<p align="center">A bridge service between MCP clients and real browser sessions. Through a Chromium extension it reuses already-open pages, login state and rendered results, so AI clients can read pages, operate controls, execute JavaScript, take screenshots and navigate.</p>

<p align="center"><a href="../README.md">中文</a> | English · Current version: 0.1.42</p>

## Why CDP Bridge MCP

- **Reuse your logged-in session**: drive tabs that are already open and signed in inside your current Chrome / Chromium browser, reusing existing cookies, page state and rendered results. No cookie export, re-login or account migration.
- **Small extension, no bundled browser**: the v0.1.42 extension package is about 200 KB (measured about 202 KB) and runs in the browser you already use. No Selenium / Playwright, no extra headless browser download and no remote-debugging port.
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

> `uvx cdp-bridge@latest` runs the package published on PyPI. The behavior below describes this repository and includes unreleased changes. To run the current `src/`, use the local command below.

## Available tools

| Group | Tools |
| --- | --- |
| Tabs | `browser_get_tabs`, `browser_new_tab`, `browser_close_tab`, `browser_switch_tab`, `browser_focus_tab` |
| Page reading | `browser_scan`, `browser_execute_js`, `browser_wait` |
| Page interaction | `browser_observe`, `browser_act` |
| Navigation and batch | `browser_navigate`, `browser_batch` |
| Screenshots and diagnostics | `browser_screenshot`, `browser_save_image`, `browser_network_requests`, `browser_console_messages` |
| Extension | `browser_reload_extension` |

Use `browser_observe` refs with `browser_act`. Pass `tab_id` / `switch_tab_id` explicitly, especially when sharing a browser across people, tabs or clients. `browser_switch_tab` changes the MCP default only; `browser_focus_tab` actually activates the tab and focuses its window.

### Acting and handing control back

- Observe first, then act with the same `page_revision` and `ref`. Controls in the viewport come first. The extension’s own pet badge and collar tag are excluded. If you see `truncated: true`, scroll and observe again.
- `browser_observe` recognizes visible `role="option"` choices. Transparent controls are normally excluded. An enabled native single-select dropdown (`<select>`) is eligible only if it overlays separate, visible text in its associated `<label>` and a hit on that text reaches the dropdown.
- Virtual lists can reuse an input for another record. If a record key (`data-row-key`, `data-row-id`, `data-record-id`, `data-item-id`, `data-id` or `data-key`) on the control or an ancestor changes before the write, `fill` with the old `ref` returns `stale` without writing. Missing or reused keys can still lead to a write on the wrong row. Verify the record before and after important writes.
- `click`, `hover` and `press` use native CDP input and need debugger access. `browser_act` works on background tabs without activating them or focusing their windows. Use `fill` for text.
- If the page stays the same and `press` cannot confirm a matching trusted `keydown` on the target after dispatch, it returns `unverified`. Check the actual content or selection and observe again. Do not automatically repeat the keypress.
- Background pointer movement can take about five seconds, even with `wait_ms=0`. A `click` moves the pointer first, then rechecks the original hit point. If a hover menu covers the target, the click stops. To use a menu, `hover` first and verify that it appeared.
- A background tab that has never been shown may receive pointer movement but no click. On `unverified`, check the actual page before proceeding; never retry automatically. When possible, show the page once before leaving it in the background.
- To work in parallel across tabs, send independent concurrent `browser_act` requests, each with its own `tab_id`, `page_revision` and `ref`. Actions on the same tab queue up. Commands inside `browser_batch` still run in order. Parallelism only pays off when the client actually dispatches the requests concurrently: an MCP client that queues tool calls one at a time degrades cross-tab concurrency to serial, with total time roughly the sum of the operations (the bridge stack itself has been measured to run them in parallel). Give each agent session its own client connection when true parallelism is required.
- Click the extension icon and choose “小金牛” (Little Golden Ox, default) or “瑞羊” (Auspicious Sheep) under “操作宠物”. The choice is saved locally and applied to open tabs without reloading.
- The little golden ox symbolizes soaring confidence (牛气冲天). Its 福 charm stands for good fortune. While AI works, it gently breathes, blinks and wags its tail beside a status bubble. Drag the pet or use the arrow keys to move it. Right-click the pet or its tag to switch between the top and bottom of the page.
- Click the ox or focus it with Tab and press Enter. It transforms into a fierce, red-eyed golden dragon with a long body, fangs and four claws on each foot, breathes fire, rattles its chains and flies through blue-violet cloud banks and branching lightning before turning back into the ox. If the AI finishes first, the reminder fades as usual and the dragon completes its flight. The charring fades on its own. These effects never pause or resume AI. Normal work, hover, errors and action receipts never trigger full-screen animations. Pausing, hiding the page, disabling reminders or enabling reduced motion stops the effects. Reduced motion keeps the ox still and leaves the bubble and tag usable.
- Native input keeps the target highlighted until the action reports back; the highlight clears on failure, unverified result or pause, or after about 20 seconds if no reply arrives.
- Before taking over, click the “暂停 AI” (Pause AI) tag below the pet or pause the current tab from the extension popup. The pet closes its eyes and naps with a small Zzz, and the tag becomes an amber “恢复 AI” (Resume AI) button. Pause blocks subsequent writes, closing, navigation and forced focus for that tab; it cannot undo input already dispatched. Read-only `browser_observe` remains available. Click “恢复 AI” manually and observe again.
- Action completion is not business confirmation. Use `browser_wait` for an explicit outcome after saving or submitting. On `requires_observe: true` or an unknown outcome, recheck the page rather than replaying a submission.
- While reminders are enabled, an operated tab title gains `[AI 操作中]`, and a manually paused tab gains `[AI 暂停]`. The original title is restored after the reminder fades; newer titles written by the page are preserved. Tool results strip this internal prefix. The extension icon shows recently active tabs and keeps that number for about 1.5 seconds after an action ends. Turning reminders off removes title prefixes but keeps the recovery control on paused pages.
- Edge waves and pet motion respond when a new action starts, even while the previous success message is still visible. During rapid actions the bubble changes at most about once every 0.7 seconds and shows the result about 0.55–0.7 seconds after the last action. Errors, unverified results and manual pauses still take priority.
- Repeated checks in one `browser_wait` share a single activity indicator. The tab title keeps a static `[AI 操作中]` prefix while only waits are running. Polling intervals and timeouts are unchanged. This requires both the updated server and extension.

## Notes

- `browser_observe` references normally stay valid for 60 seconds on the same page, with the latest 8 `page_revision` sets retained. One call returns at most 150 controls. After `stale`, navigation or a control change, observe again.
- Browser dialogs are non-blocking: `alert` shows a short toast, `confirm` is cancelled and returns `false`, and `prompt` is cancelled and returns `null`.
- `browser_batch` may return `partial` and `failures`; inspect each result. A timeout means no reply arrived before the deadline; commands may already have been delivered, so do not blindly replay clicks, fills or navigation.
- `browser_console_messages` returns a bounded cache of recent `error` / `unhandledrejection` entries (up to 50), not the complete DevTools Console history.
- Multiple clients can share the master bridge (`18765` / `18766`); later instances can proxy in remote mode. MCP sessions can have separate default tabs, but the page itself is shared when targeting the same tab.
- Only connect trusted MCP clients. `browser_reload_extension` reloads the browser extension but does not update the Python MCP process; restart the Python MCP/master bridge process after changing `server.py`, `simphtml.py` or `TMWebDriver.py`. `uvx cdp-bridge@latest` does not read the current workspace.
- When `url` is omitted, `browser_new_tab` opens the master local HTTP server's `/blank` page (immediately scriptable). Both `browser_new_tab` and `browser_navigate` accept only `http(s)` URLs; other schemes return `error` without creating or navigating a tab.
- `browser_navigate` returns `success` when the target URL matches and the document is at least `interactive` (up to ~10 seconds). This does not guarantee HTTP 2xx: a 403 page can also be ready. In extension mode, `data.url` is the actual URL observed at readiness. Top-level `http_status` comes from a browser navigation entry matching that URL. It is `null` for same-URL reloads, fragment-only (`#`) changes or an unknown status.
- If the target URL is not reached or the wait times out, navigation does not return `success` and is not retried. Hash navigation uses native browser behavior without duplicate synthetic `hashchange`/`popstate` events.
- `browser_execute_js` monitors DOM changes for a short interval by default, not arbitrary later updates. Pass `no_monitor: true` for read-only checks or fast loops. Pure JSON arrays/objects are evaluated as JS literals; JSON objects with `cmd` are routed as extension/CDP commands.
- Once a script starts executing, any later error (including `EvalError`, errors mentioning CSP, or a runtime `SyntaxError`) is returned as an error without replaying it through another channel. The bridge switches to CDP only when it can establish that user code has not started (for example, strict CSP blocked function creation), and then executes once. After a side-effecting script fails, verify the actual result instead of retrying automatically.
- `browser_act` defaults to `wait_ms=80`. An explicit `0` skips the normal delay, but `fill` still allows a short interval for readback. Invalid native values roll back without `input`/`change`; a framework reverting the write is reported as unverified. Single-select `fill` accepts an option value or label. `scroll` prefers the nearest scrollable container.
- `browser_wait` returns `status: "error"` immediately on JavaScript `SyntaxError`, and `status: "timeout"` when the condition stays falsy. Once a tab is pinned it always probes at least once (`timeout=0` still means one probe).
- Check JSON `status` (`success` / `error` / `timeout` / `partial`); non-success results set MCP `isError: true`. For `browser_act`, `code` can explain the next step: `stale` — observe again; `blocked` — check the obstruction or focus; `conflict` — let manual edits finish. `input_move_timeout` means the pre-click move was not acknowledged in time; the pointer may still move later. After a timeout or `unverified`, inspect the page rather than automatically retrying or clicking through with scripts.
- Privacy: neither `browser_scan` (HTML or plain text) nor `browser_observe` exposes `password` input values. On strict CSP pages where `unsafe-eval` is blocked, script tools first establish that the script has not run, then execute it once through CDP `Runtime.evaluate`; they never replay code that already started.

## Run locally and test

Offline regression (does not start a browser or bridge service):

```bash
./.venv/Scripts/python.exe -B -c "import sys,unittest; sys.path.insert(0,'src'); suite=unittest.defaultTestLoader.discover('tests', pattern='test*.py'); result=unittest.TextTestRunner(verbosity=2).run(suite); raise SystemExit(not result.wasSuccessful())"
node --test --test-isolation=none tests/*.test.js
```

Optional real-browser E2E (start the local service from current `src` and load the latest extension first). It connects to the existing bridge, uses only its own synthetic tabs, and closes them:

```bash
./.venv/Scripts/python.exe -B tests/e2e_browser.py --run
```

For supervised takeover, `--pause-only` waits for a human to click Pause on the synthetic page and later Resume; the script never substitutes that click.

Start the local MCP service from the current `src`:

```bash
./.venv/Scripts/python.exe -B -c "import sys; sys.path.insert(0,'src'); from cdp_bridge import main; main()"
```

`tests/fixture.html` can be used for manual page-interaction checks in an isolated environment.

## Acknowledgements

Thanks to the upstream author of [Unagi-cq/cdp-bridge-mcp](https://github.com/Unagi-cq/cdp-bridge-mcp) for the open-source contribution.

The browser extension and parts of the code are based on and adapted from [GenericAgent](https://github.com/lsdefine/GenericAgent); thanks to the original author.
