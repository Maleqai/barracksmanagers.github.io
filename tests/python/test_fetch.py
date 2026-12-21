import unittest
import urllib.error
from unittest import mock

import helpers  # noqa: F401  (puts scripts/ on sys.path)
from lib import fetch


class FakeResponse:
    def __init__(self, body):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self):
        return self.body


class ReadUrlTest(unittest.TestCase):
    def run_with(self, outcomes):
        waits = []
        calls = iter(outcomes)

        def fake_urlopen(url, timeout):
            outcome = next(calls)
            if isinstance(outcome, BaseException):
                raise outcome
            return FakeResponse(outcome)

        with mock.patch.object(fetch.urllib.request, "urlopen", fake_urlopen):
            result = fetch.read_url("https://example.invalid/x.csv", timeout=1, sleep=waits.append)
        return result, waits

    def test_returns_body_first_time(self):
        self.assertEqual(self.run_with([b"ok"]), (b"ok", []))

    def test_retries_a_read_timeout_then_succeeds(self):
        result, waits = self.run_with([TimeoutError("The read operation timed out"), b"ok"])
        self.assertEqual(result, b"ok")
        self.assertEqual(waits, [5])

    def test_retries_a_connection_error_then_succeeds(self):
        result, waits = self.run_with([urllib.error.URLError("handshake timed out"), urllib.error.URLError("x"), b"ok"])
        self.assertEqual(result, b"ok")
        self.assertEqual(waits, [5, 15])

    def test_gives_up_after_three_attempts(self):
        with self.assertRaises(TimeoutError):
            self.run_with([TimeoutError(), TimeoutError(), TimeoutError()])

    def test_does_not_retry_an_http_error(self):
        err = urllib.error.HTTPError("https://example.invalid", 404, "Not Found", {}, None)
        with self.assertRaises(urllib.error.HTTPError):
            self.run_with([err])


if __name__ == "__main__":
    unittest.main()
