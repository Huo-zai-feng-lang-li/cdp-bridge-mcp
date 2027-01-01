"""Offline MCP contract tests. No driver instance, browser or filesystem I/O."""

import asyncio
import json
import tempfile
import threading
import unittest
from contextvars import ContextVar
from pathlib import Path
from contextlib import ExitStack
from types import SimpleNamespace
from unittest.mock import Mock, mock_open, patch

from cdp_bridge import server
from mcp.types import CallToolResult, ImageContent, TextContent
try:
    from _helpers import unwrap_json, unwrap_tool
except ImportError:
    from tests._helpers import unwrap_json, unwrap_tool

PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
JPEG = "/9j/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAJgABAAAAAAAAAAAAAAAAAAAAABABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAAPwA//9k="


class DriverInitTests(unittest.IsolatedAsyncioTestCase):
    async def test_concurrent_first_use_constructs_one_driver(self):
        started = threading.Barrier(4, timeout=3)
        release = threading.Event()

        def get():
            started.wait()
            return server.get_driver()

        def construct(**kwargs):
            release.wait(0.1)  # Allow competing callers to enter while construction blocks.
            return object()

        with patch.object(server, "driver", None), patch.object(server, "TMWebDriver", side_effect=construct) as factory:
            drivers = await asyncio.gather(*(asyncio.to_thread(get) for _ in range(4)))
            self.assertEqual(factory.call_count, 1)
            self.assertTrue(all(d is drivers[0] for d in drivers))

    async def test_failed_initialization_is_retryable_and_reported_as_json(self):
        replacement = object()
        with patch.object(server, "driver", None), patch.object(server, "TMWebDriver", side_effect=[RuntimeError("busy"), replacement]):
            result = unwrap_json(await server.browser_new_tab())
            self.assertEqual(result["status"], "error")
            self.assertIn("busy", result["msg"])
            self.assertIs(server.get_driver(), replacement)


class ServerTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.driver = Mock(spec=server.TMWebDriver)
        self.ctx = SimpleNamespace(default_session_id="22")
        self.driver.get_context.return_value = self.ctx
        self.tabs = [{"id": str(i), "url": "https://example.test/", "type": "ext_ws"} for i in (11, 22)]
        self.driver.get_all_sessions.return_value = self.tabs
        self.driver.execute_js.return_value = {"data": {"ok": True}}
        p = patch.object(server, "driver", self.driver)
        p.start()
        self.addCleanup(p.stop)

    async def call_tool(self, tool, *args, **kwargs):
        return unwrap_json(await tool(*args, **kwargs))

    async def call_raw(self, tool, *args, **kwargs):
        return await tool(*args, **kwargs)

    async def call_with_meta(self, tool, *args, **kwargs):
        return unwrap_tool(await tool(*args, **kwargs))

    def assert_route(self, expected):
        args, kwargs = self.driver.execute_js.call_args
        self.assertEqual(kwargs["session_id"], expected)
        self.assertEqual(json.loads(args[0])["tabId"], int(expected))

    async def test_default_and_explicit_routes_use_one_snapshot(self):
        self.driver.execute_js.side_effect = [
            {"data": {"id": 33}}, {"data": {"closed_tab_id": 11}},
            {"data": {"status": "success"}}, {"data": {"status": "success"}},
            {"data": {"id": 11}},
            {"data": {"result": {"value": {"href": "https://example.test/", "ready": "complete"}}}},
            {"data": {"data": PNG}},
            {"data": []}, {"data": "reloading extension"},
        ]
        for tool, args, kwargs, target in [
            (server.browser_new_tab, (), {}, "22"),
            (server.browser_close_tab, (), {"tab_id": "11"}, "11"),
            (server.browser_observe, (), {"tab_id": "11"}, "11"),
            (server.browser_act, ("v1", "r1", "click"), {}, "22"),
            (server.browser_navigate, ("https://example.test/",), {"tab_id": "11"}, "11"),
            (server.browser_screenshot, (), {}, "22"),
            (server.browser_batch, ([],), {"tab_id": "11"}, "11"),
            (server.browser_reload_extension, (), {}, "22"),
        ]:
            with self.subTest(tool=tool.__name__):
                self.driver.reset_mock()
                result = await self.call_tool(tool, *args, **kwargs)
                if isinstance(result, dict):
                    self.assertEqual(result["status"], "success")
                self.assert_route(target)
                self.assertEqual(self.driver.get_all_sessions.call_count, 1)
                self.assertEqual(self.ctx.default_session_id, "22")

    async def test_act_default_and_explicit_wait_are_sent_unchanged(self):
        self.driver.execute_js.return_value = {"data": {"status": "success"}}
        for wait in (None, 0, 45, 300, 5000):
            with self.subTest(wait=wait):
                kwargs = {} if wait is None else {"wait_ms": wait}
                await self.call_tool(server.browser_act, "v", "r", "fill", **kwargs)
                sent = json.loads(self.driver.execute_js.call_args.args[0])
                self.assertEqual(sent["wait_ms"], 80 if wait is None else wait)

    async def test_pointer_timeout_covers_background_action_and_settle_without_replaying(self):
        self.driver.execute_js.return_value = {"timed_out": True}
        for action in ("click", "hover", "press"):
            for wait_ms in (0, 5000):
                with self.subTest(action=action, wait_ms=wait_ms):
                    self.driver.reset_mock()
                    result = await self.call_tool(server.browser_act, "v", "r", action, tab_id="11", wait_ms=wait_ms)
                    self.assertEqual(result["status"], "timeout")
                    self.driver.execute_js.assert_called_once()
                    self.assert_route("11")
                    timeout = self.driver.execute_js.call_args.kwargs["timeout"]
                    if action == "press":
                        self.assertEqual(timeout, max(10, 8 + wait_ms / 1000))
                    else:
                        self.assertGreater(timeout, 15 + wait_ms / 1000)

    async def test_scan_and_execute_use_pinned_target_even_with_stale_default(self):
        self.ctx.default_session_id = "99"
        with patch.object(server.simphtml, "get_html", return_value="page") as scan:
            result = await self.call_tool(server.browser_scan, switch_tab_id="22")
            self.assertEqual(scan.call_args.kwargs["session_id"], "22")
            self.assertEqual(result["metadata"]["active_tab"], "22")
            self.driver.get_all_sessions.assert_called_once()
        with patch.object(server.simphtml, "execute_js_rich", return_value={}) as execute:
            await self.call_tool(server.browser_execute_js, "2 + 2")
            self.assertEqual(execute.call_args.kwargs["session_id"], "11")
        self.assertEqual((await self.call_tool(server.browser_get_tabs))["active_tab"], "11")
        self.assertEqual(self.ctx.default_session_id, "99")
        self.assertEqual(self.tabs[0]["type"], "ext_ws")

    async def test_unknown_tabs_never_fall_back(self):
        for tool in [server.browser_network_requests, server.browser_console_messages, server.browser_screenshot,
                     server.browser_focus_tab, server.browser_close_tab, server.browser_observe]:
            with self.subTest(tool=tool.__name__):
                self.driver.execute_js.reset_mock()
                result = await self.call_tool(tool, tab_id="99")
                self.assertEqual(result["status"], "error")
                self.driver.execute_js.assert_not_called()

    async def test_only_explicit_successful_switch_or_focus_moves_default(self):
        for response, status in [({"timed_out": True}, "timeout"), ({"closed": 1}, "error"),
                                 ({"data": {"ok": False, "error": "failed"}}, "error")]:
            with self.subTest(response=response):
                self.driver.execute_js.return_value = response
                result = await self.call_tool(server.browser_focus_tab, "11")
                self.assertEqual(result["status"], status)
                self.assertEqual(self.ctx.default_session_id, "22")
        self.driver.execute_js.return_value = {"data": {"ok": True}}
        await self.call_tool(server.browser_focus_tab, "11")
        self.assertEqual(self.ctx.default_session_id, "11")
        await self.call_tool(server.browser_switch_tab, "22")
        self.assertEqual(self.ctx.default_session_id, "22")

    async def test_handshake_is_bounded_and_session_errors_are_json(self):
        self.driver.get_all_sessions.side_effect = [[], self.tabs]
        self.driver.execute_js.return_value = {"data": {"closed_tab_id": 22}}
        with patch.object(server.asyncio, "sleep"):
            result = await self.call_tool(server.browser_close_tab)
        self.assertEqual(result["closed_tab"], "22")
        self.driver.get_all_sessions.side_effect = ConnectionError("offline")
        for tool in (server.browser_get_tabs, server.browser_observe, server.browser_scan, server.browser_console_messages):
            with self.subTest(tool=tool.__name__):
                result = await self.call_tool(tool)
                self.assertEqual(result["status"], "error")
                self.assertIn("offline", str(result))

    async def test_driver_reload_and_errors_are_not_successful_tool_results(self):
        for response in [{"closed": 1, "result": "reloading"}, {"error": "lost"}, ConnectionError("lost")]:
            for tool, args in [(server.browser_console_messages, ()), (server.browser_network_requests, ()),
                               (server.browser_screenshot, ()), (server.browser_new_tab, ()),
                               (server.browser_close_tab, ()), (server.browser_observe, ()),
                               (server.browser_act, ("v", "r", "click")), (server.browser_batch, ([],))]:
                with self.subTest(response=response, tool=tool.__name__):
                    self.driver.execute_js.side_effect = [response]
                    result = await self.call_tool(tool, *args)
                    self.assertEqual(result["status"], "error")

    async def test_no_replay_of_unconfirmed_navigation(self):
        for response, status in [({"timed_out": True, "result": "no reply"}, "timeout"),
                                 ({"closed": 1}, "error"), (ConnectionError("lost"), "error")]:
            with self.subTest(response=response):
                self.driver.execute_js.reset_mock()
                self.driver.execute_js.side_effect = [response]
                result = await self.call_tool(server.browser_navigate, "https://example.test/")
                self.assertEqual(result["status"], status)
                self.driver.execute_js.assert_called_once()
                self.driver.jump.assert_not_called()

    async def test_legacy_navigation_checks_jump_response(self):
        self.tabs[1]["type"] = "http"
        self.driver.jump.return_value = {"timed_out": True}
        result = await self.call_tool(server.browser_navigate, "https://example.test/")
        self.assertEqual(result["status"], "timeout")
        self.assertEqual(self.driver.jump.call_args.kwargs["session_id"], "22")
        self.driver.execute_js.assert_not_called()

    async def test_wait_uses_js_truthiness_and_ignores_driver_messages(self):
        for response, status in [({"data": []}, "success"), ({"data": {}}, "success"),
                                 ({"data": 0}, "timeout"), ({"data": ""}, "timeout"),
                                 ({"data": False}, "timeout"), ({"data": None}, "timeout"),
                                 ({"closed": 1, "result": "reloaded"}, "timeout"),
                                 ({"timed_out": True, "result": "expired"}, "timeout")]:
            with self.subTest(response=response):
                self.driver.execute_js.return_value = response
                result = await self.call_tool(server.browser_wait, "ready()", timeout=0)
                self.assertEqual(result["status"], status)
                self.assertEqual(result["attempts"], 1)
                self.assertEqual(result["tab_id"], "22")
                self.assertNotIn("hud_wait", self.driver.execute_js.call_args.kwargs)

    async def test_wait_hud_tracks_actual_budget_across_probes(self):
        now = [0.0]
        delays = []
        async def sleep(delay):
            delays.append(delay)
            now[0] += delay + 0.125  # Include scheduling lag, not just the requested sleep.

        self.driver.execute_js.side_effect = [{"data": False}, {"data": True}]
        clock = SimpleNamespace(monotonic=lambda: now[0])
        with patch.object(server, "time", clock), patch.object(server.asyncio, "sleep", sleep):
            result = await self.call_tool(server.browser_wait, "ready()", timeout=6.0005, interval=0.01)
        self.assertEqual(result, {"status": "success", "value": True, "attempts": 2, "tab_id": "22"})
        self.assertEqual(delays, [0.1])
        first, second = self.driver.execute_js.call_args_list
        wait_id = first.kwargs["hud_wait"]["id"]
        self.assertRegex(wait_id, r"^[0-9a-f]{32}$")
        for call, remaining in ((first, 6001), (second, 5776)):
            self.assertEqual(call.args, ("ready()",))
            self.assertEqual(call.kwargs["timeout"], 5)
            self.assertEqual(call.kwargs["hud_wait"], {"id": wait_id, "remainingMs": remaining, "intervalMs": 100})

    async def test_wait_hud_bounds_and_id_are_per_wait(self):
        with patch.object(server.asyncio, "sleep", side_effect=AssertionError("unexpected retry")):
            await self.call_tool(server.browser_wait, "ready()", timeout=1e308, interval=1e308)
        await self.call_tool(server.browser_wait, "ready()", timeout=1e-12, interval=0.1235)
        huge, tiny = (c.kwargs["hud_wait"] for c in self.driver.execute_js.call_args_list)
        self.assertNotEqual(huge["id"], tiny["id"])
        self.assertEqual((huge["remainingMs"], huge["intervalMs"]), (2147483647, 2147483647))
        self.assertEqual((tiny["remainingMs"], tiny["intervalMs"]), (1, 124))

    async def test_wait_cannot_switch_tabs_or_start_a_late_probe(self):
        def check(*args, **kwargs):
            self.ctx.default_session_id = "11"
            return {"data": False}
        self.driver.execute_js.side_effect = check
        result = await self.call_tool(server.browser_wait, "ready()", timeout=0.01, interval=0.1)
        self.driver.execute_js.assert_called_once()
        self.assertLessEqual(self.driver.execute_js.call_args.kwargs["timeout"], 0.01)
        self.assertEqual(self.driver.execute_js.call_args.kwargs["session_id"], "22")
        self.assertEqual(result["tab_id"], "22")
        self.assertEqual(result["status"], "timeout")

    async def test_wait_retries_until_requested_tab_registers(self):
        late = dict(self.tabs[0], id="33", url="https://example.test/late")
        self.driver.get_all_sessions.side_effect = [self.tabs, [*self.tabs, late]]
        now = [0.0]
        clock = SimpleNamespace(monotonic=lambda: now[0])
        async def sleep(delay):
            now[0] += delay
        with patch.object(server, "time", clock), patch.object(server.asyncio, "sleep", sleep):
            result = await self.call_tool(server.browser_wait, "ready()", timeout=1, interval=0.1, switch_tab_id="33")
        self.assertEqual(result["status"], "success")
        self.assertEqual(result["tab_id"], "33")
        self.assertEqual(result["attempts"], 1)
        self.assertEqual(self.driver.execute_js.call_args.kwargs["session_id"], "33")
        self.assertEqual(self.driver.get_all_sessions.call_count, 2)

    async def test_wait_reports_missing_tab_after_timeout_budget(self):
        self.driver.get_all_sessions.return_value = self.tabs
        now = [0.0]
        clock = SimpleNamespace(monotonic=lambda: now[0])
        async def sleep(delay):
            now[0] += delay
        with patch.object(server, "time", clock), patch.object(server.asyncio, "sleep", sleep):
            result = await self.call_tool(server.browser_wait, "ready()", timeout=0.5, interval=0.1, switch_tab_id="33")
        self.assertEqual(result["status"], "error")
        self.assertIn("not found or disconnected", result["msg"])
        self.assertIn("not found or disconnected", result["error"])
        self.assertNotIn("attempts", result)
        self.driver.execute_js.assert_not_called()
        self.assertGreaterEqual(self.driver.get_all_sessions.call_count, 2)

    async def test_batch_recognizes_nested_failures_but_not_js_payload_fields(self):
        commands = [{"cmd": "semantic"}, {"cmd": "cdp", "tabId": 11}, {"cmd": "js"}, {"cmd": "js"}]
        rows = [{"ok": True, "data": {"status": "stale", "error": "expired"}},
                {"ok": True, "data": {"exceptionDetails": {"text": "Uncaught"}}},
                {"ok": True, "data": {"status": "error"}}, {"ok": False, "error": "failed"}]
        self.driver.execute_js.return_value = {"data": rows}
        result = await self.call_tool(server.browser_batch, commands)
        self.assertEqual(result["status"], "partial")
        self.assertEqual([i["index"] for i in result["failures"]], [0, 1, 3])
        self.assertEqual(result["results"], rows)
        self.assertEqual(json.loads(self.driver.execute_js.call_args.args[0])["commands"], commands)

    async def test_batch_rejects_malformed_or_incomplete_results(self):
        for raw in ([], None, "error", [None], {"error": "failed"}, {"results": []}):
            with self.subTest(raw=raw):
                self.driver.execute_js.return_value = {"data": raw}
                result = await self.call_tool(server.browser_batch, [{"cmd": "cdp"}])
                self.assertNotEqual(result["status"], "success")

    async def test_screenshot_requires_actual_image_payload(self):
        for malformed in ({}, {"data": None}, {"data": ""}, {"data": "not an image"},
                          {"data": "YWJj"}, {"data": JPEG[:-4]}, {"data": PNG[:-4]},
                          {"data": PNG.replace("mNk", "mNl")}):
            with self.subTest(malformed=malformed):
                self.driver.execute_js.return_value = {"data": malformed}
                result = await self.call_tool(server.browser_screenshot)
                self.assertEqual(result["status"], "error")
        self.driver.execute_js.return_value = {"data": {"data": PNG}}
        raw = await self.call_raw(server.browser_screenshot)
        self.assertIsInstance(raw, CallToolResult)
        self.assertFalse(raw.isError)
        imgs = [c for c in raw.content if isinstance(c, ImageContent)]
        self.assertEqual(len(imgs), 1)
        self.assertEqual(imgs[0].data, PNG)
        self.assertEqual(imgs[0].mimeType, "image/png")
        result = unwrap_json(raw)
        self.assertEqual(result["status"], "success")
        self.assertEqual(result["format"], "png")
        self.assertNotIn("base64", result)
        self.assertLess(len(json.dumps(result)), 600)
        with_b64 = await self.call_tool(server.browser_screenshot, include_base64=True)
        self.assertEqual(with_b64["base64"], PNG)

    async def test_json_command_routes_monitor_and_rejects_conflicts(self):
        script = json.dumps({"cmd": "cdp", "method": "DOM.getDocument", "tabId": 11})
        with patch.object(server.simphtml, "execute_js_rich", return_value={}) as execute:
            result = await self.call_tool(server.browser_execute_js, script, switch_tab_id="22")
            self.assertEqual(result["status"], "error")
            execute.assert_not_called()
            await self.call_tool(server.browser_execute_js, script)
            self.assertEqual(execute.call_args.kwargs["session_id"], "11")
            await self.call_tool(server.browser_execute_js, '{"cmd":"tabs","method":"switch","tabId":"11"}')
            self.assertEqual(json.loads(execute.call_args.args[0])["tabId"], 11)

    async def test_auto_names_do_not_overwrite_and_explicit_path_keeps_its_name(self):
        screenshot = json.dumps({"base64": PNG})
        sink = mock_open()
        with (patch.object(server, "os", SimpleNamespace(environ={})),
              patch.object(server, "open", sink, create=True),
              patch.object(server.Path, "mkdir"), patch.object(server.Path, "is_dir", return_value=False),
              patch.object(server.Path, "exists", return_value=True),
              patch.object(server.Path, "resolve", lambda path: path),
              patch("datetime.datetime") as dt):
            dt.now.return_value.strftime.return_value = "20260601_123456"
            first = await self.call_tool(server.browser_save_image, screenshot)
            second = await self.call_tool(server.browser_save_image, screenshot)
            explicit = await self.call_tool(server.browser_save_image, screenshot, "fixed.png")
            self.driver.execute_js.return_value = {"data": {"data": JPEG}}
            legacy = await self.call_tool(server.browser_screenshot, include_base64=True)
            archived = await self.call_tool(server.browser_save_image, json.dumps({"result": json.dumps(legacy)}))
        self.assertEqual(legacy["format"], "jpeg")
        self.assertTrue(archived["saved_path"].endswith(".jpeg"))
        sink.return_value.write.assert_called_with(server.base64.b64decode(JPEG))
        self.assertNotEqual(first["saved_path"], second["saved_path"])
        self.assertEqual(server.Path(explicit["saved_path"]).name, "fixed.png")
        self.assertEqual([c.args[1] for c in sink.call_args_list], ["xb", "xb", "wb", "xb"])

    async def test_cancelled_handshake_cannot_submit_an_action_later(self):
        loop = asyncio.get_running_loop()
        started = asyncio.Event()
        release = threading.Event()

        def sessions(**kwargs):
            loop.call_soon_threadsafe(started.set)
            release.wait(2)
            return self.tabs

        self.driver.get_all_sessions.side_effect = sessions
        task = asyncio.create_task(server.browser_close_tab())
        await asyncio.wait_for(started.wait(), timeout=2)
        task.cancel()
        try:
            with self.assertRaises(asyncio.CancelledError):
                await task
        finally:
            release.set()
        await loop.shutdown_default_executor()
        self.driver.execute_js.assert_not_called()

    async def test_execute_js_only_silences_monitors_and_keeps_new_tabs(self):
        tabs = [{"id": 33, "url": "https://new.test/"}]
        self.driver.execute_js.side_effect = [
            {"data": "before"}, {"data": 1, "newTabs": tabs}, {"data": {"transients": ["opened"]}},
        ]
        result = await self.call_tool(server.browser_execute_js, "openTab()")
        before, script, stop = self.driver.execute_js.call_args_list
        self.assertIs(before.kwargs["hud_silent"], True)
        self.assertEqual(script.args[0], "openTab()")
        self.assertNotIn("hud_silent", script.kwargs)
        self.assertIs(stop.kwargs["hud_silent"], True)
        self.assertIn('"texts"', stop.args[0])
        self.assertEqual(result, {"status": "success", "js_return": 1, "tab_id": "22",
                                  "newTabs": tabs, "transients": ["opened"]})

    async def test_cancel_during_baseline_never_dispatches_user_script(self):
        loop = asyncio.get_running_loop()
        started = asyncio.Event()
        release = threading.Event()

        def baseline(*args, **kwargs):
            loop.call_soon_threadsafe(started.set)
            release.wait(2)
            return {"data": "<body>baseline</body>"}

        self.driver.execute_js.side_effect = baseline
        task = asyncio.create_task(server.browser_execute_js("userAction()"))
        await asyncio.wait_for(started.wait(), timeout=2)
        task.cancel()
        try:
            with self.assertRaises(asyncio.CancelledError):
                await task
        finally:
            release.set()
        await loop.shutdown_default_executor()
        calls = [c.args[0] for c in self.driver.execute_js.call_args_list]
        self.assertEqual(2, len(calls))
        self.assertNotIn("userAction()", calls)
        self.assertIn("discard", calls[-1])
        self.assertTrue(all(c.kwargs.get("hud_silent") is True for c in self.driver.execute_js.call_args_list))

    async def test_wait_single_probe_budget_and_js_literals_match_driver_protocol(self):
        def probe(script, **kwargs):
            if kwargs["timeout"] <= 0:
                raise ValueError("timeout must be finite and positive")
            return {"data": json.loads(script[1:-1])}

        self.driver.execute_js.side_effect = probe
        for literal in ("[]", "{}"):
            with self.subTest(literal=literal):
                result = await self.call_tool(server.browser_wait, literal, timeout=0)
                self.assertEqual(result["status"], "success")
                self.assertEqual(result["value"], json.loads(literal))
                self.assertEqual(result["attempts"], 1)

    async def test_tab_commands_must_receive_an_actual_confirmation(self):
        for tool, args, data in [(server.browser_new_tab, (), {}),
                                 (server.browser_focus_tab, ("11",), {"error": "lost"}),
                                 (server.browser_close_tab, (), {"closed_tab_id": 11}),
                                 (server.browser_navigate, ("https://example.test/",), {"id": 11})]:
            with self.subTest(tool=tool.__name__):
                self.driver.execute_js.return_value = {"data": data}
                result = await self.call_tool(tool, *args)
                self.assertEqual(result["status"], "error")
                self.assertEqual(self.ctx.default_session_id, "22")

    async def test_failed_or_malformed_wait_envelope_never_becomes_a_condition(self):
        for response in ({"success": False, "data": "failure"}, {"ok": False, "data": "failure"},
                         {"error": "failure", "data": True}, {"result": "failure"}):
            with self.subTest(response=response):
                self.driver.execute_js.return_value = response
                result = await self.call_tool(server.browser_wait, "ready()", timeout=0)
                self.assertEqual(result["status"], "timeout")
                self.assertTrue(result["error"])

    async def test_wait_and_batch_deadlines_cover_the_handshake(self):
        self.driver.get_all_sessions.return_value = []
        wait = await self.call_tool(server.browser_wait, "ready()", timeout=0.02)
        self.assertEqual((wait["status"], wait["attempts"]), ("timeout", 0))
        batch = await self.call_tool(server.browser_batch, [{"cmd": "js"}], timeout=0.02)
        self.assertEqual((batch["status"], batch["results"]), ("timeout", []))
        self.driver.get_all_sessions.side_effect = TimeoutError("handshake stalled")
        batch = await self.call_tool(server.browser_batch, [{"cmd": "js"}])
        self.assertEqual((batch["status"], batch["results"]), ("timeout", []))
        self.driver.execute_js.assert_not_called()

    async def test_empty_snapshot_never_reports_disconnected_active_tab(self):
        self.driver.get_all_sessions.return_value = []
        clock = SimpleNamespace(monotonic=Mock(side_effect=[0, 7, 0, 7]))
        with patch.object(server, "time", clock):
            tabs = await self.call_tool(server.browser_get_tabs)
            observe = await self.call_tool(server.browser_observe)
        self.assertIsNone(tabs["active_tab"])
        self.assertIn("http(s)", tabs["hint"])
        self.assertEqual(observe["status"], "error")
        self.driver.execute_js.assert_not_called()


    async def test_navigate_waits_for_target_commit_and_never_replays(self):
        actual = "https://example.test/slow#landing"
        old = "https://example.test/old"
        probes = [
            {"href": old, "ready": "complete", "nav_url": old, "http_status": 200},
            {"href": actual, "ready": "interactive", "nav_url": actual, "http_status": 403},
        ]
        def dispatch(payload, **kwargs):
            cmd = json.loads(payload)
            if cmd.get("cmd") == "tabs":
                return {"data": {"id": 22, "url": old, "extra": "kept"}}
            return {"data": {"result": {"value": probes.pop(0)}}}
        self.driver.execute_js.side_effect = dispatch
        result = await self.call_tool(server.browser_navigate, "https://example.test/slow")
        self.assertEqual(result["status"], "success")
        self.assertEqual(result["data"], {"id": 22, "url": actual, "extra": "kept"})
        self.assertIn(actual, result["msg"])
        self.assertEqual(result["http_status"], 403)
        sent = [json.loads(c.args[0]) for c in self.driver.execute_js.call_args_list]
        self.assertEqual([item["method"] for item in sent], ["navigate", "Runtime.evaluate", "Runtime.evaluate"])
        self.assertIn("responseStatus", sent[-1]["params"]["expression"])
        self.assertEqual(len(probes), 0)

    async def test_navigate_ignores_timing_for_a_different_url(self):
        url = "https://example.test/next"
        probe = {"href": url, "ready": "complete", "nav_url": "https://example.test/", "http_status": 200}
        self.driver.execute_js.side_effect = [{"data": {"id": 22}}, {"data": {"result": {"value": probe}}}]
        result = await self.call_tool(server.browser_navigate, url)
        self.assertEqual(result["status"], "success")
        self.assertEqual(result["data"], {"id": 22, "url": url})
        self.assertIsNone(result["http_status"])

    async def test_navigate_does_not_attribute_old_document_status_to_reload_or_hash_change(self):
        url = "https://example.test/a"
        for before, target, observed, expected in [
            (url, url, url, None),
            (url + "#old", url, url + "#old", None),
            (url + "#old", url, url, None),
            (url + "#old", url + "#new", url + "#new", None),
            (url, url + "?page=2", url + "?page=2", 200),
        ]:
            with self.subTest(before=before, target=target, observed=observed):
                self.tabs[1]["url"] = before
                probe = {"href": observed, "ready": "complete", "nav_url": observed, "http_status": 200}
                self.driver.execute_js.reset_mock()
                self.driver.execute_js.side_effect = [{"data": {"id": 22}}, {"data": {"result": {"value": probe}}}]
                result = await self.call_tool(server.browser_navigate, target)
                self.assertEqual(result["status"], "success")
                self.assertEqual(result["data"]["url"], observed)
                self.assertEqual(result["http_status"], expected)
                self.assertEqual(self.driver.execute_js.call_count, 2)

    async def test_navigate_preserves_legacy_data_and_does_not_guess_http_status(self):
        self.tabs[1]["type"] = "http"
        url = "https://example.test/next"
        for data, status in [(url, None), ({"other": 1}, 0), (None, True), ([1], 600)]:
            with self.subTest(data=data, status=status):
                self.driver.jump.return_value = {"data": data}
                probe = {"href": url, "ready": "complete", "nav_url": url, "http_status": status}
                self.driver.execute_js.return_value = {"data": {"result": {"value": probe}}}
                result = await self.call_tool(server.browser_navigate, url)
                self.assertEqual(result["status"], "success")
                self.assertEqual(result["data"], data)
                self.assertIsNone(result["http_status"])

    async def test_navigate_error_page_and_stalled_load_are_not_success(self):
        with patch.object(server, "NAVIGATE_READY_SECONDS", 0.05):
            def error_probe(payload, **kwargs):
                cmd = json.loads(payload)
                if cmd.get("cmd") == "tabs":
                    return {"data": {"id": 22, "url": "http://127.0.0.1:1/x"}}
                raise RuntimeError("Frame with ID 0 is showing error page")
            self.driver.execute_js.side_effect = error_probe
            result = await self.call_tool(server.browser_navigate, "http://127.0.0.1:1/x")
            self.assertEqual(result["status"], "error")
            self.assertIn("Navigation failed", result["msg"])

            self.driver.execute_js.reset_mock()
            def slow_probe(payload, **kwargs):
                cmd = json.loads(payload)
                if cmd.get("cmd") == "tabs":
                    return {"data": {"id": 22}}
                return {"data": {"result": {"value": {"href": "https://example.test/", "ready": "complete"}}}}
            self.driver.execute_js.side_effect = slow_probe
            result = await self.call_tool(server.browser_navigate, "https://example.test/slow")
            self.assertEqual(result["status"], "timeout")
            self.assertEqual(result["current_url"], "https://example.test/")
            sent = [json.loads(c.args[0]) for c in self.driver.execute_js.call_args_list]
            self.assertEqual(sum(1 for item in sent if item.get("cmd") == "tabs"), 1)

    async def test_navigate_and_new_tab_reject_unsupported_schemes_without_dispatch(self):
        for url in ("data:text/html,<h1>x</h1>", "javascript:alert(1)", "file:///C:/x", "mailto:a@b", "about:blank"):
            for tool, kwargs in ((server.browser_new_tab, {"url": url}), (server.browser_navigate, {"url": url})):
                with self.subTest(tool=tool.__name__, url=url):
                    self.driver.execute_js.reset_mock()
                    result = await self.call_tool(tool, **kwargs)
                    self.assertEqual(result["status"], "error")
                    self.assertNotIn("data:text", result["msg"])
                    self.driver.execute_js.assert_not_called()
        self.assertEqual((await self.call_tool(server.browser_navigate, ""))["status"], "error")
        self.driver.execute_js.return_value = {"data": {"id": 33, "url": "chrome-extension://x/blank.html"}}
        self.assertEqual((await self.call_tool(server.browser_new_tab, ""))["status"], "success")

    async def test_execute_js_wraps_json_values_but_keeps_commands(self):
        with patch.object(server.simphtml, "execute_js_rich", return_value={"status": "success"}) as run:
            for raw, expected_value in (("[1,2,3]", [1, 2, 3]), ('{"a":1}', {"a": 1}), ("  []  ", [])):
                await self.call_tool(server.browser_execute_js, raw, no_monitor=True)
                wrapped = run.call_args.args[0]
                self.assertTrue(wrapped.startswith("(") and wrapped.endswith(")"))
                self.assertEqual(json.loads(wrapped[1:-1]), expected_value)
            for code in ('{"cmd":"cdp","method":"Runtime.evaluate"}', "[1,2].map(x=>x)"):
                await self.call_tool(server.browser_execute_js, code, no_monitor=True)
                self.assertEqual(run.call_args.args[0], code)

    async def test_wait_syntax_error_fails_fast_and_runtime_ref_error_retries(self):
        self.driver.execute_js.side_effect = Exception("{'message': 'Unexpected token', 'name': 'SyntaxError'}")
        result = await self.call_tool(server.browser_wait, "let = =", timeout=5, switch_tab_id="22")
        self.assertEqual((result["status"], result["attempts"]), ("error", 1))
        self.driver.execute_js.assert_called_once()

        self.driver.execute_js.reset_mock()
        self.driver.execute_js.side_effect = [
            Exception("{'message': 'readyVar is not defined', 'name': 'ReferenceError'}"),
            {"data": True},
        ]
        result = await self.call_tool(server.browser_wait, "readyVar", timeout=2, interval=0.01, switch_tab_id="22")
        self.assertEqual((result["status"], result["attempts"]), ("success", 2))

    async def test_wait_slow_handshake_still_probes_once_within_configured_timeout(self):
        async def slow_snapshot(token):
            await asyncio.sleep(0.03)
            return self.driver, self.tabs
        self.driver.execute_js.return_value = {"data": False}
        with patch.object(server, "_snapshot", side_effect=slow_snapshot):
            result = await self.call_tool(server.browser_wait, "false", timeout=0.01, switch_tab_id="22")
        self.assertEqual((result["status"], result["attempts"]), ("timeout", 1))
        self.driver.execute_js.assert_called_once()
        self.assertLessEqual(self.driver.execute_js.call_args.kwargs["timeout"], 0.01)
        self.assertEqual(self.driver.execute_js.call_args.kwargs["session_id"], "22")

    async def test_batch_passes_budget_ms_to_extension(self):
        self.driver.execute_js.return_value = {"data": [{"ok": True, "data": 1}]}
        result = await self.call_tool(server.browser_batch, [{"cmd": "js", "code": "1"}], timeout=3)
        self.assertEqual(result["status"], "success")
        sent = json.loads(self.driver.execute_js.call_args.args[0])
        self.assertEqual(sent["budgetMs"], 3000)


    async def test_contract_isError_matches_status_and_preserves_structured_shape(self):
        raw_err = await self.call_raw(server.browser_close_tab, tab_id="999999999")
        self.assertIsInstance(raw_err, CallToolResult)
        self.assertTrue(raw_err.isError)
        self.assertEqual(unwrap_json(raw_err)["status"], "error")
        self.assertIsInstance(raw_err.structuredContent, dict)
        self.assertIn("result", raw_err.structuredContent)

        raw_ok = await self.call_raw(server.browser_get_tabs)
        self.assertIsInstance(raw_ok, str)
        self.assertEqual(json.loads(raw_ok)["status"], "success")

        self.driver.execute_js.return_value = {"data": [{"ok": True, "data": 1}, {"ok": False, "error": "no"}]}
        part_meta = await self.call_with_meta(server.browser_batch, [{"cmd": "js"}, {"cmd": "js"}])
        self.assertTrue(part_meta[1])
        self.assertEqual(part_meta[0]["status"], "partial")
        self.assertEqual(part_meta[0]["failures"][0]["index"], 1)

    async def test_execute_js_max_chars_guard_and_limits(self):
        with patch.object(server.simphtml, "execute_js_rich", return_value={"status": "success", "js_return": "x" * 200000, "tab_id": "22"}):
            r1 = await self.call_tool(server.browser_execute_js, "'x'", no_monitor=True)
            self.assertEqual(len(r1["js_return"]), 100000)
            self.assertTrue(r1["truncated"])
            self.assertEqual(r1["original_chars"], 200000)
            r2 = await self.call_tool(server.browser_execute_js, "'x'", no_monitor=True, max_chars=1500)
            self.assertEqual(len(r2["js_return"]), 1500)
            r3 = await self.call_tool(server.browser_execute_js, "'x'", no_monitor=True, max_chars=999)
            self.assertEqual(r3["status"], "error")
        with patch.object(server.simphtml, "execute_js_rich", return_value={"status": "success", "js_return": [0] * 200000}):
            r4 = await self.call_tool(server.browser_execute_js, "[0]", no_monitor=True)
            self.assertTrue(r4["truncated"])
            self.assertTrue(r4["js_return_serialized"])

    async def test_per_mcp_session_default_tab_isolation_concurrent(self):
        cv = ContextVar("fake_mcp_sess")
        with patch.object(server.mcp, "get_context", side_effect=lambda: SimpleNamespace(session=cv.get())):
            async def worker(sess, target_tid):
                cv.set(sess)
                await server.browser_switch_tab(target_tid)
                await asyncio.sleep(0.002)
                raw = await server.browser_observe(limit=1)
                data = unwrap_json(raw)
                return str(data.get("session_seen"))
            def obs_resp(payload, **kwargs):
                return {"data": {"status": "success", "session_seen": json.loads(payload)["tabId"]}}
            self.driver.execute_js.side_effect = obs_resp
            class FakeSession:
                pass
            sessions = [FakeSession() for _ in range(4)]
            expected = [str(11 if i % 2 == 0 else 22) for i in range(40)]
            got = await asyncio.gather(*[worker(sessions[i % 4], 11 if i % 2 == 0 else 22) for i in range(40)])
            self.assertEqual(got, expected)
            # Shared legacy ctx default_session_id was not clobbered by real per-session switch_tab writes
            self.assertEqual(self.ctx.default_session_id, "22")

    async def test_console_title_removes_only_one_exact_hud_marker(self):
        cases = [
            *((f"[{f} AI 操作中] 文档", "文档") for f in "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"),
            ("[⠋ AI 操作中]", ""),
            ("[⠋ AI 操作中] [AI 暂停] 文档", "[AI 暂停] 文档"),
            ("[⠋ AI 操作中]文档", "[⠋ AI 操作中]文档"),
            ("[⠋ AI 暂停] 文档", "[⠋ AI 暂停] 文档"),
            ("[⠿ AI 操作中] 文档", "[⠿ AI 操作中] 文档"),
            ("[AI 操作中] 文档", "文档"),
            ("[AI 暂停]  文档  ", " 文档  "),
            ("[AI 操作中]", ""),
            ("[AI 暂停]", ""),
            ("[AI 操作中] [AI 暂停] 文档", "[AI 暂停] 文档"),
            ("[AI 暂停]文档", "[AI 暂停]文档"),
            (" [AI 操作中] 文档", " [AI 操作中] 文档"),
            (None, None),
        ]
        for title, expected in cases:
            with self.subTest(title=title):
                data = {"title": title, "cached_errors": ["[AI 暂停] 原文"], "total_errors": 1}
                self.driver.execute_js.return_value = {"data": data}
                result = await self.call_tool(server.browser_console_messages, tab_id="22")
                self.assertEqual({"status": "success", "data": {**data, "title": expected}}, result)

    async def test_console_and_network_tools_use_new_fields(self):
        self.driver.execute_js.return_value = {"data": {"cached_errors": [], "total_errors": 73}}
        con = await self.call_tool(server.browser_console_messages, tab_id="22")
        self.assertEqual(con["data"]["total_errors"], 73)
        self.assertIn("__cdp_bridge_console_total", self.driver.execute_js.call_args.args[0])

        self.driver.execute_js.return_value = {"data": [{"url": "https://example.test/api", "type": "fetch", "status": 404}]}
        net = await self.call_tool(server.browser_network_requests, limit=10, tab_id="22")
        self.assertEqual(net["status"], "success")
        self.assertEqual(net["requests"][0]["status"], 404)
        code = self.driver.execute_js.call_args.args[0]
        self.assertIn("responseStatus", code)
        self.assertIn("setResourceTimingBufferSize(2000)", code)
        self.assertIn("getEntriesByType('navigation')", code)

    async def test_save_image_missing_base64_actionable_error_and_isError(self):
        meta = await self.call_with_meta(server.browser_save_image, json.dumps({"status": "success", "format": "png"}))
        self.assertTrue(meta[1])
        self.assertEqual(meta[0]["status"], "error")
        self.assertIn("include_base64=True", meta[0]["msg"])

    async def test_screenshot_save_path_writes_real_png_and_returns_image_block(self):
        self.driver.execute_js.return_value = {"data": {"data": PNG}}
        with tempfile.TemporaryDirectory(dir=Path.cwd()) as tmpd:
            target = str(Path(tmpd) / "direct.png")
            raw = await self.call_raw(server.browser_screenshot, tab_id="22", save_path=target)
            self.assertIsInstance(raw, CallToolResult)
            self.assertFalse(raw.isError)
            summary = unwrap_json(raw)
            self.assertEqual(summary["status"], "success")
            self.assertTrue(Path(summary["saved_path"]).is_file())
            self.assertEqual(Path(summary["saved_path"]).read_bytes(), server.base64.b64decode(PNG))
            self.assertTrue(any(isinstance(c, ImageContent) for c in raw.content))


class SaveImageTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.default_dir = server.Path.cwd() / "blocked_screenshot_dir"
        self.sink = mock_open()
        self.mkdir_calls = []

    def patch_image_fs(self, *, dirs=(), existing=(), mkdir_blocked=True):
        calls = self.mkdir_calls

        def mkdir(path, **kwargs):
            calls.append(path)
            if mkdir_blocked and path == self.default_dir:
                raise PermissionError("blocked default directory")

        def is_dir(path):
            return path in dirs

        def exists(path):
            return path in existing

        stack = ExitStack()
        stack.enter_context(patch.object(server, "os", SimpleNamespace(environ={
            "CDP_BRIDGE_SCREENSHOT_DIR": str(self.default_dir),
        })))
        stack.enter_context(patch.object(server, "open", self.sink, create=True))
        stack.enter_context(patch.object(server.Path, "mkdir", mkdir))
        stack.enter_context(patch.object(server.Path, "is_dir", is_dir))
        stack.enter_context(patch.object(server.Path, "exists", exists))
        stack.enter_context(patch.object(server.Path, "resolve", lambda path: path))
        return stack

    async def save_image(self, output_path=""):
        return unwrap_json(await server.browser_save_image(json.dumps({"base64": PNG}), output_path))

    async def test_absolute_file_never_creates_default_directory(self):
        output_parent = server.Path.cwd() / "existing_parent"
        output_file = output_parent / "shot.png"
        with self.patch_image_fs(existing=(output_parent,)):
            result = await self.save_image(str(output_file))
        self.assertEqual(result["status"], "success")
        self.assertEqual(server.Path(result["saved_path"]), output_file)
        self.assertEqual(result["size_bytes"], len(server.base64.b64decode(PNG)))
        self.assertEqual(self.mkdir_calls, [])
        self.sink.assert_called_once_with(output_file, "wb")
        self.sink.return_value.write.assert_called_once_with(server.base64.b64decode(PNG))

    async def test_existing_absolute_directory_gets_unique_image_name(self):
        output_dir = server.Path.cwd() / "existing_output_dir"
        with self.patch_image_fs(dirs=(output_dir,)):
            result = await self.save_image(str(output_dir))
        self.assertEqual(result["status"], "success")
        saved = server.Path(result["saved_path"])
        self.assertEqual(saved.parent, output_dir)
        self.assertRegex(saved.name, r"^cdp_screenshot_\d{8}_\d{6}_[0-9a-f]{12}\.png$")
        self.assertEqual(self.mkdir_calls, [])
        self.sink.assert_called_once_with(saved, "xb")

    async def test_absolute_file_without_parent_is_error_without_side_effects(self):
        output_file = server.Path.cwd() / "missing_parent" / "shot.png"
        with self.patch_image_fs():
            result = await self.save_image(str(output_file))
        self.assertEqual(result["status"], "error")
        self.assertIn("Parent directory does not exist", result["msg"])
        self.assertEqual(self.mkdir_calls, [])
        self.sink.assert_not_called()

    async def test_relative_and_empty_output_still_create_default_dir(self):
        relative_file = self.default_dir / "fixed.png"
        with self.patch_image_fs(existing=(self.default_dir,), mkdir_blocked=False):
            relative = await self.save_image("fixed.png")
            self.assertEqual(relative["status"], "success")
            self.assertEqual(server.Path(relative["saved_path"]), relative_file)
            self.assertEqual(self.mkdir_calls, [self.default_dir])
            self.sink.assert_called_once_with(relative_file, "wb")
            self.sink.reset_mock()
            self.mkdir_calls.clear()
            auto = await self.save_image("")
            self.assertEqual(auto["status"], "success")
            saved = server.Path(auto["saved_path"])
            self.assertEqual(saved.parent, self.default_dir)
            self.assertRegex(saved.name, r"^cdp_screenshot_\d{8}_\d{6}_[0-9a-f]{12}\.png$")
            self.assertEqual(self.mkdir_calls, [self.default_dir])
            self.sink.assert_called_once_with(saved, "xb")
