"""Opt-in E2E against the existing localhost bridge; never starts a server or browser.

Run python -B tests/e2e_browser.py --run. Leave the two test tabs alone during sampling.
For a supervised takeover check use --pause-only, or --manual-pause for both.
"""

import argparse
import asyncio
import io
import json
import logging
import math
import re
import statistics
import sys
import time
from contextlib import asynccontextmanager, redirect_stderr
from pathlib import Path

TESTS = Path(__file__).resolve().parent
sys.path.insert(0, str(TESTS.parent / "src"))
from cdp_bridge import server
from mcp.shared.memory import create_connected_server_and_client_session
from _helpers import unwrap_tool

BLANK = "http://127.0.0.1:18766/blank"
LOCAL = f"(location.href === '{BLANK}' || location.href === '{BLANK}#next')"
READY = (f"location.href === '{BLANK}' && document.readyState === 'complete' && "
         "!!document.body && !document.getElementById('bridge-e2e') && !window.e2e")
ACTIVE = f"{LOCAL} && window.e2e && !!document.getElementById('bridge-e2e')"


class ExistingBridge(server.TMWebDriver):
    def _start_local(self):
        # Covers initial connection and automatic promotion after a disconnect.
        raise RuntimeError("Existing bridge required")


class Failure(Exception):
    """Only fixed test names and local diagnostics may reach stdout."""


def check(ok, label):
    if not ok:
        raise Failure(label)


async def call(client, tool, status="success", **kwargs):
    data, is_error = unwrap_tool(await client.call_tool(tool, kwargs))
    if not isinstance(data, dict) or data.get("status") != status:
        known = ("success", "error", "timeout", "partial", "unverified", "blocked", "conflict", "stale", "input_move_timeout")
        code = (data.get("code") or data.get("status")) if isinstance(data, dict) else None
        safe = code if code in known else "unknown"
        raise Failure(f"{tool}: expected {status}, got {safe} (isError={is_error})")
    check(is_error == (status != "success"), f"{tool}: wrong MCP isError")
    return data


def injection():
    markup, source = (TESTS / "e2e_fixture.html").read_text(encoding="utf-8").split("<script>")
    markup = markup[markup.index("<style>"):]
    code = source.strip().removesuffix("</script>")
    return (f"(() => {{ if (!({READY})) return false;"
            f"document.body.insertAdjacentHTML('beforeend', {json.dumps(markup)});"
            "document.title = 'CDP Bridge E2E';"
            f"{code}\nreturn Boolean({ACTIVE}); }})()")


@asynccontextmanager
async def new_tab(client):
    opened = await call(client, "browser_new_tab", url=BLANK)
    ident = opened["result"]["id"]
    check(type(ident) is int and ident > 0, "missing newly created tab ID")
    tab = Tab(client, str(ident))
    try:
        await tab.wait_blank(BLANK)
        yield tab
    finally:
        closed = await call(client, "browser_close_tab", tab_id=tab.id)
        check(closed["closed_tab"] == tab.id, "wrong close acknowledgement")
        print("CLOSED owned test tab", flush=True)


