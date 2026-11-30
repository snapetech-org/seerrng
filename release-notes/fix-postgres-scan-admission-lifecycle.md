---
category: fixed
audience: users, operators
area: interface
action: none
breaking: false
---

PostgreSQL scans, downloads, and request dispatch no longer freeze when concurrent work waits on service locks. Database admission now precedes local locks, and background jobs use their own context after the initiating response. Resolves SeerrNG #729.
