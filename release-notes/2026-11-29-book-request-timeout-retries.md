### Fixed

- Slow book metadata lookups keep approved requests in the durable retry queue, including cancelled HTTP requests and failures without a `Retry-After` header. Provider outages no longer cascade through alternate metadata routes.
- Background request lookups now allow two minutes for a cold catalog, while interactive lookups retain their shorter deadline. Administrators can set `BOOK_REQUEST_LOOKUP_TIMEOUT_MS` to 1,000–300,000 milliseconds (default 120,000).

Resolves #703.