class Tab:
    def __init__(self, client, ident):
        self.client = client
        self.id = ident

    async def wait(self, condition, timeout=4):
        result = await call(self.client, "browser_wait", "success" if timeout else "timeout",
                            switch_tab_id=self.id, condition_js=condition, interval=0.1, timeout=timeout)
        check(result["tab_id"] == self.id and result["attempts"] >= 1, "wait target/attempts")
        if timeout:
            check(result["value"] is True, "wait: expected a true predicate")
        else:
            check(result["attempts"] == 1 and result["value"] is False, "zero-timeout probe")
        return result["attempts"]

    async def wait_blank(self, url):
        # The title seen by main-world JS may carry the active/paused extension prefix.
        await self.wait(READY.replace(BLANK, url))
        page = await call(self.client, "browser_observe", tab_id=self.id, limit=1)
        check(page["tab_id"] == self.id and page["url"] == url and page["title"] == "CDP Bridge Blank",
              "unexpected blank observation or leaked title marker")

    async def execute(self, script, monitor=False):
        options = {} if monitor else {"no_monitor": True}
        result = await call(self.client, "browser_execute_js", script=script, switch_tab_id=self.id, **options)
        check(result["tab_id"] == self.id and not result.get("newTabs"), "unexpected JS target")
        check(("diff" in result) == monitor and ("transients" in result) == monitor, "monitor contract")
        return result

    async def js(self, expr, monitor=False):
        result = await self.execute(f"({ACTIVE}) ? ({expr}) : null", monitor)
        check(result["js_return"] is not None, "lost fixture or missing JS result")
        return result["js_return"]

    async def verify(self, expr, label):
        check(await self.js(expr) is True, label)

    async def observe(self, limit=None):
        options = {} if limit is None else {"limit": limit}
        data = await call(self.client, "browser_observe", tab_id=self.id, **options)
        check(data["tab_id"] == self.id and data["url"] in (BLANK, BLANK + "#next")
              and data["title"] == "CDP Bridge E2E", "unexpected observation target")
        controls = data["controls"]
        self.by_name = {c["name"]: c for c in controls}
        check(not {"暂停", "暂停 AI", "恢复 AI"}.intersection(self.by_name), "HUD leaked into observe")
        self.revision = data["page_revision"]
        check(self.revision and len({c["ref"] for c in controls}) == len(controls), "invalid references")
        return data

    def target(self, name):
        check(name in self.by_name, f"missing control: {name}")
        return self.by_name[name]

    async def act(self, name, action="click", value="", *, wait_ms=None, reject=None):
        options = {} if wait_ms is None else {"wait_ms": wait_ms}
        data = await call(self.client, "browser_act", "error" if reject else "success", tab_id=self.id,
                          page_revision=self.revision, ref=self.target(name)["ref"],
                          action=action, value=value, **options)
        check(not {"_native", "_hidden", "_before_summary", "lines"}.intersection(data), "internal receipt leaked")
        if reject != "paused":
            check(data["tab_id"] == self.id, "unexpected act target")
        if reject in {"stale", "blocked", "unverified", "conflict"}:
            check(data.get("code") == reject, f"{name}: expected {reject}")
        elif reject:
            check(re.search(reject, data.get("error", ""), re.I), f"{name}: expected {reject} reason")
        else:
            check(data["action"] == action and data["target_before"]["name"] == name, f"{name}: wrong receipt")
            if name != "New document":
                check(data["diff"]["title_changed"] is False, f"{name}: HUD changed semantic title diff")
        return data

    async def batch(self, commands):
        pinned = [dict(command, tabId=int(self.id)) for command in commands]
        data = await call(self.client, "browser_batch", tab_id=self.id, commands=pinned)
        check(len(data["results"]) == len(commands), "incomplete batch")
        check(all(row["ok"] is True for row in data["results"]), "batch command failed")
        # Successful CDP input commands need not return a payload. Check DOM effects instead.
        return [row.get("data") for row in data["results"]]


async def form(t):
    await t.observe()
    check(t.target("Locked")["readonly"] is True and t.target("Deny")["disabled"] is True,
          "readonly/disabled metadata")
    options = t.target("Choice")["options"]
    check([(o["label"], o["value"], o["disabled"]) for o in options] == [
        ("Alpha", "a", False), ("乙选项", "b", False), ("Disabled", "c", True)], "select summary")
    text = await t.act("Text", "fill", "中文🙂")
    check(text["target_after"]["value"] == "中文🙂" and not text["requires_observe"], "fill receipt")
    await t.act("Text", "press", "Tab")
    await t.verify("document.activeElement === e2e.$('choice')", "Tab did not move focus")
    selection = await t.act("Choice", "fill", "乙选项")
    check(selection["target_after"]["value"] == "b", "select value receipt")
    await t.act("Text", "press", "Enter")
    await t.verify("e2e.$('text').value === '中文🙂' && e2e.$('choice').value === 'b' && "
                   "e2e.choiceEvents.join() === 'input,change' && e2e.submitted === 1 && "
                   "e2e.keys.flat().join() === 'Tab,true,Enter,true'", "form, events or implicit submit")
    await t.act("Activate", "press", "Enter")
    await t.verify("e2e.key === 1 && e2e.keyTrusted", "Enter did not activate button exactly once")


