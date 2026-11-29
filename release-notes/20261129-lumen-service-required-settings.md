---
category: fixed
audience: operators
area: integrations
action: Retry adding the service in Lumen; checkbox values no longer need to be toggled first.
breaking: false
---

Lumen now sends explicit defaults for untouched service checkboxes and required tag arrays when adding Radarr, Sonarr, Lidarr, Readarr-compatible and Whisparr services. Selected options remain intact. Service setup also displays useful API validation details and keeps the draft available for correction. Fixes #721.
