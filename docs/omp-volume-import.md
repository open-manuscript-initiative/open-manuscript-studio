# OMP complete-volume receiver (server slice)

The OMP plugin's dedicated volume assertion is accepted only by the volume verifier. The Studio checks exact scope, actor, press and current publication identity, trusted installation origin, signature, expiry and durable one-time launch nonce. The ordinary manuscript receiver rejects volume grants.

The signed manifest is validated before fetching any source. Edited volumes prefer a complete ordered set of chapter files; authored works prefer a complete manuscript. If only one complete representation exists it is selected, never both. A partial chapter set with no whole manuscript fails without handoff. Chapter metadata remains available even for a full-manuscript source; no chapter boundaries are guessed.

Downloads use the existing pinned OMP transport with same-origin redirects, 8 MiB manifest, 32 MiB per source and 64 MiB aggregate source limits. Converted handoff data is limited to 32 MiB; at most two simultaneous imports and eight pending handoffs are allowed. Source conversion reuses rich DOCX semantics including notes, references and tables. A separate ten-minute single-use handoff is issued only after complete conversion.

The dedicated GET /integrations/omp/volume-launch endpoint redirects to the Studio with a one-time handoff token. The browser consumes it and atomically assembles a native volume or monograph. Separate chapters become editable studies with stable external identity mappings; shared contributors are unified by native author ID. Whole-book sources retain their DOCX hierarchy, with chapter metadata stored but no guessed boundary mapping. Open copies are not overwritten. Progress, persistent reimport reconciliation and native launch UI remain subsequent work. Native browser E2E and memory/large-volume testing remain required.

## Import progress

The launch redirects immediately to a random OMP-only progress ticket in the URL fragment. The UI polls a no-store status route and displays real completed source counts, download/conversion phases and localized labels (en, hu, de, fr, it, es, nl, pl). A whole book counts as one source rather than as its number of chapters. Only a complete import yields a one-time handoff. Login redirects preserve the volume handoff through the existing session storage mechanism. OJS progress tickets and OMP progress tickets are isolated. Browser E2E testing is still required before native launcher activation.

## Press, series and format identifiers

The optional OMP publication matter snapshot is retained with the imported origin. Publisher, place, localized series title, print and online ISSN and unambiguous physical/digital ISBNs populate native book front matter. Multiple ISBNs in a format group are kept in the snapshot instead of choosing an arbitrary edition. Shortcodes [omi:electronic-isbn], [omi:series], [omi:series-number] and [omi:press] complement existing publisher, ISBN and DOI codes; original chapter titles supply requested-language contents when available. Missing translations remain unresolved.

## Reimport review

A repeated launch of an already open volume selects its existing tab and compares upstream source fingerprints, chapter identities and metadata. Existing text, layout, chapter order and identities are never overwritten. Older imports without source fingerprints are reported as not verifiable. Publisher and series metadata can be refreshed explicitly only for the same publication and representation, with field-level local conflict detection. New/changed/removed chapters are listed for review; chapter insertion, replacement, cross-version lineage resolution and persistent saved-document discovery remain future work.

## Additive chapter reconciliation

Explicitly add new native chapters at the end of the existing volume without changing local content, order or layout. New imports persist exact native contributor-to-agent mappings; additions reuse verified local identities and preserve chapter-specific source/contributor fingerprints. Older volumes without identity mappings block additions involving existing contributors instead of guessing. Publication version or work-type/representation changes also block additions. Replacements and persistent saved-volume lookup remain separate work.

## Individual chapter review

A changed mapped chapter can be compared as a bounded plain-text preview of its original imported revision (when still available), local text, and new OMP source. The preview is not a formatting or full scholarly-object diff. The editor can explicitly retain the local version, recorded as a versioned decision bound to the exact incoming chapter/source/contributor fingerprint; a later upstream change invalidates the decision. Source provenance is never advanced by retaining local text. Destructive replacement or cross-chapter anchor remapping is not yet enabled.

