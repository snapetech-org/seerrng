---
category: changed
audience: users, operators
area: settings
action: none
breaking: false
---

Lumen confirms Servarr settings and deletions before closing forms. Stale reads preserve drafts for safe retry; updates use the assigned service ID to prevent duplicates, and deletion retries check state first. API keys remain write-only.
