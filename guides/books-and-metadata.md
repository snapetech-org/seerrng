[SeerrNG](../README.md) / [Guides](README.md) / Books and metadata

# Books and metadata

## Bookshelf and Hardcover

SeerrNG recommends ChaptarrNG as the book backend for new deployments. Existing
BookshelfNG instances remain supported while migration acceptance is open.
Both services can manage ebooks and audiobooks from one instance; configure
separate SeerrNG service entries for the formats you enable.

```text
ghcr.io/snapetech/bookshelfng:hardcover
```

The stable `hardcover` and `softcover` tags are published only from
BookshelfNG's `main` release workflow, so SeerrNG follows the newest released
BookshelfNG build. Set `BOOKSHELF_IMAGE` to a digest-pinned reference when a
reproducible or rollbackable deployment is required.

### BookshelfNG and rreading-glasses

These components solve different problems. Fresh Hardcover installs use the
rreading-glasses compatibility boundary by default; native Hardcover remains an
explicit opt-in:

If Docker is not an option, see the [BookshelfNG source-build
guide](../docs/using-seerr/bookshelf-source-build.md) for a direct Linux build,
systemd service, metadata configuration, and SeerrNG connection.

- **BookshelfNG** is the maintained Readarr-style application. It manages the
  library, download clients, imports, file organization, and the
  Readarr-compatible API that SeerrNG uses.
- **rreading-glasses** is a compatibility/proxy layer. In compatibility mode,
  it exposes the metadata API BookshelfNG expects, translates requests to
  Hardcover or Goodreads, caches results in PostgreSQL, and coalesces or
  rate-limits upstream work.

Hardcover metadata modes are:

| Mode                                                   | Path                                      | Local proxy         | Best for                                                                    |
| ------------------------------------------------------ | ----------------------------------------- | ------------------- | --------------------------------------------------------------------------- |
| `compatibility` (default for fresh Hardcover installs) | BookshelfNG → rreading-glasses → upstream | On, with PostgreSQL | A durable shared cache, centralized throttling, or a compatibility boundary |
| `native` (explicit opt-in)                             | BookshelfNG → Hardcover GraphQL           | Off                 | The simplest direct Hardcover deployment                                    |
| `hosted`                                               | BookshelfNG → `METADATA_URL`              | Off                 | A hosted compatibility endpoint without local state                         |

Compatibility mode is the installer default because it keeps BookshelfNG
decoupled from Hardcover's GraphQL API and centralizes authentication, caching,
request coalescing, and upstream throttling. One proxy and PostgreSQL cache can
serve one or more BookshelfNG instances; one instance is enough for ebooks and
audiobooks. Existing installs that already use the local
proxy are preserved as compatibility mode on installer reruns.

Native mode remains useful when the shortest direct request path is more
valuable than the shared proxy boundary. Select it explicitly with
`BOOKSHELF_METADATA_MODE=native`.

There is no automatic runtime failover between modes. Compatibility mode is
not an unlimited offline mirror: cache misses, expired entries, searches, and
new metadata still need Hardcover. Its proxy and database are additional local
failure points, but the PostgreSQL cache survives proxy restarts.

For compatibility mode, provide `HARDCOVER_AUTH` with the `Bearer ` prefix; the
token is consumed by rreading-glasses rather than BookshelfNG. Native mode
passes the same token to BookshelfNG. Hosted mode does not require a local token for metadata,
although Bookshelf's own Hardcover list-import settings still need an API key
when that feature is used.

#### Hardcover API token requirement

