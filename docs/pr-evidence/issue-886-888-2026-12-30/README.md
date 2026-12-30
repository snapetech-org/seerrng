# TV Specials and TVDB issue visual evidence

- **Baseline:** SeerrNG `0e02eb05b74ab3955b855e36c76d75cfd5a50169` (`origin/main` before this candidate).
- **Candidate:** `codex/fix-tv-specials-20261229`.
- **Route and state:** `/tv/84773`, Simple experience, Specials enabled. Seasons 1 and 2 are in Plex; Specials are missing. The Specials row is explicitly selected.
- **Comparison:** Same fixture, route, state, browser projects, and application layout. The aggregate status changes from the incorrect “Every season on Plex” to “Partly on Plex”. The confirmation changes from “Request all 2 seasons” to “Request Specials”; the browser test checks the submitted season list remains `[0]`.
- **Lumen viewports:** desktop 1280×900 CSS pixels; iPhone 390×844 CSS pixels.
- **Classic captures:** matched baseline/candidate Electron captures at 1280×720 and 390×720. Cypress was configured for 1280×900 and 390×844, but its screenshot surface capped the captured height at 720 pixels.
- **Shared consumers:** No CSS or layout rules changed. The shared confirmation sheet keeps its established geometry. The classic RequestButton change only enables the existing HD and 4K controls when Specials are missing; its component test checks both controls.
- **Exclusions:** Fixture-based UI evidence; no live Plex, Sonarr, or TVDB round trip was run. TVDB season IDs/names are covered by the focused API test.

## Baseline

| Desktop status | Desktop confirmation | iPhone status | iPhone confirmation |
|---|---|---|---|
| ![Baseline desktop status](baseline/desktop-status.png) | ![Baseline desktop dialog](baseline/desktop-dialog.png) | ![Baseline iPhone status](baseline/iphone-status.png) | ![Baseline iPhone dialog](baseline/iphone-dialog.png) |

## Candidate

| Desktop status | Desktop confirmation | iPhone status | iPhone confirmation |
|---|---|---|---|
| ![Candidate desktop status](candidate/desktop-status.png) | ![Candidate desktop dialog](candidate/desktop-dialog.png) | ![Candidate iPhone status](candidate/iphone-status.png) | ![Candidate iPhone dialog](candidate/iphone-dialog.png) |

## Classic UI (issue #887)

- **Route and state:** `/tv/66732` (`Stranger Things (2016)`), with seasons 1 and 2 available and Specials missing.
- **Baseline:** the existing Request control is disabled because normal seasons are already available.
- **Candidate:** the same control is enabled because the missing Specials can be requested.
- **Capture:** headless Electron at 1280×720 desktop and 390×720 phone. Both states use the same fixture and dimensions; no request is submitted.

| Baseline desktop | Candidate desktop | Baseline phone | Candidate phone |
|---|---|---|---|
| ![Classic baseline desktop](classic-baseline/desktop.png) | ![Classic candidate desktop](classic-candidate/desktop.png) | ![Classic baseline phone](classic-baseline/iphone.png) | ![Classic candidate phone](classic-candidate/iphone.png) |