async def basics(t):
    await t.observe()
    await t.act("Count")
    # Any probe would restart the HUD timer. Let this isolated success settle and fade first.
    await asyncio.sleep(3.5)
    await t.verify("e2e.count === 1 && e2e.trusted === 1 && e2e.preview", "click count, trust or pre-highlight")
    await t.act("Tick")
    await t.act("Shadow")
    await t.act("Scroll", "scroll", "180")
    await t.verify("e2e.$('tick').checked && e2e.shadow === 1 && e2e.shadowTrusted && "
                   "e2e.$('box').scrollTop === 180 && scrollY === 0", "checkbox, shadow or local scroll")


async def invalid(t):
    await t.observe()
    await t.act("Deny", reject="disabled")
    await t.act("Locked", "fill", "changed", reject="read.only")
    await t.act("Number", "fill", "abc", reject="number")
    await t.act("Short", "fill", "over", reject="maxLength")
    await t.act("Choice", "fill", "c", reject="disabled")
    await t.verify("e2e.blockedWrites === 0 && e2e.$('locked').value === 'locked' && "
                   "e2e.$('number').value === '7' && e2e.$('short').value === 'abc' && "
                   "e2e.choiceEvents.length === 2 && e2e.$('choice').value === 'b'", "rejected write changed page")
    await t.js("(e2e.$('stale').replaceWith(e2e.$('stale').cloneNode(true)), true)")
    await t.act("Replace", reject="stale")
    await t.verify("e2e.stale === 0", "stale ref activated replacement")


def mouse(kind, x, y):
    params = {"type": kind, "x": x, "y": y}
    if kind != "mouseMoved":
        params.update(button="left", clickCount=1)
    return {"cmd": "cdp", "method": "Input.dispatchMouseEvent", "params": params}


async def hits(t):
    await t.observe()
    hit, x, y = await t.js("(e2e.$('mask').hidden = false, e2e.hit('under'))")
    check(hit == "mask", "overlay precondition")
    await t.act("Covered", reject="blocked")
    await t.verify("e2e.zoneDown === 0 && e2e.mask === 0 && e2e.under === 0", "blocked click dispatched input")
    await t.batch([mouse(kind, x, y) for kind in ("mouseMoved", "mousePressed", "mouseReleased")])
    await t.verify("e2e.zoneDown === 1 && e2e.mask === 1 && e2e.under === 0", "native control missed mask")
    await t.batch([mouse("mouseMoved", 2, 2)])
    await t.verify("!e2e.menuOpen()", "hover precondition")
    await t.act("Menu", "hover")
    await t.verify("e2e.menuOpen()", "CSS menu did not open")
    await t.batch([mouse("mouseMoved", 2, 2)])


async def conflict(t):
    await t.observe()
    await t.verify("e2e.edit()", "edit precondition")
    await t.act("Edit", "fill", "wrong", reject="conflict")
    await t.act("Count", reject="conflict")
    await t.verify("e2e.count === 1 && document.activeElement === e2e.$('edit') && "
                   "e2e.$('edit').value === '人工修改' && document.activeElement.selectionStart === 0 && "
                   "document.activeElement.selectionEnd === 2", "lost edit, selection or focus")
    await t.observe()
    await t.act("Edit", "fill", "confirmed")
    await t.verify("e2e.$('edit').value === 'confirmed'", "fresh observation did not allow edit")


