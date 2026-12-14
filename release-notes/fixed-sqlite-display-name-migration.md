---
category: fixed
audience: operators
area: migrations
action: upgrade
breaking: false
---
SQLite upgrades now preserve the nullable username state when copying user rows. This independently adapts the SQLite migration compatibility work in [upstream Seerr PR #3695](https://github.com/seerr-team/seerr/pull/3695), contributed upstream by [@pattems](https://github.com/pattems).
