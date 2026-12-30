# Lumen image publication

`lumen-release.yml` packages a published stable SeerrNG tag as
`ghcr.io/snapetech-org/seerrng-lumen:<tag>`. It also updates `latest` when that
version is still GitHub's latest published stable release. Version publication
runs independently from alias refreshes so a newer pending alias cannot cancel
an older version build. Stable releases check for a successful main push of the exact candidate
in lumen.yml before creating a draft or building packages. After publication,
release.yml calls lumen-release.yml as a reusable workflow and waits for it
before announcing. The called workflow verifies the published stable tag, its
ancestry, version and successful validation again before either native job can
write packages. A separate `release: published` trigger would start a duplicate
build for releases handled by `release.yml`; use the manual entry point on main
for recovery:

```sh
gh workflow run lumen-release.yml --repo snapetech-org/seerrng --ref main -f tag=vX.Y.Z
```

The source tag must be on main, have the matching package version, be a public
stable GitHub release, and have successful exact-commit Lumen validation.
Validation starts on main and PR changes to Lumen, its tooling or package.json.
Main also validates CHANGELOG.md so a late backend fix can qualify after the version bump. Wait for the exact main run before tagging. The publisher waits up to twenty
bounded checks at fifteen-second intervals for that source qualification, then
fails closed. A release must never depend on an operator manually dispatching
validation for an otherwise untested tag. The amd64 jobs select ready shared
JIT, configured paid hosted capacity, or the free GitHub-hosted runner. The
arm64 job uses the native arm64 GitHub-hosted runner. Both architectures
install/audit dependencies and run the real production-nginx tests. Packaging
adds release labels; its root filesystem must
match the tested exported image exactly. The exact packaged image is scanned
before registry authentication/publication. The job receives no provider or
household credentials.

Native version tags are reused only for the same source revision and architecture;
they are never overwritten for another source. The version manifest is reused
only when both immutable child digests match. Publishing requires an anonymous
manifest read before `latest` can move. A newly created GHCR package may need its
package visibility set public before this gate succeeds; repair that package
setting, then retry the same tag instead of rebuilding another release version.

Do not switch the supplied Compose defaults to this image until the first public
version and both architectures have been verified. The initial bootstrap is
tracked in #598. New workflow source requires live validation on its selected
native runners; local actionlint is only a syntax/contract check.

The v3.72.22 app candidate and its exact CI SHA remain separately recorded; adding
this publisher does not move that candidate tag or change its app sources.