async def rollbacks(t):
    for n, wait in enumerate((0, None), 1):
        await t.observe()
        receipt = await t.act("Controlled", "fill", "rejected", wait_ms=wait, reject="unverified")
        check(receipt["requires_observe"] and receipt["target_after"]["value"] == "before", "rollback receipt")
        await t.verify(f"e2e.rollback === {n} && e2e.$('controlled').value === 'before'", "25ms rollback")
    await t.observe()
    receipt = await t.act("Swapped", "fill", "rejected", reject="unverified")
    check(receipt["requires_observe"] and receipt["target_after"] is None, "lost fill target receipt")
    await t.verify("e2e.$('swapped').value === 'replacement'", "replacement was overwritten")


async def hud(t):
    await t.observe()
    await t.verify("e2e.hudReady()", "HUD visibility, accessible role or minimum target size")
    await t.verify("['success','error','unverified'].every(k => e2e.outcomes[k])", "missing HUD outcome")
    await t.verify("(e2e.widthsChecked = true, e2e.stableWidth())", "HUD width varies with label")
    await t.verify("!!e2e.activeTitle && e2e.successAfter >= 450 && e2e.restoredAfter - e2e.successAfter >= 1800",
                   "HUD flashed a premature success or lost the title before feedback faded")


async def delayed(t):
    await t.observe()
    start = time.perf_counter()
    await t.act("Delay", wait_ms=300)
    elapsed = (time.perf_counter() - start) * 1000
    check(elapsed >= 290, "explicit 300ms ignored")
    attempts = await t.wait(f"{ACTIVE} && e2e.$('ready').value === 'Ready'")
    await t.verify("e2e.delay === 1 && e2e.$('ready').value === 'Ready'", "delayed action replay or wait")
    await t.wait("false", timeout=0)
    print(f"  explicit 300ms: {elapsed:.1f} ms; 650ms condition: {attempts} probe(s)")


async def navigation(t):
    await t.observe()
    result = await t.act("Jump")
    check(result["diff"]["url_changed"] and result["url_after"] == BLANK + "#next" and
          result["requires_observe"] and result["target_after"] is None, "hash/target mismatch")
    await t.act("Jump", reject="stale")
    await t.verify("location.hash === '#next' && !e2e.$('jump') && e2e.jump === 1", "hash/DOM or replay")


async def monitor(t):
    result = await t.execute(f"{ACTIVE} && e2e.monitor()", monitor=True)
    check(result["js_return"] is True and "Transient sample" in result["transients"], "lost transient")
    check(re.search(r"DOM变化量:\s*[1-9]", result["diff"]), "missing persistent DOM diff")
    await t.verify("e2e.$('notice').textContent === 'Persistent sample'", "persistent change")


async def late_overlay(t):
    await t.batch([mouse("mouseMoved", 2, 2)])
    await check_late_overlay(t)


async def check_late_overlay(t):
    await t.verify("(e2e.$('mask').hidden = true, e2e.hit('under')[0] === 'under')", "late overlay precondition")
    await t.observe()
    await t.js("(e2e.entered = false, e2e.$('under').onmouseover = event => { e2e.entered = event.isTrusted; "
               "e2e.$('mask').hidden = false; }, true)")
    await t.act("Covered", reject="blocked")
    await t.verify("e2e.entered && e2e.hit('under')[0] === 'mask' && "
                   "e2e.zoneDown === 1 && e2e.mask === 1 && e2e.under === 0",
                   "mouseover did not block final mouse-down or a retry clicked")


async def click_effects(t):
    await t.observe()
    once = await t.act("Once")
    check(not once["target_before"]["disabled"] and once["target_after"]["disabled"] is True,
          "receipt ignored disabled state")
    await t.verify("e2e.once === 1 && e2e.$('once').disabled && document.activeElement === e2e.$('text')",
                   "click handler disabled target or changed focus incorrectly")
    await t.act("Once", reject="disabled")
    gone = await t.act("Remove")
    check(gone["requires_observe"] and gone["target_after"] is None and not gone["diff"]["url_changed"],
          "removed click target reported as live")
    await t.verify("e2e.once === 1 && e2e.drop === 1 && !e2e.$('drop')", "removal or replay")


