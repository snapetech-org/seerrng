# GitHub Actions runner routing

Status: December 4, 2026 owner directive supersedes November 13. All compatible JIT, free hosted and paid hosted capacity is eligible; select based on live availability, trust, architecture, queue time and budget. Standard hosted runners are free for public repositories. See [current capacity policy](../ci-runner-capacity.md).

Use these labels to preserve native platforms in release builds:

| Target | GitHub-hosted label |
| --- | --- |
| Linux x64 | `ubuntu-24.04` |
| Linux arm64 | `ubuntu-24.04-arm` |
| macOS arm64 | `macos-26` |
| macOS x64 | `macos-26-intel` |
| Windows x64 | `windows-2025` |
| Windows arm64 | `windows-11-vs2026-arm` |

Private ephemeral JIT is an ordinary eligible capacity pool, not an explicit-overflow-only exception. Paid hosted capacity remains eligible within budget. Automatic availability-aware selection and failover are required; current implementation limitations are tracked in the capacity policy. `xcode-27` remains a native hosted route. Public-fork validation runs on isolated disposable
GitHub-hosted runners with read-only repository permissions and no secrets.

The main CI workflow remains manually dispatchable from `main`; choose
`action=ci` and `runner_pool=public` for validation. Image publication remains
a separate explicit `action=publish-image` dispatch from `main`.

For a release-note or Helm tooling repair, `action=contracts` runs just those
two checks from the current `main` revision without repeating application
builds or publishing images:

```sh
gh workflow run ci.yml --repo snapetech-org/seerrng --ref main \
  -f action=contracts -f runner_pool=public
```

For the focused BookOrbit production-build, request, and reader regressions, run
`action=book-recovery` with `runner_pool=public` from trusted `main`. This lane
uses no repository secrets and retains its browser report and screenshots.

The 2026-10-30 directive disabled CodeQL across `snapetech-org`. The owner
subsequently authorized free CodeQL scanning for SeerrNG. GitHub manages it
through default setup on standard GitHub-hosted runners.

Live deployment still requires a separate configured deployment path.
`scripts/verify-live-deployment.sh` remains available for checking a live
deployment after it is performed.
