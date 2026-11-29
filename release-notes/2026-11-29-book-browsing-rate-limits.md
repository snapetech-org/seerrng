# Controlled book browsing and rate-limit recovery

- Native book and audiobook grids now load another page only when you choose **Load More** or **Continue Search**. Availability filters and Back navigation no longer scan successive pages automatically.
- A failed page stops further paging while retaining books that already loaded. Retry resumes the failed feed explicitly.
- HTTP 429 responses show a rate-limit message and the server's retry countdown. The retry and paging controls stay disabled during that pause; unrelated failures no longer blame Open Library.

Fixes #704. The owned-library source and cover-provider backoff are tracked separately in #720.
