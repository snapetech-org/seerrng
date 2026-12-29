---
category: fixed
audience: users
area: requests
action: none
breaking: false
---

TV seasons marked complete by an earlier request can be requested again after they are deleted from the library. SeerrNG no longer counts completed seasons as outstanding request coverage or sends them back to Sonarr on retry. A late Sonarr dispatch failure also cannot overwrite season completion recorded by a library scan. [@fallenbagel](https://github.com/fallenbagel) contributed the original fix to upstream Seerr; SeerrNG independently adapted it ([PR #3805](https://github.com/seerr-team/seerr/pull/3805)).
