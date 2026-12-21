# parse5 low-surrogate denial of service

Assessment date: 2026-12-21. Source was SeerrNG `main` at
`e79063ac1e86c9ae05a7ab0e0f5d8e87d02de6c7` before remediation.

## Finding

- [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84),
  CVE-2026-133245, affects `parse5 >=7.0.0 <8.1.1`.
- The parser can throw an uncaught `RangeError` on two consecutive low
  surrogates, which can terminate the Node process.
- The advisory lists CVSS 4.0 8.7 High. FIRST EPSS on 2026-12-21 was 0.00645
  (52.598th percentile). The CVE was not present in the CISA KEV feed on that
  date.
- The `parse5` v8.1.1 release includes the fix:
  [upstream release](https://github.com/inikulin/parse5/releases/tag/v8.1.1),
  [fix commit](https://github.com/inikulin/parse5/commit/9b57bf87db292b54337554d2fd21b2a54f0f1a36).

## SeerrNG exposure and fix

At the assessed revision, `pnpm why parse5 -r` found:

- Runtime email rendering: `email-templates -> juice -> cheerio -> parse5@7.3.0`.
- Runtime metadata parsing: `jsdom -> parse5@8.0.1`.
- Development and test paths through `@types/jsdom` and Vitest also resolved
  `parse5@8.0.1`; the older type-only email template tree resolved 6.0.1,
  outside the advisory range.

SeerrNG now pins affected parse5 consumers to 8.1.1. The Cheerio branches also
use the matching v8 htmlparser2 adapter 8.0.2 and parser stream 8.1.1. These
overrides keep the fix in the runtime email path and all jsdom-based tests.
The independent `gen-docs` lockfile also resolves its Docusaurus `hast-util-raw` and Cheerio paths to parse5 8.1.1, with the matching 8.0.2 adapter. These do not intentionally change SeerrNG application parsing behavior.

## Verification

- `pnpm install --frozen-lockfile --ignore-scripts` applied the checked-in lock.
- `pnpm why parse5 -r` showed 8.1.1 in every runtime, development, and test
  path; the adapter resolved to 8.0.2 and parser stream to 8.1.1.
- `pnpm audit --audit-level=low` and `pnpm --dir gen-docs audit --audit-level=low`: no known vulnerabilities.
- `pnpm --dir gen-docs test:security`: 11 passed after a clean forced reinstall confirmed the checked-in `deepmerge` security patch.
- `pnpm --dir gen-docs build`: first exposed a misplaced LazyLibrarian guide section after its attribution footer. The section was moved before the required final attribution section. The unrelated invalid MDX runner-label placeholder was wrapped in code, and the complete Docusaurus production build then passed.
- Email template/notification tests and the MusicBrainz, ComicVine, and
  TheAudioDB provider tests: 38 passed across 6 files.

The updated source and dependency lock still require exact-head hosted
validation and release artifact scanning before publication.
