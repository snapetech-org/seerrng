---
title: Connected Libraries and My Books
description: Browse connected collections and configured ebook and audiobook inventories in Lumen.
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

**My Books** can browse imported inventory from configured ebook and audiobook
services: Audiobookshelf, Readarr-compatible services (including ChaptarrNG and
BookshelfNG), Bindery, BookOrbit, and LazyLibrarian. Reader-only services do not
appear as acquisition inventory sources.

When several sources are configured, choose a **Preferred Book Library** at the
top of the page. SeerrNG saves this choice to your account. The automatic choice
uses the administrator's default service when one is configured; otherwise it
uses the first configured source. If your preferred service does not support
the selected format, another configured service that supports it supplies the results.
An empty result or a connection error does not trigger a silent switch.

Audiobookshelf keeps its personal sign-in flow. An administrator first connects
the server in Lumen reader settings, then each member signs in with their own
Audiobookshelf account. SeerrNG keeps that token in the member's browser
session, lists only their accessible libraries and books, and fetches covers
with that token. Other service inventories use the administrator-configured
service connection and are shared with signed-in members who can access the
matching ebook or audiobook category.

Search by title or author, or filter by format. Unmatched imports appear by
their source identity. Known catalogue identifiers can link to SeerrNG details.
Use **Disconnect Audiobookshelf** to remove the personal connection from the
current browser session.
