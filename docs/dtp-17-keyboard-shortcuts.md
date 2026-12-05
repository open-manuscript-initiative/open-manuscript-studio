# DTP-17 — Configurable publication keyboard shortcuts (first slice)

The publication workspace settings now expose 17 non-destructive navigation,
panel and display commands with assignable physical letter keys. Defaults:
Ctrl+Alt+Shift+P (page thumbnails), T (typography), F (frames), W (workspace).
A duplicate assignment is rejected with the name of the existing command;
bindings can be removed and defaults restored. The versioned local preference
record is independent of the manuscript and workspace presets. Invalid or
duplicate stored values are ignored and unavailable storage is tolerated.

Keyboard dispatch uses the DTP-16 command registry and its availability
guards. Events must originate from a non-editing control inside the actual
publication workspace. Text fields, contenteditable elements, unrelated
dialogs, IME composition, repeats, AltGraph, already handled events and
out-of-scope portal events are excluded. Presentation, compact preview
and cover editing do not receive these bindings. Save, reset and OJS
transfer are deliberately excluded to preserve existing file shortcuts and
avoid unintended persistent operations. Menu items expose shortcut hints
and aria-keyshortcuts.

The restricted Ctrl+Alt+Shift prefix is an initial compatibility policy,
not arbitrary chord assignment. Physical KeyA–KeyZ positions follow the
standard keyboard code mapping; displayed letters may differ on localized
layouts. OS/browser interception remains possible and must be tested on
target platforms. Shortcut persistence is local, not account-synchronized.
Configurable modifier combinations, editable-text scope, platform-specific
profiles and broader command coverage remain follow-up work.

Unit and browser regression coverage checks conflicts, storage, opt-out,
scope, event exclusions, menu hints and resetting. New settings strings
are available in English, Hungarian and German with English fallback.
No new dependency or document schema change.
