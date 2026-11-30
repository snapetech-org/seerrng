---
category: fixed
audience: users, operators
area: security
action: none
breaking: false
---

Lumen now checks metadata credential changes against a fresh settings read after saving. Secrets remain write-only, and stale persisted state keeps the edit available for retry.
