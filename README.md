# SeerrNG

Discover and request movies, TV, music, books and games from one self-hosted library portal. SeerrNG is an independent fork in the Seerr, Jellyseerr and Overseerr family.

> Set up administrator access on a trusted network. Review user permissions before inviting people or enabling automatic requests.

[Install](#install-or-migrate) · [First request](#first-request) · [Documentation](docs/README.md) · [Releases](https://github.com/snapetech-org/seerrng/releases) · [Support](guides/development-and-support.md#support) · [All guides](guides/README.md)

![SeerrNG Discover showing available titles and cover art](public/readme-discover-covers.jpg)

## Why SeerrNG?

A household member can check whether a title is available, request the missing edition and follow its progress. An administrator decides which services handle requests and who can approve them. The fork extends the Seerr request workflow across media types while keeping Plex, Jellyfin and Emby libraries in view.

| Set up | What to connect | Guide |
| --- | --- | --- |
| Movies and TV | A media server, Radarr for films and Sonarr for series | [Setup assistant](docs/using-seerr/setup-assistant.md) |
| Music | A music service and its library paths | [Companion services](guides/installation-and-services.md#companion-services) |
| Ebooks and audiobooks | A book backend, metadata provider and format-specific paths | [Book settings](guides/books-and-metadata.md#bookshelf-and-hardcover) · [Series](docs/book-series.md) |
| Games, comics and other media | The provider for that library and a compatible release | [Feature comparison](docs/feature-comparison.md) · [Current status](guides/discovery-and-requests.md#project-status) |
| People and access | Household accounts, permissions and optional sign-in provider | [Users](docs/using-seerr/settings/users/index.md) · [OIDC](docs/using-seerr/settings/users/oidc.md) |

<a href="docs/readme/requests.webp"><img src="docs/readme/requests.webp" width="100%" alt="Lumen request queue with approval controls and availability for books, TV, movies, music and games" /></a>

[PersiusNG requests](docs/interface-themes/evidence/persiusng-native-requests-1726.jpg) · [Select seasons on a phone](docs/interface-themes/evidence/persiusng-native-season-dialog-390.jpg) · [Personalize the interface](guides/discovery-and-requests.md#make-the-interface-your-own)

## Install or migrate

| Environment | Instructions |
| --- | --- |
| Containers | [Docker and Compose](guides/installation-and-services.md#install) · [Kubernetes](docs/getting-started/kubernetes.mdx) |
| Server or NAS | [Windows](docs/getting-started/windows.mdx) · [Linux packages](guides/installation-and-services.md#linux-packages) · [Unraid](guides/installation-and-services.md#unraid) |
| Phone or tablet | [Android](docs/getting-started/android-app.md) · [iOS](docs/getting-started/ios-app.md) · [Release readiness](docs/mobile-release-readiness.md) |
| Existing server | [Migration](docs/migration-guide.mdx) · [Configuration](docs/EXTERNAL_RUNTIME_CONFIG.md) |
| Local development | [Build from source](docs/getting-started/buildfromsource.mdx) · [Test integrations](guides/development-and-support.md#testing-real-integrations) |

Check the [release assets](https://github.com/snapetech-org/seerrng/releases) for your target. A build recipe or mobile roadmap can precede publication. Back up the database and configuration together before switching versions. Keep `settings.json` private because it can contain API keys.

## First request

1. Connect a media server and choose the libraries to scan. Confirm that a title you own shows up as available.
2. Connect one request service. Choose its root folder and quality profile, and test the connection.
3. Sign in as a regular user. Request a missing title and check the approval queue before turning on automatic approvals.
4. Follow the request through the downstream service and rescan. If a completed request still appears missing, compare the edition and media paths in [cross-media troubleshooting](docs/using-seerr/cross-media-troubleshooting.md).

## Help and project status

Use the [manual](docs/README.md) for feature guides and [configuration reference](guides/configuration-and-performance.md#environment-variables) for environment variables. See [security](guides/installation-and-services.md#security) for private reports. Include the release, provider and failing step in [support requests](guides/development-and-support.md#support) and remove credentials.

[Why this fork exists](docs/fork-rationale.md) · [Upstream credits](UPSTREAM_ATTRIBUTION.md) · [Local MCP integration](docs/integrations/snapetech-mcp.md)

The Lumen interface and [app icons](branding/) are by [@ncbudd](https://github.com/ncbudd). [Support development on Ko-fi](https://ko-fi.com/snapetech).

<a id="contents"></a>

## Guides

<a id="books"></a><a id="discover"></a><a id="make-the-interface-your-own"></a><a id="music"></a><a id="project-status"></a><a id="screenshots"></a><a id="seerr-vs-seerrng"></a><a id="what-seerrng-does"></a>

**[Discovery and requests](guides/discovery-and-requests.md)**

<a id="android-apk"></a><a id="companion-services"></a><a id="docker"></a><a id="docker-compose"></a><a id="install"></a><a id="kubernetes"></a><a id="linux-packages"></a><a id="required-setup"></a><a id="security"></a><a id="unraid"></a>

**[Installation and services](guides/installation-and-services.md)**

<a id="bookshelf-and-hardcover"></a><a id="bookshelf-installer"></a><a id="bookshelfng-and-rreading-glasses"></a><a id="compatibility-mode-outage-behavior"></a><a id="hardcover-api-token-requirement"></a><a id="hardcover-migration"></a><a id="migration-lab"></a>

**[Books and metadata](guides/books-and-metadata.md)**

<a id="caching-and-performance"></a><a id="cypress-runtime-config"></a><a id="environment-variables"></a><a id="first-run-browser-transport"></a>

**[Configuration and performance](guides/configuration-and-performance.md)**

<a id="attribution"></a><a id="contributing"></a><a id="development"></a><a id="documentation"></a><a id="legal-use"></a><a id="local-security-scanning"></a><a id="support"></a><a id="testing-real-integrations"></a>

**[Development and support](guides/development-and-support.md)**

[Documentation index](docs/README.md) · [Changelog](CHANGELOG.md) · [Report a security issue](SECURITY.md) · [Contribute](CONTRIBUTING.md) · [Attribution](NOTICE.md) · [License](LICENSE) · [Issues](https://github.com/snapetech-org/seerrng/issues)
