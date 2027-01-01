---
title: Books, Authors, and Series
description: Browse book catalogs, explore authors and series, and request book formats.
---

# Books, Authors, and Series

SeerrNG can search books through Open Library and the catalogs exposed by your
connected Bookshelf-compatible services. The available titles, editions,
authors, and series depend on those catalogs.

To accept both book and audiobook requests from one BookshelfNG instance, add
that instance twice in **Settings > Services**. Select **Books** on one
connection and **Audiobooks** on the other, then mark one default for each
format. Both connections can use the same address and API key.

## Browse and search

1. Open **Books** or **Audiobooks** from the navigation menu to browse that
   format.
2. Use the page search and filters to narrow results by title, publication
   year, subject, language, or rating.
3. To search across catalogs, open **Search**, enter a title or author, and
   choose **Books**, **Audiobooks**, or **Authors**.
4. Select a book to open its details. When the catalog supplies author or
   series information, the author and series names link to their own pages.

The **Audiobooks** page browses titles from configured Bookshelf-compatible
audiobook catalogs. Its narrator filter uses narrator metadata from those
catalogs. For the global search API with BookOrbit and no such catalog, see
[BookOrbit audiobook search](./search.md#bookorbit-audiobook-search).

An author page shows the biography and secure links supplied by your catalog.
For a Hardcover bibliography, an administrator can add a Hardcover API token
in SeerrNG's metadata settings. SeerrNG then looks up works by the author's
Hardcover ID. Use **Next** and **Previous** to browse them. A plus sign after
the count means more pages may be available. Your language filters still apply.
Without the token, or when Hardcover is unavailable, SeerrNG uses the books
and matching search results returned by your configured book server.

A book series page
lists its catalog volumes in series order when positions are available. Each
volume shows ebook and audiobook availability separately as **Available**,
**Requested**, or **Missing**.

## Request volumes from a series

On a series page, select **Request Missing Books** to open the multi-book
request dialog. Review the volumes and choose the book format and destination
for the titles you want. Normal request permissions, quotas, approval rules,
and service configuration still apply.

You can also open a volume's book details and request it individually. The
request dialog supports books, audiobooks, or both when matching services are
configured. To keep a particular edition, choose it in the edition selector;
see [Requesting a specific edition](./bookshelf-backend.md#requesting-a-specific-edition).
Book issue reports include reasons for missing content, a wrong edition,
damaged files, and incorrect metadata. The selected reason stays visible on
the issue card and details page, alongside the requester's explanation.

## Set language preferences

Preferred request languages can prioritize a matching book edition in the
request dialog. Users can set a default language and a separate book-language
override in their user settings. See
[Preferred Request Languages](./users/editing-users.md#preferred-request-languages)
for how those preferences affect requests.

## Restrict requestable book languages

Administrators can open **Settings > Metadata Providers > Book language restrictions**
and set **Allowed book languages**. Enter comma-separated three-letter codes such
as `eng` for English, `fre` for French or `ger` for German. Leave the field empty
to keep all languages allowed. Save and reload to confirm the setting.

This policy filters book search and discovery and checks ebook/audiobook requests
on the server. A request automatically selects and pins a matching verified
provider edition, or verifies the edition the requester explicitly chose. Unknown
or disallowed edition languages are blocked, including when provider metadata or
the policy changes before dispatch. Choose one book format at a time while the
policy is enabled. Bindery and ReadMeABook cannot currently verify a destination
edition's language, so requests through them are blocked under this opt-in policy.
Existing library files are retained. User language preferences remain preferences;
they cannot override the administrator's restriction.

## Configure book services

An administrator must connect a Bookshelf or other Readarr-compatible service
under **Settings > Services**. Configure a default service for each format you
want to offer. See the [Bookshelf backend guide](./bookshelf-backend.md) for
service setup and
[Bookshelf Metadata Sources](./bookshelf-metadata-sources.md) for catalog
behavior and provider-specific requirements.

SeerrNG also provides a permission-gated **Indexer Search** page that can
query Prowlarr's configured ebook and audiobook categories. Those results are
for inspection only. Approved requests still use the configured
Bookshelf-compatible service for acquisition and tracking. Prowlarr may also
sync indexers to a compatible book service; confirm that service accepts and
uses the synced indexers. See [Indexer searches by media
category](./indexer-searches.md).

## Request books through LazyLibrarian

In **Settings > Services**, open the book and audiobook section and add a
LazyLibrarian book server. In Lumen, select **LazyLibrarian** in the **Backend**
menu. A magazine connection stays separate, even at the same address.

1. Enable the LazyLibrarian API and configure its metadata and search providers.
   Set the default status for both new ebooks and new audiobooks to **Skipped**
   so adding a title does not start a search for an unrequested format.
2. Enter the hostname, port (normally 5299), URL base if applicable, and a
   writable API key. Test the connection and enable library scanning.
3. Choose ebooks, audiobooks or both. For example, set LazyLibrarian as the
   ebook default and keep Chaptarr as the audiobook default. You can also
   select a different destination when making a request with advanced options.
   Searches do not automatically spill over to another server.

SeerrNG matches an ISBN or a unique title and author. Ambiguous matches,
unverifiable selected editions and restricted edition languages fail closed.
LazyLibrarian manages downloads. SeerrNG checks the matching book ID and
format for **Open** or **Have** and imports existing books by ISBN. Cancelling
a SeerrNG request leaves the shared LazyLibrarian queue and files intact.

## Sources and attribution

This guide is maintained for SeerrNG by snapetech and SeerrNG contributors.
Inherited Seerr, Jellyseerr and Overseerr work retains its original credit; see
[NOTICE](https://github.com/snapetech-org/seerrng/blob/main/NOTICE.md) and the
[upstream source ledger](https://github.com/snapetech-org/seerrng/blob/main/UPSTREAM_ATTRIBUTION.md).

No feature-specific upstream issue or pull request is recorded for this guide
in the public source ledger. That absence does not establish original authorship.

[Back to the Seerr / SeerrNG feature comparison](../feature-comparison.md).
