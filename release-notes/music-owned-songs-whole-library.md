---
category: fixed
audience: users, operators
area: music
action: none
breaking: false
---

Songs already in a large music library no longer show Get. The owned-song
index stopped after 50,000 songs read in title order, so on bigger libraries
most songs later in the alphabet looked missing in search, on artist pages and
in Get all. The index now reads the whole library (up to 400,000 songs), slows
down while the music server is busy, and logs a warning when it cannot cover
the whole library. Search also counts the library songs it found as owned
while the index is still being read. A live recording, remix, instrumental or
acoustic version no longer counts as owning the studio song.

- Albums on screen are checked against Aurral's batch lookup, so their owned / partly owned state and song counts are current.
