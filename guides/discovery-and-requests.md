[SeerrNG](../README.md) / [Guides](README.md) / Discovery and requests

# Discovery and requests

- [Seerr vs SeerrNG](#seerr-vs-seerrng)
- [What SeerrNG Does](#what-seerrng-does)
- [Project Status](#project-status)
- [Screenshots](#screenshots)
  - [Discover](#discover)
  - [Books](#books)
  - [Music](#music)
- [Make the interface your own](#make-the-interface-your-own)

<p align="center">
  <img src="../public/logo_full.png" alt="SeerrNG" style="margin: 20px 0" />
</p>

<p align="center">
  <img src="https://github.com/snapetech-org/seerrng/actions/workflows/ci.yml/badge.svg" alt="SeerrNG CI" />
  <a href="https://github.com/snapetech-org/seerrng/blob/main/LICENSE"><img src="https://img.shields.io/github/license/snapetech-org/seerrng" alt="License" /></a>
  <a href="https://discord.gg/5PyXBfvS6T"><img src="https://img.shields.io/badge/support-Discord-5865F2?logo=discord&logoColor=white" alt="Support on Discord" /></a>
</p>

<p align="center">
  Support SeerrNG development on
  <a href="https://ko-fi.com/snapetech">Ko-fi</a>.
</p>

# SeerrNG

SeerrNG is a self-hosted request and discovery app for personal media libraries. It extends the Seerr/Jellyseerr/Overseerr lineage beyond movies and TV into music, books, comics, magazines, emulation ROMs, and PC games while keeping the familiar request approval workflow for Plex, Jellyfin, Emby, and automation-service users.

SeerrNG is maintained by snapetech as a separate fork so we can move quickly on cross-media workflows and test ambitious features while keeping Seerr as the base for inherited video, user, server, and deployment behavior. The fork gives us room to develop and validate ideas before proposing them upstream; it does not presume that upstream should adopt every feature or the entire product direction. See [why SeerrNG is a fork](../docs/fork-rationale.md) for the rationale, integration changes, and conditions that could let upstream equivalents replace the fork, and [NOTICE.md](../NOTICE.md) for attribution rules.

For local MCP access, see the [SnapeTech MCP integration guide](../docs/integrations/snapetech-mcp.md).

The [SeerrNG app icons](../branding) and the Lumen interface are by [@ncbudd](https://github.com/ncbudd).

## Seerr vs SeerrNG

The [comprehensive feature comparison](../docs/feature-comparison.md) compares shared capabilities, SeerrNG extensions and unfinished work against pinned upstream sources. Every row links to an in-repository guide with source attribution.

## What SeerrNG Does

- Requests and approvals for movies, shows, music, ebooks, audiobooks, comics, magazines, emulation ROMs, and PC games.
- A companion Android APK client for connecting to one or more self-hosted SeerrNG servers.
- Movie and series Discover filters with 0.1-point TMDB rating thresholds, region-aware streaming-service filters, and media-specific title sorting. Provider filters support bulk select and clear, custom sliders accept public TMDB lists, filter state is URL-backed, and home sliders restore their position.
- Media-server integration with Plex, Jellyfin, and Emby, including watch-state-aware My Library views scoped to each linked account. Failed Plex library syncs preserve the saved library list, report connection failures clearly, and retry startup migration on the next restart.
- Jellyfin library synchronization preserves each library's enabled selection and stored scan timestamp across display-name changes when the server keeps its stable library ID. Adapted from Seerr [PR #3323](https://github.com/seerr-team/seerr/pull/3323).
- Optional administrator network restrictions for SeerrNG browser sign-ins, using IPv4 or IPv6 address and CIDR allowlists without blocking remote access for regular users.
- Administrators can require Jellyfin Quick Connect for Jellyfin sign-in; this disables Jellyfin password and plugin bridge sign-in while leaving Emby, Plex, local, and OpenID Connect sign-in independent. Adapted from Seerr [PR #3315](https://github.com/seerr-team/seerr/pull/3315).
- **Plex playback links:** use the hosted Plex Web App by default, or configure the full self-hosted web app URL (including a path such as `/web/index.html`) for **Play on Plex** links. See the [Plex settings guide](../docs/using-seerr/settings/mediaserver.mdx#web-app-url-optional). This documentation clarifies Seerr [issue #3220](https://github.com/seerr-team/seerr/issues/3220).
- Viewer-scoped movie and TV availability checks for linked Plex, Jellyfin, and Emby accounts, including visible seasons and exact request destinations. This SeerrNG adaptation is informed by Seerr [issue #180](https://github.com/seerr-team/seerr/issues/180) and [PR #3296](https://github.com/seerr-team/seerr/pull/3296); it does not change media-server permissions.
- Unified global Search across enabled media catalogs, including TMDB movie collections that open in SeerrNG's collection detail and request flows.
- Person pages with movie or TV credit filters and sorting by popularity, release date, rating, vote count, or title.
- Optional Jellyfin and Emby profile sync during user imports, refreshing linked provider names and avatars while preserving SeerrNG email addresses, local passwords, and permissions.
- Labeled movie and TV request destinations across multiple Radarr and Sonarr instances, with per-user access and availability tracked for each destination.
- Optional per-instance Radarr/Sonarr tag exclusions for library scans, with existing request history preserved and non-excluded service copies still counted.
- Advanced movie and TV requests resolve service, anime, account, and rule defaults without treating every displayed value as a deliberate override; editable requests can return to the configured Servarr defaults. See [request defaults and overrides](../docs/using-seerr/request-defaults.md).
- Temporary Radarr and Sonarr connection or server failures retry automatically with durable, bounded backoff; non-transient failures remain visible for review and manual retry.
- Managers can approve a one-time movie or TV request exception when a user's quota is full; optional Slack actions use a mapped account and the same request permissions as the web app. Manager API clients need both user-management and request-management permission to attribute requests to a selected user; request admission and quota checks use that requester.
- Movie and TV title cards show standard and 4K availability separately across search, Discover, collections, people, and list views, so a 4K-only copy is visible as 4K.
- Sign-in returns users to a validated in-app destination across local, media-server, and OIDC login, and sign-out clears the previous return destination. OIDC account provisioning requires a verified email and applies the configured account-admission and role rules.
- Long-running TV details and request pages stay responsive when a series has many stored and requested seasons.
- Users can request their own requester tag on an already available movie or fully available series. The tag action follows normal request permissions, quotas, and approval without starting another acquisition; SeerrNG adapts the idea discussed in [Seerr PR #3423](https://github.com/seerr-team/seerr/pull/3423).
- Administrators can automatically blocklist movies and series by TMDB keyword or type-specific genre. Source filters distinguish automatic rules from manual entries, and removing a rule preserves manual blocks and restores saved media status. See the [automatic blocklist settings guide](../docs/using-seerr/settings/general.md#automatic-blocklist-rules). This SeerrNG adaptation is attributed to closed Seerr [PR #3318](https://github.com/seerr-team/seerr/pull/3318).
- Automation service integration with Radarr, Sonarr, Lidarr, and Bookshelf/Readarr-compatible APIs.
- SeerrNG [PR #446](https://github.com/snapetech-org/seerrng/pull/446) proposes bounded, paginated Servarr queue tracking with refresh-completion checks and a per-service Download Queue Size control. It covers 10–10,000 items per service, defaults to 1,000, and keeps recovery on strict complete snapshots. Source context: closed, unmerged Seerr [PR #3473](https://github.com/seerr-team/seerr/pull/3473) and open Seerr [PR #3535](https://github.com/seerr-team/seerr/pull/3535).
- Notifications for email, Discord, Slack, Telegram, Gotify, ntfy, Pushover, Pushbullet, Apprise, Web Push, and custom webhooks, with provider-specific poster, priority, sound, and email transport options documented in the [notification guides](../docs/using-seerr/notifications/index.mdx).
- Sonarr v5 support alongside v3/v4, including metadata-language and season-order options with explicit season mapping for recovery. Scans account for both TVDB and resolved TMDB identity, distinguish confirmed absence from incomplete or failed checks, and reconcile abandoned processing seasons and request selections only after relevant configured servers finish.
- Optional per-episode file availability from Sonarr, Plex, Jellyfin, and Emby on TV season pages. Badges preserve source and standard/4K distinctions; media-server library episode order must match the selected TV or anime metadata provider. File presence remains separate from per-user playback access. See [individual episode availability](../docs/using-seerr/individual-episode-availability.md).
- An optional TV request gate that checks whether the previous regular season was watched through a linked Plex, Jellyfin, or Emby account.
- Administrator-managed family controls: separate movie and TV rating limits for each account, plus an optional family age gate with a configurable default that filters Adult, explicit, and mature-tagged titles across supported media categories.
- Admin-configured Prowlarr connection, per-indexer diagnostics, category coverage, and format-aware manual search across movies, TV, music, books, comics, magazines, ROMs, and PC games, with title-prefilled search links from media details; approved requests still go through their configured acquisition providers.
- Music discovery and metadata through MusicBrainz, ListenBrainz, Cover Art Archive, TheAudioDB, and archive-backed artwork sources.
- Administrators can test MusicBrainz and Cover Art Archive connectivity and set bounded Cover Art Archive request limits.
- Book discovery and identity matching through Open Library, ISBN-10/ISBN-13 normalization, foreign book IDs, and edition IDs.
- Audiobook discovery from connected audiobook catalogs, with author and narrator filtering and no ebook-only search results.
- Comic discovery through ComicVine and magazine discovery through Google Books or LazyLibrarian. For new comic automation setups, SeerrNG recommends [Issuarr](https://github.com/issuarr/issuarr), the actively developed successor to [Mylar3](https://github.com/MylarComics/mylar3); existing Mylar3 connections remain supported through the same service type. Kapowarr and BackIssue are also supported comic backends, and LazyLibrarian handles magazines.
- Separate ebook and audiobook service routing so both formats can be requested, approved, scanned, retried, and removed independently.
- Existing BookshelfNG installations can manage both formats on the same book
  record. When both formats are enabled, their separate SeerrNG service
  entries can point to the same BookshelfNG URL and API key; new deployments
  should use the standard ChaptarrNG service.
- ChaptarrNG requests preserve the selected book format, show author-preparation
  progress and retry timing, and resume after imports complete. Pending imports
  are cancelled only when no other active request still needs them; ChaptarrNG
  `0.9.941+` also supports a restricted SeerrNG service key.
- The BookshelfNG-to-ChaptarrNG handoff is implemented in ChaptarrNG's one
  standard product, but BookshelfNG distribution retirement remains blocked.
  Public releases remain BookshelfNG `0.4.21.76` and ChaptarrNG `v0.9.977`;
  ChaptarrNG `main` is `fa55ffab` (full SHA
  `fa55ffabe632c7ee003791635ebe53fb1895d3df`), with latest application source
  snapshot `bd589312`. ChaptarrNG PR
  [#183](https://github.com/snapetech-org/chaptarrng/pull/183) merged at
  `96c953b2`, with follow-up main commits preserving legacy Docker handoff
  ports. The merged code does not add a compatibility image. Build run
  [41168525352](https://github.com/snapetech-org/chaptarrng/actions/runs/41168525352)
  is waiting on its merge-head validation at `96c953b2`; it does not validate
  the current application source. The main dispatch and platform/archive runs
  remain queued at older source; no exact-head pass for application source
  `bd589312` or current `main` `fa55ffab` is recorded here. No BookshelfNG
  package, image, installer, updater, or chart identity has been redirected.
  Keep BookshelfNG serving its existing data
  until feature parity, populated-data conversion, rollback, and each old
  installation channel are individually accepted. Each BookshelfNG
  capability, data/configuration path, and channel remains a blocker. The
  separate ChaptarrNG-to-upstream gate includes carried BookshelfNG behavior
  plus all ChaptarrNG features that are maintained, active, or unreleased.
  The current source-path audit compares BookshelfNG `1bd7f2dc` with ChaptarrNG
  `main` `fa55ffab` (application source `bd589312`), with 587 open
  dispositions; that is a path
  review count, not a missing-feature count. See
  the [BookshelfNG consolidation report](https://github.com/snapetech-org/bookshelfng/blob/main/docs/maintainers/chaptarr-consolidation.md)
  and [ChaptarrNG's itemized retirement matrix](https://github.com/snapetech-org/chaptarrng/blob/main/docs/FORK_FEATURES.md#itemized-active-and-unreleased-chaptarrng-blockers).
- Optional read-only Audiobookshelf library scanning marks ISBN-matched items
  as available audiobooks without sending acquisition requests or changing
  Audiobookshelf data.
- **Share to Request:** paste a link, ISBN, list of titles, or a photo (or use the Android Share menu) and request the matches you confirm, switching ebook and audiobook at the point of discovery. Photos are read by local OCR or an opt-in vision provider, including local Ollama-style servers.
- **Continue the story:** from an anime, find the manga or light novel that continues it, see where the finished season ends when documented, and request the right volume or follow future translated volumes. A franchise page groups sources, sequels, and side stories with confidence and evidence.
- **Editions and narrations:** compare narrators, full-cast and solo, abridged and unabridged, and keep a second performance alongside the first (ChaptarrNG); compare a series by narrator; request a specific standard, deluxe, or remastered album release.
- **Games and patches:** compare game editions and request only the expansions you choose (QuestarrNG), find games by theme, mode, perspective, and language with saved searches, and request exact translation or ROM-hack versions with the original kept alongside (ROMarrNG).
- **Discovery you steer:** Hardcover book recommendations with standalone, first-in-series, and less-popular filters; Collector Picks from slskdN with the reason each appeared.
- **Following:** follow cast and crew, production companies, TV networks, movie or series genres, narrators, authors, series, game content, artists, and patch projects. The personal feed explains each recent or upcoming update; automatic requests remain limited to supported book follows. See the [Following guide](../docs/using-seerr/following.md) for date bounds, baseline behavior, maturity limits, and notification scope.
- A standalone [SeerrNG Companion browser extension](https://github.com/snapetech-org/seerrng-companion) for requesting from IMDb, Letterboxd, Steam, Goodreads, AniList, and more.
- Catalog browsing and requests for Retro and Modern emulation systems and PC games for Windows, Linux, and macOS, with QuestarrNG and ROMarrNG handling acquisition.
- Administrator-controlled availability switches for each supported category, including separate ebook, audiobook, Retro, Modern, and PC Games controls.
- Book backend diagnostics that classify Hardcover, softcover/Goodreads, and unknown metadata providers.
- ChaptarrNG is the recommended Hardcover-first book service for new deployments; BookshelfNG migration tooling remains available for existing Readarr or softcover libraries.
- A [preview-first BookshelfNG-to-ChaptarrNG database migration helper](../docs/using-seerr/bookshelf-backend.md#installer-script) for single-database installations. Migration apply remains frozen until feature, migration, rollback, and installation-channel acceptance is complete. BookshelfNG issue #144 is closed, but that did not close the remaining gates: do not run `--apply` or start ChaptarrNG against BookshelfNG appdata; keep BookshelfNG in service.
- Admin-only Bookshelf path moves with a conflict and disk-space preview, confirmation, API access, and a dry-run-first CLI. The mover works inside one BookshelfNG database; consolidate an old split deployment before using it.
- Resumable, layered Readarr/softcover-to-Hardcover migration with strict matching, softcover metadata recovery, validation, cutover checks, and an opt-in deterministic local-record fallback for books Hardcover cannot import.
- Per-user cross-media watchlists; local-only lists support title search, media-type filters, and stable sorting, while combined Plex lists preserve Plex ordering. The request workflow also includes blocklists, quotas, override rules, permissions, notifications, issue reporting, and request management. Users with issue-reporting permission can report processing movie and series requests before the media is available.
- Private movie watch sessions, adapted from the use case in [Seerr issue #3310](https://github.com/seerr-team/seerr/issues/3310): invite household members, review a bounded shared movie deck with private ballots, optionally contribute watchlist candidates without attribution, and see only unanimous matches. Each session applies the strictest participating member's maturity policy; a match goes through the regular request flow and never creates a request automatically. See the [watch sessions guide](../docs/using-seerr/watch-sessions.md).
- Users can choose whether movie and TV copies requested by someone else appear as shared or stay hidden; this changes the availability display, not media-server access.
- Discover shelves can be reordered and customized with public TMDB lists. Movie and series filters include fractional ratings, streaming-service inclusion or exclusion, category exclusions, media-specific title sorting, and URL-backed state. Catalog pagination follows TMDB's reported page total. SeerrNG's scoped handling for a failed later page—retry once, skip only an isolated repeat failure, and surface first-page or consecutive failures—is implemented in [PR #456](https://github.com/snapetech-org/seerrng/pull/456), following [Seerr issue #3654](https://github.com/seerr-team/seerr/issues/3654) and [PR #3656](https://github.com/seerr-team/seerr/pull/3656). Discover detail navigation keeps the selected result context, each shelf restores its own horizontal position on return, and rating details work on touch screens. Hide Requested Media also hides Pending or Processing standard/4K states when the active request row is absent. The preference applies to movie and TV result grids while explicit title searches remain visible.
- Movie and Series Subject Tags can be hidden with a browser-saved preference shared across both detail pages.
- Authenticated **Download copy** links in Request Status for verified movie, TV, book, comic, magazine, ROM, and PC game files.
- Movie and TV request history can be sorted by title, release date, TMDB rating, and popularity across the full filtered history; other media keep date-based sorting.
- Request lifecycle tracking and availability notifications link users back to the matching Request Status item, where available files can be selected and saved. Media-request titles and follower availability notices follow each notification delivery's language; Discord can use the recipient's profile language. See the [notification guide](../docs/using-seerr/notifications/index.mdx).
- Generic webhook notifications support bounded JSON templates, custom headers, and allowlisted lowercase, URL-encoding, and slugification filters. See the [webhook guide](../docs/using-seerr/notifications/webhook.md#json-payload).
- Signed-in household members can follow another user's active movie or series request for a one-time availability notice through their own configured notification channels.
- Administrators can opt into a separate **Pending Request Updated** notification when an edit changes a pending request's owner, selected seasons or episodes, or acquisition options. The webhook event is `MEDIA_PENDING_UPDATED`; see the [notification guide](../docs/using-seerr/notifications/index.mdx#pending-request-edits).
- Browser, service-worker, API, DNS, avatar, and image-proxy caching tuned for faster refreshes and tab restores.
- Removing an item from an acquisition service such as Radarr or Sonarr preserves its SeerrNG media record and request history; Clear Data is a separate, explicitly destructive action.
- Server-side Axios requests use a versioned User-Agent; provider-specific values are preserved. See [Network settings](../docs/using-seerr/settings/network.md#outbound-request-identity).

## Project Status

SeerrNG is active fork work. Movie and TV behavior is inherited and generally stable. Music and book support is usable but should still be treated as evolving, especially around provider matching and real-world Bookshelf/Readarr edge cases.

Recent repository updates include:

- **Discover:** editable shared shelves; more precise rating and streaming
  filters; media-specific title sorting; category exclusions; detail navigation
  through the current result list; and restored carousel position when returning
  from a title.
- **Requests:** per-user access to labeled Radarr/Sonarr destinations, quota
  exception approvals, optional Slack approval actions, an optional
  previous-season watch gate, requester-tag actions for already available
  movies and complete series, and Sonarr monitoring for future seasons when
  the latest regular season was requested. Failed TV requests retain their
  context and support verified season mapping; missing movie or TV service
  destinations fail promptly with a retry path, and bounded failure
  explanations and request history are localized. Request rows use their
  paginated list data on mount, focus, and reconnect rather than making duplicate
  detail reads; active-download details continue to refresh.
  Pending requests complete without a duplicate dispatch when library activity
  confirms the requested media ([Seerr issue #3657](https://github.com/seerr-team/seerr/issues/3657),
  [PR #3659](https://github.com/seerr-team/seerr/pull/3659)).
- **Search matching:** unmatched TMDB queries retry with normalized punctuation, spacing, apostrophes, and diacritics; successful literal-query results retain their order.
  rules can also match a movie or series by its TMDB production countries,
  with Sonarr language-profile selection on service versions that expose those
  profiles. This adapts the use case in Seerr
  [issue #3439](https://github.com/seerr-team/seerr/issues/3439).
  Administrators can also apply an optional per-user streaming-availability policy to movie and series requests, with reject, pending, automatic-approval, and per-request override choices.
- **User workflows:** local watchlist filters, a browser-saved Subject Tags
  visibility preference, private one-time availability notices for followed
  requests, per-user shared-availability display choices, and opt-in
  Jellyfin/Emby profile refresh during imports. Administrators can also set
  per-user movie and TV rating limits and control the broader family age gate.
  Jellyfin administrators can require Quick Connect instead of password or plugin bridge sign-in.
  Linked-account movie and TV availability is verified against visible libraries and seasons.
- **Plex Watchlists:** metadata lookups are bounded to five at a time. An
  unreachable or timed-out item no longer prevents the rest of a page from
  loading; authentication and other provider failures remain visible. This
  adaptation addresses Seerr [issue #3235](https://github.com/seerr-team/seerr/issues/3235)
  and [PR #3251](https://github.com/seerr-team/seerr/pull/3251).
- **Sonarr:** v5 API support alongside v3/v4, metadata-language and season-order
  choices, request recovery scoped to the selected service, quality, and season
  order, plus orphaned-season reconciliation using both TVDB and resolved TMDB
  identity. Anime routing honors the configured anime root folder while preserving folder overrides.
- **Availability and sign-in:** separate standard and 4K status on title cards,
  and safe return to the requested in-app page after authentication.
- **Downloads:** complete, bounded Servarr queue reads wait for monitored-download
  refreshes and preserve the last verified state when a full snapshot is unavailable.
- **TMDB details:** Movie and series detail pages remain usable when optional
  appended sections such as credits, keywords, content ratings, or provider
  results are missing from a response.
- **Episode availability:** optional per-episode file indicators from Sonarr
  and media-server libraries, with independent source reconciliation and
  standard/4K state. Sonarr uses TVDB order; Plex, Jellyfin, and Emby libraries
  require an explicit numbering-order choice that matches the active TV or
  anime metadata provider. These indicators describe scanned file presence,
  not a user's access or ability to play the file. See the
  [setup and behavior guide](../docs/using-seerr/individual-episode-availability.md).
- **Integrations:** MusicBrainz and Cover Art Archive connectivity checks with
  bounded artwork traffic controls; outbound proxy routing for Cover Art
  Archive and Steam library clients; and a preview-first BookshelfNG to
  ChaptarrNG database migration helper for single-database setups.
- **Localization:** the [catalog roadmap](../docs/localization-roadmap.md)
  records current coverage and review requirements. Indonesian messages use
  English fallback where translations are missing; upstream Seerr
  [PR #3667](https://github.com/seerr-team/seerr/pull/3667) is not a direct
  catalog import because its message IDs do not match SeerrNG's expanded UI.
- **Kubernetes:** the Helm chart can stop its single application pod with
  `replicaCount: 0` for maintenance and resume it with `replicaCount: 1`;
  values that would start multiple SeerrNG instances are rejected.
- **API integrations:** the OpenAPI watchlist contract describes the
  type-specific IDs required for each supported media type, the fields returned
  by the create endpoint, and the public requester shape. Seerr
  [issue #3298](https://github.com/seerr-team/seerr/issues/3298) reported the
  request mismatch, [PR #3425](https://github.com/seerr-team/seerr/pull/3425)
  corrected the movie and TV request schema, and [PR #3635](https://github.com/seerr-team/seerr/pull/3635)
  aligned the response schema upstream.

These changes are in the repository; use the [release notes](../CHANGELOG.md)
to confirm which ones are included in a published build. SeerrNG continues to
adapt selected upstream work in attributed, reviewable changes. The
[fork-retirement matrix](../docs/fork-rationale.md) describes the behavior and
upgrade evidence a supported replacement would need before the core fork could
be retired. Because the OpenAPI specification also validates runtime requests,
maintainers keep it aligned with route inputs and permission-aware responses;
see the [API contract guide](../docs/maintainers/openapi-api-contract.md).

Release notes are maintained in [`CHANGELOG.md`](../CHANGELOG.md). User-facing
pull requests add a concise release-note fragment under
[`release-notes/`](../release-notes/README.md); the release workflow publishes
those notes to GitHub Releases and the Discord release announcement.
Fragments capture the affected audience, product area, required action, and
breaking-change status, and CI shows the exact release-note preview during
review.
The historical tag coverage and audit method are documented in
[`docs/maintainers/release-history-audit.md`](../docs/maintainers/release-history-audit.md).
The in-app version check compares against published stable tags from the
SeerrNG fork, not the upstream Seerr repository.

## Screenshots

### Discover

<img src="../public/readme-discover-covers.jpg" alt="SeerrNG Discover page" width="100%" />

### Books

<img src="../public/readme-books-covers.jpg" alt="SeerrNG Books page" width="100%" />

### Music

<img src="../public/readme-music-covers.jpg" alt="SeerrNG Music page" width="100%" />

## Make the interface your own

Choose SeerrOrig, SeerrNGJ or PersiusNG in the theme picker, or install a community
`.seerrtheme` package. Every theme owns its stylesheet and runs inside SeerrNG;
a UI-rewriting proxy is not required.

[Create and package a theme](../docs/interface-themes/authoring.md) ·
[Submit a community theme](../docs/interface-themes/submitting.md) ·
[PersiusNG design and validation](../docs/interface-themes/persiusng.md)

[All guides](README.md) · [Back to SeerrNG](../README.md)
