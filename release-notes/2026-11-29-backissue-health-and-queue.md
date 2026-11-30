---
category: fixed
audience: users, operators
area: comics
action: none
breaking: false
---

BackIssue health checks now validate one collection page, avoiding false oversized-catalog errors when totals are missing. Queue results stay isolated by API key and HTTP/HTTPS origin, and disabled connections cannot suppress an active queue. API keys remain in headers.
