# Lumen navigation disclosure validation — 2026-12-18

The shared Lumen shell places Music and Collector Picks with the Discover
links. At `/`, Discover, Games, Administration and You use native `<details>`
disclosures and start collapsed. Navigating directly to a destination opens its
containing section so the current route stays visible. Link availability and
permission checks stay attached to their existing conditions.

## Visual comparison

- Baseline: the owner-provided screenshot at 594 × 2048 (297 × 1024 CSS pixels
  at 2× device scale), with Discover, Music,
  Games and Administration content expanded.
- Candidate at 594 × 2048: `lumen/artifacts/navigation-validation/navigation-categories-navi-6dfd3-ery-594px-screenshot-at-2x--nav-2x/`
  (collapsed and expanded states).
- Additional candidate viewports, each captured collapsed and expanded:
  1440 × 1000 at
  `lumen/artifacts/navigation-validation/navigation-categories-navi-998d9--discovery-desktop-sidebar--desktop/`
  and 390 × 844 at
  `lumen/artifacts/navigation-validation/navigation-categories-navi-fa57f-ry-phone-navigation-drawer--desktop/`.
- Inspection: all four groups start closed; Music is inside Discover; Games
  and Administration expand by keyboard and pointer; links retain their paths;
  the page has no horizontal overflow at these widths.
- Route state: direct navigation to `/music` opens Discover; direct navigation
  to `/admin` opens Administration.

The comparisons used isolated mocked API responses and local Chromium. They
verify layout and interaction, not live service availability.
