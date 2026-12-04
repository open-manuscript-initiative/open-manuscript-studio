# DTP-03 — Right-hand publication settings dock

The first DTP-03 slice splits the desktop layout into a fixed left tool rail,
central document canvas and collapsible right settings dock (at viewport
widths of 1151px and above). The existing panel subtree remains in the same
React position across responsive breakpoints; panel selection, thumbnails,
export review state and frame diagnostics keep their existing handlers.

The dock shares the DTP-01 persisted width. Dragging its left boundary left
expands it; ArrowLeft expands and ArrowRight contracts it. The width is
bounded by the existing normalizer and the available viewport. Existing
panel toggles and Escape close the dock. The compact overlay and mobile
presentation path remain unchanged.

Regression coverage checks left rail stability, canvas/dock geometry, keyboard
resizing, closing, compact fallback, and the independent document scroll.

This slice does not yet add a separate right-hand icon launcher, floating
windows, tabbed multi-panel groups or drag-to-dock. Those need the later
workspace/command infrastructure. The existing settings and canvas are reused;
no document format change, dependencies or Adobe graphical assets are added.
