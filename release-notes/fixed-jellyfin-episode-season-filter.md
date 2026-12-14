---
category: fixed
audience: users
area: jellyfin
action: upgrade
breaking: false
---
Jellyfin episode scans now ignore episodes whose reported season ID conflicts with the season being scanned. Results without a season ID remain supported. This independently adapts [upstream Seerr PR #3697](https://github.com/seerr-team/seerr/pull/3697), contributed upstream by [@jkhsjdhjs](https://github.com/jkhsjdhjs).
