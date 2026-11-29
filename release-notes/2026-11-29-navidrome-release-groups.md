---
category: fixed
audience: users, operators
area: music
action: none
breaking: false
---

Navidrome availability scans now resolve MusicBrainz release IDs to release-group IDs before matching albums. Existing requests and Lidarr records become available when the album is in Navidrome, instead of creating a second record under the release ID. Albums whose identity cannot be resolved are skipped without stopping the rest of the scan.
