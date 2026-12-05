# DTP-14 — Workspace presets and customization (first slice)

The publication workspace settings panel offers five task-oriented presets
(typesetting, typography, graphics, scholarly editing, press preparation)
and one separate Custom arrangement. Presets reorder existing groups and
prioritize relevant actions; no commands are removed. Users can drag order
handles in the settings lists or use accessible up/down buttons. Groups
and individual tools within their respective groups are reordered in the
actual toolbar using stable React identities. The active settings dock can
be placed immediately beside the left rail or on the right, with mirrored
mouse and keyboard resizing at the existing desktop breakpoint.

A versioned local preference record preserves the active preset and Custom
arrangement independently of the manuscript and prior width preference.
Switching presets does not overwrite Custom; edits to a preset become Custom.
Unknown and duplicate identifiers are removed, newly introduced tools are
appended, and invalid or inaccessible storage falls back to defaults.
The existing dock width remains a shared local preference. Compact web and
mobile presentation boundaries are unchanged.

Unit and browser regressions cover completeness, ordering, preference
persistence, dock geometry, resizing and canvas identity. New settings
labels are available in English, Hungarian and German with English fallback.
Direct dragging of toolbar icons outside the settings lists, cross-group
movement, independently floating panels, multiple named custom arrangements,
per-preset widths, account synchronization and multi-monitor support remain
future work. No document model, dependency or export changes.
