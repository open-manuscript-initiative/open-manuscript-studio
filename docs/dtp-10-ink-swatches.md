# DTP-10 — Print ink swatches and frame color inventory (first slice)

The frame style inspector offers named swatches from the existing publication
print-production settings for text, fill and stroke. Shared styles and local
overrides use the same validated frame RGB fields. Selection writes the exact
source RGB selector used by the existing press workflow, not an approximate
CMYK preview. Process/spot type, specified CMYK values and overprint intent
are displayed separately. Custom RGB input remains available.

An on-demand inventory lists effective frame color properties, including
local overrides and exact matches against the configured ink definitions.
Counts are property references, not PDF plates, visible marks, ink coverage
or preflight findings. It is not an ICC soft proof. Ink definitions remain
managed in the existing print-production settings; changing a source RGB
selector there does not automatically migrate existing frame colors.

No new document schema, dependency or press-conversion algorithm is added.
Frame export behavior is unchanged; this does not certify that the separate
frame HTML/browser-print route generates spot separations or PDF/X output.
The existing press pipeline and its independent validation remain authoritative.

Unit and browser tests cover source RGB matching, local override inventory,
named assignment and the distinction between RGB selectors and CMYK preview.
New controls have English, Hungarian and German translations with English fallback.

Gradient stops, transparency, blend modes, Lab colors, tint percentages and
a unified color library across continuous text, covers and frames remain
subsequent work. These require explicit output semantics and export tests.
