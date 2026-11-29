# BookOrbit contract verification

BookOrbit v3.10.0 (commit `cf04f93832a0a89323da16fd82f32ffbc8f59fde`)
ran in production mode on disposable PostgreSQL 18.7. The SeerrNG server
clients authenticated with real scoped keys. The test exercised single ebook
and paired ebook and audiobook submission, request readback and cancellation,
and rejection of a read-only key during the acquisition connection check.
That check calls the non-mutating availability endpoint with an empty list.

The server accepted author, book-series, and comic-series SmartScope queries.
A saved author shelf reported zero on the empty library and one after an EPUB
scan. Native Kobo sync enabled and disabled through the SmartScope endpoint.
A virtual Kobo device received the named SmartScope tag and its EPUB through
the stock sync API. The test also confirmed the old attested member route
rejects a key, the saved-scope POST works, and the scoped Dock summary is
readable. Physical Kobo sync and a production Dock-to-library handoff still
need device and operator validation.

The focused Vitest suite passed 74 tests. Lumen Playwright passed eight tests,
including Readarr and Bindery as adjacent settings consumers. Compared
`/admin/readarr` and `/admin/reader-delivery` against `8f1b2e0` with
desktop (1440 × 900) and Pixel 7 emulation. The BookOrbit form retained the
existing row, input, and action styles while accepting an API key with a blank
username. Reader Delivery used the same credential row for a masked key and
confirmed saving and clearing by API readback. The test used a fixture for the
browser-facing API. Classic-interface coverage was through focused component
and route tests.
