# DTP-06 — Page and spread workspace (first slice)

The existing page thumbnail navigator now displays facing pages in paired
rows in the wide desktop dock, beginning with a solitary right-hand recto.
No dummy verso is added to the document. Individual thumbnail identity,
drag-and-drop, keyboard buttons and deferred SVG artwork are retained.

A separate selected-page master action applies an existing named page style.
Flowing pages use the existing printed body-page number assignment rules,
including precedence over section rules. Inserted blank pages use their
stable insertion identifier, preserving the anchor. Existing default and
range-reset controls remain in the page styles panel. Validation prevents
invalid assignments and preserves the previous collection on failure.

This does not change the document schema, export pipeline, or page movement
semantics: flowing text moves with its complete study; inserted pages move
independently. The existing frame navigator and compact preview do not gain
new editing actions. No new dependencies or external assets.

Unit and browser regression coverage checks spread grouping, named style
assignment, immutable changes, validation and preservation of authored
content. Multi-page selection, spread-level bulk operations and template
thumbnail editing remain subsequent work.
