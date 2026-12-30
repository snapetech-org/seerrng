# Per-user request destination defaults: visual evidence

This evidence compares the account settings before and after adding per-user destination defaults. The baseline is `88fea0dad` (main before this feature); the candidate UI is from `bc06aa9e3`, later integrated with main at `10e8e29ea`.

## Routes, state, and viewports

| App | Route and state | Viewport | Baseline | Candidate |
| --- | --- | --- | --- | --- |
| Lumen | `/me/account`, signed-in Viewer with request options; optional sections expanded | Desktop 1440 × 900 CSS px; iPhone 13 390 × 844 CSS px. Full-page captures. | `lumen-baseline-main/baseline-desktop.png`, `lumen-baseline-main/baseline-iphone.png` | `lumen-candidate-refreshed/candidate-desktop.png`, `lumen-candidate-refreshed/candidate-iphone.png` |
| Native app | `/profile/settings/main`, signed-in administrator; destination list supplied by the Cypress fixture | Desktop 1280 × 720 px; mobile 390 × 720 px | `native-cypress-baseline/request-destination-baseline-visual.cy.ts/` | `native-cypress-candidate/request-destination-defaults.cy.ts/` |

The candidate fixtures include standard and 4K movie and TV groups, music, ebooks, audiobooks, comics, magazines, sports, and adult media. They include multiple Radarr destinations plus multiple music, book, and comic backends. The screenshots show the initial automatic choice; the tests also open the selectors, choose alternatives, and verify saved values.

## Malformed-response recovery

The first exact-head PR #894 CI run exposed an error-boundary regression when older account settings fixtures returned an object instead of an array for `/api/v1/service/request-destinations`. The Lumen component now validates the response, reports the load problem inside its own section, and leaves the rest of Account Settings usable. The before/after viewport captures below use `/me/account`, the same local administrator fixture, and a malformed destination response; before screenshots are from CI run `52692655129`, after screenshots are from the rebuilt candidate after the guard.

| Viewport | Before | After |
| --- | --- | --- |
| Desktop 1440 × 900 CSS px | `lumen-response-recovery/before-desktop.png` | `lumen-response-recovery/after-desktop.png` |
| iPhone 390 × 844 CSS px | `lumen-response-recovery/before-iphone.png` | `lumen-response-recovery/after-iphone.png` |
| Pixel 7 412 × 915 CSS px | `lumen-response-recovery/before-android.png` | `lumen-response-recovery/after-android.png` |
| iPad Pro 11 834 × 1194 CSS px | `lumen-response-recovery/before-tablet.png` | `lumen-response-recovery/after-tablet.png` |

The error boundary is gone in each after capture. The destination section shows its own retry message and the other settings remain available. The four malformed-response cases and the 32 settings cases that failed before the guard pass across all four projects (36 tests total).

## Review

- The new panel follows the existing settings card and form control patterns. Desktop rows align their labels and selectors; on mobile the selectors fill the available row width without horizontal clipping.
- The panel follows Default Request Folders. Existing controls keep their placement and geometry around it; the mobile navigation remains below the content and does not cover the destination save action.
- The request dialog keeps its existing Destination Server selector. A focused component test confirms that a saved per-user TV destination selects the matching Sonarr instance when advanced request options open.
- The native desktop captures show a horizontal scrollbar on both baseline and candidate. It predates this change and does not grow around the new panel.

## Evidence limits

The Lumen account fixture stubs the destination list and does not connect to live media services. Its unrelated optional settings sections can show fixture/network error messages; those states are present on both baseline and candidate and are excluded from this comparison. This evidence covers layout and the default selector state. Selection, persistence, supported categories, and fallback behavior are verified by the focused browser, component, and server tests.
