---
category: fixed
audience: users, operators
area: requests
action: Review the destination quality profile if a 4K request reports that it allows HD.
breaking: false
---

4K movie and TV requests now check that the Radarr or Sonarr quality profile allows only 2160p. If an existing movie or series uses a profile that allows HD, SeerrNG stops before asking the service to search with that profile.
