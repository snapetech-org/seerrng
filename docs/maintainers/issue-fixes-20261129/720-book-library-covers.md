# #720 — Owned Books inventory and cover-provider cooldowns

## Result

**Confidence: high for the tested owned-inventory routing and cover backoff.**
The native **In library** view passed all six browser cases: `all`, `ebook`
and `audiobook` at 390 × 900 and 1440 × 900. The matched baseline reproduced
the old discovery-endpoint behavior in all six cases. The same candidate and
baseline, actual native components, CSS and framework boundaries described in
[the #704 record](704-book-browsing.md) were used.

Candidate Books source was the working-tree change on
`22518e0be964572a61528456dd3323d3bd24da11`;
`src/components/Discover/DiscoverBooks/index.tsx` SHA-256 was
`c09943a509a1079bde3d783381a1846bb34512b15b91b6115cee87332d3d52c2`.
The cover implementation was independently tested at
`a01d421fe6d836bd704d2098e2cda84820a56bb2` before integration.

## Owned-library browser contract

Each case opened `/discover/books` or `/discover/audiobooks` with
`libraryView=available`, its selected `format`, and existing discovery
bookmarks: `sortBy=newest`, `search=portable title`, `author=Known Author`,
`subject=fiction`, `firstPublishYear=2020`, `language=eng`, `minRating=4`.

- The candidate requested only `/api/v1/book/library?page=1&format=...`.
  No discovery request occurred while the owned view was selected; none of
  the saved discovery filters leaked into the library request.
- Actual owned title captions, green availability badges, the **In library**
  heading and selected availability control were visible in all formats.
- Scrolling, resizing and waiting did not fetch page 2. **Load More** fetched
  that page once with only `page` and `format`; the button disappeared at the
  end of the fixture's two-page library.
- Switching availability to **All** made exactly one discovery request with
  all saved filters restored. The bookmark's `search` parameter became the
  API's `query`, and the URL retained the original filters.
- Baseline made discovery requests while **In library** was selected and
  displayed the discovery fixture; it never requested owned inventory.
- All six candidate cases reported no uncaught browser errors and no
  horizontal page overflow.

Visual review covered all six baseline/candidate pairs and both restored
discovery states. Headings, format/availability controls, loaded counts, owned
captions, spacing and phone/desktop grids were accepted for this change.
Missing-artwork cards retain their pre-existing full overlay, including some
overlap of overlay author text and actions; the baseline shows the same
behavior. The fixtures intentionally own one format per record, so the shared
card may still offer a request for the absent other format. Neither card
overlays nor request dialogs were changed or qualified by this work.

## API and image-provider verification

The library route/OpenAPI suites passed **19/19** tests, covering combined
formats, category permissions, distinct identities, real file availability,
pagination, cache sharing and provider failures. A failed source cannot appear
as a complete successful combined library.

The cover, avatar, warmer and HTTP error suites passed **106/106** tests with
serial test-file execution. They used controlled Axios adapters and local
cache files, without real external network requests. Checks covered:

- Same-cover coalescing and one public-origin cooldown shared by independent
  proxy instances, including warmers and routed requests.
- Distinct cache misses and requests already queued by `axios-rate-limit`
  stopping before network dispatch after a 429.
- Fresh/stale cached covers remaining usable while refreshes are paused.
- Full delay-seconds and HTTP-date `Retry-After`, including long waits,
  deadline resumption, default cooldowns, malformed/overflowing input and
  safe deadline arithmetic.
- Private/configured credential isolation, invalid-URL behavior and a healthy
  fallback origin while the primary origin is paused.
- Typed HTTP 429 with remaining `Retry-After` and `Cache-Control: no-store`,
  while unrelated failures retain generic HTTP 500 behavior.

Server typechecking, formatting and diff checks also passed for the isolated
cover change. Logs are `/workspace/scratch/67ee38e362cf/issue720-library-tests.log`,
`issue720-covers-full-test.log` and `issue720-covers-typecheck.log` in the same
directory. These fixture-based checks do not establish live provider behavior.

## Evidence and reproduction

Spec: `playwright/book-owned-library.spec.ts`; normal application selection is
`pnpm test:playwright book-owned-library.spec.ts` after the normal test build.
See the #704 record for the focused runner command and full-app exclusions.
The combined browser matrix passed **8/8 candidate** in 29.7 seconds and
**8/8 baseline reproduction** in 12.8 seconds. The six owned-library cases are
reported here separately from the two #704 cases. No CI job was run.

All paths in the table are beneath `/workspace/scratch/67ee38e362cf/`.
The result directory suffix is identical in `native-books-baseline-results`
and `native-books-candidate-results`.

| Format / viewport      | Result subdirectory                                            | Baseline / candidate filename                                        |
| ---------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------- |
| All / 390 × 900        | `book-owned-library-owned-a-54e40-thout-sending-them-at-390px` | `owned-before-all-390.png` / `owned-after-all-390.png`               |
| Ebook / 390 × 900      | `book-owned-library-owned-e-de036-thout-sending-them-at-390px` | `owned-before-ebook-390.png` / `owned-after-ebook-390.png`           |
| Audiobook / 390 × 900  | `book-owned-library-owned-a-0a77f-thout-sending-them-at-390px` | `owned-before-audiobook-390.png` / `owned-after-audiobook-390.png`   |
| All / 1440 × 900       | `book-owned-library-owned-a-ba753-hout-sending-them-at-1440px` | `owned-before-all-1440.png` / `owned-after-all-1440.png`             |
| Ebook / 1440 × 900     | `book-owned-library-owned-e-9508b-hout-sending-them-at-1440px` | `owned-before-ebook-1440.png` / `owned-after-ebook-1440.png`         |
| Audiobook / 1440 × 900 | `book-owned-library-owned-a-c2a7e-hout-sending-them-at-1440px` | `owned-before-audiobook-1440.png` / `owned-after-audiobook-1440.png` |

`discovery-restored-390.png` and `discovery-restored-1440.png` are in the
candidate All-format directories above. Browser logs are
`native-books-candidate.log` and `native-books-baseline.log` in the shared
scratch directory. The final test bootstrap also logs into the seeded test
account for normal full-app execution; the focused runner explicitly disables
only that authentication step.
