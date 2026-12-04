# DTP-12 — Resource and link inventory (first slice)

The publication dock provides searchable views of asset metadata, structured
visual blocks and stored hyperlinks. It traverses nested sections and block
children, stored table cell rich text, and publication matter including
disabled pages and cover frames. Missing asset metadata and missing graphic
frame sources are distinguished from resources with no references in the
scanned content. The existing layout navigation is reused for body blocks
and missing frame sources.

Payload checks are explicit, per asset, and query the existing local asset
repository. They establish local presence only, not checksum integrity or
availability on a connected server. No external URL requests are made.
Hyperlinks are displayed as text, not automatically opened. Inventory does
not delete, duplicate, download, or relink any resource.

The inventory is calculated only while its panel is mounted. It does not
inspect revision history, all note formats or every embedded editor-specific
structure. Named institutional libraries, reference repair and replacement,
checksum verification, full link coverage and remote reachability checks
remain future work. New interface strings are English, Hungarian and German
with English fallback. No new dependency or document schema change.

Unit and browser regression coverage tests nested references, disabled
matter, missing metadata, deduplicated hyperlinks and filtering.
