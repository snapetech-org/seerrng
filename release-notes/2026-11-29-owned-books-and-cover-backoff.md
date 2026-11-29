# Owned books and considerate cover loading

- The native Books **In library** view now reads the owned-library endpoint instead of filtering a discovery feed. Books outside the first discovery pages are included, with explicit **Load More** paging.
- Ebook, audiobook and combined views retain their actual scanned availability. The combined view includes only permitted formats and reports a failed source instead of presenting a partial library as complete.
- Library requests contain only supported format and page parameters. Discovery filters remain available when returning to **All** or **Not yet**.
- Cover downloads and background warming share provider cooldowns after HTTP 429. They respect the full `Retry-After` deadline, suppress queued retries, and keep fresh or stale cached artwork available. Missing artwork responses include retry metadata without caching the temporary failure.

Fixes #720. The explicit paging and rate-limit presentation improvements are covered by #704.
