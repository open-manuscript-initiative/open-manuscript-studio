# DTP-04 — Contextual publication formatting

The top toolbar exposes mutually exclusive character and paragraph modes.
It uses the active editable Tiptap surface registered by the shared formatting
store, scoped to this publication's document body. A stale target in the
authoring editor, a different document or a frame inspector must not receive
commands. Without an eligible target, the bar displays a selection hint.

The compact character mode exposes emphasis, underline, strike, small caps,
super/subscript, font family, size and tracking. Paragraph mode exposes
alignment, lists, indents and spacing. Both reuse the direct-formatting panel
field implementation, normalization and document commands. The expanded
controls expose the existing advanced formatting panels. These commands apply
to the selected content/cursor or paragraph, not to the publication-wide
style; the existing style library and export pipeline remain authoritative.

The bar is absent in compact preview, presentation and cover-editing modes.
The current slice does not introduce new object, table, page or frame
contextual toolbars; these require their own selection contracts in later
development. No external dependencies, schema migrations, Adobe assets or
new localized strings are introduced; existing translated labels are reused.

The Playwright regression checks actual bold formatting, paragraph alignment,
mode switches, canvas identity and compact preview isolation.
