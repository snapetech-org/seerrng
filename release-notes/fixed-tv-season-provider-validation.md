---
category: fixed
audience: users, operators
area: requests
action: none
breaking: false
---

TV requests now reject seasons that have no episodes in the selected metadata provider. If Sonarr lacks a requested season, SeerrNG applies the available seasons, marks the request failed with the missing season details in its dispatch log, and keeps any partially added series linked for retry. Source: upstream [Seerr PR #3703](https://github.com/seerr-team/seerr/pull/3703), contributed by [@fallenbagel](https://github.com/fallenbagel), in response to [issue #3701](https://github.com/seerr-team/seerr/issues/3701), reported by [@kanin-te-sova](https://github.com/kanin-te-sova). SeerrNG independently adapted and verified the behavior.
