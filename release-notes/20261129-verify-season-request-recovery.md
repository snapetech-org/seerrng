---
category: fixed
audience: users, operators
area: requests
action: none
breaking: false
---

Verified the existing season-request recovery for #722: temporary metadata failures retain loaded season data, missing seasons are retried, and whole-season requests remain available when episode details cannot load. The focused server and request-dialog suites passed all 46 cases; no additional product change was needed.
