---
category: fixed
audience: users, operators
area: settings
action: none
breaking: false
---

Lumen now confirms IPTV Tunerr settings against the successful PUT response and a
fresh settings readback before clearing edits or saved-password intent. A stale
readback keeps the administrator's changes retryable without exposing the
password.
