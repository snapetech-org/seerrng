---
category: added
audience: users, operators
area: requests
action: Optional. Add the 3D Radarr through PUT /api/v1/settings/movies3d and leave the 3D library out of the media server library scan.
breaking: false
---

Movies can be requested in 3D from a separate Radarr that feeds a 3D-only library. Members who may request movies see Request in 3D on movie pages; the request is sent at once, without approval, up to a per-member limit of open 3D requests. The 3D status comes only from that Radarr, so a 3D copy never marks the 2D or 4K movie available.
