"""Fail closed when the latest scanner is not covered by reviewed native pins."""
import json
from pathlib import Path
import importlib.util
import os
import sys
import time
import urllib.error
import urllib.request
from email.utils import parsedate_to_datetime
from datetime import datetime, timezone

SUPPORTED_CURRENT = "v0.76.2"


def verify_current(payload):
    if (not isinstance(payload, dict) or payload.get("tag_name") != SUPPORTED_CURRENT
            or payload.get("draft") is not False or payload.get("prerelease") is not False):
        raise ValueError("Current Trivy release changed; review and update its native checksum pins")
    return SUPPORTED_CURRENT


def rate_limit_retry_delay(error, attempt, now=None):
    """Return a bounded delay only when GitHub identifies a rate limit."""
    status = getattr(error, "code", None)
    if status not in (403, 429):
        return None

    headers = getattr(error, "headers", None) or {}
    retry_after = headers.get("Retry-After")
    if retry_after:
        try:
            return min(15.0, max(0.0, float(retry_after)))
        except ValueError:
            try:
                retry_at = parsedate_to_datetime(retry_after)
                current = datetime.fromtimestamp(now or time.time(), timezone.utc)
                if retry_at.tzinfo is None:
                    retry_at = retry_at.replace(tzinfo=timezone.utc)
                return min(15.0, max(0.0, (retry_at - current).total_seconds()))
            except (TypeError, ValueError, OverflowError):
                pass

    if headers.get("X-RateLimit-Remaining") == "0":
        try:
            return min(15.0, max(0.0, float(headers.get("X-RateLimit-Reset")) - (now or time.time())))
        except (TypeError, ValueError):
            return min(15.0, 2.0 ** attempt)

    try:
        body = error.read(4096).decode("utf-8", errors="replace").lower()
    except (AttributeError, OSError):
        body = ""
    if "rate limit" in body or "secondary limit" in body:
        return min(15.0, 2.0 ** attempt)
    return None


if __name__ == "__main__":
    path = Path(__file__).parent.parent / "setup-gh-cli/download-release-asset.py"
    spec = importlib.util.spec_from_file_location("verified_release", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    opener = urllib.request.build_opener(module.GitHubRedirects())
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    for attempt in range(3):
        request = urllib.request.Request("https://api.github.com/repos/aquasecurity/trivy/releases/latest",
                                         headers={"User-Agent": "SeerrNG-verified-tool-bootstrap", "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"})
        if token:
            request.add_unredirected_header("Authorization", "Bearer " + token)
        try:
            with opener.open(request, timeout=20) as response:
                data = response.read(256 * 1024 + 1)
                if len(data) > 256 * 1024:
                    raise ValueError("Trivy release metadata exceeds its size limit")
            break
        except (urllib.error.URLError, TimeoutError) as error:
            status = getattr(error, "code", None)
            if status == 401 and token:
                token = None
                delay = 0.25
            elif status in (403, 429):
                delay = rate_limit_retry_delay(error, attempt)
                if delay is None:
                    raise RuntimeError(f"Current Trivy metadata request failed ({status})") from None
            elif status is not None and status < 500:
                raise RuntimeError(f"Current Trivy metadata request failed ({status})") from None
            else:
                delay = min(15.0, 2.0 ** attempt)
            if attempt == 2:
                raise RuntimeError("Current Trivy metadata unavailable after bounded retries") from None
            print("Retrying official current-scanner metadata", file=sys.stderr)
            time.sleep(delay)
    print(verify_current(json.loads(data)))
