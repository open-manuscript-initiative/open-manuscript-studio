# DTP-19 — Advanced table range operations (first slice)

The existing cell-range controls now offer rectangular merge, bulk split,
equal distribution of selected physical column widths, and keep/allow/inherit
pagination policies for selected physical rows. The model retains the
existing matrix, merged-cell geometry, row policies and export contracts.
Column redistribution preserves the selected columns' combined normalized
width; row policies apply to entire physical rows, not partial cells.

Merging keeps the top-left anchor and refuses any other nonempty cell or
stored rich-cell document, including apparently empty documents with note
or citation atoms. This deliberately conservative rule also applies to the
existing right/down editor merge actions. Partial intersections with merged
cells, invalid geometry and merges across the header/body boundary are
rejected. Fully contained existing empty merges can be combined. Bulk split
requires the complete merged rectangles to be selected and uses the existing
style-inheritance restoration path. No text is concatenated or discarded.
The controls remain hidden in compact preview. Nested tables use the same
editor and their own independent range selection.

Unit tests exercise geometry, rich content protection, immutability,
OMI round trip, HTML markup and row/column operations. Browser coverage
exercises the range panel. New labels have English, Hungarian and German
translations with English fallback. No schema migration or new dependencies.
The existing DOCX, JATS, HTML and print rendering paths remain unchanged;
full cross-format acceptance and real multi-page table testing remain open.
Arbitrary row/column insertion within a selection, automatic content
concatenation, and advanced border-grid operations are subsequent work.
