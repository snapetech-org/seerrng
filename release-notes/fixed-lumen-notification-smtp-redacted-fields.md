---
category: fixed
audience: users, operators
area: settings
action: none
breaking: false
---

Lumen notification readback now accounts for SeerrNG redacting SMTP host and
username values. Valid SMTP edits are confirmed from their redacted projection;
if persisted settings do not match, the draft remains available for retry.
