---
category: fixed
audience: operators
area: release-pipeline
action: none
breaking: false
---

The Windows release ZIPs now retain their complete contents regardless of size. Chocolatey downloads and verifies the GitHub release ZIP separately, so the Community Repository upload limit is enforced against the generated `.nupkg` instead.