## Safe acceptance of a changed chapter

Explicitly accept a new upstream text version only when the original revision is available, the local chapter is unchanged, native chapter/contributor metadata and publication identity are unchanged, the incoming structure matches, and both text and external references pass a conservative safety boundary. Existing section/block IDs, chapter order, styles and prior revisions are retained. Notes, citations, anchors, complex objects and dependent layout data block this text-only replacement rather than risk data loss. Full scholarly-object remapping and arbitrary structural replacement remain separate work.

### Stable footnotes and endnotes

The conservative replacement path now also permits existing footnote/endnote body changes, including supported rich-text marks, when the original local annotation and marker-bearing block are unchanged, every incoming note maps bijectively to its original marker and target, and no other scholarly object refers to the affected identifiers. Original note IDs, anchor IDs and block IDs are retained. Marker movement, newly added/deleted notes, local note edits, citation-bearing note bodies, graphics and unresolved reference graphs remain review-only.

### Stable bibliographic citation graphs

For chapter revisions, unchanged inline citation clusters, citation semantics and bibliographic records can be matched bijectively against the original import. Generated incoming IDs are mapped back to the existing marker IDs; original citations, clusters and library records remain intact. Only independent paragraphs and already supported note bodies may change. Changed citation targets, bibliographic metadata, marker positions, local reference edits, unassigned records, cross-references and graphical objects remain blocked rather than guessed.

### Unchanged native visuals and inbound cross-references

The conservative chapter replacement can retain identical embedded raster images, simple text-cell tables and charts at their existing positions, with original object identifiers and data intact. An inbound semantic cross-reference from another chapter to an identical table or chart is retained only if its unique source marker and target kind can be verified. Any changed visual data, asset-backed object, complex table, unresolved marker, Word field or internal/outbound cross-reference remains review-only. No graphical object is automatically replaced or re-identified.

## Chapter printed-page connector

The Studio editorial API now supports exact OMP chapter page-range inspection and confirmed writeback via a personal OMP publishing connection. Requests and receipts bind the press, submission, publication and chapter identities; the client also checks the original source-chapter identity. The model uses only explicit mapped chapter roots, permits adjacent chapters to share a printed boundary page, and rejects reversed or mixed-publication ranges. PDF physical page indices are never silently converted to printed labels. UI review tied to a rendered layout is a subsequent step.

### Printed page review in the publication artifact workspace

Imported OMP volumes receive a chapter page review panel. It renders a full PDF using the saved publication style, displays physical page proposals and offers the exact rendered file for verification. Printed page inputs start empty and require explicit per-chapter and batch confirmation. The panel checks the current document, saved layout, server and connection before every operation, inspects all destinations again before applying, and validates each receipt. Partial or uncertain writes halt the batch and require a native OMP check before retry. Unmapped chapters and complete-manuscript imports do not acquire guessed targets. This is manual printed-label confirmation, not automatic folio extraction; native browser E2E remains required.

### EPUB scholarly rendering

The EPUB exporter now attempts the existing public scholarly HTML renderer as a reflowable XHTML projection. It retains visible note bodies and internal note links, citation labels and links, rich inline formatting, native table markup, hierarchical navigation, and embedded raster images packaged as manifest resources. It does not promise lossless OMI round-tripping. Unsupported SVG/MathML and missing external or asset-backed images remain limitations; the legacy fallback is explicitly diagnosed. The richer package requires extending the strict OMP receiver before native transfer is enabled. EPUBCheck and browser/native integration tests remain to be run.

## Reopening a saved volume (explicit recovery)

If no matching volume is currently open, Studio offers a choice before creating
a new manuscript: select a local portable `.omi` package, explicitly select a
cloud-saved document from the current account's existing profile links, or
import a new copy. It downloads only the selected cloud document. Integrity,
revision digests, profile manuscript ID and the exact OMP installation, press
and submission identities are checked before loading any saved manuscript.
A different publication version can be reviewed but is not silently merged.
Already-open matching volumes continue through the existing comparison flow;
a duplicate manuscript or volume is rejected. Account and workspace changes
during restoration stop the restore before loading the manuscript.

