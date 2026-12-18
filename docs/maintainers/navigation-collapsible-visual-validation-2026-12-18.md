# Lumen navigation disclosure validation — 2026-12-18

The shared Lumen shell at `/` now places Music and Collector Picks with the
Discover links. Discover, Games, Administration and You use native `<details>`
disclosures and start collapsed. Link availability and permission checks stay
attached to their existing conditions.

## Visual comparison

- Baseline: the owner-provided screenshot at 594 × 2048, with Discover, Music,
  Games and Administration content expanded.
- Candidate at 594 × 2048: `lumen/test-results/navigation-categories-navi-01d6b-ry-594px-navigation-drawer--desktop/navigation-groups-collapsed.png`
  and `navigation-groups-expanded.png`.
- Additional candidate viewports, each captured collapsed and expanded:
  1440 × 1000 at
  `lumen/test-results/navigation-categories-navi-998d9--discovery-desktop-sidebar--desktop/`
  and 390 × 844 at
  `lumen/test-results/navigation-categories-navi-fa57f-ry-phone-navigation-drawer--desktop/`.
- Inspection: all four groups start closed; Music is inside Discover; Games
  and Administration expand by keyboard and pointer; links retain their paths;
  the page has no horizontal overflow at these widths.

The comparisons used isolated mocked API responses and local Chromium. They
verify layout and interaction, not live service availability.
