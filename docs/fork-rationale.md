---
title: SeerrNG fork retirement criteria
description: What Seerr, or another supported replacement, would need to provide before SeerrNG can be retired.
---

# What upstream needs before SeerrNG can disappear

**Last updated: December 28, 2026.**

SeerrNG is a fork of [Seerr](https://github.com/seerr-team/seerr), maintained by snapetech. It exists because we
wanted one place to request and manage movies, TV, music, books, comics, games,
and more, while Seerr focuses on movies and series. That is a difference in
scope, not a criticism of Seerr.

We don't need SeerrNG to exist forever. This page lists what would have to be
true before its users could move to something else without losing what they rely
on. Seerr doesn't have to accept our patches or adopt our direction. An
extension, adapter, or separate service counts if it is supported and does the
job.

## The short version

These six things decide whether SeerrNG can retire. Seerr meets none of them in
full today. Everything further down is supporting detail.

| What a replacement needs | Where Seerr stands |
| --- | --- |
| **More than movies and TV.** Music, books, audiobooks, comics, magazines, games, ROMs, and podcasts can be requested, approved, and tracked together. | Movies and series only. Music is being built in small steps on a separate [`music` branch](https://github.com/seerr-team/seerr/tree/music), starting with [Lidarr settings](https://github.com/seerr-team/seerr/pull/3109). |
| **Support for the services behind those categories.** The book, game, and ROM services people use can still connect. | No connections for these services. |
| **Access rules for each person.** Availability reflects what someone can actually play, and administrators can limit destinations and age ratings per person. | Permissions, quotas, and multiple Radarr and Sonarr servers are supported. Proposals for [library access](https://github.com/seerr-team/seerr/pull/3296), [rating limits](https://github.com/seerr-team/seerr/pull/2415), and [availability across several services](https://github.com/seerr-team/seerr/pull/3560) are open. |
| **The same ways to sign in and connect.** This includes OpenID Connect and limited API keys for each app. | Local, Plex, Jellyfin, and Emby sign-in are supported, including Quick Connect. OpenID Connect and per-app keys are not. |
| **An interface members can keep using.** Lumen, or something equally simple on a phone, with the limits administrators set. | Seerr has its own responsive interface. It has no equivalent to Lumen's member profiles. |
| **A tested way to move.** Requests, accounts, settings, and connected apps carry over, with a way back. | Our [migration tool](./using-seerr/migrating-between-seerr-and-seerrng.md) can already move compatible data back to Seerr. It leaves behind everything outside movies and TV, because Seerr has nowhere to store it. |

If you only request movies and TV and don't use the additions below, Seerr may
already be all you need.

## How this was checked

Everything here was checked on December 28, 2026 against Seerr
[v3.5.2](https://github.com/seerr-team/seerr/releases/tag/v3.5.2) and its development branch at
[`3592e19`](https://github.com/seerr-team/seerr/commit/3592e19ea1b66d6242cadc8773ae711838b9fac5).

- We ran Seerr's own server tests: all 400 passed.
- We wrote 10 extra tests against its code for behavior its tests don't cover.
  Five passed and five failed. The failures are in the tables below.
- We rendered its Helm chart with -1, 0, 1, and 2 replicas.
- We ran the published SeerrNG v3.72.77 and Seerr v3.5.2 images and moved data
  from one to the other.
- We read the code for everything else, and checked the state of every linked
  Seerr pull request.

We used sample data, not live Plex, Jellyfin, Radarr, or Sonarr servers.

Of the 61 detailed gates, Seerr meets 1, partly meets 19, and does not meet 41.
"Partly" includes work that is finished but not yet released. A linked Seerr issue
or pull request shows where an idea was discussed, not that Seerr has shipped it.

### Moving back to Seerr

We filled a SeerrNG database with two accounts and four requests (a movie, a
series, a book, and an album), ran the
[migration tool](./using-seerr/migrating-between-seerr-and-seerrng.md), and started Seerr on the result.
Seerr returned both accounts with their permissions, the movie and series requests
with the right status for each season, and the watchlist entry. The book and album
were left behind, as documented.

## Already covered by Seerr

These used to be reasons for the fork. Seerr v3.5.2 has them and they passed our
checks, so they no longer count.

| Gate | Seerr change | What we checked |
| --- | --- | --- |
| Outbound API identity | [PR #3395](https://github.com/seerr-team/seerr/pull/3395) | Seerr's tests pass. The shared API client, image proxy, and Tautulli client all send a plain `Seerr/version` name, with no account or request ID. |
| Outbound HTTP proxy routing | [PR #3196](https://github.com/seerr-team/seerr/pull/3196) | Seerr's tests pass for clients created before and after the proxy is set up. |
| Web Push device identity | [PR #3142](https://github.com/seerr-team/seerr/pull/3142) | We tested two devices with the same browser name, a changed endpoint, a key refresh, and two people sharing a browser. All four behaved correctly. |
| Discover title sorting | [PR #3305](https://github.com/seerr-team/seerr/pull/3305) | Movies sort by movie title and series by series title, in both directions, and the server rejects the wrong one. |
| Media-server library identity | [PR #3323](https://github.com/seerr-team/seerr/pull/3323) | We renamed, removed, and added Plex libraries in one sync. The renamed one kept its enabled state and last scan. The Jellyfin code does the same. |
| Provider removal and request history | [PR #3288](https://github.com/seerr-team/seerr/pull/3288) | Seerr's tests pass for removing a file from the chosen server while keeping the request. |
| Private vulnerability reporting | [PR #3587](https://github.com/seerr-team/seerr/pull/3587) | Private reporting is switched on, and the security policy sends people there. |

One more is nearly there. Seerr's Helm chart ([PR #3629](https://github.com/seerr-team/seerr/pull/3629))
can scale to zero and refuses two replicas, but it still accepts a negative number.

## Detailed gates

### Media categories and companion services

These gates are the main reason SeerrNG exists.

| Gate | What a replacement must provide | Does Seerr have it? |
| --- | --- | --- |
| Media scope | The categories SeerrNG users still rely on: movies, series, music, ebooks and audiobooks, comics, magazines, emulation ROMs, PC games, podcasts, and the optional sports and adult categories. A supported extension or service can supply a category. | **No.** The media type is only ever movie or series. No code for any other category. |
| Music metadata providers | Administrators can check MusicBrainz and Cover Art Archive connectivity and set bounded Cover Art Archive request-rate and concurrency limits. Source context includes Seerr [PR #3110](https://github.com/seerr-team/seerr/pull/3110) and [PR #3116](https://github.com/seerr-team/seerr/pull/3116). | **No.** No MusicBrainz or Cover Art Archive code on the development branch. |
| Music services and podcasts | Album and single-track requests work through [Lidarr](./using-seerr/music-and-books-alpha.md), [Aurral](./using-seerr/aurral.md), or DroppedNeedle, whichever the administrator has configured. [Podcasts](./using-seerr/podcasts.md) can be found, followed, and downloaded into Audiobookshelf. | **No.** No Lidarr, Aurral, DroppedNeedle, or podcast code. Lidarr settings exist only on the separate `music` branch. |
| Cross-media tools | The tools people use across categories stay available: [Share to Request](./using-seerr/share-to-request.md), [Following](./using-seerr/following.md), the [Release Calendar](./using-seerr/release-calendar.md), edition and narrator comparison, [playlist requests](./using-seerr/playlist-requests.md), and [connected libraries](./using-seerr/connected-libraries.md). | **No.** None of these tools exist, and there are no categories to use them across. |
| Companion services | BookshelfNG, ChaptarrNG, QuestarrNG, and ROMarrNG remain usable through supported APIs, adapters, or extensions. Retiring SeerrNG does not itself retire a companion project. | **No.** The only library managers it connects to are Radarr and Sonarr. |

### Requests, access, and availability

People rely on these to decide who can request what, where it goes, and whether they can play it.

| Gate | What a replacement must provide | Does Seerr have it? |
| --- | --- | --- |
| Request destinations and variants | Movie and series requests can target labeled Radarr and Sonarr instances. Per-user grants, quality choices, destination-specific availability, and request history stay attached to the selected service. Anime requests use the anime-specific Sonarr root folder unless a folder override differs from the standard server root; a stored standard default does not override the anime setting. Other media preserve selected book format, game platform, and other request variants. Source context includes Seerr [issue #3410](https://github.com/seerr-team/seerr/issues/3410) and [PR #3560](https://github.com/seerr-team/seerr/pull/3560). | **Partly.** Several Radarr and Sonarr servers are supported. There are no per-user destination grants, and availability is stored once for standard and once for 4K, not per server. |
| 3D movie requests | A 3D copy can be requested, sent to its own Radarr server, and tracked separately from standard and 4K. | **No.** Requests are standard or 4K only. |
| Viewer-scoped media-server access | Movie and TV availability reflects the viewer's linked Plex, Jellyfin, or Emby account, visible seasons, quality, and verified playback links. Exact Radarr/Sonarr destinations remain distinct for duplicate checks and request completion. Provider ACLs are not changed. Source context includes Seerr [issue #180](https://github.com/seerr-team/seerr/issues/180) and [PR #3296](https://github.com/seerr-team/seerr/pull/3296). | **No.** Availability is the same for every user. PR #3296 is open. |
| Availability and request lifecycle | Availability is accurate per user, quality, format, and service destination. Compact movie and series cards distinguish standard and 4K status. Ownership, status history, retry, cancellation, and verified file delivery survive provider updates and restarts. A pending request completes when a library update makes its requested media available, so it is not dispatched again; declined TV seasons remain preserved. Displaying a shared copy does not claim that the viewer's media-server account can play it. Source context includes Seerr [issue #3657](https://github.com/seerr-team/seerr/issues/3657) and [PR #3659](https://github.com/seerr-team/seerr/pull/3659). | **Partly.** Its tests pass for completing a pending request without sending it to Radarr, but that change is unreleased. Availability is not tracked per user or per destination. |
| Family maturity and age-gate controls | Administrators can set independent US movie and TV rating limits for each account, plus an instance age gate with a configurable rating country. Accounts can be Restricted, Unrestricted, or follow the instance default. Restricted accounts also cannot access Adult or explicit and mature-tagged titles across supported categories. Per-user caps apply regardless of the instance default; existing users receive no cap until one is configured. Source context includes Seerr [PR #3163](https://github.com/seerr-team/seerr/pull/3163) and the related [PR #2415](https://github.com/seerr-team/seerr/pull/2415). | **No.** No rating limit exists per user or per server. PR #2415 is open and #3163 closed unmerged. |
| Slack actions and quota approvals | Slack approval or decline actions use a mapped SeerrNG account and the same current permission checks as the web app. Requests over quota follow an explicit manager approval path without silently bypassing configured limits. Source context includes Seerr [issue #3592](https://github.com/seerr-team/seerr/issues/3592) and [issue #3554](https://github.com/seerr-team/seerr/issues/3554). | **No.** Slack messages have no approve or decline action. Quotas can be bypassed for a user, but an over-quota request cannot be sent for approval. |
| Streaming subscription request policy | Users can record their streaming region and subscribed services, and administrators can apply availability conditions with reject, pending, automatic-approval, and optional user-override behavior. The region falls back from the user setting to the global setting and then US. Source context includes Seerr [issue #3322](https://github.com/seerr-team/seerr/issues/3322) and the still-open [issue #206](https://github.com/seerr-team/seerr/issues/206). | **No.** No subscription setting or request rule. Streaming services are only a Discover filter. |
| Previous-season watch gate | Administrators can require playback of the immediately previous regular TV season before later seasons are requested. The requester’s linked Plex, Jellyfin, or Emby watch history is used; uncertain playback state fails closed, and authorized managers can override the gate. Source context includes Seerr [issue #3590](https://github.com/seerr-team/seerr/issues/3590). | **No.** No playback check when a season is requested. |
| Request defaults and overrides | Movie and TV requests resolve service, anime, account, and rule defaults separately from what the requester chose. Editing a pending request can clear a saved override and return to the service default while keeping the selected destination. See [request defaults](./using-seerr/request-defaults.md). Source context includes Seerr [PR #3477](https://github.com/seerr-team/seerr/pull/3477), merged on December 20, 2026 after v3.5.2, and the related [issue #3410](https://github.com/seerr-team/seerr/issues/3410). | **Partly.** Separate anime folder and tag defaults are in development ([#3477](https://github.com/seerr-team/seerr/pull/3477)), not in v3.5.2. An edit saves the values shown in the form, with nothing recording which ones were inherited. |
| Production-country override rules | Radarr and Sonarr override rules can route movies and series using TMDB production-country metadata. Any selected country may match within that field; all other configured condition fields must also match. Missing country metadata does not match the rule. Sonarr services that expose language profiles can select one in the rule; Radarr continues to use its quality profile, and Sonarr v5 metadata language stays a separate lookup setting. Source context includes Seerr [issue #3439](https://github.com/seerr-team/seerr/issues/3439). | **No.** Rules match user, genre, language, and keyword only. |
| Requester tags on available media | A user can follow the normal request permission, destination-access, quota, and approval path to add their own tag to a movie or fully available series already on an exact Radarr or Sonarr destination. The update is add-only and must never start an acquisition; TV scope is the full series. This adapts the idea in Seerr [PR #3423](https://github.com/seerr-team/seerr/pull/3423), which closed without merging, to SeerrNG's per-service request model. | **No.** Requester tags are added only when a request is sent to Radarr or Sonarr. |
| Request availability subscriptions | A signed-in user can privately follow another user's active movie or series request and receive one notice through their own enabled agents and Media Available preference. Following does not create a request or reveal the requester. Source context includes Seerr [issue #3091](https://github.com/seerr-team/seerr/issues/3091) and [issue #375](https://github.com/seerr-team/seerr/issues/375). | **No.** Only the requester and administrators are notified. |
| Pending request edit notifications | Administrators can opt into a distinct event when a still-pending request changes owner, selected seasons or episodes, or acquisition options. Delivery uses the durable notification queue and works through webhook, ntfy, and other configured agents. Source context includes Seerr [PR #1879](https://github.com/seerr-team/seerr/pull/1879). | **No.** There is no notification type for an edited request. |
| Issue reporting while requests process | Users with issue-reporting permission can report an approved movie or series request while it is still processing, before its files are available; television reports can identify affected seasons and episodes. Source context includes Seerr [PR #3594](https://github.com/seerr-team/seerr/pull/3594). | **No.** The report button appears only once something is available. PR #3594 is open. |
| Request-history sorting | Movie and TV request history can be sorted by title, release date, TMDB rating, and popularity before pagination; other media retain date sorting. Metadata lookups share the Request Status cache, deduplicate in-flight requests, use bounded concurrency, and keep unavailable metadata at the end. Source context includes Seerr [issue #2070](https://github.com/seerr-team/seerr/issues/2070) and [PR #3184](https://github.com/seerr-team/seerr/pull/3184). | **No.** Sorts by request date or last change only. PR #3184 is open. |
| Request failure explanations and dispatch recovery | Dispatch failures use bounded categories instead of storing raw provider messages. Temporary Radarr/Sonarr network and server errors retry with durable, capped exponential backoff; requests without a usable Radarr/Sonarr default fail promptly, and other non-transient errors remain actionable. A temporary requester-tag lookup or creation failure does not block dispatch or discard configured tags. Source context includes Seerr [issue #3460](https://github.com/seerr-team/seerr/issues/3460), [PR #3461](https://github.com/seerr-team/seerr/pull/3461), [PR #3462](https://github.com/seerr-team/seerr/pull/3462), [issue #1994](https://github.com/seerr-team/seerr/issues/1994), [issue #3542](https://github.com/seerr-team/seerr/issues/3542), [PR #2681](https://github.com/seerr-team/seerr/pull/2681), [issue #2664](https://github.com/seerr-team/seerr/issues/2664), [PR #3493](https://github.com/seerr-team/seerr/pull/3493), and [PR #3494](https://github.com/seerr-team/seerr/pull/3494). | **Partly.** Development builds fail a request whose server was deleted instead of dropping it, and tests pass. No failure reason is stored and there is no automatic retry with backoff. |
| Shared movie sessions | Members can create invite-only movie sessions, review a bounded Discover deck, optionally contribute watchlist titles without attribution, and cast private want/pass ballots. Only unanimous matches appear. The strictest participant maturity policy applies, and matches use the ordinary request flow without creating requests automatically. Source context includes Seerr [issue #3310](https://github.com/seerr-team/seerr/issues/3310); SeerrNG's implementation is a separate adaptation. | **No.** No equivalent. |

### Sign-in, security, and clients

Accounts, integrations, and apps need to keep working with at least the same protection.

| Gate | What a replacement must provide | Does Seerr have it? |
| --- | --- | --- |
| Permissions and security | Authorization, scoped integration credentials, validated external requests, safe file delivery, and path handling remain at least as strong as SeerrNG's. Authorized request-management APIs may select a requester; the acting manager is checked separately, while request admission and quota processing use the selected requester. Source context for delegated request submission includes Seerr [PR #3585](https://github.com/seerr-team/seerr/pull/3585). | **Partly.** Managers can submit for another user, and permission tests pass. Integrations share one administrator key. |
| Media-server protocols and user sync | Plex, Jellyfin, and Emby authorization remains compatible. Optional import sync can refresh selected linked Jellyfin or Emby names and avatars while preserving SeerrNG-owned email, credentials, and permissions. Recently added Jellyfin seasons and episodes resolve through their parent series. Failed Plex library syncs preserve the last saved list; a startup migration retries after Plex becomes reachable. Source context includes Seerr [PR #3324](https://github.com/seerr-team/seerr/pull/3324), [PR #3502](https://github.com/seerr-team/seerr/pull/3502), [PR #3503](https://github.com/seerr-team/seerr/pull/3503), [PR #3514](https://github.com/seerr-team/seerr/pull/3514), [issue #2764](https://github.com/seerr-team/seerr/issues/2764), [issue #3547](https://github.com/seerr-team/seerr/issues/3547), and [PR #3551](https://github.com/seerr-team/seerr/pull/3551). | **Partly.** v3.5.2 has the new Jellyfin authorization header and parent-series lookup, and a failed Plex sync leaves the saved list alone. Linked Jellyfin names are not refreshed ([#3514](https://github.com/seerr-team/seerr/pull/3514) is open). |
| OpenID Connect sign-in | Administrators can connect an OpenID Connect provider, control who is admitted, map roles, and link existing accounts. See the [OIDC guide](./using-seerr/settings/users/oidc.md). | **No.** No OpenID Connect code in the release or development branch. |
| Scoped client API keys | Apps and extensions can use revocable [per-client keys](./using-seerr/client-api-keys.md) limited to discovery or requests instead of the administrator's key. | **No.** One key, with full administrator access. |
| Lumen and member experience | [Lumen](./using-seerr/lumen.md), the simpler interface SeerrNG opens by default on new installs, stays available with its phone layouts, branding, and member experience profiles. Profile limits on age ratings and request types are enforced by the server. | **No.** Its responsive interface has no member profiles or per-profile limits. |
| Mobile and browser clients | The [Android app](./getting-started/android-app.md), [browser extension](./using-seerr/browser-extension.md), and [compatible third-party clients](./using-seerr/third-party-client-compatibility.md) can connect to the replacement. | **No.** No Android app or browser extension in its repository. Third-party Seerr clients do work with it. |
| Administrator network access | Administrators can restrict interactive SeerrNG sign-ins and browser sessions to explicit IPv4 or IPv6 addresses and CIDR subnets, while ordinary users keep remote access. The client address comes from Express under the configured trusted-proxy policy; unknown addresses fail closed. Service API-key authentication remains a separate integration credential path. Source context includes Seerr [issue #3338](https://github.com/seerr-team/seerr/issues/3338). | **No.** No address restriction for administrator sign-in. |
| Jellyfin Quick Connect-only sign-in | Administrators can require Jellyfin Quick Connect and reject Jellyfin password and plugin bridge sign-in. Emby, Plex, local-password, and OpenID Connect sign-in remain independently controlled. Source context includes Seerr [PR #3315](https://github.com/seerr-team/seerr/pull/3315). | **No.** Quick Connect works, but cannot be made the only Jellyfin method. PR #3315 is open. |
| Sign-in return navigation | Local, media-server, and OIDC sign-in return users to a validated same-origin path with its query and fragment preserved. Signing out clears the saved destination. New OIDC accounts require a provider-asserted verified email and continue through configured account-admission and role checks. Source context includes Seerr [PR #3612](https://github.com/seerr-team/seerr/pull/3612) and [issue #3581](https://github.com/seerr-team/seerr/issues/3581), which upstream closed as a preview-only report, not as a statement about released OIDC support. | **No.** Sign-in does not return to the page you wanted. PR #3612 is open. |
| First-admin media-server provisioning | Creating the first administrator does not overwrite a preconfigured Jellyfin or Emby connection or API key. A key may be created when none exists, and setup values supply the endpoint only when none is configured. Source context includes Seerr [issue #3618](https://github.com/seerr-team/seerr/issues/3618), closed as not planned. | **No.** The first administrator sign-in always creates a new key and overwrites the saved address and key. |
| API contract | A maintained OpenAPI contract describes actual request payloads and response projections for supported media, services, and user behavior. Request and response schemas can differ; credentials and permission-restricted operational fields stay out of public responses. Source context includes Seerr [PR #2700](https://github.com/seerr-team/seerr/pull/2700) and the SeerrNG adaptation in [PR #429](https://github.com/snapetech-org/seerrng/pull/429). | **Partly.** It publishes an OpenAPI file for movies and series. PR #2700, which corrected mismatches, closed unmerged. |
| OpenAPI watchlist contract | The request schema matches movie, TV, music, book, comic, and magazine identities. The create response requires its stable row fields, uses the public requester projection, and leaves TMDB, MusicBrainz, and external IDs optional across media types. Source context includes Seerr [issue #3298](https://github.com/seerr-team/seerr/issues/3298), [PR #3425](https://github.com/seerr-team/seerr/pull/3425), and response-schema [PR #3635](https://github.com/seerr-team/seerr/pull/3635). | **Partly.** The request schema was fixed in v3.5.2 for movies and series. The response fix ([#3635](https://github.com/seerr-team/seerr/pull/3635)) is open. |

### TV, scanning, and download tracking

These cover how SeerrNG matches titles and follows them through Radarr, Sonarr, and the media server.

| Gate | What a replacement must provide | Does Seerr have it? |
| --- | --- | --- |
| TV availability and scanner behavior | Completed series remain available when their regular seasons are complete, even if an orphaned unknown season record exists. Scans distinguish confirmed removal from incomplete or failed checks, match series through TVDB and resolved TMDB identity, and settle abandoned processing seasons and requests per quality only after all relevant Sonarr scans finish. Source context includes Seerr [PR #3148](https://github.com/seerr-team/seerr/pull/3148), [issue #3604](https://github.com/seerr-team/seerr/issues/3604), [PR #3605](https://github.com/seerr-team/seerr/pull/3605), [PR #3606](https://github.com/seerr-team/seerr/pull/3606), [PR #3578](https://github.com/seerr-team/seerr/pull/3578), and [PR #3579](https://github.com/seerr-team/seerr/pull/3579). | **Partly.** v3.5.2 has the orphan-season and abandoned-season fixes, and their tests pass. #3605 is unreleased and #3606 is open. |
| Per-episode availability | TV season pages can show individual episodes reported by Sonarr, Plex, Jellyfin, or Emby, with source-specific standard and 4K state. Sonarr uses TVDB numbering. Each media-server TV library has an explicit TMDB or TVDB episode-order setting, and badges appear only when it matches the selected TV or anime metadata provider. File presence stays distinct from per-user playback access. Source context includes Seerr [PR #1671](https://github.com/seerr-team/seerr/pull/1671), [PR #3355](https://github.com/seerr-team/seerr/pull/3355), [PR #3361](https://github.com/seerr-team/seerr/pull/3361), [PR #3527](https://github.com/seerr-team/seerr/pull/3527), and media-server scanner work in [PR #3402](https://github.com/seerr-team/seerr/pull/3402). | **No.** Availability stops at the season. The first part (#3355) was merged to a feature branch, not the development branch. |
| TV identity and request recovery | Missing or conflicting TVDB identity and season numbering do not discard requests or silently select another series. Eligible requests can be repaired with a verified TVDB series and explicit season mapping scoped to the selected Sonarr service and quality. Source context includes Seerr [issues #3488](https://github.com/seerr-team/seerr/issues/3488), [PR #3489](https://github.com/seerr-team/seerr/pull/3489), [PR #3490](https://github.com/seerr-team/seerr/pull/3490), [PR #3495](https://github.com/seerr-team/seerr/pull/3495), and [PR #3496](https://github.com/seerr-team/seerr/pull/3496). | **No.** A request with no TVDB ID fails, and there is no repair or season mapping. PRs #3489, #3490, #3495, and #3496 are open. |
| Sonarr API and season orders | Sonarr v3/v4 and v5 remain supported. For v5, metadata language and season order are explicit request choices; manual season repair verifies standard seasons against TVDB and alternate orders against the selected Sonarr series. | **No.** Uses the Sonarr v3 API only, with no season-order choice. |
| Sonarr anime profiles | Administrators can set and review an anime quality profile. If that profile is missing or cannot be checked at dispatch time, an approved anime request can use the standard profile on the same Sonarr service. Source context includes Seerr [issue #3159](https://github.com/seerr-team/seerr/issues/3159) and [PR #3160](https://github.com/seerr-team/seerr/pull/3160). | **Partly.** An anime profile can be set. It falls back to the standard profile only when none is set, not when the saved one has been deleted. |
| Sonarr future-season monitoring | Administrators can choose All, None, or Latest Season Requested. The last mode monitors future seasons only when a request includes the latest regular season; specials and older-only requests do not qualify. Automatic search remains separate. Source context includes Seerr [issue #3152](https://github.com/seerr-team/seerr/issues/3152) and [PR #3157](https://github.com/seerr-team/seerr/pull/3157). | **No.** All or None only. PR #3157 is open. |
| Servarr queue completeness, refresh, and per-service bounds | A replacement must wait for each monitored-download refresh, validate paginated queue records before updating progress, and expose a per-service tracking limit. Each Radarr, Sonarr, Lidarr, Whisparr, and Bookshelf/Readarr service needs a 10–10,000 item ceiling, with a documented default; items beyond the display window should appear when they move into range. Queue recovery and intervention must keep stricter complete-snapshot limits and reject partial or oversized reads. Source context includes closed, unmerged Seerr [PR #3473](https://github.com/seerr-team/seerr/pull/3473) and open Seerr [PR #3535](https://github.com/seerr-team/seerr/pull/3535). SeerrNG's broader adaptation merged in [PR #446](https://github.com/snapetech-org/seerrng/pull/446), defaulting to 1,000 items across five services. | **No.** It asks for a refresh, then reads one page. With 25 items queued, our test got 10 back. PR #3535 is open. |
| Radarr and Sonarr scan tag exclusions | Administrators can exclude tagged library entries for each instance without deleting media records or requests. Title-wide availability is cleared only when that instance was its recorded source and no other copy is known. Source context includes Seerr [PR #1884](https://github.com/seerr-team/seerr/pull/1884), which closed without merging. | **No.** No tag exclusion. PR #1884 closed unmerged. |
| Query scale and data volume | Request details, status pages, and library summaries stay responsive for large catalogs and histories without multiplying independent collections or issuing one lookup per record. Request rows use their paginated list data on mount, focus, and reconnect; only active download details keep their refresh interval. Source context includes Seerr [issue #3515](https://github.com/seerr-team/seerr/issues/3515), [issue #3642](https://github.com/seerr-team/seerr/issues/3642), and [PR #3647](https://github.com/seerr-team/seerr/pull/3647). | **Partly.** Development builds stop refetching every request row ([#3647](https://github.com/seerr-team/seerr/pull/3647)). That is not in v3.5.2. |

### Discovery and browsing

| Gate | What a replacement must provide | Does Seerr have it? |
| --- | --- | --- |
| Global Search and movie collections | Unified Search returns eligible movie, TV, person, music, book, author, comic, magazine, and TMDB movie-collection results. Collection cards open the collection detail and request flow. Collection matches follow TMDB adult-content settings and are suppressed for users with a movie maturity limit because search results do not include member-level ratings. Source context includes Seerr [PR #3430](https://github.com/seerr-team/seerr/pull/3430); the search filters and sorting raised in [issue #3429](https://github.com/seerr-team/seerr/issues/3429) are already available in SeerrNG. | **Partly.** Finds movies, series, and people. Collections are not in search results. PR #3430 is open. |
| Discover filters and lists | Movie and series discovery supports tenth-point ratings, region-aware streaming inclusion and exclusion, genre exclusions, movie-studio and series-status exclusions, public TMDB lists, URL-backed filter state, media-specific title sorting, and bulk selection or clearing of streaming providers, including collapsed groups. Catalog pagination follows TMDB's reported page totals; eligible later-page failures retry once, an isolated repeat failure can be skipped, and first-page or consecutive failures remain visible. Hide Requested also excludes Pending or Processing standard/4K states without an active request row. The same preference applies to movie and TV grids while explicit searches remain available. Source context includes Seerr [PR #3607](https://github.com/seerr-team/seerr/pull/3607), [PR #3608](https://github.com/seerr-team/seerr/pull/3608), [PR #626](https://github.com/seerr-team/seerr/pull/626), [issue #898](https://github.com/seerr-team/seerr/issues/898), [PR #3166](https://github.com/seerr-team/seerr/pull/3166), [issue #3090](https://github.com/seerr-team/seerr/issues/3090), [PR #3584](https://github.com/seerr-team/seerr/pull/3584), [issue #3654](https://github.com/seerr-team/seerr/issues/3654), and [PR #3656](https://github.com/seerr-team/seerr/pull/3656). | **Partly.** Has rating, keyword, provider, and status filters, and hides requested titles. It has no genre, studio, or provider exclusions, no public TMDB lists, no select-all for providers, and no retry for a failed page. |
| Personalized TMDB discovery follows | A user can follow a person across cast and crew credits, a production company, a TV network, or a genre for movies or series, then receive bounded recent-title, upcoming-title, and listed-date updates in their private Following feed. Results respect that user's maturity limits. Older catalogs remain available through corresponding person and Discover pages where those results exist; Following does not duplicate an unbounded history or group every past title by year. Source context includes Seerr [issue #3178](https://github.com/seerr-team/seerr/issues/3178) and [issue #1436](https://github.com/seerr-team/seerr/issues/1436). | **No.** Nothing can be followed. |
| Automatic genre blocklisting | Administrators can choose movie and series genres independently, scan them under the configured blocklist region and language, and filter automatic genre entries separately. Manual blocks remain manual, and removing an automatic rule restores its saved media status. Source context includes closed Seerr [PR #3318](https://github.com/seerr-team/seerr/pull/3318), which was not merged. | **No.** Blocklisting works by title or tag, not genre. PR #3318 closed unmerged. |
| Watchlist filters and ordering | Local watchlists support title search, media-type filters, and stable sorting. Combined Plex lists retain Plex order and do not claim that remote pages were fully filtered or sorted. Deliberate Plex Watchlist removals do not trigger repeated auto-requests while the item remains removed. Metadata lookups use bounded concurrency and skip isolated timeout or unreachable-item failures while preserving authentication errors. Source context includes Seerr [PR #3506](https://github.com/seerr-team/seerr/pull/3506), [issue #3235](https://github.com/seerr-team/seerr/issues/3235), and [PR #3251](https://github.com/seerr-team/seerr/pull/3251). | **Partly.** Limited concurrency and skipping failed items are in v3.5.2, and tests pass. There is no search, filter, or sort. PR #3506 closed unmerged. |
| Playback from Discover | Eligible movie and TV cards can launch the configured media-server playback action, including a permitted standard or 4K choice, while preserving availability and access checks. Source context includes Seerr [PR #3507](https://github.com/seerr-team/seerr/pull/3507). | **No.** Play buttons are on detail pages, not Discover cards. PR #3507 closed unmerged. |
| Discover result navigation and ratings | Details opened from a loaded list can move through its visible filtered order, return to the same list position, restore each Discover shelf's own horizontal scroll position, and show rating details to touch and desktop users. Source context includes Seerr [issue #3591](https://github.com/seerr-team/seerr/issues/3591), [issue #3015](https://github.com/seerr-team/seerr/issues/3015), [PR #3122](https://github.com/seerr-team/seerr/pull/3122), [PR #3154](https://github.com/seerr-team/seerr/pull/3154), and [issue #1269](https://github.com/seerr-team/seerr/issues/1269). | **Partly.** Development builds restore the page position. Shelves lose their sideways position, there is no previous/next, and cards show no ratings. |
| Person credit filters and sorting | Person pages let users filter combined credits to movies or TV and sort both cast and crew lists by popularity, release date, rating, vote count, or title in either direction. Missing sort metadata stays after known values. Source context includes Seerr [PR #3342](https://github.com/seerr-team/seerr/pull/3342). | **Partly.** Movies and series can be separated. Order is fixed by vote count. PR #3342 is open. |
| TMDB search matching | TMDB-backed searches tolerate differences in case, punctuation, spacing, apostrophes, and diacritics by retrying a normalized query after an unmatched literal query; successful raw-query results retain their order. Source context includes Seerr [issue #3499](https://github.com/seerr-team/seerr/issues/3499) and [PR #3500](https://github.com/seerr-team/seerr/pull/3500). | **No.** A search is sent once, as typed. PR #3500 closed unmerged. |
| Partial TMDB detail responses | Movie and series detail pages remain usable when TMDB omits optional appended sections. The metadata boundary supplies safe, bounded collection defaults for missing credits, keywords, content ratings, and provider data instead of allowing partial detail payloads to fail the route. Source context includes Seerr [issue #3183](https://github.com/seerr-team/seerr/issues/3183), [issue #3204](https://github.com/seerr-team/seerr/issues/3204), and the closed [PR #3206](https://github.com/seerr-team/seerr/pull/3206). Issue #3183 was closed as not planned after the reported encoding failure could not be reproduced; SeerrNG does not rely on that unverified cause. | **No.** When we removed credits and keywords from a response, both the movie and series pages failed. |
| Subject-tag visibility | Users can hide or show potentially revealing Subject Tags across Movie and Series pages, with their choice isolated to the correct account. Source context includes Seerr [issue #2651](https://github.com/seerr-team/seerr/issues/2651) and [PR #3071](https://github.com/seerr-team/seerr/pull/3071). | **No.** Tags are always shown. PR #3071 closed unmerged. |
| Tooltips and download details | Help and interactive download details support keyboard and touch input, fit within the viewport, and keep long details scrollable. Source context includes Seerr [PR #3562](https://github.com/seerr-team/seerr/pull/3562). | **No.** Uses the older tooltip library. The replacement (PR #3562) is open. |

### Moving, running, and maintaining it

| Gate | What a replacement must provide | Does Seerr have it? |
| --- | --- | --- |
| Data and API transition | A supported path preserves or intentionally transforms requests, user preferences, permissions, provider links, API clients, and other state operators need. | **Partly.** Tested below. Movies, series, accounts, and settings move. Other categories and SeerrNG-only settings do not. |
| Release and operator support | Installation, configuration, backup, upgrade, rollback, troubleshooting, and support guidance cover the deployment channels SeerrNG users rely on. Notification setup documentation explains provider-specific options for posters, priorities, sounds, public logos, webhook variables, and SMTP certificate verification. Source context includes Seerr [PR #3586](https://github.com/seerr-team/seerr/pull/3586); SeerrNG maintains corresponding [notification guides](./using-seerr/notifications/index.mdx). | **Partly.** Has install, backup, notification, and signed-image guides. Its only rollback advice is to restore a backup. |
| Container distribution and identity | Production images omit build-only payloads that are not required at runtime; Docker examples drop all Linux capabilities, prevent privilege escalation, and describe the container's UID/GID behavior and rootless Podman mapping. Source context includes Seerr [PR #3472](https://github.com/seerr-team/seerr/pull/3472), [issue #3598](https://github.com/seerr-team/seerr/issues/3598), and [issue #3602](https://github.com/seerr-team/seerr/issues/3602). | **Yes.** Docker examples drop capabilities and block privilege escalation, and user IDs are documented for Unraid. Its v3.5.2 image is 786 MB unpacked, against 1.34 GB for SeerrNG v3.72.77. |
| Helm release resources | The Kubernetes chart can render administrator-supplied resource objects under the same release lifecycle. Entries are schema-checked, can use chart values and named templates, and default to no extra resources. Source context includes Seerr [PR #3388](https://github.com/seerr-team/seerr/pull/3388). | **No.** A test object passed as `extraManifests` was not rendered. PR #3388 closed unmerged. |
| Webhook payload formatting | Custom JSON webhook payloads provide bounded, deterministic formatting for supported string variables, including lowercase, URL-component encoding, and slugification. Unknown filters fail clearly, and payload bounds and outbound URL protections remain in force. Source context includes Seerr [issue #3394](https://github.com/seerr-team/seerr/issues/3394) and the related [PR #2039](https://github.com/seerr-team/seerr/pull/2039). | **Partly.** Can URL-encode a variable used in the webhook address. No lowercase or slug formatting. PR #2039 is open. |
| Status API and version checks | Successful GitHub release and commit lookups are cached for six hours and failed lookups are held for five minutes, so polling `/api/v1/status` does not retry GitHub every time. Source context includes Seerr [issue #3665](https://github.com/seerr-team/seerr/issues/3665). | **No.** Successful checks are kept for five minutes, not six hours. Two failed checks in a row contacted GitHub twice. |

## Languages

Both apps offer 42 languages including English. Seerr is well ahead on how much
of each one is translated, because SeerrNG has added far more English text than
translators have caught up with.

| December 28, 2026 | Seerr | SeerrNG |
| --- | --- | --- |
| English messages in the web interface | 1,714 | 10,999 |
| Languages at least 90% translated | 20 | 0 |
| Languages at least 50% translated | 31 | 12 |
| Typical (median) language | 86% | 13% |
| Best translated | Traditional Chinese, 99% | Arabic, 86% |
| English server messages | 55 | 119 |
| Server languages at least 90% translated | 18 | 12 |

Lumen has its own catalog of 8,094 messages in 38 languages including English.
Only Arabic (99%) and French (97%) are close to complete. Every other language is
at 16% or lower.

A message counts as translated when it exists and differs from the English, so
names that are spelled the same everywhere lower the score slightly. By share
translated, someone using Ukrainian, Polish, Hungarian, Czech, Catalan, or Russian
gets a more complete interface from Seerr today. **This gate is one SeerrNG has to
meet, not Seerr.**

## Keeping this page current

When SeerrNG gains a feature people come to rely on, add it to a gate here and to
the [feature comparison](./feature-comparison.md). When Seerr ships an
equivalent, test it, then move the gate to "Already covered by Seerr". Don't record a gate as
met without checking it. Update the date, the Seerr version, and the language
counts each time.

Retiring SeerrNG would not retire the other forks. Each has its own page:
[ChaptarrNG](https://github.com/snapetech-org/chaptarrng/blob/main/docs/FORK_RETIREMENT.md),
[QuestarrNG](https://github.com/snapetech-org/QuestarrNG/blob/main/docs/FORK_RETIREMENT.md),
[ROMarrNG](https://github.com/snapetech-org/ROMarrNG/blob/main/docs/FORK_RETIREMENT.md),
[slskdN](https://github.com/snapetech-org/slskdn/blob/main/docs/FORK_RETIREMENT.md),
[Pleazyng](https://github.com/snapetech-org/pleazyng/blob/main/docs/FORK_RETIREMENT.md),
[redlibe](https://github.com/snapetech-org/redlibe/blob/main/docs/FORK_RETIREMENT.md), and
[kwiNG](https://github.com/snapetech-org/kwiNG/blob/main/docs/FORK_RETIREMENT.md).

## Sources and attribution

SeerrNG builds on Seerr, Jellyseerr, and Overseerr.
[NOTICE](https://github.com/snapetech-org/seerrng/blob/main/NOTICE.md) records
project attribution, and the
[public source ledger](https://github.com/snapetech-org/seerrng/blob/main/UPSTREAM_ATTRIBUTION.md)
credits the people whose upstream reports and contributions informed this work.
