---
category: fixed
audience: users, operators
area: comics
action: none
breaking: false
---

BackIssue connection tests now validate a single collection page without requiring a catalog total, fixing false “unexpectedly large collection” errors on populated libraries. Queue tracking keeps connections with different API keys or HTTP/HTTPS settings separate and ignores disabled entries before sharing a queue response, so an obsolete connection cannot suppress a working one. Health checks and queue requests retain header-based API-key authentication.
