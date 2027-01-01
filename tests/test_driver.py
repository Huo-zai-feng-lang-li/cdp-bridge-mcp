"""In-memory protocol tests: no listeners, real clients or network requests."""
import json
import queue
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from unittest.mock import patch

import cdp_bridge.TMWebDriver as bridge

HUD_WAIT = {"id": "a" * 32, "remainingMs": 1800, "intervalMs": 100}


class Socket:
    address = "fixture"

    def __init__(self):
        self.outbox = queue.Queue()
        self.on_send = None

    def send_message(self, text):
        message = json.loads(text)
        self.outbox.put(message)
        if self.on_send:
            self.on_send(message)

    def receive(self, kind, **fields):
        self.data = json.dumps({"type": kind, **fields})
        self.handle()

    def ready(self, *ids):
        self.receive("ext_ready", tabs=[{"id": n, "url": f"fixture:{n}"} for n in ids])


class IsolatedTests(unittest.TestCase):
    def setUp(self):
        self.mock(bridge, "log")

    def mock(self, obj, name, **kwargs):
        change = patch.object(obj, name, **kwargs)
        self.addCleanup(change.stop)
        return change.start()


class DriverTests(IsolatedTests):
    def setUp(self):
        super().setUp()
        with (patch.object(bridge, "_is_listening", return_value=False),
              patch.object(bridge, "WebSocket", Socket),
              patch.object(bridge, "WebSocketServer") as ws,
              patch("wsgiref.simple_server.make_server") as http,
              patch.object(threading.Thread, "start")):
            self.driver = bridge.TMWebDriver()
        self.http_server = http.call_args.kwargs["server_class"]
        self.select_interval = ws.call_args.kwargs["select_interval"]
        self.client = ws.call_args.args[2]
        self.ws = self.client()
        self.ws.ready(1, 2)
        self.ctx = self.driver.get_context()

    def assert_idle(self):
        self.assertEqual(self.ctx.acks, {})
        self.assertEqual(self.ctx.results, {})
        self.assertFalse(getattr(self.ctx, "_pending", {}))

    def http(self, path, **data):
        route = next(r for r in self.driver.app.routes if r.rule == path)
        with patch.object(bridge, "request", SimpleNamespace(json=data)):
            return route.callback()

    def test_ws_loop_bounds_idle_delay_without_busy_polling(self):
        self.assertEqual(self.select_interval, 0.02)

    def test_http_backlog_handles_concurrent_burst(self):
        self.assertGreaterEqual(self.http_server.request_queue_size, 24)

    def test_reverse_order_replies_pair_and_dispatch_once(self):
        count = 24
        with ThreadPoolExecutor(count) as pool:
            calls = [pool.submit(self.driver.execute_js, str(i), 2, str(1 + i % 2))
                     for i in range(count)]
            messages = [self.ws.outbox.get(timeout=1) for _ in calls]
            self.assertEqual(len({m["id"] for m in messages}), count)
            for m in reversed(messages):
                self.assertEqual(set(m), {"id", "tabId", "code"})
                self.assertEqual(m["tabId"], 1 + int(m["code"]) % 2)
                self.ws.receive("ack", id=m["id"])
                self.ws.receive("result", id=m["id"], result=m["code"])
            for i, call in enumerate(calls):
                self.assertEqual(call.result(3), {"data": str(i), "session_id": str(1 + i % 2)})
        self.assertTrue(self.ws.outbox.empty())
        self.assertEqual(self.driver.default_session_id, "1")
        self.assert_idle()

    def test_remote_wait_forwards_metadata_once_to_ws_without_changing_code(self):
        with patch.object(bridge, "_is_listening", return_value=True):
            remote = bridge.TMWebDriver()
        forward = self.mock(remote, "_remote_cmd", side_effect=lambda cmd: json.loads(self.http("/link", **cmd)))
        self.ws.on_send = lambda m: self.ws.receive("result", id=m["id"], result=False)
        result = remote.execute_js("ready()", 2, "2", hud_wait=HUD_WAIT)
        self.assertEqual(result, {"data": False, "session_id": "2"})
        forward.assert_called_once()
        msg = self.ws.outbox.get_nowait()
        self.assertEqual(msg, {"id": msg["id"], "tabId": 2, "code": "ready()", "hudWait": HUD_WAIT})
        self.assertTrue(self.ws.outbox.empty())
        self.assert_idle()

    def test_remote_silent_monitor_forwards_only_boolean_true_to_ws(self):
        with patch.object(bridge, "_is_listening", return_value=True):
            remote = bridge.TMWebDriver()
        forward = self.mock(remote, "_remote_cmd", side_effect=lambda cmd: json.loads(self.http("/link", **cmd)))
        self.ws.on_send = lambda m: self.ws.receive("result", id=m["id"], result=None)
        for silent in (True, False, 1, "true"):
            with self.subTest(silent=silent):
                result = remote.execute_js("monitor()", 2, "2", hud_silent=silent)
                self.assertEqual(result, {"data": None, "session_id": "2"})
                self.assertIs(forward.call_args.args[0].get("hudSilent"), True if silent is True else None)
                msg = self.ws.outbox.get_nowait()
                if silent is True:
                    self.assertIs(msg.pop("hudSilent"), True)
                self.assertEqual(msg, {"id": msg["id"], "tabId": 2, "code": "monitor()"})
        self.assertTrue(self.ws.outbox.empty())
        self.assert_idle()

    def test_wrong_connection_duplicate_and_late_frames_are_ignored(self):
        other = self.client()
        def reply(m):
            other.receive("result", id=m["id"], result="wrong client")
            self.ws.receive("result", id=m["id"], result=0, newTabs=[{"id": 3, "ts": 1}])
            self.ws.receive("error", id=m["id"], error="duplicate")
        self.ws.on_send = reply
        result = self.driver.execute_js("test", timeout=1)
        self.assertEqual(result, {"data": 0, "session_id": "1", "newTabs": [{"id": 3}]})
        mid = self.ws.outbox.get_nowait()["id"]
        self.ws.receive("ack", id=mid)
        self.ws.receive("result", id=mid, result=True)
        self.http("/api/result", type="error", id=mid, error="stale")
        self.assert_idle()

    def test_ack_then_timeout_never_resurrects_entries(self):
        self.ws.on_send = lambda m: self.ws.receive("ack", id=m["id"])
        result = self.driver.execute_js("test", timeout=0.03)
        self.assertTrue(result["timed_out"])
        self.assertIn("ACK received", result["result"])
        mid = self.ws.outbox.get_nowait()["id"]
        self.ws.receive("ack", id=mid)
        self.ws.receive("result", id=mid, result="too late")
        self.assert_idle()

    def test_response_arriving_inside_short_timeout_is_not_lost(self):
        with ThreadPoolExecutor(1) as pool:
            call = pool.submit(self.driver.execute_js, "test", 0.15)
            mid = self.ws.outbox.get(timeout=1)["id"]
            self.ws.receive("result", id=mid, result=False)
            self.assertEqual(call.result(1), {"data": False, "session_id": "1"})
        self.assert_idle()

    def test_send_exception_and_script_error_cleanup(self):
        def fail(m):
            self.ws.receive("ack", id=m["id"])
            raise ConnectionError("write failed")
        self.ws.on_send = fail
        with self.assertRaisesRegex(ConnectionError, "write failed"):
            self.driver.execute_js("test")
        self.assert_idle()
        self.ws.on_send = lambda m: self.ws.receive("error", id=m["id"], error="script failed")
        with self.assertRaisesRegex(Exception, "script failed"):
            self.driver.execute_js("test")
        self.assert_idle()

    def test_transport_close_wakes_waiters_without_resend(self):
        with ThreadPoolExecutor(1) as pool:
            call = pool.submit(self.driver.execute_js, "test", 0.6, "2")
            mid = self.ws.outbox.get(timeout=1)["id"]
            self.ws.receive("ack", id=mid)
            self.ws.handle_close()
            with self.assertRaises(ConnectionError):
                call.result(0.35)
        self.assertEqual(self.driver.get_all_sessions(), [])
        self.assertTrue(self.ws.outbox.empty())
        self.assert_idle()

    def test_replacement_wakes_old_request_without_retargeting(self):
        newer = self.client()
        with ThreadPoolExecutor(1) as pool:
            call = pool.submit(self.driver.execute_js, "test", 0.6, "2")
            mid = self.ws.outbox.get(timeout=1)["id"]
            newer.ready(2)
            self.ws.receive("result", id=mid, result="stale")
            with self.assertRaises(ConnectionError):
                call.result(0.35)
        self.ws.handle_close()
        self.assertEqual(self.driver.get_session_dict(), {"2": "fixture:2"})
        self.assertTrue(newer.outbox.empty())
        self.assert_idle()

    def test_tab_updates_do_not_disconnect_unrelated_connections(self):
        other = self.client()
        other.ready(3)
        self.ws.receive("tabs_update", tabs=[{"id": 1, "url": None}])
        self.assertEqual(self.driver.get_session_dict(), {"1": None, "3": "fixture:3"})
        self.assertEqual(self.driver.find_session("missing"), [])
        other.handle_close()
        self.assertEqual(self.driver.find_session(""), [])

    def test_find_session_returns_independent_copies(self):
        self.driver.find_session("fixture:2")[0][1]["url"] = "modified"
        self.assertEqual(self.driver.get_session_dict()["2"], "fixture:2")

    def test_explicit_missing_target_never_dispatches_to_default(self):
        start = time.monotonic()
        with self.assertRaises(ValueError):
            self.driver.execute_js("test", timeout=0.03, session_id="9")
        self.assertLess(time.monotonic() - start, 0.4)
        self.assertTrue(self.ws.outbox.empty())
        self.assertEqual(self.driver.default_session_id, "1")
        self.assert_idle()

    def test_tab_closed_before_result_must_not_hide_actual_reply(self):
        def reply(m):
            self.ws.receive("tabs_update", tabs=[])
            self.ws.receive("result", id=m["id"], result="closed")
        self.ws.on_send = reply
        result = self.driver.execute_js("test", timeout=1)
        self.assertEqual(result["data"], "closed")
        self.assert_idle()

    def test_jump_preserves_timeout_result(self):
        result = self.driver.jump("fixture:3", timeout=0.02, session_id="2")
        self.assertTrue(result["timed_out"])
        self.assertEqual(self.ws.outbox.get_nowait()["tabId"], 2)
        self.assert_idle()

    def test_http_poll_skips_timed_out_command_and_pairs_only_live_result(self):
        with ThreadPoolExecutor(1) as pool:
            def poll(code, expected=None, **kwargs):
                call = pool.submit(self.driver.execute_js, code, 1, "h", **kwargs)
                msg = json.loads(self.http("/api/longpoll", sessionId="h", url=f"fixture:{code}"))
                self.assertEqual(msg, {"id": msg["id"], "code": code, **(expected or {})})
                self.ws.receive("result", id=msg["id"], result="wrong transport")
                self.http("/api/result", type="result", id=msg["id"], result=code)
                self.assertEqual(call.result(2), {"data": code, "session_id": "h"})
                self.http("/api/result", type="result", id=msg["id"], result="late")
            poll("first")
            poll("monitor", {"hudSilent": True}, hud_silent=True)
            self.assertTrue(self.driver.execute_js("stale", 0.03, "h")["timed_out"])
            poll("next", hud_wait=HUD_WAIT)
        self.assertEqual(self.driver.get_session_dict()["h"], "fixture:next")
        self.assert_idle()

    def test_implicit_fallback_does_not_mutate_shared_default(self):
        self.driver.default_session_id = "missing"
        self.ws.on_send = lambda m: self.ws.receive("result", id=m["id"], result=True)
        result = self.driver.execute_js("test", timeout=0.3)
        self.assertEqual(result["session_id"], "1")
        self.assertEqual(self.driver.default_session_id, "missing")
        self.assert_idle()

    def test_response_already_received_survives_connection_close(self):
        def reply(m):
            self.ws.receive("result", id=m["id"], result="done")
            self.ws.handle_close()
        self.ws.on_send = reply
        self.assertEqual(self.driver.execute_js("test")["data"], "done")
        self.assert_idle()

    def test_snapshot_does_not_mix_tab_generations(self):
        gate = threading.Barrier(2)
        rounds = 100

        def replace():
            for generation in range(rounds):
                gate.wait(timeout=2)
                self.ws.receive("tabs_update", tabs=[{"id": i, "title": str(generation)} for i in (1, 2)])

        with ThreadPoolExecutor(1) as pool:
            writer = pool.submit(replace)
            for _ in range(rounds):
                gate.wait(timeout=2)
                tabs = self.driver.get_all_sessions()
                self.assertEqual(len(tabs), 2)
                self.assertEqual(tabs[0]["title"], tabs[1]["title"])
            writer.result(2)

    def test_connection_reassigned_to_context_detaches_old_sessions(self):
        self.driver.multi_user = True
        self.driver.token_manager = bridge.TokenManager()
        client = self.client()
        client.receive("ext_ready", token="fixture-a", tabs=[{"id": 3}])
        client.receive("tabs_update", tabs=[{"id": 4}])
        self.assertEqual(list(self.driver.get_session_dict("fixture-a")), ["4"])
        client.receive("ext_ready", token="fixture-b", tabs=[{"id": 5}])
        self.assertEqual(self.driver.get_all_sessions("fixture-a"), [])
        self.assertEqual(list(self.driver.get_session_dict("fixture-b")), ["5"])
        client.handle_close()
        self.assertEqual(self.driver.get_all_sessions("fixture-b"), [])

    def test_explicit_wait_wakes_when_matching_tab_connects(self):
        waiting = threading.Event()
        original_wait = self.ctx._changed.wait

        def signal_and_wait(*args):
            waiting.set()
            return original_wait(*args)

        with (ThreadPoolExecutor(1) as pool,
              patch.object(self.ctx._changed, "wait", signal_and_wait)):
            call = pool.submit(self.driver.execute_js, "test", 1, 9)
            self.assertTrue(waiting.wait(0.5))
            self.ws.ready(1, 2, 9)
            message = self.ws.outbox.get(timeout=0.5)
            self.assertEqual(message["tabId"], 9)
            self.ws.receive("result", id=message["id"], result=True)
            self.assertEqual(call.result(1), {"data": True, "session_id": "9"})
        self.assertEqual(self.driver.default_session_id, "1")
        self.assert_idle()

    def test_invalid_timeout_rejected_before_dispatch(self):
        for value in (0, -1, float("inf"), float("nan"), threading.TIMEOUT_MAX * 2):
            with self.assertRaises(ValueError):
                self.driver.execute_js("test", timeout=value)
        self.assertTrue(self.ws.outbox.empty())
        self.assert_idle()

    def test_http_takeover_cancels_request_on_disappeared_ws_tab(self):
        with ThreadPoolExecutor(2) as pool:
            old = pool.submit(self.driver.execute_js, "test", 0.5, "2")
            mid = self.ws.outbox.get(timeout=1)["id"]
            self.ws.receive("tabs_update", tabs=[{"id": 1}])
            new = pool.submit(self.driver.execute_js, "next", 1, "2")
            msg = json.loads(self.http("/api/longpoll", sessionId="2", url="fixture:http"))
            self.assertEqual(msg["code"], "next")
            self.ws.receive("result", id=mid, result="stale")
            self.http("/api/result", type="result", id=msg["id"], result=True)
            self.assertTrue(new.result(1)["data"])
            with self.assertRaises(ConnectionError):
                old.result(1)
        self.assert_idle()