async def mixed_batch(t):
    await t.observe()
    command = {"cmd": "semantic", "method": "act", "action": "click",
               "page_revision": t.revision, "ref": t.target("Count")["ref"]}
    _, receipt, count = await t.batch([mouse("mouseMoved", 2, 2), command,
                                       {"cmd": "js", "code": f"{ACTIVE} && e2e.count"}])
    check(receipt["status"] == "success" and receipt["target_after"]["name"] == "Count"
          and not receipt["requires_observe"] and count == 2, "mixed batch order or receipt")
    await t.verify("e2e.count === 2 && e2e.trusted === 2", "mixed batch replay or untrusted click")


def report(label, values):
    n = len(values)
    median = statistics.median(values)
    p95 = f" p95={sorted(values)[math.ceil(n * .95) - 1]:.1f}" if n >= 20 else ""
    print(f"  {label} ms n={n} median={median:.1f} range={min(values):.1f}-{max(values):.1f}{p95}", flush=True)
    return median


async def timed(values, operation):
    start = time.perf_counter()
    result = await operation
    values.append((time.perf_counter() - start) * 1000)
    return result


async def observe_samples(t, label, n, large=False):
    samples = {1: [], 150: []} if label.startswith("bg") else {None: []}
    await t.js("(e2e.longTasks.length = 0, true)")
    for _ in range(n):
        for limit, times in samples.items():
            data = await timed(times, t.observe(limit))
            check(data["controls"][0]["in_viewport"], "first control off-screen")
            check(len(data["controls"]) == min(limit or 80, data["total_controls"]), "observe limit")
            if large and limit == 150:
                check(data["truncated"] and data["total_controls"] >= 351 and t.target("Pinned")["in_viewport"],
                      "fixed action missing from large observation")
    for limit, times in samples.items():
        report(f"{label} observe/{limit or 'default'}", times)
    tasks = await t.js("e2e.longTasks")
    print(f"  long tasks: n={len(tasks)} max={max(tasks, default=0)}ms")


async def js_samples(t, label, fast_n, monitor_n):
    for enabled, n in ((False, fast_n), (True, monitor_n)):
        times = []
        for _ in range(n):
            ok = await timed(times, t.js("e2e.$('choice').value === 'b'", monitor=enabled))
            check(ok is True, "timed JS result")
        median = report(f"{label} JS monitor={enabled}", times)
        if label == "fg" and enabled:
            check(median < 600, "small-page monitor median >= 600ms")


async def click_samples(t):
    await t.observe()
    count = await t.js("(e2e.armBurst = true, e2e.count)")
    # Let any preceding negative test fade before the uninterrupted click series.
    await asyncio.sleep(5.5)
    for wait, n in ((0, 20), (None, 15)):
        samples = []
        for _ in range(n):
            await timed(samples, t.act("Count", wait_ms=wait))
            count += 1
        report(f"fg click wait={wait if wait is not None else 'default'}", samples)
        if wait == 0:
            await asyncio.sleep(3.5)  # let the final result expire before probing again
            burst = await t.js("e2e.burst")
            print("  burst HUD", {k: v for k, v in burst.items() if type(v) in (bool, int)})
            check(burst["stateChanges"] == 1 and burst["textChanges"] <= 2 and burst.get("continuous")
                  and burst["sent"] and burst["hidden"], "unexpected rapid-click HUD transitions")
            check(burst["min"] == burst["max"] and burst["markerHeld"] and burst["restores"] == 1,
                  "burst HUD width or activity marker changed unexpectedly")
        await t.verify(f"e2e.count === {count} && e2e.trusted === {count}", "timed click count")


async def fill_samples(t, label):
    await t.observe()
    for wait in (0, None):
        samples = []
        for i in range(5 if label == "bg" else 10):
            value = f"{label}-{wait}-{i}"
            receipt = await timed(samples, t.act("Text", "fill", value, wait_ms=wait))
            check(receipt["target_after"]["value"] == value, "timed fill receipt")
        report(f"{label} fill wait={wait if wait is not None else 'default'}", samples)
        check(await t.js("e2e.$('text').value") == value, "timed fill final value")


