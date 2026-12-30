[SeerrNG](../README.md) / [Guides](README.md) / Installation and services

# Installation and services

- [Install](#install)
- [Required Setup](#required-setup)
- [Companion services](#companion-services)
- [Security](#security)

## Install

### Docker

The main container image is published from this repository:

```bash
docker run -d \
  --name seerrng \
  -e LOG_LEVEL=info \
  -e PORT=5055 \
  -p 5055:5055 \
  -v /path/to/seerrng/config:/app/config \
  --security-opt=no-new-privileges \
  --cap-drop=ALL \
  --restart unless-stopped \
  ghcr.io/snapetech-org/seerrng:latest
```

Open `http://localhost:5055` and complete setup.

### Docker Compose

```yaml
services:
  seerrng:
    image: ghcr.io/snapetech-org/seerrng:latest
    container_name: seerrng
    environment:
      LOG_LEVEL: info
      PORT: 5055
      # Optional overrides; SeerrNG includes a default TMDB application key.
      TMDB_API_KEY: ${TMDB_API_KEY}
      TMDB_READ_ACCESS_TOKEN: ${TMDB_READ_ACCESS_TOKEN}
    ports:
      - 5055:5055
    volumes:
      - /path/to/seerrng/config:/app/config
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    restart: unless-stopped
```

To create a guided starter stack for SeerrNG and common media apps on Windows,
macOS, or Linux, use the [cross-platform setup assistant](../docs/using-seerr/setup-assistant.md).

### Unraid

Install SeerrNG from Community Applications with the [Unraid template](https://raw.githubusercontent.com/snapetech-org/seerrng/main/packaging/unraid/seerrng.xml). It uses the stable `latest` image, maps HTTP port `5055` and optional HTTPS port `5056`, and persists `/app/config`. The image runs as UID/GID `1000:1000`, so make the selected appdata directory writable by that user before the first start. Optional BookshelfNG, ChaptarrNG, ROMarrNG, and QuestarrNG templates live in each fork's own repository; the [Unraid guide](../docs/getting-started/third-parties/unraid.mdx) links to their templates and to the existing Community Apps listings for LazyLibrarian, Mylar3, and Kapowarr, plus Issuarr's own Unraid guide. BackIssue has its own Docker image and Unraid template; see its [getting-started guide](https://backissue.app/getting-started).

### Linux Packages

This repo includes release workflows and packaging metadata for tarball, Debian, RPM, AppImage, Flatpak, Snap, AUR, PPA, and COPR style distribution. These packages install SeerrNG as a standalone service; Lidarr, Bookshelf, and other automation/media servers are optional external services configured inside SeerrNG. Use the GitHub releases for generated artifacts when available.

### Android APK

The Android app is a client for servers you already run. Add one or more server
URLs in the app; see the [Android app guide](../docs/getting-started/android-app.md)
for setup and connection details. The Play build uses a 20-session free preview
and a one-time lifetime unlock at a recommended US price of $2.99. It contains
no advertising SDKs. See the [pricing and monetization decision](../android/MONETIZATION.md).

The current tested mobile packages are attached to the
[SeerrNG mobile prerelease](https://github.com/snapetech-org/seerrng/releases/tag/mobile-v3.63.0-ci.35):

| Package                                                     | Download                                                                                                                                 | SHA-256                                                                                                                                |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Android APK for direct install (stable project signing key) | [APK](https://github.com/snapetech-org/seerrng/releases/download/mobile-v3.63.0-ci.35/seerrng-v3.63.0-ci.35-android.apk)                 | [checksum](https://github.com/snapetech-org/seerrng/releases/download/mobile-v3.63.0-ci.35/seerrng-v3.63.0-ci.35-android.sha256)       |
| Android App Bundle signed with the upload key               | [AAB](https://github.com/snapetech-org/seerrng/releases/download/mobile-v3.63.0-ci.35/seerrng-v3.63.0-ci.35-android.aab)                 | [checksum](https://github.com/snapetech-org/seerrng/releases/download/mobile-v3.63.0-ci.35/seerrng-v3.63.0-ci.35-android-aab.sha256)   |
| iOS Simulator build (not an iPhone/iPad installable IPA)    | [Simulator ZIP](https://github.com/snapetech-org/seerrng/releases/download/mobile-v3.63.0-ci.35/seerrng-v3.63.0-ci.20-ios-simulator.zip) | [checksum](https://github.com/snapetech-org/seerrng/releases/download/mobile-v3.63.0-ci.35/seerrng-v3.63.0-ci.20-ios-simulator.sha256) |

The GitHub Android packages have Play Billing disabled, so they remain unlimited evaluation builds; the 20-session cap and lifetime purchase UI are only enabled in a configured Play build. These are prerelease test builds, not store-approved releases. See the
[mobile release readiness guide](../docs/mobile-release-readiness.md) for
signing details, test results, store status, and remaining release work.

### Kubernetes

The signed SeerrNG Helm chart can render administrator-supplied Kubernetes resource objects with the same release. The `extraResources` value is empty by default; see the [Kubernetes guide](../docs/getting-started/kubernetes.mdx) and [chart values](../charts/seerr-chart/README.md).

## Required Setup

SeerrNG needs the same base setup as Seerr for video libraries, plus optional services for music and books.

Core:

- A Plex, Jellyfin, or Emby server.
- Radarr for movie automation.
- Sonarr for TV automation.
- SQLite or PostgreSQL for the application database.

An empty SeerrNG database can be provisioned with a Jellyfin or Emby connection
already stored in `settings.json`. The first administrator sign-in preserves
that connection and any existing media-server API key; SeerrNG creates an API
key only when none is configured. Keep `settings.json` private and out of source
control.

Music:

- Lidarr server configured in **Settings > Services**.
- Root folder, quality profile, metadata profile, and tags configured from the Lidarr service settings.
- A default Lidarr server if users should be able to request music without choosing a service each time.
- Jellyfin and Plex music libraries can also be enabled in **Settings > Media
  Server**; albums need MusicBrainz metadata for SeerrNG to match existing
  media. Plex artist libraries can be reclassified as Audiobooks for audiobook
  availability. Lidarr remains the music automation and fallback source.

Books:

- ChaptarrNG is the recommended book service for new deployments; existing BookshelfNG and other Readarr-compatible services remain supported for current installations.
- One ChaptarrNG instance can manage both ebooks and audiobooks. Add two SeerrNG service entries with the same connection details and choose the matching format for each. Existing BookshelfNG installations can keep using one instance for both formats while the migration gates remain open.
- Audiobookshelf can be connected separately under **Settings > Services > Audiobookshelf Availability** to detect existing audiobooks. It is read-only and matches books by ISBN.
- Separate defaults for ebook and audiobook so **Both** format requests can route to each format.
- Existing Readarr or softcover/Goodreads libraries should be migrated before switching to Hardcover metadata. The service settings modal links directly to the Bookshelf Hardcover migration runbook.

Software requests:

- QuestarrNG provides the IGDB catalog and acquisition for PC game requests.
- ROMarrNG is also required for emulation requests. In **Settings > Services > Software Acquisition**, connect each provider and assign supported ROMarrNG systems to **Retro** or **Modern** before users can request them.
- Software requests support global and per-user quotas. Requesters can withdraw pending requests and cancel active QuestarrNG work that is linked to their request. ROMarrNG requests can be cancelled before download-client handoff; active transfers must be stopped in ROMarrNG or the download client.
- Provider hostnames and ports must be reachable from the SeerrNG server or container. Use each provider's SeerrNG integration API key; keys stay server-side.
- See the [software requests guide](../docs/using-seerr/software-acquisition.md) for provider setup, request targets, status, retries, notifications, and downloads. See [Request Status](../docs/using-seerr/request-status.md) for the shared Download copy workflow.

## Companion services

Media servers and acquisition tools run as separate optional services; they
are not bundled into the SeerrNG container. Use only the providers for the
categories you enable. For book and software workflows that depend on
SeerrNG-specific API behavior, the recommended Snapetech NG forks are
[BookshelfNG](https://github.com/snapetech-org/bookshelfng),
[ChaptarrNG](https://github.com/snapetech-org/chaptarrng),
[QuestarrNG](https://github.com/snapetech-org/QuestarrNG), and
[ROMarrNG](https://github.com/snapetech-org/ROMarrNG). ChaptarrNG is the
recommended book service for new installations; BookshelfNG remains available
for existing installations while migration acceptance is open. One ChaptarrNG
instance can serve both Book and Audiobook requests. ChaptarrNG also has an
optional BookLore BookDrop destination for imported files; BookLore is an
external app, not a SeerrNG or ChaptarrNG dependency. See the
[BookLore integration guide](https://github.com/snapetech-org/chaptarrng/blob/main/docs/BOOKLORE_INTEGRATION.md).
QuestarrNG handles PC game acquisition, while ROMarrNG handles emulation
systems and ROM acquisition.

As of 2026-10-31, BookshelfNG `0.4.21.76` and ChaptarrNG `v0.9.977` remain the
latest public releases. ChaptarrNG `v0.9.977` includes single-database SQLite
migration preview and conversion tooling, but apply remains frozen while
migration, rollback, feature-parity, and installation-channel acceptance are
open. ChaptarrNG PR #183 merged at `96c953b2`; its handoff uses the ordinary
ChaptarrNG product and does not add a compatibility image. Follow-up main
commits preserve the legacy Docker port contracts. The exact merge-head Build
[41168525352](https://github.com/snapetech-org/chaptarrng/actions/runs/41168525352)
is waiting and does not validate current application source `bd589312`; the
main and standalone platform/archive jobs remain queued at older source. No
exact-head pass for application source `bd589312` or current `main` `fa55ffab`
is recorded here. No legacy identity bridge has
been published or enabled, so existing BookshelfNG installations should keep
their current data and backup path. ChaptarrNG remains the maintained destination. Its later
retirement into upstream Chaptarr must preserve both ChaptarrNG's maintained
and actively added features, including unpublished work, and the BookshelfNG
features carried over. That complete union blocks ChaptarrNG retirement as a
whole. Each feature, sub-feature, data path, and distribution channel remains
an individual blocker; active ChaptarrNG branches and open feature PRs count
before release. See the [combined feature snapshot](https://github.com/snapetech-org/chaptarrng/blob/main/docs/FORK_FEATURES.md#chaptarrng-retirement-blockers)
and the [fork transition criteria](../docs/using-seerr/dependency-forks.md).

Radarr, Sonarr, Lidarr, LazyLibrarian, Mylar3, Issuarr, Kapowarr, and BackIssue are
separate upstream or third-party integrations. They are not NG forks. The
[companion services guide](../docs/using-seerr/companion-services.md) compares
providers, explains what each maintained NG fork provides, and links to the
[upstream transition criteria](../docs/using-seerr/dependency-forks.md).

## Security

Report vulnerabilities through [GitHub's private vulnerability form](https://github.com/snapetech-org/seerrng/security/advisories/new), after reading the [SeerrNG security policy](../SECURITY.md). Do not include vulnerability details in public issues, discussions, or Discord.

[All guides](README.md) · [Back to SeerrNG](../README.md)
