---
category: changed
audience: users, operators
area: settings
action: none
breaking: false
---

Lumen admin settings now distinguish an accepted write from an unconfirmed
readback. If the save or removal request succeeds but the follow-up check fails,
the form remains open with its draft intact and tells the administrator to
retry after reviewing the current server state.
