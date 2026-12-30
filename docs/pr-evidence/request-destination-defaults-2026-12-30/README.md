# Per-user request destination defaults: visual evidence

This evidence compares the account settings before and after adding per-user destination defaults. The baseline is `88fea0dad` (main before this feature); the candidate UI is from `bc06aa9e3`, later integrated with main at `10e8e29ea`.

## Routes, state, and viewports

| App | Route and state | Viewport | Baseline | Candidate |
| --- | --- | --- | --- | --- |
| Lumen | `/me/account`, signed-in Viewer with request options; optional sections expanded | Desktop 1440 × 900 CSS px; iPhone 13 390 × 844 CSS px. Full-page captures. | `lumen-baseline-main/baseline-desktop.png`, `lumen-baseline-main/baseline-iphone.png` | `lumen-candidate-refreshed/candidate-desktop.png`, `lumen-candidate-refreshed/candidate-iphone.png` |
| Native app | `/profile/settings/main`, signed-in administrator; destination list supplied by the Cypress fixture | Desktop 1280 × 720 px; mobile 390 × 720 px | `native-cypress-baseline/request-destination-baseline-visual.cy.ts/` | `native-cypress-candidate/request-destination-defaults.cy.ts/` |

The candidate fixtures include standard and 4K movie and TV groups, music, ebooks, audiobooks, comics, magazines, sports, and adult media. They include multiple Radarr destinations plus multiple music, book, and comic backends. The screenshots show the initial automatic choice; the tests also open the selectors, choose alternatives, and verify saved values.

## Review

- The new panel follows the existing settings card and form control patterns. Desktop rows align their labels and selectors; on mobile the selectors fill the available row width without horizontal clipping.
- The panel follows Default Request Folders. Existing controls keep their placement and geometry around it; the mobile navigation remains below the content and does not cover the destination save action.
- The request dialog keeps its existing Destination Server selector. A focused component test confirms that a saved per-user TV destination selects the matching Sonarr instance when advanced request options open.
- The native desktop captures show a horizontal scrollbar on both baseline and candidate. It predates this change and does not grow around the new panel.

## Evidence limits

The Lumen account fixture stubs the destination list and does not connect to live media services. Its unrelated optional settings sections can show fixture/network error messages; those states are present on both baseline and candidate and are excluded from this comparison. This evidence covers layout and the default selector state. Selection, persistence, supported categories, and fallback behavior are verified by the focused browser, component, and server tests.