No new storage, server schema, automatic backup download or native file access
is introduced. The selected package must be the complete portable OMI
container; arbitrary JSON/native paths are not discovered. The profile list does
not yet index OMP origin identifiers, so automatic matching across devices
remains a separate step. This feature does not select the newest backup by
title or overwrite saved files. Use the existing save/backup workflow to persist
your revised volume. The normal import integrity and asset restoration paths
remain in use. Unit coverage is in `tests/omp-volume-project.test.ts`; browser
and native device acceptance remain required.

### Canonical extension identity

New imports use `urn:omi:studio:omp-volume-origin:1`, satisfying the OMI-SPEC-320 URI-key rule. All volume readers use the shared key resolver. Already-open legacy volumes with the non-URI key remain readable and retain their original history; this change does not silently rewrite signed/digested historical states. Legacy nonconforming documents still need an explicit history-aware migration before canonical export. Dual-key records are rejected as ambiguous. The package round-trip regression must pass without weakening the schema.

### Native chapter proof delivery

After creating reviewed physical PDF slices or standalone chapter HTML/JATS outputs, select the exact prepared file in the chapter proof panel. Inspect the linked press and publication using the saved personal OMP credential; select an existing, unpublished, unapproved digital native publication format, language and file genre. A chapter-specific inspection checks the chapter/source-chapter identity and selected format. The no-write validation action checks the staged bytes and build provenance. Confirm explicitly before transfer. OMP stores a native non-viewable proof with `chapterId` and the chosen publication-format association, and verifies the persisted association. It does not create a new chapter-specific publication format, change approval/availability, publish, or overwrite other files. Full-volume and chapter proof scopes are distinct, and legacy responses without the exact chapter binding are rejected before proof transfer. If a transfer result is uncertain, inspect OMP before preparing another attempt. JATS remains Article Authoring XML, not BITS. The native representation is shared with OMP's book publication workflow; approval and catalog visibility remain native OMP decisions.

PDF slices must still match the approved volume, layout and server; structured outputs must match the current source and selected chapter. Whole-manuscript imports without exact chapter mappings are not eligible. A chapter proof is uploaded individually; there is no atomic multi-chapter transaction or automatic publication. A native end-to-end acceptance run is required before production deployment.

### Multi-document EPUB 3 publication

Publication EPUB generation for a volume now partitions the semantic XHTML body into ordered top-level section documents (`chapter-1.xhtml` etc.), with `article.xhtml` for front matter and optional `back.xhtml` for the shared notes and bibliography. The hierarchical navigation and cross-document links resolve against the actual owning document, including note backlinks. For explicitly mapped OMP chapter imports, chapter-specific DOI metadata is retained in each XHTML head; the OPF carries book-level DOI, available ISBNs, publisher and series metadata. An enabled front-cover page with an imported raster image provides the EPUB cover-image resource, after size and asset digest verification. The print spread, spine and independent cover frames are not automatically flattened into an electronic cover. Reflowable output does not reproduce print page geometry or native OMI note identities.

The receiver permits only the Studio-generated bounded profile: up to 100 top-level XHTML chapters, one optional back-matter document, up to 100 raster resources, a maximum 16 MiB per ZIP entry and 32 MiB aggregate uncompressed content (and 32 MiB transfer limit including ZIP overhead). Manifest, ordered spine, raster signatures and dimensions, cross-document fragment targets, safe XHTML and CSS, and archive paths are checked. Older single-document packages remain accepted. SVG, MathML, arbitrary remote or active resources and additional package files remain outside the supported profile. The Studio server's isolated EPUBCheck gate still applies before native transfer; plugin structural validation is not an EPUBCheck certificate. CI acceptance of the expanded profile is required before release.