async def hidden_inputs(t):
    await t.observe()
    count, mouse, keys = await t.js("[e2e.count, e2e.pointerEvents, e2e.keys.length]")
    await t.act("Count")
    await t.verify(f"e2e.pointerEvents > {mouse} && e2e.count === {count + 1} && e2e.trusted === {count + 1} && "
                   "document.hidden && e2e.changes === 1 && !e2e.menuOpen()", "background click count, trust or visibility")
    await t.js("(e2e.$('hover').onmouseenter = event => { e2e.hoverTrusted = event.isTrusted; }, true)")
    await t.act("Menu", "hover")
    await t.verify("e2e.hoverTrusted && e2e.menuOpen() && document.hidden && e2e.changes === 1",
                   "background hover trust, CSS menu or visibility")
    await check_late_overlay(t)
    await t.observe()
    await t.act("Text", "press", "Tab")
    await t.verify(f"e2e.keys.length === {keys + 1} && e2e.keys.at(-1).join() === 'Tab,true' && "
                   "document.activeElement === e2e.$('choice')", "background Tab trust or focus movement")
    await t.verify("e2e.$('box').scrollTop === 180", "background scroll precondition")
    await t.act("Scroll", "scroll", "top")
    await t.verify("e2e.$('box').scrollTop === 0 && scrollY === 0 && document.hidden && e2e.changes === 1",
                   "background scroll target or visibility")
    print("  PASS hidden trusted click, CSS hover, late obstruction, trusted Tab and local scroll without activation")


async def focus_and_click(t):
    count = await t.js("e2e.count")
    result = await call(t.client, "browser_focus_tab", tab_id=t.id)
    check(result["focused_tab"] == t.id, "wrong focus acknowledgement")
    await t.wait(f"{ACTIVE} && !document.hidden && e2e.changes === 2")
    await t.observe()
    await t.act("Count")
    await t.verify(f"e2e.count === {count + 1} && e2e.trusted === {count + 1}", "post-focus click")
    print("  PASS explicit focus, fresh observation, exactly one trusted click")


async def batch_samples(t):
    predicates = ["e2e.$('tick').checked", "e2e.shadow === 1", "e2e.mask === 1", "e2e.under === 0",
                  "e2e.submitted === 1", "e2e.rollback === 2", "e2e.jump === 1", "e2e.stale === 0"]
    commands = [{"cmd": "js", "code": f"{ACTIVE} && ({expr})"} for expr in predicates]
    serial, batched = [], []
    for _ in range(5):
        start = time.perf_counter()
        for expr in predicates:
            await t.verify(expr, "sequential read")
        serial.append((time.perf_counter() - start) * 1000)
    for _ in range(8):
        results = await timed(batched, t.batch(commands))
        check(all(result is True for result in results), "batched read")
    report("bg eight sequential", serial)
    report("bg eight batched", batched)


async def foreground(t):
    await t.verify("!document.hidden && e2e.changes === 0", "foreground precondition")
    await observe_samples(t, "fg", 20)
    await js_samples(t, "fg", 20, 5)
    await click_samples(t)
    await fill_samples(t, "fg")
    await t.verify("!document.hidden && e2e.changes === 0", "foreground samples contaminated")


async def background(t):
    async with new_tab(t.client) as cover:
        check(cover.id != t.id, "duplicate created ID")
        await cover.wait(f"{READY} && !document.hidden")
        await t.wait(f"{ACTIVE} && document.hidden && e2e.changes === 1")
        await t.verify("!!e2e.backgroundTitle", "missing activity marker on background tab")
        await hidden_inputs(t)
        await fill_samples(t, "bg")
        await observe_samples(t, "bg", 10)
        await batch_samples(t)
        check(await t.js("e2e.large()") >= 9350, "large page size")
        await t.verify("e2e.hit('tail')[0] === 'tail'", "pinned action not reachable")
        await observe_samples(t, "bg large", 12, large=True)
        check(len((await t.observe(999))["controls"]) == 150, "hard 150 cap")
        await js_samples(t, "bg large", 8, 3)
        await t.verify("document.hidden && e2e.changes === 1", "background samples contaminated")
        await cover.wait(f"{READY} && !document.hidden")
        await focus_and_click(t)
        await cover.wait(f"{READY} && document.hidden")


