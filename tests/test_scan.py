import sys
import unittest
import re
import threading
from unittest import mock
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from bs4 import BeautifulSoup

from cdp_bridge import simphtml


class ExecuteStub:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.calls = []

    def execute_js(self, code, session_id=None, token=None):
        self.calls.append((code, session_id, token))
        if not self.responses:
            raise AssertionError("unexpected execute_js call")
        response = self.responses.pop(0)
        if isinstance(response, BaseException):
            raise response
        return response


class ScanReliabilityTests(unittest.TestCase):
    def test_get_main_block_rejects_missing_driver_response(self):
        for response, message in ((None, "invalid response"), ({"result": "not complete"}, "missing data")):
            with self.subTest(response=response), self.assertRaisesRegex(RuntimeError, message):
                simphtml.get_main_block(ExecuteStub(response))

    def test_get_main_block_accepts_empty_page_data(self):
        for text_only in (False, True):
            with self.subTest(text_only=text_only):
                self.assertEqual("", simphtml.get_main_block(ExecuteStub({"data": None}), text_only=text_only))

    def test_get_main_block_rejects_closed_or_error_response(self):
        for response in ({"closed": 1}, {"error": "ignored"}):
            with self.subTest(response=response), self.assertRaises(RuntimeError):
                simphtml.get_main_block(ExecuteStub(response))

    def test_get_main_block_preserves_timeout_error(self):
        driver = ExecuteStub({"timed_out": True, "result": "slow"})
        with self.assertRaisesRegex(TimeoutError, "slow"):
            simphtml.get_main_block(driver)

    def test_get_html_empty_page_does_not_divide_by_zero(self):
        driver = ExecuteStub({"data": []}, {"data": None})
        self.assertEqual("", simphtml.get_html(driver, cutlist=True, session_id="tab-1", token="tok"))
        self.assertTrue(all(call[1:] == ("tab-1", "tok") for call in driver.calls))

    def test_get_html_rejects_list_response_without_data(self):
        with self.assertRaisesRegex(RuntimeError, "missing data"):
            simphtml.get_html(ExecuteStub({"result": "not complete"}, {"data": "<p>x</p>"}), cutlist=True)

    def test_get_html_text_only_respects_maxchars(self):
        page = "word " * 1000
        output = simphtml.get_html(ExecuteStub({"data": page}), text_only=True, maxchars=120)
        self.assertLessEqual(len(output), 120)
        self.assertIn("[TRUNCATED", output)

    def test_smart_truncate_keeps_partial_large_child(self):
        soup = BeautifulSoup(
            "<main>" + "".join("<section>" + ("x" * 5000) + "</section>" for _ in range(10)) + "</main>",
            "html.parser",
        )
        output = str(simphtml.smart_truncate(soup, 1000))
        self.assertLessEqual(len(output), 1000)
        self.assertIn("<section>", output)
        self.assertIn("[TRUNCATED", output)

    def test_smart_truncate_truncates_single_text_leaf(self):
        soup = BeautifulSoup("x" * 50000, "html.parser")
        output = str(simphtml.smart_truncate(soup, 1000))
        self.assertLessEqual(len(output), 1000)
        self.assertIn("[TRUNCATED", output)

    def test_password_value_attribute_is_stripped_by_html_cleaner(self):
        html = (
            '<input type="password" id="p1" value="hardcoded-secret">'
            '<input type="PASSWORD" id="p2" value="another-secret">'
            '<input type="text" id="t1" value="keep-me">'
            '<textarea id="ta">keep-text</textarea>'
        )
        out = str(simphtml.optimize_html_for_tokens(html))
        self.assertNotIn("hardcoded-secret", out)
        self.assertNotIn("another-secret", out)
        self.assertIn('value="keep-me"', out)
        self.assertIn("keep-text", out)

    def test_execute_js_rich_closed_response_is_failure(self):
        result = simphtml.execute_js_rich("location.reload()", ExecuteStub({"result": "reloaded", "closed": 1}), no_monitor=True)
        self.assertEqual("error", result["status"])
        self.assertTrue(result["reloaded"])
        self.assertIsNone(result["js_return"])

    def test_execute_js_rich_keeps_valid_null_and_false(self):
        for value in (None, False):
            with self.subTest(value=value):
                result = simphtml.execute_js_rich("return value", ExecuteStub({"data": value}), no_monitor=True)
                self.assertEqual("success", result["status"])
                self.assertIs(value, result["js_return"])

    def test_execute_js_rich_does_not_snapshot_global_tabs(self):
        class NoSnapshotDriver(ExecuteStub):
            def get_session_dict(self, **kwargs):
                raise AssertionError("global tab snapshot must not be used")

        result = simphtml.execute_js_rich("return null", NoSnapshotDriver({"data": None}), no_monitor=True)
        self.assertNotIn("newTabs", result)

    def test_execute_js_rich_uses_driver_new_tabs_only(self):
        tabs = [{"id": "new-1", "url": "https://example.invalid"}]
        result = simphtml.execute_js_rich("open()", ExecuteStub({"data": None, "newTabs": tabs}), no_monitor=True)
        self.assertEqual(tabs, result["newTabs"])

    def test_find_changed_elements_counts_duplicate_insertions(self):
        before = "<div><span>same</span></div>"
        after = "<div><span>same</span><span>same</span><span>same</span></div>"
        self.assertEqual(2, simphtml.find_changed_elements(before, after)["changed"])

    def test_find_changed_elements_counts_pure_deletions(self):
        before = "<div><span>a</span><span>b</span></div>"
        after = "<div><span>a</span></div>"
        result = simphtml.find_changed_elements(before, after)
        self.assertEqual(1, result["changed"])
        self.assertIn("<div>", result["top_change"])

    def test_find_changed_elements_does_not_double_count_replacement(self):
        before = "<div><span>a</span></div>"
        after = "<div><span>b</span></div>"
        self.assertEqual(1, simphtml.find_changed_elements(before, after)["changed"])

    def test_execute_js_rich_invalid_response_is_failure(self):
        result = simphtml.execute_js_rich("return 1", ExecuteStub(None), no_monitor=True)
        self.assertEqual("error", result["status"])
        self.assertIn("invalid response", result["error"])

    def test_execute_js_rich_requires_data_and_nonempty_error_fallback(self):
        for response in ({"result": "not complete"}, Exception("")):
            with self.subTest(response=response):
                result = simphtml.execute_js_rich("return 1", ExecuteStub(response), no_monitor=True)
                self.assertEqual("error", result["status"])
                self.assertTrue(result["error"])

    def test_execute_js_rich_monitor_key_is_scoped_and_stopped(self):
        driver = ExecuteStub(
            {"data": "<p>before</p>"},
            {"data": None},
            {"data": []},
            {"data": "<p>after</p>"},
        )
        with mock.patch.object(simphtml.time, "sleep", return_value=None):
            result = simphtml.execute_js_rich("return null", driver, session_id="tab-1")
        self.assertEqual("success", result["status"])
        match = re.search(r"_tm_[0-9a-f]{32}", driver.calls[0][0])
        self.assertIsNotNone(match)
        self.assertIn(match.group(0), driver.calls[2][0])

    def test_execute_js_rich_cancel_after_baseline_skips_user_script(self):
        cancel_event = threading.Event()

        class CancelAfterBaseline(ExecuteStub):
            def execute_js(self, code, session_id=None, token=None):
                response = super().execute_js(code, session_id, token)
                if len(self.calls) == 1:
                    cancel_event.set()
                return response

        driver = CancelAfterBaseline({"data": "<p>before</p>"}, {"data": []})
        with mock.patch.object(simphtml.time, "sleep", return_value=None):
            result = simphtml.execute_js_rich("return 1", driver, session_id="tab-1", cancel_event=cancel_event)
        self.assertEqual("error", result["status"])
        self.assertEqual(2, len(driver.calls))
        self.assertNotIn("return 1", "".join(call[0] for call in driver.calls))


if __name__ == "__main__":
    unittest.main()

    def test_js_scan_helpers_populate_nodeinfo_and_have_no_debug_console_logs(self):
        self.assertIn('nodeInfo.set(clone, info);', simphtml.js_optHTML)
        self.assertNotIn('console.log(', simphtml.js_optHTML)
        self.assertNotIn('console.log(', simphtml.js_findMainList)
        self.assertIn("sourceNode.tagName === 'INPUT' && sourceNode.type === 'password'", simphtml.js_optHTML)
