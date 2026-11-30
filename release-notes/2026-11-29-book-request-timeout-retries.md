---
category: changed
audience: users, operators
area: books
action: none
breaking: false
---

Slow book metadata lookups now stay in the durable retry queue without cascading across providers. Background lookups allow two minutes for cold catalogs, configurable from 1 to 300 seconds; interactive requests keep their shorter timeout. Resolves #703.
