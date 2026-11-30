---
category: fixed
audience: users, operators
area: settings
action: none
breaking: false
---

Lumen now confirms media server connection settings from a fresh settings read
before reporting a save as successful. If the server returns stale settings,
the edited values remain available to retry. Saved API keys remain redacted.
