---
category: fixed
audience: users
area: settings
action: none
breaking: false
---

Empty settings.json files stop startup for recovery instead of being replaced by defaults. [@aukesj](https://github.com/aukesj) reported [#3768](https://github.com/seerr-team/seerr/issues/3768); [@fallenbagel](https://github.com/fallenbagel) contributed the guard upstream in [#3796](https://github.com/seerr-team/seerr/pull/3796). SeerrNG independently adapted it; PR remains open and unmerged.
