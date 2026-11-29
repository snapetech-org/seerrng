# #704 — Native book paging and rate-limit recovery

## Result

**Confidence: high for the tested native Books content and request contract.**
Both 390 × 900 and 1440 × 900 browser cases passed. The same fixtures against
baseline `c7875dd8d6e7125e389729476bd15b5a1ad2da6a` reproduced the automatic
filtered-page scan and generic provider error. The candidate was
`22518e0be964572a61528456dd3323d3bd24da11`, with the pending #720 Books routing
change present; this case uses `libraryView=missing` and therefore exercises
discovery in both trees.

The route was `/discover/audiobooks?libraryView=missing`, using the `persiusNG`
theme. Page 1 contained an owned audiobook filtered out of the missing view;
page 2 returned 429 with `Retry-After: 3`.

- Candidate requests remained `[1]` while the short page was scrolled to the
  bottom and several former polling intervals elapsed.
- Clicking **Continue Search** requested page 2 once. **Book Browsing Paused**
  appeared and **Try Again** remained disabled until the cooldown ended.
- Clicking retry after recovery produced `[1, 2, 1, 2]`, removed the alert and
  restored **Continue Search**. The sparse page was not declared exhausted.
- Baseline issued multiple discovery requests without a pagination click and
  displayed the generic Open Library failure.
- Screenshot review confirmed readable controls and errors, preserved theme
  spacing and typography, and no page-level horizontal overflow at either
  viewport.

The focused hook/rate-limit suite passed **23/23** tests, including recovery
for other discovery consumers that intentionally hide later-page errors.
Browser results were **2/2 candidate** and **2/2 baseline reproduction** cases.
These ran with the six #720 library cases in one eight-case matrix per tree.

## Rendering method and limits

The focused Vite entry mounted the actual `DiscoverBooks`, `ListView`, cards,
pagination, hooks, SWR, Intl, theme, settings and interaction providers. It used
the native semantic main/content wrappers, actual theme CSS, shared CSS and
Next-compiled global CSS. Native book children were not replaced with fixture
components. API responses were intercepted; no external providers were called.

Next router/link/image/head/dynamic boundaries were bridged for this focused
render. The image bridge retained fill positioning. The outer app sidebar,
header, dock and warning banners were omitted. Inactive dialogs/popovers were
not exercised. Full Next route compilation exhausted the local memory budget;
full-app SSR, authentication, deployment, live providers and physical-device
safe areas remain outside this acceptance. The committed spec authenticates
the seeded test admin before route mocks under the normal Playwright runner;
only the focused runner sets `NATIVE_COMPONENT_HARNESS=true` to omit that step.

Global, cross-media, shared-theme and `persiusNG` theme source files had no diff
between baseline and candidate. Compiled global CSS SHA-256 was
`6bf9e4d81edb925d7981cb10f5ed09f1d1e9150d0c8977d330012b804397672a`.

## Evidence and reproduction

Spec: `playwright/book-browsing-budget.spec.ts`. The ordinary application
runner can select it with `pnpm test:playwright book-browsing-budget.spec.ts`
after the normal test build. No CI job was run for this work.

The local focused run used this command from the shared scratch directory:

```sh
NATIVE_ROOT="$PWD/seerrng" \
NATIVE_TEST_DIR="$PWD/seerrng/playwright" \
NATIVE_TEST_RESULTS="$PWD/native-books-candidate-results" \
NODE_OPTIONS=--max-old-space-size=768 \
node run-native-component-tests.mjs \
  book-browsing-budget.spec.ts book-owned-library.spec.ts
```

Baseline used `BOOK_BROWSING_BASELINE=true`, `NATIVE_ROOT="$PWD/seerrng-742"`
and `NATIVE_TEST_RESULTS="$PWD/native-books-baseline-results"`. The source
fixtures and rendering boundaries were identical. Logs are
`/workspace/scratch/67ee38e362cf/native-books-{candidate,baseline}.log` and
`/workspace/scratch/67ee38e362cf/issue704-tests.log`.

All screenshot paths below are beneath
`/workspace/scratch/67ee38e362cf/`; each was visually inspected.

| Viewport   | Baseline                                                                                                           | Candidate paused / recovered                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 390 × 900  | `native-books-baseline-results/book-browsing-budget-book--0d4d1-r-from-rate-limits-at-390px/books-before-390.png`  | `native-books-candidate-results/book-browsing-budget-book--0d4d1-r-from-rate-limits-at-390px/books-paused-390.png`, `books-recovered-390.png` in the same directory   |
| 1440 × 900 | `native-books-baseline-results/book-browsing-budget-book--dea97--from-rate-limits-at-1440px/books-before-1440.png` | `native-books-candidate-results/book-browsing-budget-book--dea97--from-rate-limits-at-1440px/books-paused-1440.png`, `books-recovered-1440.png` in the same directory |
