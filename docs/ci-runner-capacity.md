# CI capacity policy

Trusted main Linux workloads can use the shared JIT broker, standard GitHub hosted runners, or an administrator-configured paid Linux runner. Untrusted PRs remain on isolated hosted runners. Native platform runners retain existing platform-specific labels.

Set repository/organization variables only after verifying corresponding capacity:

- NG_JIT_READY=true: broker accepts this repository's per-run label in ng-shared-main-jit. Disable when offline. NG_HOSTED_FIRST=true bypasses JIT.
- NG_PAID_LINUX_READY=true, NG_PREFER_PAID_LINUX=true, NG_PAID_LINUX_LABEL=`<approved runner label>`: opt into paid Linux capacity for trusted work when JIT is not selected. Otherwise use ubuntu-24.04.
- A rerun bypasses JIT to recover from unavailable broker capacity. GitHub does not automatically reroute queued jobs; cancel/retry after changing readiness variables.

The JIT worker must be disposable and support Docker, job containers and service containers. This does not query live runner inventory; the broker/operator owns readiness. Keep paid macOS/native capacity available where required.

Validation uses stable concurrency groups and cancels obsolete work. Native security checks run when relevant platform or shared CI/dependency files change; unknown diffs and manual dispatch run both. Lumen push validation is path scoped. Release publication is not cancelled by ordinary CI.
