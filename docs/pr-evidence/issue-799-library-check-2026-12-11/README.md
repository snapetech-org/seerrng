# Issue #799 library check visual evidence

- **Baseline:** SeerrNG `061f3a0ab217252e89f11caf3638e5e81782ef6d` (`v3.72.52`).
- **Candidate:** SeerrNG `9b216e1d033025e7a6453aed21adee443c963466`.
- **Route and state:** `/books?show=not`, 21 pages (1,001 results) in the mocked owned-library response. The baseline stops at 20 pages and reports “Library Check Incomplete”; the candidate finishes the scan and shows the filtered book result.
- **Comparison:** Same fixture, route, browser engine, and application layout at each viewport. The card geometry, toolbar, and navigation remain aligned; the intended visible change is resolution of the incomplete-check state.
- **Viewports:** desktop 1440×900; iPhone 13 390×664 CSS pixels; Pixel 7 412×840 CSS pixels; iPad Pro 11 834×1194 CSS pixels. The mobile/tablet PNGs use device scale factors above 1.
- **Interaction evidence:** The browser test also checks that results remain hidden at the 201-page safety cap, provider failures are reported, and search results do not trigger repeated page fetches. The 21-page case passed at all four viewports.
- **Exclusions:** This is fixture-based UI evidence, not a live ChaptarrNG integration run. No CSS or theme values changed. The exact API/runtime behavior is covered by focused server tests.

## Baseline

| Desktop | iPhone 13 | Pixel 7 | iPad Pro 11 |
|---|---|---|---|
| ![Baseline desktop](baseline/desktop.png) | ![Baseline iPhone 13](baseline/iphone.png) | ![Baseline Pixel 7](baseline/android.png) | ![Baseline iPad Pro 11](baseline/tablet.png) |

## Candidate

| Desktop | iPhone 13 | Pixel 7 | iPad Pro 11 |
|---|---|---|---|
| ![Candidate desktop](candidate/desktop.png) | ![Candidate iPhone 13](candidate/iphone.png) | ![Candidate Pixel 7](candidate/android.png) | ![Candidate iPad Pro 11](candidate/tablet.png) |
