---
category: fixed
audience: operators
area: installation
action: none
breaking: false
---

Fresh SQLite installs create the database tables before migrating settings. If setup stopped at migration 0007, restart with the existing configuration directory. Lumen also loads when the installation path contains a hidden directory such as `.seerrng`. Fixes [#814](https://github.com/snapetech-org/seerrng/issues/814) and [#812](https://github.com/snapetech-org/seerrng/issues/812).
