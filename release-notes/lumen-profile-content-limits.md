---
category: added
audience: users, operators
area: requests
action: none
breaking: false
---

An experience profile can set a movie and TV age rating ceiling and switch off request types. The server enforces both: titles above the ceiling leave Discover, search, collections and person pages, and every request path refuses blocked types and ratings. The effective ceiling is the strictest of the server age gate, the person's own maturity limit and their profile. Profiles only restrict, never grant, and admins are exempt. Invites can assign a profile through `PUT /api/v1/lumen/experience/assignments/:userId`, which never overwrites an admin's choice.
