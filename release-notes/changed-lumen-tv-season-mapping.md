---
category: changed
audience: users
area: requests
action: none
breaking: false
---

Lumen managers can now map requested TV seasons to the selected Sonarr series' TVDB or alternate season order and retry failed requests caused by unresolved TVDB identity or mismatched season numbering.

[@castiliad](https://github.com/castiliad) reported the identity and season-numbering failure to upstream Seerr in [issue #3488](https://github.com/seerr-team/seerr/issues/3488). [@fallenbagel](https://github.com/fallenbagel) proposed related identity resolution, failure feedback, season mapping, and scanner-correlation changes in upstream [PR #3489](https://github.com/seerr-team/seerr/pull/3489), [#3490](https://github.com/seerr-team/seerr/pull/3490), and [#3493](https://github.com/seerr-team/seerr/pull/3493)–[#3496](https://github.com/seerr-team/seerr/pull/3496). SeerrNG independently adapted these behaviors; these contributors worked on upstream Seerr and did not contribute to or endorse this fork.