class RemoteTests(IsolatedTests):
    def setUp(self):
        super().setUp()
        with patch.object(bridge, "_is_listening", return_value=True):
            self.driver = bridge.TMWebDriver()
        self.ws = self.mock(self.driver, "start_ws_server")
        self.http = self.mock(self.driver, "start_http_server")
        self.probe = self.mock(bridge, "_is_listening", return_value=False)
        session = self.mock(bridge.requests, "Session").return_value
        session.__enter__.return_value = session
        self.post = session.post
        self.post.side_effect = self.refused

    @staticmethod
    def refused(*args, **kwargs):
        raise bridge.requests.ConnectionError() from ConnectionRefusedError()

    def test_remote_write_not_replayed_even_when_master_is_gone(self):
        with self.assertRaises(ConnectionError):
            self.driver.execute_js("test", 2, "9")
        self.post.assert_called_once()
        self.assertEqual(self.post.call_args.kwargs["json"]["sessionId"], "9")
        self.assertNotIn("hudWait", self.post.call_args.kwargs["json"])
        self.assertNotIn("hudSilent", self.post.call_args.kwargs["json"])
        self.assertFalse(self.driver.is_remote)
        self.assertEqual(self.driver.get_all_sessions(), [])
        self.ws.assert_called_once()
        self.http.assert_called_once()

    def test_concurrent_refusals_promote_only_once(self):
        clients = 8
        gate = threading.Barrier(clients)
        def fail_together(*args, **kwargs):
            gate.wait(timeout=2)
            self.refused()
        self.post.side_effect = fail_together
        with ThreadPoolExecutor(clients) as pool:
            calls = [pool.submit(self.driver.get_all_sessions) for _ in range(clients)]
            self.assertEqual([f.result(3) for f in calls], [[]] * clients)
        self.ws.assert_called_once()
        self.http.assert_called_once()
        self.assertFalse(self.driver.is_remote)

    def test_occupied_port_or_ambiguous_failure_never_promotes(self):
        for port in (self.driver.port, self.driver.port + 1):
            self.probe.side_effect = lambda host, p: p == port
            with self.assertRaises(ConnectionError):
                self.driver.get_all_sessions()
        self.probe.side_effect = None
        for error in (bridge.requests.ConnectionError(), bridge.requests.Timeout()):
            self.post.side_effect = error
            with self.assertRaises((ConnectionError, bridge.requests.Timeout)):
                self.driver.get_all_sessions()
        self.ws.assert_not_called()
        self.http.assert_not_called()
        self.assertTrue(self.driver.is_remote)

    def test_failed_ws_bind_releases_http_listener(self):
        self.ws.side_effect = OSError("busy")
        with self.assertRaises(OSError):
            self.driver.get_all_sessions()
        self.http.return_value.shutdown.assert_called_once()
        self.http.return_value.server_close.assert_called_once()
        self.assertTrue(self.driver.is_remote)

    def test_invalid_remote_reply_does_not_retry_or_promote(self):
        self.post.side_effect = None
        reply = self.post.return_value
        reply.is_redirect = False
        reply.text = "unexpected fixture body"
        reply.json.side_effect = ValueError()
        with self.assertRaisesRegex(RuntimeError, "non-JSON") as raised:
            self.driver.execute_js("test", 1, "2")
        self.assertNotIn(reply.text, str(raised.exception))
        self.assertFalse(self.post.call_args.kwargs["allow_redirects"])
        self.post.assert_called_once()
        self.ws.assert_not_called()
        self.http.assert_not_called()
