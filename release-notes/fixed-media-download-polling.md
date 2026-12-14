---
category: fixed
audience: users
area: download-status
action: none
breaking: false
---

Movie, TV, book, music, comic, magazine, and sports details keep refreshing after a download leaves the provider queue until SeerrNG observes the media becoming available. Author, book-series, collection, request-card, and request-history views also refresh when one of their titles is still processing a download. Adult details refresh while an acquisition is processing. Software requests continue to use their existing status polling. Closing the manage panel no longer triggers a full page reload.

The download-polling behavior was contributed to upstream Seerr in [commit `debd54d7d`](https://github.com/seerr-team/seerr/commit/debd54d7df34283e079075c895b2fb05ea6b1466) by [@fallenbagel](https://github.com/fallenbagel). SeerrNG independently adapted and extended it for its additional media types and views.
