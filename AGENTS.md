## Runner policy — owner directive, 2026-12-04

This directive supersedes all earlier hosted-first, hosted-only, private-only,
and explicit-overflow-only instructions across Snapetech repositories.

Use all available compatible capacity: ephemeral JIT, free GitHub-hosted,
and paid GitHub-hosted runners. Select based on live readiness, workload trust,
native OS/architecture, queue delay, and remaining billing allowance. Prefer
cost-effective available capacity; paid runners remain eligible when needed
and within configured budget. Automatically recover queued jobs when their
selected pool is unavailable; preserve completed work and avoid duplicate
execution. Do not equate a configured label with live capacity.

Avoid redundant builds: cancel superseded validation, scope expensive jobs
to relevant changes, reuse immutable verified release artifacts, serialize
publication per tag, and retry only unfinished work. Preserve full test and
platform coverage. Apply these controls organization-wide through the shared
broker and policy inventory in snapetech-org/packer.

Keep untrusted PR code isolated on disposable hosted runners with read-only
permissions and no secrets; never widen trusted JIT access. Preserve active
builds and other agents' work; do not restart the broker while it owns guests.
Validate new workflow revisions and runner failover; rerunning an old run uses
its original workflow revision. Report unverified operational dependencies
rather than claiming completion. Current implementation gaps must be fixed,
not used as justification to reinstate superseded policy.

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
