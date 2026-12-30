"""Isolated HTTP route tests for the master /blank page (own ephemeral port)."""
import socket
import threading
import unittest

import requests

from cdp_bridge import TMWebDriver as bridge_mod


class BlankRouteTests(unittest.TestCase):
    def test_blank_route_and_link_route_both_serve_cleanly(self):
        srv = None
        driver = bridge_mod.TMWebDriver.__new__(bridge_mod.TMWebDriver)
        driver.host = "127.0.0.1"
        driver.multi_user = False
        driver.is_remote = False
        driver._default_ctx = bridge_mod.UserContext("__default__")
        driver._promotion_lock = threading.Lock()
        for _ in range(10):
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", 0))
                http_port = probe.getsockname()[1]
            driver.port = http_port - 1
            try:
                srv = driver.start_http_server()
                break
            except OSError:
                continue
        self.assertIsNotNone(srv, "failed to bind an ephemeral HTTP port")
        base = f"http://127.0.0.1:{http_port}"
        try:
            r = requests.get(base + "/blank", timeout=3)
            self.assertEqual(r.status_code, 200)
            self.assertIn("text/html", r.headers.get("content-type", ""))
            self.assertEqual(r.headers.get("Cache-Control"), "no-store")
            self.assertIn("<title>CDP Bridge Blank</title>", r.text)
            self.assertIn("<body></body>", r.text)
            link = requests.post(base + "/link", json={"cmd": "get_all_sessions"}, timeout=3)
            self.assertEqual(link.status_code, 200)
            self.assertIn("r", link.json())
        finally:
            srv.shutdown()
            srv.server_close()
        with socket.socket() as check:
            check.settimeout(0.5)
            self.assertNotEqual(check.connect_ex(("127.0.0.1", http_port)), 0)


if __name__ == "__main__":
    unittest.main()
