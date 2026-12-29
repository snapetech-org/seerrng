---
title: Connected Libraries and My Books
description: Browse collection sources and personal Audiobookshelf books in Lumen.
---

# Connected Libraries and My Books

## Connected Libraries

Open **Connected Libraries** in the Lumen administration sidebar and add a
source. Choose its category, enter the provider URL or folder, and save. The
category appears under **Connected Libraries** for members who can see that
media category. Choose a service account or token whose collection is suitable
for sharing with those members. Collection browsing does not send files or
requests to a downloader.

| Provider | Connection |
| --- | --- |
| RomM | Server URL and a bearer token with ROM read access. |
| Gameyfin | Server URL and a token with the `games:read` scope. |
| Gaseous | Server URL and a dedicated account with password sign-in. |
| Retrom | Server URL with its gRPC-Web endpoint available. Supply a bearer token if a proxy requires one. |
| Komga | Server URL and an API key. Enter a library ID to limit the category to that library. |
| Kavita | Server URL and a Kavita API key. Comic sources browse comic and manga libraries. Magazine sources browse image and book libraries. |
| Folder | Absolute path inside the SeerrNG container or host service. Mount the folder read-only in container installs. |

Folder sources display names from supported book, comic, and game file
extensions. They ignore symlinks and hidden entries. The remote providers can
open the collection in its own application. You access provider playback and
reading from the provider.

## My Books

**My Books** uses Audiobookshelf for each user's personal library. BookOrbit is
configured separately for reader delivery and book acquisition; it does not
provide the personal-library view on this page. See
[reader delivery](./reader-delivery.md) for BookOrbit setup.

An administrator first connects the Audiobookshelf server in Lumen reader
settings. Then open **My Books** and use your own Audiobookshelf username and
password. SeerrNG uses the resulting token within your browser session to list
accessible libraries and books and to fetch covers. It does not use the
availability scanner's token to authorize your library.

Select a library, search by title or author, or filter by format. Unmatched
imports appear by their Audiobookshelf identity. Known exact catalogue matches
can link to SeerrNG details. Use **Disconnect Audiobookshelf** to remove the
connection from the current browser session.
