# DTP-20 — Dynamic running header fields and cross-reference inventory

The running header shortcode catalog now includes aliases for section titles,
short section titles, journal name, volume, issue number and year, alongside
existing page-number and article fields. All aliases normalize through the
same resolver used by live print preview and print CSS. Named page CSS is
generated when section-title variables are requested even without saved
page-style assignments. Existing section rules and legacy tokens are kept.
The page-style and section-style header controls include an eleven-token
picker with four placement choices; insertion respects the 1000-character
header limit. The picker appends a token rather than replacing text.

The existing resources dock now has a cross-reference view. It derives
current semantic labels from stable target IDs and checks source anchor
identity, source block and multiplicity. Missing targets and mismatched or
duplicate anchors are distinct. Source and target navigation reuse the
existing publication layout navigation. Imported Word fields are marked
because cached labels may remain in use. The overview is read-only and
does not update stored content or create a new reference system.

These are semantic reference checks for manuscript block anchors, not
verification of final PDF page numbers, links in every embedded structure,
or every exported format. Actual page references, automatic page-range
contents and broader computed field insertion remain future work.
The existing semantic/computed fields and shortcode implementations remain
in place. English, Hungarian and German new interface labels are supplied,
with English fallback. Model regression coverage is included; full browser,
PDF and production acceptance tests remain necessary. No new dependencies
or document schema changes.

## Computed word count

The `word-count` field includes the manuscript title, subtitle, abstract,
section titles and text blocks. It follows both flat sections linked by
`parentSectionId` and embedded section and block children. Moving text
between levels leaves the count unchanged.

A section title and its matching first editable heading count once. A distinct
heading contributes its own words. Inline formatting can split a word across
text runs without changing the count. Paragraphs, explicit breaks and tabs
separate words.

The field excludes note anchors and bodies, comments, hidden text, source code
marked for exclusion from publication and private LaTeX recovery data. Visible
code output and independently editable child blocks still count. Visual
metadata such as image descriptions stays outside the text count.

`tests/computed-fields.test.ts` covers the counting rules. The JATS regression
in `tests/jats-schema-validation.test.ts` moves one illustrated paragraph through
three section levels and checks both the count and the packaged image bytes.
