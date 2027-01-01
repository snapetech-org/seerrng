## Runner policy — owner directive, 2026-12-30

Use private ephemeral JIT runners for every GitHub Actions build, test, scan,
package, validation, and delivery job. Preserve native OS and architecture.
Never dispatch to GitHub-hosted runners or fall back to them. If private
capacity is unavailable, diagnose and restore it, preserve queued work, and
continue independent private lanes. Keep the $60 Actions limit unchanged.

Keep public PR jobs secret-free with minimal permissions and approved
disposable isolation. Never route untrusted code to trusted workers. Before
cleanup, retry, or dispatch, inspect branches, PRs, workflow revisions, and
side effects. Preserve active jobs and other agents' work. Never restart the
broker while it owns guests. Fail fast on a known-bad run, preserve evidence,
and validate one fresh run from the corrected immutable revision.

Apply this policy through the shared broker and policy inventory in
snapetech-org/packer. A configured label is not proof of live capacity.

# Agent Instructions

## UI changes

For any change affecting rendered UI, components, styles, themes, layout, states, or responsiveness:

1. Before editing, read the [UI Style Standard](docs/maintainers/ui-style-standard.md), [UI Fix-It](docs/maintainers/ui-fix-it.md), and task-specific visual evidence. Treat them as authoritative.
2. Trace the semantic CSS/component owner. Search its consumers; inspect cascade, breakpoints, and states. Assume shared owners affect the whole site.
3. Reuse existing owners. Add no Tailwind, page-only or duplicate CSS, or local overrides for shared properties. Preserve approved dimensions, spacing, typography, colors, and responsive behavior; make the smallest scoped change.
4. Render baseline and candidate at matching viewports and states; compare against approved references. Inspect changed pages and representative shared consumers for button geometry, alignment, spacing, typography, surfaces, overflow, and interactions. Fix regressions; record routes, states, viewports, evidence, and exclusions.
5. If rendering or comparison is blocked, mark acceptance unverified and UI work incomplete.

## Upstream source attribution

When SeerrNG gathers or adapts an idea, report, discussion, patch, rejected
request, issue, or pull request from upstream Seerr, update
`UPSTREAM_ATTRIBUTION.md` and the user-facing changelog in the same change.
Record the originating upstream URL, the upstream author’s GitHub handle, the
kind of source, and the behavior brought into SeerrNG. Say that the person
contributed or suggested it to the upstream project and that SeerrNG
independently adapted, integrated, or verified it. Never imply that the person
contributed directly to, endorsed, or participated in this fork.

Credit closed, unmerged, superseded, and rejected upstream records when their
code or ideas materially informed the fork. Before a release, audit every new
upstream reference in commits, release-note fragments, and changelog entries
for an author link and originating issue, PR, or commit link. Missing source
credit is a release-note defect and must be fixed before publication.

Also record upstream ideas that are planned, referenced, incomplete, rejected,
withdrawn, superseded, not applicable, or not yet reviewed. Put them in a
clearly labelled non-shipped section with an explicit disposition; never imply
that attribution means the behavior is implemented.
