---
category: fixed
audience: users
area: interface
action: none
breaking: false
---

Issue and matching-request links in Lumen movie and series management sheets
now use the Lumen router. In a bundled `/lumen/` deployment, these links stay
within Lumen instead of escaping to the native SeerrNG root routes.
