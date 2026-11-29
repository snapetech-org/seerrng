# Issue 743: audiobook discovery and format visibility

## Scope and findings

Report: [SeerrNG #743](https://github.com/snapetech-org/seerrng/issues/743).
Baseline: `3d34fb3fc87874bef28de30fe36209383facf81a`, including the search
streaming changes in [PR #747](https://github.com/snapetech-org/seerrng/pull/747).

| Reported behavior | Finding and disposition |
| --- | --- |
| Global search waits for books before showing movies and series | The baseline already streams video results independently. This change adds a regression that holds audiobook discovery pending while a movie is visible, and removes requests for unconfigured ebook services. |
| Settings return to the account page without the administration search and categories | The baseline's settings return links already target `/admin`. A browser regression now follows General Settings → Administration and verifies both directory controls. No navigation redesign was necessary. |
| An audiobook-only household still sees ebook menus | Shell's primary book links already checked configured formats, but Discover, Search, the book header switch, and the recommendation destination used category visibility alone. One shared format-support helper now keeps those entry points consistent while retaining per-account category restrictions. |
| Audiobook recommendations and discovery only show already tracked titles | The audiobook browse API read the manager's `/book` library and sorted that list. Audio-only browsing now uses a paged Open Library query restricted to works with a catalogued audio format. The connected library remains the source for the owned view. |
| “Not yet” waits and then has no matching books | A manager library containing only owned books cannot supply new discoveries. Browsing now has an external catalogue. Existing conservative identity handling remains: canonical works whose local library status cannot be resolved are accompanied by the library-status note, rather than declared unowned. A catalogue failure is still an error rather than an empty successful result. |
| Synced titles appear days later | The reporter's database and provider logs were not available, so the exact delayed scan was not reproduced. The separate PostgreSQL admission correction for #729 and ChaptarrNG malformed-edition correction ([commit](https://github.com/snapetech-org/chaptarrng/commit/1a102eb29131cf31a7c969e73f4e264d64fe0ead)) address known blocking/failing scan paths. This change also makes discovery independent of a completed library sync. |

Confidence is **high** in the reproduced format leaks and library-only discovery
cause, and **moderate** that the combined repairs explain every symptom of the
original installation. This commit references the broad issue without claiming
to have reproduced its production sync history.

## API design and primary references

Audio browsing uses `format:(audio OR audiobook OR mp3)`. It applies only when
the request is for audiobooks alone, an audiobook service is configured, and
there is no title, author, or narrator query. It reuses the existing provider
deadline, page bounds, subject/year/language/rating filters, date and ranking
rules, work mapping, and exact local identity lookup. The response explicitly
identifies Open Library as its metadata source and preserves canonical work IDs.
No absent local match is converted into fabricated ownership or availability.

Explicit audiobook title/author and narrator searches retain the configured
manager's lookup, recording metadata, and known-catalogue fallback. Existing
combined ebook/audiobook search semantics are unchanged. A provider outage does
not silently replace catalogue discovery with the tracked library.

Primary references checked on 2026-11-29:

- [Open Library Search API](https://openlibrary.org/dev/docs/api/search): paged
  work search, fielded queries, sorts, and work/edition distinctions.
- [Open Library search schema](https://github.com/internetarchive/openlibrary/blob/master/conf/solr/conf/managed-schema.xml):
  `format` is a multivalued `text_en_splitting` field.
- [Open Library work search implementation](https://github.com/internetarchive/openlibrary/blob/master/openlibrary/plugins/worksearch/schemes/works.py):
  the work search scheme exposes the `format` field.
- [Live audio-format query](https://openlibrary.org/search.json?q=format%3A%28audio%20OR%20audiobook%20OR%20mp3%29&fields=key,title,format&limit=3&sort=trending):
  a successful read returned HTTP 200 and 168,549 works in 7.45 seconds. Its
  three sample records included audio formats. One earlier read returned 503;
  the implementation retains the established retryable outage behavior.

Open Library's physical-format coverage is incomplete. Discovery is a catalogue
of known works with audio editions, not a promise of every audiobook or of an
available download. Ratings and publication years describe the work; the
recording is selected through the existing detail/request flow.

## UI ownership and rendered evidence

The supplied report screenshots and both UI maintainer standards were reviewed.
The existing owners remain in place: `app.css` owns `.ph`, `.seg`, `.seg.wide`,
the desktop sidebar, and the narrow `.books-links` overflow behavior;
`lumen.css` owns scrolling `.chips` and `.chip` controls. No CSS, dimensions,
theme tokens, or new page-specific styles were added.

Baseline and candidate were rendered using identical fixture responses, at
1440 × 900 CSS pixels and the iPhone 13 preset's 390 × 664 CSS pixels (DPR 3).
The baseline worktree was pinned to the commit above. Both sizes were visually
inspected for these routes and states:

| Route/state | Observed result |
| --- | --- |
| `/`, audiobook-only household | The unsupported Books chip is removed. Audiobooks, the movie/series controls, shelves, header, and navigation retain their geometry. |
| `/audiobooks`, loaded discovery shelves | The unsupported two-format switch is removed; the normal header flow closes the resulting space. Existing filter, shelf, card, and mobile navigation geometry is retained. |
| `/audiobooks`, both formats configured | Both links remain usable, the current-format state is preserved, and the ebook destination opens correctly. |
| `/search?q=story`, loaded results | Only supported book scopes appear; an audiobook-only result section is labelled Audiobooks. Video and audiobook card presentation is retained. |
| `/search?q=story`, delayed audio source | Movie results remain visible before the audio response is released, and remain present when the audio result arrives. |
| `/admin/general` → `/admin` | The return destination contains Search Settings and Administration Categories. Matched administration screenshots are byte-identical between baseline and candidate. |

Retained task evidence:

- `ui743-baseline/book-format-capture.local-capture-{discover,books,search,admin}-{desktop,iphone}/audio-only-*.png`
- `ui743-candidate-captures/book-format-capture.local-capture-{discover,books,search,admin}-{desktop,iphone}/audio-only-*.png`
- `ui743-candidate/` contains the focused browser run's screenshots and traces.
- `openlibrary-audio-qualified-sample.json` contains the successful public API
  probe response. Provider probes are separate from mocked route tests.

The evidence is under the task workspace at
`/workspace/scratch/67ee38e362cf`. Visual acceptance is verified for the listed
Lumen routes and states. Native theme layouts, real provider credentials, and
the reporter's production database were not part of this UI comparison.

## Validation

- **56 server route tests passed** for `GET /discover/books`, book language
  policy, and media-category guards. New cases cover paged external audio
  discovery, all shelf sorts, exact owned-work matches, untracked works,
  catalogue filters, and provider failure. Manager keyword/author/narrator
  behavior and combined-format regressions also pass.
- **4 format-support tests passed**, covering audiobook-only, ebook-only,
  dual-format, ReadMeABook, explicit disabled flags, legacy flags, and missing
  settings.
- **38 browser checks passed** across desktop and iPhone: the new four-case
  cross-page regression, personal book shelves, existing book shelf and “Not
  yet” behavior, audiobook search fallback status handling, configured-format
  navigation, and streamed-search partial failure/Retry behavior.
- The separate baseline/candidate capture runs each passed all eight capture
  cases. Those captures are not counted as additional behavioral coverage.
- Lumen TypeScript checking, Prettier checks, and `git diff --check` pass.
- An independent source review found no blocking backend defect and confirmed
  the physical-format coverage limitation above.

Targeted server command:

```sh
node server/test/index.mts server/routes/discover.test.ts --test-name-pattern 'GET /discover/books|book language discovery policy|media category availability guards'
```

Browser checks used the repository Playwright tests with the local Chromium
executable and a Vite server in the same invocation. No dependency manifest,
lockfile, or CI workflow was changed.
