"""Exercise the MCP tools and real WebSocket handler without opening ports."""

import asyncio
import json
try:
    from _helpers import unwrap_json
except ImportError:
    from tests._helpers import unwrap_json
import queue
import unittest
from unittest.mock import patch

import cdp_bridge.TMWebDriver as bridge
from cdp_bridge import server


class BridgeIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_late_reply_during_concurrent_observe_and_batch(self):
        with (patch.object(bridge, "_is_listening", return_value=False),
              patch.object(bridge.TMWebDriver, "start_http_server"),
              patch.object(bridge, "WebSocket", object),
              patch.object(bridge, "WebSocketServer") as ws,
              patch("threading.Thread.start"), patch.object(bridge, "log")):
            driver = bridge.TMWebDriver()
        client = ws.call_args.args[2]()
        outbox = queue.Queue()
        client.send_message = lambda text: outbox.put(json.loads(text))

        def receive(kind, **fields):
            client.data = json.dumps({"type": kind, **fields})
            client.handle()

        receive("ext_ready", tabs=[{"id": 11}, {"id": 22}, {"id": 33}])
        commands = [{"cmd": "tabs"}, {"cmd": "semantic", "method": "observe", "tabId": 22}]
        page = {"status": "success", "page_revision": "rev22", "controls": [{"ref": "r1"}]}
        rows = [{"ok": True, "data": []}, {"ok": False, "error": "page changed"}]

        with patch.object(server, "driver", driver):
            timeout = unwrap_json(await server.browser_batch(commands, tab_id="33", timeout=0.1))
            self.assertEqual(timeout["status"], "timeout")
            self.assertEqual(timeout["results"], [])
            expired = outbox.get_nowait()
            self.assertEqual(expired["tabId"], 33)

            calls = asyncio.gather(server.browser_observe(tab_id="22", limit=1),
                                   server.browser_batch(commands, tab_id="33", timeout=3))
            sent = [await asyncio.to_thread(outbox.get, timeout=2) for _ in range(2)]
            # The expired response targets the same tab as the live batch.
            receive("ack", id=expired["id"])
            receive("result", id=expired["id"], result=[])
            for frame in reversed(sent):
                receive("ack", id=frame["id"])
                receive("result", id=frame["id"], result=page if frame["tabId"] == 22 else rows)
            observed, batch = map(unwrap_json, await calls)
            tabs = unwrap_json(await server.browser_get_tabs())

        self.assertEqual(commands[1]["tabId"], 22)
        self.assertEqual({f["tabId"]: json.loads(f["code"]) for f in sent}, {
            22: {"cmd": "semantic", "method": "observe", "limit": 1, "tabId": 22},
            33: {"cmd": "batch", "commands": commands, "budgetMs": 3000, "tabId": 33},
        })
        self.assertEqual(observed, page)
        self.assertEqual(batch["status"], "partial")
        self.assertEqual(batch["results"], rows)
        self.assertEqual(batch["failures"], [{"index": 1, "error": "page changed"}])
        self.assertEqual(tabs["active_tab"], "11")
        self.assertTrue(outbox.empty())
        self.assertEqual(driver.acks, {})
        self.assertEqual(driver.results, {})
