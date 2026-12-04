# DTP-07 — Publication style management (first slice)

The publication style panel now links the existing paragraph, table,
typography, page and frame style interfaces. This is a navigation directory,
not a new flattened document style format.

The frame inspector has an independent object style manager. It reports frame
reference counts, duplicates shared definitions without copying content, and
removes a definition only with a valid replacement. Existing affected frames
retain their effective properties through local differences. Frame identity,
geometry, story content and links remain unchanged by the model operation.
Replacement is rejected when an absent optional language/hyphenation property
would otherwise silently acquire a new meaning. The last style cannot be
removed. The existing frame pipeline remains responsible for repagination.

The existing publication paragraph style inheritance, direct text formatting
and imported Word source styles remain distinct. Imported Word styles use
source-format toggle semantics and must not be reinterpreted as publisher
character styles. A native named character-style library with assignment,
inheritance, and consistent print/DOCX/HTML export remains subsequent work.

Unit tests exercise duplication, validation, reference counts, replacement,
identity and OMI save/reopen. Browser coverage exercises the manager controls.
No schema migration or new external dependency is introduced. New manager
labels have English, Hungarian, German, French, Italian, Spanish, Dutch and
Polish translations; other languages fall back to English.
