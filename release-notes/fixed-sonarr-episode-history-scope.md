---
category: fixed
audience: users
area: episode-queue
action: none
breaking: false
---

Episode Queue reads Sonarr deletion history for the matching series, keeps events through the bounded 1,000-record response, and ignores deletions that predate the user's series request. Deleted episodes stay out of the queue only when their deletion happened after that request; a later explicit request makes the episode eligible again.
