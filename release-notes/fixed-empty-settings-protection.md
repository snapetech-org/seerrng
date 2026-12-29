---
category: fixed
audience: users
area: settings
action: none
breaking: false
---

Startup now stops when an existing `settings.json` is empty, preserving it for recovery instead of replacing it with defaults. Source: open upstream [Seerr PR #3796](https://github.com/seerr-team/seerr/pull/3796), contributed to upstream Seerr by [@fallenbagel](https://github.com/fallenbagel) in response to [issue #3768](https://github.com/seerr-team/seerr/issues/3768), reported by [@aukesj](https://github.com/aukesj). SeerrNG independently adapted the empty-file guard while retaining its private settings-file protections. The upstream PR remains open and unmerged.
