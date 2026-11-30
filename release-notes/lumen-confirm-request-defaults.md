---
category: changed
audience: users, operators
area: requests
action: none
breaking: false
---

Lumen now confirms default request quotas and new-user permissions through a
fresh settings read before reporting success. If the saved values do not match,
the edited values remain available so an administrator can retry.
