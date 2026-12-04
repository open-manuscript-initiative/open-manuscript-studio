# DTP-11 — Special characters and typography (first slice)

The contextual publication toolbar now opens a Unicode character picker for
the active editable publication text surface. It includes punctuation,
typographic spaces and scientific symbols, with a custom hexadecimal code
point field. Insertion uses a ProseMirror text transaction instead of parsing
HTML, preserving the existing text selection and mark semantics. Invalid
code points, surrogate values, control and format characters, private-use
and unassigned values are rejected for custom entry.

The picker is not a font-specific glyph browser. It does not assert that a
selected font contains a glyph for every Unicode character. Existing font
coverage diagnostics remain authoritative. Existing kerning, ligature,
tracking, baseline and paragraph OpenType controls are retained.

The toolbar retains its existing document-body scope and compact-preview
boundary. No document schema or export algorithm changes, dependencies or
Adobe assets are introduced. Unit and browser tests exercise Unicode
validation, literal insertion and invalid input.

Labels are provided in English, Hungarian, German, French, Italian, Spanish,
Dutch, Polish, Czech, Estonian, Danish, Greek and Finnish. Remaining work:
font-specific glyph enumeration, alternate glyphs, verified optical margin
alignment and comprehensive OpenType rendering/export parity.
