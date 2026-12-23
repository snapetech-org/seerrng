---
category: security
audience: users
area: podcasts
action: none
breaking: false
---

Podcast show, episode, artwork, queue, and follow routes enforce follower visibility, so linked users cannot access or follow another account's followed shows by item ID. Podcast follow mutations also require podcast management permission before reading or changing an item. Episode playback state reflects the linked user's progress; ambiguous or failed identity lookups fail closed.