async def new_document(t):
    await t.wait(f"{ACTIVE} && !document.hidden")
    destination = BLANK + "?e2e=next"
    await t.js(f"(e2e.$('fresh').href = '{destination}')")
    await t.observe()
    result = await t.act("New document")
    check(result["url_after"] == destination and result["diff"]["url_changed"] and
          result["requires_observe"] and result["target_after"] is None, "new document receipt")
    await t.wait_blank(destination)


async def wait_takeover(t, expected):
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        await t.observe()  # Only observe is allowed while paused.
        if t.target("Takeover")["value"] == expected:
            return
        await asyncio.sleep(0.5)
    raise Failure(f"manual takeover timed out waiting for {expected}")


async def takeover(t):
    focus = await call(t.client, "browser_focus_tab", tab_id=t.id)
    check(focus["focused_tab"] == t.id, "manual tab focus acknowledgement")
    await t.wait(f"{ACTIVE} && !document.hidden")
    await t.js("(e2e.manual = true, e2e.$('notice').textContent = '请手动点击浮标暂停 AI，然后等待提示。', true)")
    print("  Operator: click Pause on the synthetic tab; wait for the page to request Resume.", flush=True)
    await wait_takeover(t, "held")
    await t.act("Count", reject="paused")
    print("  PASS paused observe, refused click. Waiting for manual Resume.", flush=True)
    await wait_takeover(t, "resumed")
    await t.verify("!!e2e.pausedTitle && e2e.stableWidth()", "missing paused title or changing width")
    await t.verify("e2e.count === 0", "action went through during pause")
    await t.act("Count")
    await t.verify("e2e.count === 1 && e2e.trusted === 1", "post-resume click")


CASES = [form, basics, invalid, hits, conflict, rollbacks, hud, delayed, navigation, monitor,
         late_overlay, click_effects, mixed_batch, foreground, background, new_document]


async def suite(client, cases):
    async with new_tab(client) as tab:
        await tab.wait(f"{READY} && !!document.getElementById('cdp-bridge-hud-root')?.shadowRoot")
        check((await tab.execute(injection()))["js_return"] is True, "fixture installation failed")
        for case in cases:
            print(f"RUN  {case.__name__}", flush=True)
            await case(tab)
            print(f"PASS {case.__name__}", flush=True)


async def run(args):
    server.driver = ExistingBridge()
    async with create_connected_server_and_client_session(server.mcp) as client:
        try:
            if not args.pause_only:
                await suite(client, CASES)
            if args.manual_pause or args.pause_only:
                await suite(client, [takeover])
            else:
                print("SKIP human Pause/Resume (run --pause-only with an operator)")
        except Failure as error:
            print(f"FAIL {error}")
            return 1
        except Exception as error:
            print(f"FAIL unexpected {type(error).__name__}; tool payload omitted")
            return 1
    print("PASS requested cases and cleanup")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--run", action="store_true", help="automated cases only")
    mode.add_argument("--manual-pause", action="store_true", help="automated and supervised cases")
    mode.add_argument("--pause-only", action="store_true", help="supervised case only")
    args = parser.parse_args()
    # Do not echo framework diagnostics, remote exceptions, or page contents.
    logging.disable(logging.INFO)
    with redirect_stderr(io.StringIO()):
        try:
            return asyncio.run(run(args))
        except Exception as error:
            print(f"FAIL existing bridge or MCP session unavailable ({type(error).__name__})")
            return 1


if __name__ == "__main__":
    raise SystemExit(main())
