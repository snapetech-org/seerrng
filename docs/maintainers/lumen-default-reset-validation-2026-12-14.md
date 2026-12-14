# Lumen default and appearance reset

Upgrading selects included Lumen, discards earlier browser choices for the
native interface, and restores the built-in dark appearance. SQLite and
PostgreSQL update account preferences in place. Shared Lumen defaults and
experience profiles fall back to the same appearance. Native opt-in, new
theme selections, and administrator settings continue to work after adoption.

## Verification

- The disk-backed settings and SQLite migration tests exercised the one-time
  reset, preservation of unrelated preferences, and settings saved after
  adoption. The PostgreSQL expressions passed against an isolated PostgreSQL
  instance with previous custom appearance settings and nullable preferences.
- Twelve Lumen Playwright tests passed using desktop Chromium and iPhone
  emulation, including legacy browser preference import and later theme saves.
- Compared the production Lumen bundles from baseline `4048fcd43` and the
  candidate with identical API fixtures. Sign-in and the signed-in You page
  rendered pixel-identically at 390×900 and 1440×900. Reviewed all four pairs
  for dark surfaces, type, spacing, alignment, button bounds, and overflow.
- Server routing tests cover fresh setup, legacy browser choice, explicit
  native entry, and included and external frontends. The full-app Playwright
  suite covers the native escape, theme picker, sign-out, and manifest on the
  integrated build. Full-app browser validation runs in CI.
