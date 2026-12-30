[SeerrNG](../README.md) / [Guides](README.md) / Development and support

# Development and support

- [Documentation](#documentation)
- [Development](#development)
- [Testing Real Integrations](#testing-real-integrations)
- [Legal Use](#legal-use)
- [Support](#support)
- [Contributing](#contributing)
- [Attribution](#attribution)
- [Local security scanning](#local-security-scanning)

## Documentation

SeerrNG documentation is maintained in the [docs folder](https://github.com/snapetech-org/seerrng/tree/main/docs). The links below open the corresponding guides directly:

- [Install SeerrNG](../docs/getting-started/index.mdx)
- [Install on Unraid](../docs/getting-started/third-parties/unraid.mdx)
- [Move between Seerr and SeerrNG](../docs/using-seerr/migrating-between-seerr-and-seerrng.md) — preview and carry compatible settings, users, and database records in either direction.
- [Find books, authors, and series](../docs/using-seerr/books-and-series.md)
- [Configure OIDC sign-in, account linking, and provider recovery](../docs/using-seerr/settings/users/oidc.md)
- [Cross-project OIDC implementation contract](../docs/maintainers/oidc-cross-project-template.md) · [provider catalog and official setup links](../docs/maintainers/oidc-provider-catalog.md)
- [Create custom Discover sliders](../docs/using-seerr/custom-discover-sliders.md)
- [Filter movie and series Discover results](../docs/using-seerr/movie-series-discovery-filters.md)
- [Browse and sort movie and TV credits on person pages](../docs/using-seerr/people-and-credits.md)
- [Configure Sonarr v5 and season orders](../docs/using-seerr/settings/services.md)
- [Restrict administrator sign-in by client network](../docs/using-seerr/settings/network.md#restrict-administrator-sign-in-by-client-network)
- [Track individual TV episode availability](../docs/using-seerr/individual-episode-availability.md)
- [Require previous-season watch progress](../docs/using-seerr/settings/general.md#require-the-previous-season-to-be-watched)
- [Choose movie and TV request destinations](../docs/using-seerr/settings/services.md#request-destination-label-optional)
- [Add your requester tag to available media](../docs/using-seerr/requester-tags.md)
- [Filter and sort local watchlists](../docs/using-seerr/plex/watchlist-auto-request.md#find-items-in-your-watchlist)
- [Follow another user's request](../docs/using-seerr/notifications/index.mdx#follow-a-movie-or-series-request)
- [Hide Subject Tags](../docs/using-seerr/media-details-and-playback.md#hide-subject-tags)
- [Why SeerrNG maintains companion forks](../docs/using-seerr/dependency-forks.md)
- [Why SeerrNG is a fork and what could retire it](../docs/fork-rationale.md)
- [Maintain the OpenAPI API contract](../docs/maintainers/openapi-api-contract.md) — keep request validation and API documentation aligned with SeerrNG routes and response filtering.
- [ChaptarrNG fork changes and capabilities](https://github.com/snapetech-org/chaptarrng/blob/main/docs/FORK_FEATURES.md)
- [Discover and request comics](../docs/using-seerr/comics-backend.md)
- [Discover and request magazines](../docs/using-seerr/magazines-backend.md)
- [Track requests and status history](../docs/using-seerr/request-status.md)
- [Browse and request emulation games and PC games](../docs/using-seerr/software-acquisition.md)
- [Share to Request](../docs/using-seerr/share-to-request.md)
- [Continue, compare, and follow](../docs/using-seerr/cross-media-discovery.md)
- [What each cross-media feature needs](../docs/using-seerr/cross-media-requirements.md)
- [Following](../docs/using-seerr/following.md)
- [Browser extension](../docs/using-seerr/browser-extension.md)
- [Troubleshoot cross-media features](../docs/using-seerr/cross-media-troubleshooting.md)
- [Download verified files from Request Status](../docs/using-seerr/request-status.md)
- [Use media detail and playback controls](../docs/using-seerr/media-details-and-playback.md)
- [Configure media-server libraries, including Plex Music and Audiobooks](../docs/using-seerr/settings/mediaserver.mdx)
- [Enable built-in HTTPS](../docs/using-seerr/advanced/built-in-tls.mdx)
- [Configure notifications](../docs/using-seerr/notifications/index.mdx)
- [Slack notification settings](../docs/using-seerr/notifications/slack.md)
- [Telegram notification settings](../docs/using-seerr/notifications/telegram.md)
- [Configure automatic blocklist rules and global media visibility](../docs/using-seerr/settings/general.md)
- [Choose which media categories are available](../docs/using-seerr/settings/media-categories.md)
- [Configure Bookshelf](../docs/using-seerr/bookshelf-backend.md)
- [Move ebook or audiobook files between Bookshelf root folders](../docs/using-seerr/bookshelf-media-path-migration.md)
- [Bookshelf metadata sources](../docs/using-seerr/bookshelf-metadata-sources.md)
- [Configure override rules](../docs/using-seerr/override-rules.md)
- [Manage users and request preferences](../docs/using-seerr/users/editing-users.md)
- [Manage the family age gate and per-user maturity limits](../docs/using-seerr/age-gate.md)
- [REST API reference](../seerr-api.yml)

## Development

Requirements:

- Node.js matching the repo/tooling version.
- `pnpm`.
- SQLite for local development, or PostgreSQL if testing that backend.

Install dependencies:

```bash
pnpm install
```

Run the development server:

```bash
pnpm dev
```

Useful commands:

```bash
pnpm typecheck
pnpm typecheck:client
pnpm typecheck:server
pnpm lint
pnpm test
pnpm test:node
pnpm test:tooling
pnpm test:playwright
pnpm build
pnpm --dir gen-docs build
```

The test scripts use the project’s native runners: `pnpm test` runs Vitest,
`pnpm test:node` runs the native TypeScript server tests, and
`pnpm test:tooling` runs the JavaScript tooling checks. CI also runs the browser,
documentation, plugin, chart, and security checks directly.

Migration-specific checks:

```bash
node --test deploy/bookshelf-hardcover-migration.test.mjs
bash -n deploy/bookshelf-migration-lab.sh deploy/install-bookshelf-backend.sh
deploy/bookshelf-migration-lab.sh discover
```

API docs are served by a running local install at:

```text
http://localhost:5055/api-docs
```

## Testing Real Integrations

For music and book changes, test against real services when possible:

- Add a Lidarr server, set it as default, request an album, approve it, scan it, retry failure cases, and remove it.
- Add a Bookshelf/Readarr-compatible ebook server, request a book by search result and specific edition/ISBN, approve it, scan it, retry it, and remove it.
- Add an audiobook Bookshelf service entry pointing to the same instance as the ebook entry, then test audiobook-only and both-format requests.
- Run `deploy/bookshelf-migration-lab.sh apply` against a copied source Bookshelf/Readarr config before changing migration code.
- Validate migration cutover with `node deploy/bookshelf-hardcover-migration.mjs --cutover-check <migration-dir>`.
- Confirm request cards, request detail pages, notifications, and backend links point to the correct SeerrNG and service pages.

See [docs/using-seerr/music-and-books-alpha.md](../docs/using-seerr/music-and-books-alpha.md) for the current hands-on test checklist.

See [docs/using-seerr/playlist-requests.md](../docs/using-seerr/playlist-requests.md) for playlist provider setup and the user import workflow.

## Legal Use

SeerrNG is intended for lawful personal media management. The project does not provide media, does not bypass DRM, and does not condone piracy or copyright infringement. Users are responsible for complying with the laws, licenses, and service terms that apply in their region.

## Support

- Discord: https://discord.gg/5PyXBfvS6T
- Issues: https://github.com/snapetech-org/seerrng/issues
- Discussions: https://github.com/snapetech-org/seerrng/discussions

Use upstream Seerr documentation when you need background on inherited deployment or video-library behavior, but report SeerrNG-specific music, book, cache, packaging, and branding issues in this repository.

## Contributing

Contributions should target SeerrNG behavior and this repository's current branch layout. Before opening a pull request:

- Keep fork attribution intact.
- Avoid reintroducing upstream-only branding.
- Add or update tests for request, validation, service-routing, cache, and scanner behavior.
- Run the relevant typecheck/test commands.
- Disclose AI use and its scope in the pull request, and report the checks you
  actually ran. See [CONTRIBUTING.md](../CONTRIBUTING.md#ai-assistance).

## Attribution

SeerrNG builds on Seerr, Jellyseerr, and Overseerr. Inherited code, documentation, and design remain credited to their original contributors. Fork-specific changes are credited to snapetech and SeerrNG contributors unless otherwise noted. See [NOTICE.md](../NOTICE.md) for the full attribution policy.

## Local security scanning

Run `./scripts/security-scan-local.sh` for local Semgrep CE and the Trivy scanners that fit this repository. The installed pre-commit hook scans the staged source/config snapshot after linting; Trivy runs on demand or in CI. This public repository also runs Semgrep CE and Trivy in GitHub Actions on main changes, pull requests, and weekly. Semgrep reports are retained as run artifacts for triage. See [security-scanning.md](../docs/security-scanning.md). Use `./scripts/update-security-tools.sh` to refresh local scanner data and the Trivy database.

[All guides](README.md) · [Back to SeerrNG](../README.md)
