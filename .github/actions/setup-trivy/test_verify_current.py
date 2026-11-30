import importlib.util
from io import BytesIO
from pathlib import Path
from urllib.error import HTTPError
import unittest

spec = importlib.util.spec_from_file_location("current_scanner", Path(__file__).with_name("verify-current.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class CurrentScannerTests(unittest.TestCase):
    def test_reviewed_current_stable_release_is_accepted(self):
        self.assertEqual(module.verify_current({"tag_name": "v0.76.2", "draft": False, "prerelease": False}), "v0.76.2")

    def test_new_or_malformed_releases_fail_instead_of_silently_using_an_old_scanner(self):
        for payload in [None, [], {}, {"tag_name": "v0.76.3", "draft": False, "prerelease": False},
                        {"tag_name": "v0.76.2", "draft": True, "prerelease": False},
                        {"tag_name": "v0.76.2", "draft": False, "prerelease": True}]:
            with self.subTest(payload=payload):
                with self.assertRaises(ValueError):
                    module.verify_current(payload)

    def test_rate_limit_retry_respects_retry_after(self):
        error = HTTPError("https://api.github.com", 403, "rate limited", {"Retry-After": "4"}, BytesIO(b""))
        self.assertEqual(module.rate_limit_retry_delay(error, 0, now=100), 4)

    def test_primary_rate_limit_wait_is_bounded(self):
        error = HTTPError(
            "https://api.github.com",
            403,
            "rate limited",
            {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "500"},
            BytesIO(b""),
        )
        self.assertEqual(module.rate_limit_retry_delay(error, 1, now=100), 15)

    def test_secondary_rate_limit_uses_bounded_backoff(self):
        error = HTTPError("https://api.github.com", 429, "rate limited", {}, BytesIO(b"secondary rate limit"))
        self.assertEqual(module.rate_limit_retry_delay(error, 2, now=100), 4)

    def test_non_rate_limit_forbidden_response_is_not_retried(self):
        error = HTTPError(
            "https://api.github.com",
            403,
            "forbidden",
            {"X-RateLimit-Remaining": "20"},
            BytesIO(b"Resource not accessible by integration"),
        )
        self.assertIsNone(module.rate_limit_retry_delay(error, 0, now=100))


if __name__ == "__main__":
    unittest.main()
