# DTP-05 — Physical layout aids (first slice)

The existing View panel now exposes optional baseline grid, document grid and
vertical ruler. Their settings are display-only browser-local preferences,
with backwards-compatible defaults for existing installations.

- Baseline grid starts at the page content area's top margin, with configurable
  4–72 pt spacing (default 12 pt). It is a visual reference, not a baseline
  snapping or line-layout algorithm.
- Document grid starts at the page origin, with configurable 1–50 mm spacing
  (default 5 mm).
- Vertical ruler displays millimetres on each visible print page, with ticks
  every 5 mm and labels every 10 mm. The existing ruler switch also hides it.
- All aids scale with page zoom, use the existing virtualized page guides,
  do not intercept pointer events, and are hidden in presentation, compact
  preview, HTML view and browser print output. No export template changes.
- Existing horizontal ruler, section tab stops, margins and alignment guides
  retain their previous behavior.

Unit and source-contract tests cover preference bounds and display isolation;
the existing side-rail browser regression exercises visibility, local
persistence, ruler toggling and browser print media.

Remaining DTP-05 work includes draggable persistent custom guides, guide
locking, actual snapping and intelligent object alignment. The baseline
grid does not change paragraph layout. The vertical ruler is page-local
and currently labelled in millimetres. No document model migration or
new dependency is required.
