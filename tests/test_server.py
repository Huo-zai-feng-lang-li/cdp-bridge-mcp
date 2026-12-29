"""Offline MCP contract tests. No driver instance, browser or filesystem I/O."""

import asyncio
import json
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, mock_open, patch

from cdp_bridge import server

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
            result = json.loads(await server.browser_new_tab())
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
        return json.loads(await tool(*args, **kwargs))

    def assert_route(self, expected):
        args, kwargs = self.driver.execute_js.call_args
        self.assertEqual(kwargs["session_id"], expected)
        self.assertEqual(json.loads(args[0])["tabId"], int(expected))

    async def test_default_and_explicit_routes_use_one_snapshot(self):
        self.driver.execute_js.side_effect = [
            {"data": {"id": 33}}, {"data": {"closed_tab_id": 11}},
            {"data": {"status": "success"}}, {"data": {"status": "success"}},
            {"data": {"id": 11}}, {"data": {"data": PNG}},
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
        result = await self.call_tool(server.browser_screenshot)
        self.assertEqual(result, {"status": "success", "format": "png", "base64": PNG})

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
            legacy = await self.call_tool(server.browser_screenshot)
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

    async def test_cancel_during_baseline_never_dispatches_user_script(self):
        loop = asyncio.get_running_loop()
        started = asyncio.Event()
        release = threading.Event()

        def baseline(*args, **kwargs):
            loop.call_soon_threadsafe(started.set)
            release.wait(2)
            return "<body>baseline</body>"

        with patch.object(server.simphtml, "get_html", side_effect=baseline):
            task = asyncio.create_task(server.browser_execute_js("userAction()"))
            await asyncio.wait_for(started.wait(), timeout=2)
            task.cancel()
            try:
                with self.assertRaises(asyncio.CancelledError):
                    await task
            finally:
                release.set()
            await loop.shutdown_default_executor()
        self.assertNotIn("userAction()", [c.args[0] for c in self.driver.execute_js.call_args_list])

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
