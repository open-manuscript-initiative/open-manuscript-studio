# Review data in large Word imports

The monograph DOCX route reads Word comments and supported run-level tracked
changes using the same review mapping as the standard importer. Only paragraphs
with review markup (or an active cross-paragraph comment range) need a detached
paragraph DOM. The complete book is not converted into a review DOM.

Comments retain their bodies, reply relationships, resolved status and dates as
private `editor_only` OMI annotations. Ordinary paragraph selections retain text
offsets, including repeated text. Point comments retain a paragraph anchor.
Comments crossing paragraph boundaries attach to the first selected text fragment
and produce `word-comment-range-approximated`, because Studio annotations currently
address one block.

Generated TOC/index/list rows are Word pagination caches and are still removed.
Discussions attached to those rows survive at a retained section or nearby
paragraph, with the old text selection removed and an explicit
`word-comment-anchor-relocated` warning. Unreadable or unresolvable comments still
produce `comments-not-imported`. This reconciliation prevents dangling annotation
targets from blocking OMI save/reopen.

Simple insertion, deletion and formatting revisions retain reversible before/after
block snapshots, including entirely deleted paragraphs. Unsupported snapshots
(fields, notes, moves or complex structures) remain explicitly reported via
`tracked-deletions`; the current document uses accepted text. Previous run
formatting cannot leak into accepted formatting. Text, note references, tabs and
breaks inside a run retain source order. Self-closing paragraphs do not swallow
the next paragraph or its review markers.

OMI persistence retains private review data. Publication exports continue to
remove comments and private review metadata. Word reviewers are not added as
public authors/contributors.

## Import routing

Studio reads the uncompressed size of `word/document.xml` from the ZIP central
directory for every DOCX, including packages smaller than 1 MiB. This check uses
the same buffered file as the importer and does not decompress the XML.

| First matching condition | Reader |
| --- | --- |
| Package ≥ 4 MiB or document XML ≥ 8 MiB | `monograph` |
| Package ≥ 1 MiB | `large` |
| All other packages | `regular` |

Each progress event carries the selected `route` and `documentXmlBytes`.
`largeDocumentMode` covers both `large` and `monograph`. The `benchmark:docx`
JSON report takes these fields and `monographMode` directly from the importer.
The Markdown report shows the route and uncompressed XML size.

## Validation

`tests/docx-performance-harness.test.ts` checks STORE and DEFLATE packages at
the 8 MiB XML threshold, a compressed package one byte below that threshold,
and the intermediate large-document route. It checks the reader's paragraph
progress, note retention and the semantic editor round trip.

Regression coverage in `tests/docx-manuscript-fidelity.test.ts` exercises both
standard and monograph routes, threaded and resolved comments, exact selections,
point and cross-paragraph anchors, generated-list cleanup, reversible changes,
unreadable review parts, OMI reopen and public DOCX privacy.

A private manuscript check on 2026-12-07 retained all 139 source comments,
1,808 notes and 17 images. All final comment targets existed; selected ranges
matched their target block text. OMI serialization/reopen and public annotation
filtering passed. The source manuscript and its comment text are not fixtures in
this repository.

The existing `benchmark:docx` report now separates comment and proofing counts
from notes. Its editor round trip validates the imported model, rather than
claiming complete Word feature fidelity or browser/mobile interactivity.
