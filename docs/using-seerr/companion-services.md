---
title: Companion services and SeerrNG forks
description: Choose optional media automation services and the NG forks with SeerrNG-specific APIs.
sidebar_position: 6
---

# Companion services and SeerrNG forks

SeerrNG connects to separate media-server and acquisition services. They are
not bundled into the SeerrNG container, and most are optional: install a
provider only for the media categories you want to request.

Each companion project keeps its own list of what its parent app would need
before the fork could retire: [ChaptarrNG](https://github.com/snapetech-org/chaptarrng/blob/main/docs/FORK_RETIREMENT.md),
[QuestarrNG](https://github.com/snapetech-org/QuestarrNG/blob/main/docs/FORK_RETIREMENT.md), and
[ROMarrNG](https://github.com/snapetech-org/ROMarrNG/blob/main/docs/FORK_RETIREMENT.md). SeerrNG has
[its own](../fork-rationale.md). BookshelfNG has ended; its users should move to ChaptarrNG.

## Choose providers by media type

| Media | Provider | What it does with SeerrNG |
| --- | --- | --- |
| Movies | [Radarr](https://github.com/Radarr/Radarr) | Searches, imports, and tracks movie requests. |
| TV | [Sonarr](https://github.com/Sonarr/Sonarr) | Searches, imports, and tracks series and episode requests. |
| Sports leagues | [Sportarr](https://github.com/Sportarr/Sportarr) | Searches sports leagues and requests them using the configured quality profile and library defaults. |
| Music | [Lidarr](https://github.com/Lidarr/Lidarr) | Searches, imports, and tracks artist and album requests. |
| Books and audiobooks | [ChaptarrNG](https://github.com/snapetech-org/chaptarrng), [Bindery](https://github.com/vavallee/bindery), or [BookshelfNG](https://github.com/snapetech-org/bookshelfng) | ChaptarrNG and BookshelfNG use the Readarr-compatible service form; Bindery has a native service form and API. Each can manage ebooks and audiobooks from one instance. Other Readarr-compatible services may work, but do not provide the NG-specific behavior listed below. |
| Comics | [Issuarr](https://github.com/issuarr/issuarr) (recommended for new setups), [Mylar3](https://github.com/MylarComics/mylar3) (existing connections remain supported), [Kapowarr](https://github.com/Casvt/Kapowarr), or [BackIssue](https://backissue.app/) | Connect one or more supported comic services, then choose a default destination for requests. Add Issuarr or Mylar3 through the existing **Mylar3** service type; Kapowarr and BackIssue use their own search sources and download flows. |
| Magazines | [LazyLibrarian](https://github.com/llninja/LazyLibrarian) | Searches and tracks magazine requests. |
| PC games | [QuestarrNG](https://github.com/snapetech-org/QuestarrNG) | Provides the IGDB catalog and acquires PC game requests. |
| Emulation ROMs | [ROMarrNG](https://github.com/snapetech-org/ROMarrNG) | Provides supported systems and acquires ROM requests. Configure each available system as Retro or Modern in SeerrNG. |

In **Settings > Services > Audiobooks & Books**, ChaptarrNG is configured from
the **ChaptarrNG / Bookshelf Settings** section. It uses the same book-service
form as BookshelfNG and other Readarr-compatible backends. Add Bindery from
**Add Bindery Server**; see the [Bindery Backend guide](./bindery-backend.md)
for setup and its supported SeerrNG features.

Prowlarr is an optional indexer manager. It can provide configured indexers to
compatible acquisition apps and power SeerrNG's manual indexer search. A
download client such as qBittorrent is also optional; configure it inside each
provider that should use it. SeerrNG does not require every app in the table.
For each enabled request category, connect an acquisition service that
supports that category; the fork-specific catalog and request features below
require the corresponding NG fork.

## Why use the NG forks?

The Snapetech NG forks are standalone apps. They are not libraries that SeerrNG
loads, and they do not have to be installed when their media type is disabled.
They preserve standalone features and expose stable APIs used by SeerrNG's
extended workflows. The upstream comparison is specific to each project; some
capabilities, such as Chaptarr's pending-import subsystem and ROMarr's basic
external-request routes, also exist upstream without the complete SeerrNG
contract.

Use these container images when adding the forks directly to Compose:

| Fork | SeerrNG-specific behavior | Container image | Container port |
| --- | --- | --- | --- |
| [BookshelfNG](https://github.com/snapetech-org/bookshelfng) | Standalone Readarr-style manager with one database for ebook and audiobook formats; its SeerrNG API routes and availability counts are format-specific. [Upstream comparison](https://github.com/snapetech-org/bookshelfng/blob/main/docs/capabilities-and-compatibility.md) | `ghcr.io/snapetech/bookshelfng:hardcover` | `8787` |
| [ChaptarrNG](https://github.com/snapetech-org/chaptarrng) | Standalone Chaptarr manager with a built-in direct-download option; SeerrNG adds capability discovery, format-scoped API access, paged scans, and a restricted key. [Upstream comparison](https://github.com/snapetech-org/chaptarrng/blob/main/docs/FORK_FEATURES.md) | `ghcr.io/snapetech/chaptarrng:latest` | `8789` |
| [QuestarrNG](https://github.com/snapetech-org/QuestarrNG) | Standalone PC-game manager; SeerrNG uses its IGDB catalog and request-scoped acquisition and file-delivery contract. [Upstream comparison](https://github.com/snapetech-org/QuestarrNG/blob/main/docs/FORK_CHANGES.md) | `ghcr.io/snapetech/questarrng:latest` | `5000` |
| [ROMarrNG](https://github.com/snapetech-org/ROMarrNG) | Standalone ROM manager; SeerrNG uses its versioned request API, optional IGDB and DAT catalogs, and request-scoped file delivery. [Upstream comparison](https://github.com/snapetech-org/ROMarrNG/blob/main/docs/UPSTREAM-PARITY.md) | `ghcr.io/snapetech/romarrng:latest` | `6868` |

The tags above follow the install commands in each fork's README. Check that
README for supported architectures, storage mounts, and upgrade guidance
before deploying; the container port is the port SeerrNG uses inside a shared
Compose network.

For new book requests, use ChaptarrNG. Keep a BookshelfNG connection only while
its existing library is being migrated. PC game acquisition and its SeerrNG
catalog use QuestarrNG. ROM acquisition uses ROMarrNG; its optional IGDB
catalog does not replace QuestarrNG for PC game acquisition. Follow each fork's
SeerrNG setup instructions and use the linked NG image so its integration
contract is present. Radarr, Sonarr, Lidarr, LazyLibrarian, Mylar3, Issuarr,
Kapowarr, and BackIssue remain separate upstream or third-party integrations;
they are not Snapetech forks.

## Docker and Compose

Each companion app runs in its own container. In Compose, use the app's service
name and container port as the hostname and port in SeerrNG. Host-published
ports are for opening the app's web interface; they are not needed for
service-to-service traffic on the same Compose network. Enter API keys in the
SeerrNG server settings, not in links or generated Compose files.

For book services, see the [Bookshelf backend guide](/using-seerr/bookshelf-backend)
for the recommended image and metadata setup. For software services, see the
[software requests guide](/using-seerr/software-acquisition). The
[Unraid Compose guide](/getting-started/third-parties/unraid) documents its
optional profiles and appdata, media, and download mounts.

## What each service adds for cross-media features

| Service | Capability SeerrNG looks for | Used for |
| --- | --- | --- |
| ChaptarrNG | `editionCatalog`, `seriesNarratorMatrix`, `wantedEditionVariants` | Edition and narration cards, series narrator comparison, a second performance alongside the first |
| BookshelfNG | `editionCatalog` | Edition cards with narrators (no second performance) |
| QuestarrNG | `editions`, `discover`, `wantedContent` | Game editions and selected content, Game Finder |
| ROMarrNG | `patchCatalog` | Translation, hack, and improvement patch requests |
| slskdN | taste recommendations | Collector Picks and artist release radar |
| Lidarr | none | Pins the album release you chose |

SeerrNG reads these from each service's handshake or capabilities endpoint, so older versions keep working with the feature hidden. See [what each cross-media feature needs](./cross-media-requirements.md).