Self-hosted `compatibility` and `native` modes require a Hardcover API token
from an account you control. Create one in [Hardcover account API
settings](https://hardcover.app/account/api). For compatibility mode, set
`HARDCOVER_AUTH`; for managed native mode, set `BOOKSHELF_HARDCOVER_AUTH` or
save the token in BookshelfNG **Settings > Metadata** when no environment
value overrides it. Hosted mode uses its configured metadata endpoint and does
not require a local Hardcover token for searches or lookups.

Any token configured on a self-hosted BookshelfNG or rreading-glasses service is
used server-side by all SeerrNG users connected to it. A shared hosted endpoint
such as `hardcover.bookinfo.pro` manages its own upstream access; changing the
local BookshelfNG token does not replace the hosted service's credential. To
use a personal token, configure a self-hosted native or compatibility service
with the token for that mode. The Hardcover list-import feature also requires
its configured API key.

### Compatibility-mode outage behavior

In compatibility mode, a metadata request follows this path:

1. BookshelfNG calls the local `rreading-glasses` endpoint; it does not call
   Hardcover directly.
2. rreading-glasses checks its in-memory cache and then its PostgreSQL-backed
   cache.
3. A cached, still-valid author, work, edition, or series response can be
   returned without contacting Hardcover.
4. A cache miss, expired entry, or free-text search needs an upstream request;
   successful responses are written back to the shared cache.

This gives connected Bookshelf instances a shared cache, coalesces concurrent
work, and centralizes rate limiting. A short Hardcover outage can therefore leave
already-cached direct lookups usable, and a proxy restart does not discard the
cache when the PostgreSQL volume is healthy. It does not make the system an
unlimited offline mirror: searches, recommendations, new metadata, and expired
entries still depend on Hardcover, and the current proxy does not promise
stale-if-error responses.

The proxy and PostgreSQL database are shared local dependencies. If either is
down, connected Bookshelf instances lose this metadata path. There is no
automatic runtime failover to Goodreads or OpenLibrary. Keep the proxy data volume while
troubleshooting; use `--validate-api`, an actual lookup, and proxy logs after
recovery. Native mode has a smaller local failure surface but only per-process
caching, so a fresh search or uncached refresh still needs Hardcover.

Legacy softcover/Goodreads deployments remain supported for existing users:

```text
ghcr.io/snapetech/bookshelfng:softcover
```

Do not convert an existing Readarr or softcover database to Hardcover by only
changing the image tag or `METADATA_URL`. Goodreads/softcover author, book, and
edition IDs are not portable to Hardcover. Use the migration flow below.

### Bookshelf Installer

Fresh deployments run one combined BookshelfNG process and one database for
ebooks and audiobooks. SeerrNG still needs two service entries because it
routes **Book** and **Audiobook** requests separately; point both entries to
the same BookshelfNG URL and API key. The installer remembers this choice.

Existing audiobook databases keep the split two-process layout on reruns. The
installer does not merge databases. Select `--single-instance` only after
migrating any separate audiobook database; the helper refuses to ignore one.
Use `--split-instances` when separate BookshelfNG settings or databases are
desired:

```bash
deploy/install-bookshelf-backend.sh
```

Useful modes:

```bash
deploy/install-bookshelf-backend.sh --dry-run
deploy/install-bookshelf-backend.sh --validate-only
deploy/install-bookshelf-backend.sh --validate-api
deploy/install-bookshelf-backend.sh --split-instances
deploy/install-bookshelf-backend.sh --migrate-to-hardcover
deploy/install-bookshelf-backend.sh --restore-backup
```

Use `--single-instance` to explicitly choose the combined deployment. Fresh
installs already choose it by default.

Set `BOOKSHELF_BACKEND=auto|hardcover|softcover` to choose the backend policy.
`auto` creates a Hardcover-backed BookshelfNG deployment for fresh installs
and invokes the migration flow when an existing Readarr/softcover config is
detected without a saved backend choice.

### Hardcover Migration

The migration toolchain is first-class for existing book libraries:

```bash
deploy/install-bookshelf-backend.sh --migrate-to-hardcover
node deploy/bookshelf-hardcover-migration.mjs --summary /path/to/hardcover-migration
node deploy/bookshelf-hardcover-migration.mjs --validate /path/to/hardcover-migration
node deploy/bookshelf-hardcover-migration.mjs --cutover-check /path/to/hardcover-migration
node deploy/bookshelf-hardcover-migration.mjs --reconcile-local /path/to/hardcover-migration
```

The migration is layered:

- inventory source Readarr/Bookshelf SQLite databases;
- strictly match native Hardcover records by ISBN/ASIN/title/author;
- preserve root folders, quality profiles, metadata profiles, tags, monitored state, and search policy;
- resume from checkpoints and skip previously applied records;
- retry transient target errors and de-duplicate bad target metadata cache rows;
- pre-create missing authors where Hardcover can resolve them;
- optionally query a softcover Bookshelf endpoint to recover title/author/edition metadata, then remap that profile back through Hardcover;
- query OpenLibrary for alternate title/author/ISBN profiles, then remap those candidates back through Hardcover;
- query Google Books and the Library of Congress for additional migration recovery profiles, then remap only strict matches through Hardcover;
- optionally call a configured Apify Actor to search Goodreads-compatible catalogs when the open APIs do not return useful metadata;
- optionally create deterministic local Bookshelf records for the books Hardcover still cannot import.

These catalogs support **normal BookshelfNG search and metadata lookups**, as
well as migration recovery. SeerrNG merges BookshelfNG results with its
Open Library results and carries each Bookshelf result's source identity
through details and book requests. The default deployment uses one BookshelfNG
instance and one catalog selection for both formats. The optional split
deployment can configure catalogs separately per process; it enables Library
of Congress on the audiobook process by default to coordinate request pacing.
Google Books and Europeana are added when their API keys are configured. Apify
remains operator-enabled. A provider result does not need a numeric Goodreads ID. See
the [metadata source support matrix](../docs/using-seerr/bookshelf-metadata-sources.md)
for setup, coverage, limits, and identity details.

Migration record states:

- `native`: Bookshelf rows backed by Hardcover book, author, and edition IDs.
- `shadow local`: Hardcover-shaped rows using stable `local:*` IDs when Hardcover has no acceptable entry yet.
- `reconciled`: former shadow rows promoted in place after Hardcover later resolves them.

The final fallback is explicit:

```bash
APPLY_HARDCOVER_REBUILD=true \
HARDCOVER_LOCAL_DB_IMPORT=true \
deploy/install-bookshelf-backend.sh --migrate-to-hardcover
```

or:

```bash
node deploy/bookshelf-hardcover-migration.mjs --apply --local-db-import \
  /path/to/hardcover-migration
```

Local fallback records use stable IDs such as `local:ebook:1076`. They are
visible through the Bookshelf API and count toward validation, but they are not
native Hardcover metadata records. Run `--reconcile-local` later to promote
shadow records in place when Hardcover can resolve them, without creating a
duplicate book.

Reconciliation writes `local-reconciliation-report.json` and updates
`applied-books.json` so promoted rows are marked `reconciledFromLocal: true`.

See:

- [Bookshelf backend guide](../docs/using-seerr/bookshelf-backend.md)
- [Bookshelf Hardcover migration runbook](../docs/using-seerr/bookshelf-hardcover-migration.md)

### Migration Lab

Use the lab runner to rehearse a migration without touching production config:

```bash
SOURCE_EBOOK_CONFIG_DIR=/path/to/source/ebook \
SOURCE_AUDIOBOOK_CONFIG_DIR=/path/to/source/audiobook \
deploy/bookshelf-migration-lab.sh apply
```

To rehearse the full 100% completion path:

```bash
HARDCOVER_LOCAL_DB_IMPORT=true \
SOURCE_EBOOK_CONFIG_DIR=/path/to/source/ebook \
SOURCE_AUDIOBOOK_CONFIG_DIR=/path/to/source/audiobook \
deploy/bookshelf-migration-lab.sh apply
```

The validated lab run imported `2115 / 2115` books with `0` failures using the
full layered chain.

[All guides](README.md) · [Back to SeerrNG](../README.md)
