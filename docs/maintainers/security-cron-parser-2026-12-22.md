# cron-parser cron field expansion denial of service

Assessment date: 2026-12-22. Source was SeerrNG `main` at
`f8d5a741f426262d4055dd8205f6c9c80dfe64e6` before remediation.

## Finding

- [GHSA-r9w7-75q6-r884](https://github.com/advisories/GHSA-r9w7-75q6-r884),
  CVE-2026-137058, affects `cron-parser` through 5.10.0.
- Repeated wildcard-list tokens can expand without a bound and exhaust the
  Node.js heap during synchronous parsing.
- The advisory assigns CVSS 3.1 5.3 Medium. The upstream fixed release is
  `cron-parser` 5.10.1.

## SeerrNG exposure and fix

The production dependency path was `node-schedule@2.1.2 -> cron-parser@4.9.0`.
`node-schedule` 2.1.2 still uses the cron-parser v4 `parseExpression` export
and `cron-parser/lib/date` subpath. A plain version override to v5 would break
job scheduling.

SeerrNG pins this dependency path to cron-parser 5.10.1 and carries a narrow
`node-schedule@2.1.2` package patch that replaces those removed API entry
points with `CronExpressionParser.parse` and the public `CronDate` export.
The change keeps the existing scheduling dependency and maps its existing
operations onto the fixed parser API.

## Verification

- `pnpm install --frozen-lockfile --ignore-scripts` applied the lockfile and
  package patch.
- `pnpm why cron-parser -r` shows the production path at 5.10.1.
- `pnpm audit --audit-level=low`: no known vulnerabilities.
- A 2,011-character repeated-wildcard expression was rejected synchronously by
  `node-schedule` in 1 ms and did not create a job.
- `server/job/schedule.test.ts` and `server/routes/settingsIndex.test.ts`:
  126 passed across 2 files, including the focused oversized-field regression assertion.

Exact-head hosted qualification and release image scanning remain required.
