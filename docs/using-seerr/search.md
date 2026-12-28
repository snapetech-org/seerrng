---
title: Global Search
description: Search across enabled SeerrNG media catalogs and find movie collections.
---

# Global Search

Global Search brings results from SeerrNG's enabled media catalogs into one
place. Movie and TV results, people, music, books, authors, comics, and
magazines keep their media-specific result details and actions.

Select **Music** to search for albums and artists. Any one of Lidarr, Aurral,
or DroppedNeedle enables music search and suggestions. If **Music** is missing,
check that a music service is configured and that the music category is enabled
for both the server and your account.

TMDB movie collections appear with the other results on the **All** search
view. Select a collection to open its collection page, where SeerrNG shows its
movie members and the existing collection request and playback actions.
Collection matches are paginated with the other global results. Adult matches
follow the administrator's TMDB adult-content setting. Because TMDB's
collection search does not include member-level maturity ratings, users with a
movie maturity limit do not see collection matches in Search.

Category tabs, result filters, sorting, and the current query are reflected in
the search URL, so the view can be revisited or shared. Search only queries
catalogs that are available to the signed-in user and enabled by the
administrator.

The collection search path adapts [Seerr PR #3430](https://github.com/seerr-team/seerr/pull/3430)
to SeerrNG's existing cross-media search and collection workflows.

## Sources and attribution

This guide is maintained for SeerrNG by snapetech and SeerrNG contributors.
Inherited Seerr, Jellyseerr and Overseerr work retains its original credit; see
[NOTICE](https://github.com/snapetech-org/seerrng/blob/main/NOTICE.md) and the
[upstream source ledger](https://github.com/snapetech-org/seerrng/blob/main/UPSTREAM_ATTRIBUTION.md).

Feature context and source credit (a report or proposal does not by itself prove
that upstream or a released SeerrNG version implements the behavior):

- [Upstream Seerr issue #3429](https://github.com/seerr-team/seerr/issues/3429) — [@StrickenAza34](https://github.com/StrickenAza34).
- [Upstream Seerr PR #3430](https://github.com/seerr-team/seerr/pull/3430) — [@0xSysR3ll](https://github.com/0xSysR3ll).
- [Upstream Seerr PR #3431](https://github.com/seerr-team/seerr/pull/3431) — [@0xSysR3ll](https://github.com/0xSysR3ll).
- [Upstream Seerr issue #3499](https://github.com/seerr-team/seerr/issues/3499) — [@indigokarasu](https://github.com/indigokarasu).
- [Upstream Seerr PR #3500](https://github.com/seerr-team/seerr/pull/3500) — [@indigokarasu](https://github.com/indigokarasu).

[Back to the Seerr / SeerrNG feature comparison](../feature-comparison.md).
