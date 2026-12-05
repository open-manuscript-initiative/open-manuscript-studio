# DTP-02 — Publication tool groups (first slice)

The existing left publication settings rail now groups working actions into
four independent disclosures: text/styles, print pages, layout/view and delivery.
Existing translated labels and Lucide icons are reused. Groups start expanded,
can be collapsed independently using the mouse or keyboard, and retain the
existing panel actions. The active settings panel remains mounted when its
group is collapsed. Print-only commands remain unavailable in HTML mode.
The compact horizontal ribbon uses the same component, while the native
mobile reader and presentation paths are unchanged.

The browser test in e2e/publication-side-rail.spec.ts exercises keyboard
disclosure, hidden controls and retention of the selected panel and canvas.

This is the foundation for the dedicated DTP tool rail. It does not claim
to implement new drawing, selection or transformation modes. The settings
rail will be separated from canvas tools in the docking phase; configurable
order, drag-and-drop and persistent workspace presets follow in DTP-14.
No new dependencies, document-model changes, or Adobe assets are introduced.
