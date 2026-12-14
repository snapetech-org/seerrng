---
category: fixed
audience: users
area: plex-auth
action: none
breaking: false
---

Plex sign-in retries temporary PIN lookup 404 responses while the PIN remains valid, allowing new PINs to finish linking after a brief delay. SeerrNG independently adapted this fix from upstream Seerr commit [`9e2021b82`](https://github.com/seerr-team/seerr/commit/9e2021b829786e6ba7853463d4cf5aa5cea14f6d), contributed by [@0xSysR3ll](https://github.com/0xSysR3ll).
