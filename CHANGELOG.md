## Unreleased

## 1.0.1 — 2026-12-31

[GitHub release](https://github.com/open-manuscript-initiative/open-manuscript-studio/releases/tag/v1.0.1) · [SHA-256 checksums](https://github.com/open-manuscript-initiative/open-manuscript-studio/releases/download/v1.0.1/SHA256SUMS.txt)

- Save, discard or cancel when closing a document or signing out. Keep the workspace locked if the server cannot confirm sign-out.
- Recover local work from 1.0.0, preserve unreadable research records and restore verified attachments without replacing subsequent edits.
- Package images in nested sections, keep ambiguous review comments available for manual placement and count words across section levels.
- Choose the Word importer using the expanded XML size even in highly compressed DOCX files.
- See the [1.0.1 release notes](docs/release/1.0.1.md) for other changes, upgrade steps and package identifiers.

## 1.0.0 — 2026-12-28

- Preserve Word bookmark ranges across paragraphs, keep internal links and index entries at their original positions, and retain editable caption lists and supported SEQ fields.
- Keep nested tables, merged cells, references, equations, graphics and controls in DOCX table cells. Choose separately whether a private editorial copy should include review history or original attachments.
- Run the interrupted-save check on the Apple Silicon build host before packaging. The release checks verify its individual result.
- See the [1.0.0 release notes](docs/release/1.0.0.md) for package numbers, supported targets and upgrade checks.

## 1.0.0-rc.15 — 2026-12-26

- Work on the same LaTeX draft in the manuscript and code editor. Round-trip supported footnotes, cross-references, bibliography keys and edited PDF figures. Compile trusted multi-file projects with pdfLaTeX, XeLaTeX or LuaLaTeX.
- Edit, check and run multi-file code projects locally. Review dependencies, navigate symbols and choose which source files to exchange with GitHub.
- Compare linked research results by key, distinguish reordered rows from changed values and recover saved review decisions. Preview selected tables and charts before publication.
- Explore statics, strength of materials and beam vibration in [Mechanics](docs/mechanics.hu.md). Exchange references with ReadCube and configure Enterprise synchronization where available.
- Preserve more DOCX index entries and manual page breaks. Restore the Windows Store file association for OMI documents.
- See the [RC15 release notes](docs/release/1.0.0-rc.15.md) for package versions, local tool requirements and upgrade checks.

## 1.0.0-rc.14 — 2026-12-17

- Read scanned images and PDF pages in the [palaeography workspace](docs/palaeography.hu.md). Compare hands, find similar letter forms, straighten lines and review transcription suggestions one line at a time.
- Train local neural handwriting recognition on verified corrections. Reserve a page for measuring errors, compare results after each round, undo a regression and optionally retain models on the same device.
- Check genealogy projects, statistical analyses and archive preferences across upgrades using records created with the RC13 serializers. Keep print preview on the selected page after rotation or resizing.
- See the [RC14 release notes](docs/release/1.0.0-rc.14.md) for package numbers, upgrade checks and the Google Play internal testing procedure.
- Transfer static SVG article figures to capable OJS and OMP JATS proof targets without changing their bytes. Negotiate the versioned profile per publication, independently validate in the browser/server/plugin, preserve SHA-256 reference binding and retain explicit local PNG compatibility for raster-capable targets. Bind OMP chapter and standalone proofs to a fresh image-set key through inspection, validation and transfer receipts. See the [native SVG JATS transfer contract](docs/native-svg-jats-transfer.hu.md).
- Add named SVG layers with visibility and inherited edit locks, layer reassignment that preserves placement, marquee selection and resize/rotation handles. Draw cubic Bézier paths directly; use session-only grids, guides and screen-distance snapping without adding them to publication artwork.
- Create isolated linear/radial gradients, clipping paths and alpha/luminance masks, and attach editable text to a copied local path. Release clipping, masking or text placement and preserve the original source objects and shared definitions.
- Join, close, split and break apart SVG paths. Convert strokes to filled outlines and create outward/inward contours locally with explicit approximation tolerance, bounded cancellable processing and protection for unsupported styles or referenced geometry.
- Vectorize PNG, JPEG and static WebP figures locally into editable SVG paths. Choose color or monochrome tracing, control palette size, contours, small regions and transparency, compare the draft, and continue editing its objects and nodes. Keep the raster original, undo or cancel tracing, and reopen both states in OMI/JSON working files.
- Edit static SVG figures without flattening their vector geometry: retain crop, rotation, mirroring, tone adjustments and scaling, and edit individual objects, paths, Bézier handles, styles, groups, order and alignment. Draw new vector figures and combine filled shapes with union, intersection, subtraction and exclusion.
- Convert text from a chosen local TrueType or OpenType font into separate editable letter outlines. Keep source text metadata, holes and curves, and support guarded undo, cancellation, original restoration and portable working-file reopening.
- Preserve edited SVG in HTML, EPUB, ODT and JATS packages. DOCX includes its native SVG plus a locally rendered PNG compatibility image and selects the SVG again on import; direct raster-only OJS JATS transfer explicitly projects a PNG. SVG admission excludes active/external content and bounds render complexity; crop remains clipping, not redaction.
- Edit manuscript images locally: drag or enter a crop, choose an aspect ratio, rotate, flip, resize, and adjust brightness, contrast, saturation or grayscale. Compare the original with the edited preview before applying.
- Preserve the original image and editing recipe in OMI working files, restore the original later, and use the committed PNG in publication and Office exports. Open the same editor from a selected DTP image frame without changing its placement. See the [image editing guide](docs/image-editing.hu.md).
- Keep metadata-only legacy image references saveable in JSON and native working files when their unchanged source is unavailable. Edited originals and derivatives still require verified bytes, and publication exports retain their image integrity checks.

## 1.0.0-rc.13 — 2026-12-13

- Reopen a local manuscript for offline printing after a browser restart. Export a collaborative reader revision as a PDF with its matching verification file.
- Choose local or shared processing, check server permissions before uploading, and test a configured PDF/X validator with an installed sample.
- Prepare OJS issue galleys and article JATS images, select interface languages during Windows setup, and preserve local documents and preferences across tested upgrade paths.
- Give a new device language store time to open and retry a transient write once before reporting failure. The Windows migration test checks the saved profile after restart. The Android emulator test imports GraphML through the system file picker.
- Automatically send signed Android updates to Google Play internal testing after CI passes on a version bump. See the [RC13 release notes](docs/release/1.0.0-rc.13.md) for platform versions and distribution steps.

## 1.0.0-rc.12 — 2026-12-10

- Generate Android string resources from the English PO catalog for each Android release. The Play build can use installed Play translations wherever the Studio interface still falls back to English. See the [RC12 release notes](docs/release/1.0.0-rc.12.md).

## 1.0.0-rc.11 — 2026-12-09

- Compare institutional service plans and inspect updated editorial, translation assignment and prepress previews (#1381).
- Edit and review ordered translation paragraphs (#1380). See the [RC11 release notes](docs/release/1.0.0-rc.11.md) for the Google Play bundle and platform versions.

## 1.0.0-rc.10 — 2026-12-09

- Android now adapts the manuscript and notes or proofreading panes to the available window on phones, foldables and tablets. Eligible desktop-sized Android windows can open the publication editor from the reader.
- Rebuild web and native packages from the shared RC10 version. See the [RC10 release notes](docs/release/1.0.0-rc.10.md) for platform identifiers.

## 1.0.0-rc.9 — 2026-12-08

- Open full-screen print preview from the workspace switcher on web, desktop and mobile.
- Use the common RC9 source to test shared publication layouts and the preview across platforms. The tested installer for each platform is linked in its native job summary.
- See the [RC9 release notes](docs/release/1.0.0-rc.9.md) for installer versions and device checks.

## 1.0.0-rc.8 — 2026-12-08

- Edit reusable OJS issue and OMP volume templates with live metadata fields. Open publication layout from the editor workspace switcher.
- Prepare journal EPUB proofs for review and confirmed transfer to OJS. Exchange editable Gephi networks and preserve them through OMI round trips.
- Update the Windows package identity to **1.0.7.0**, the Android direct APK code to **3500**, and the iOS/iPadOS build to **33**. See the [RC8 release notes](docs/release/1.0.0-rc.8.md).

## 1.0.0-rc.7 — 2026-12-02 (candidate builds; public release not yet approved)

- Include merged #1148/#1149: verified native saves, SHA-256 external-edit detection, acknowledged recovery checkpoint, explicit stage recovery, safe desktop new copies and verified mobile provider copies.
- Bound UTF-8 verification to 64 KiB chunks, reduce redundant hash copies, preflight JSON size and add process-boundary tests and synthetic native-save benchmark.
- Fix Tauri workflow YAML and Windows native publication; previous source CI passed, not exact RC7 acceptance.
- Align npm, Cargo and Tauri at **1.0.0-rc.7**; Windows **1.0.6.0**, Android direct code and workflow offset **3000**, iOS **1.0.0 / 32**. Verify actual store counters.
- Existing-file atomic replacement, provider durability and physical-device acceptance remain open. Preserve Draft specifications, OMI-SPEC-320@0.3.0, exact-SHA evidence, 14 manual receipts and owner Go/No-Go.
- See [RC7 packaging and release gates](docs/release/1.0.0-rc.7.md).

### 3 December — press proof deployment observation (post-RC7 source preparation)

- Merged #1183 consolidates #1179–#1182: local monitor ICC preference, source-gamut navigation, coordinated proof deployment and synthetic acceptance.
- Operator confirmed an automatic monitor ICC preview in Android Chrome after installing the missing proof helper and synchronizing the isolated worker (9/9 modules, render/import smoke passed). Relative-colorimetric display and a PNG download link were visible; physical calibration, full independent PDF/X validation and full release acceptance remain open. See [print production](docs/print-production.md).

## 1.0.0-rc.6 — 2026-11-28 (candidate builds; public release not yet approved)

- Includes merged OMP and OJS editorial workflow parity, complete volume import, exact destination binding, staged multi-format volume proof delivery, reviewed physical chapter PDFs, standalone HTML/JATS chapter outputs and native chapter proof writeback.
- Multi-document EPUB 3 with navigation, cross-document note/reference links, book and chapter identifiers, and verified raster cover; EPUBCheck remains mandatory for transfer. Use OMP plugin 1.8.0 and OJS plugin 1.13.0 for the coordinated workflow.
- Align npm, Cargo and Tauri at **1.0.0-rc.6**; Windows **1.0.5.0**, Android direct code and workflow offset **2500**, iOS **1.0.0 / 31**. Actual store counters remain to be verified.
- Preserve Draft specifications, OMI-SPEC-320@0.3.0, exact-SHA evidence, 14 manual receipts and explicit owner Go/No-Go. No stable promotion or automatic publication.
- See [RC6 packaging and release gates](docs/release/1.0.0-rc.6.md).

### Cover workspace improvements

- Keep desktop cover and title-page settings in an independently scrollable side panel, fixing clipping inside the publication editor's fixed-height shell.
- Fit the whole cover to the available width and height by default; offer percentage zoom with document scrolling while preserving saved physical dimensions.
- Show the cover above bounded settings on narrow screens, collapse spine/paper controls, and reduce duplicated headings, guidance and surrounding spacing.

## 1.0.0-rc.5 — 2026-11-26 (candidate builds; public release not yet approved)

- Include the merged OJS planned-issue import, progress, non-destructive reimport, native project assembly and publication workflow (#1083, #1088), plus prior optimization work.
- Review physical PDF page ranges, export article PDF/HTML/JATS Article Authoring, stage confirmed exact-target transfers, and separately write reviewed printed page metadata. Article DOI import requires OJS plugin 1.9.1; real editorial acceptance remains pending.
- Align npm, Cargo and Tauri at **1.0.0-rc.5**; Windows **1.0.4.0**, Android direct code and workflow offset **2000**, iOS **1.0.0 / 30**. Verify actual store counters before uploading.
- Preserve Draft specifications, OMI-SPEC-320@0.3.0, exact-SHA evidence, all 14 manual receipts and explicit owner Go/No-Go. No automatic publication or stable release promotion.
- See [RC5 packaging and release gates](docs/release/1.0.0-rc.5.md).

## 1.0.0-rc.4 — 2026-11-25 (candidate builds; public release not yet approved)

- Package the merged November formatting, publication and interoperability work, formatted note hover/focus previews (#1041), and memory-backed long manuscript projections with adaptive shared cache budgets (#1043, including #1042).
- Add economy, balanced and performance modes, estimated cache diagnostics, background cache clearing and Android system-memory sampling. Real-device memory, WebView PSS and latency validation remain pending.
- Align npm, Cargo and Tauri at **1.0.0-rc.4**; Windows package identity **1.0.3.0**, Android direct versionCode **1600**, Android Release offset **1600**, iOS marketing/build **1.0.0 / 29**. Verify actual store counters before upload.
- Preserve Draft specifications and OMI-SPEC-320@0.3.0. Exact-SHA checks, 14 manual release receipts and explicit owner Go/No-Go remain required; no automatic public release.
- See [RC4 packaging and release gates](docs/release/1.0.0-rc.4.md).

## 1.0.0-rc.3 — 2026-11-23 (candidate builds; public release not yet approved)

- Prepare a new source version for web, Windows, Linux, macOS and Android packaging. The version is **1.0.0-rc.3** across npm, Cargo, Tauri and lockfiles.
- Include the merged [EuroOffice separation PR #971](https://github.com/open-manuscript-initiative/open-manuscript-studio/pull/971): no embedded Office editor or Office API routing in Studio. The separate EuroOffice service is managed independently. Native DOCX/ODT import/export remains available.
- The candidate also contains current publication templates, cover sheets, named page styles, running headers, rich notes and OJS/OMP workflows from the source baseline; inclusion in source is not independent device certification.
- Prepare Windows installer/MSIX identity **1.0.2.0**, Android direct versionCode floor **1395**, Android Release code offset **1205** (run 191 would become 1396), and experimental iOS build **28**.
- No destructive database migration, OMI schema promotion or public-release/latest-tag promotion. Manual physical-device evidence, exact-SHA workflow checks, 14 release receipts and final owner Go/No-Go remain mandatory.
- See [RC3 packaging, testing and release gates](docs/release/1.0.0-rc.3.md).

## Unreleased — Independent EuroOffice service

- Remove the embedded general-purpose Office editor and workspace from Studio on web, desktop and Android.
- Unmount Studio's EuroOffice API routes; Office no longer loads remote scripts or creates editor sessions in Studio.
- Keep the native OMI DOCX/ODT imports and editorial/publishing workflows intact.
- Preserve the old experimental database schema for a separate non-destructive cleanup. See [ADR-032](docs/architecture/adr-032-office-service-separation.md).

## Unreleased — Section running headers and page styles

- Configure running headers per study/section, with inherited subsection settings, odd/even text, header typography and optional opening-page suppression.
- Save, duplicate and edit named print-page styles; apply them to sections or inclusive printed-page ranges, with explicit page exceptions taking precedence.
- Retain page masters and assignments in portable OMI and revision history, including documents without a previously applied template. Reusable templates retain masters without copying issue-specific assignments.
- Render variable page geometry in the live print view and shared Vivliostyle PDF CSS, accounting for cover/title-matter offsets. Keep responsive HTML continuous. See [usage and proofing details](docs/publication-page-styles.md).

## Unreleased — Organized publication workspace

- Group Publication into Profiles and publisher, Styles and templates, Publication checks, Files and export, and Submission and publishing. Use icon navigation, surfaces and active colors consistent with the manuscript menu.
- Show one task group at a time, retain form drafts and export results when switching groups, and keep mobile navigation and forms in a single column. Use available content width for two-column tools instead of squeezing unrelated forms into viewport-based grids.
- Provide Hungarian, English and German group labels and guidance.

## Unreleased — Complete cover sheets and paper-based spine calculation

- Edit the cover as one physical sheet with outside and inside faces, shared full-sheet coordinates and layers, nonprinting fold guides and artwork spanning both folds. Keep title-matter pages separate; retain legacy panel drafts and compose their content into editable sheet frames.
- Calculate a 0–100 mm spine from inside pages, manufacturer-specific paper caliper and a configurable binding allowance. Support live print-pagination counts plus enabled title pages, manual final counts, custom grammage/bulk/thickness and manual width override; persist the calculation in OMI/history.
- Move right-panel and spine presets when binding width changes without scaling their artwork. Export each cover face as one correctly sized HTML/PDF sheet. Preserve the last measured body count while its canvas is hidden for cover editing.

## Unreleased — Publication editor, cover frames and spine

- Save numeric measurements only after actual input in the current unit; unit/focus changes cannot write an outdated displayed value back to frame geometry.
- Keep selected frame handles above overlapping artwork without changing its saved layer order. Give publication selectors unambiguous accessible labels and update browser navigation checks for the Publishing workspace.
- Move cover/title-matter typography out of the author-facing volume metadata into Publishing → Publication editor. Provide integrated content and cover workspaces, preserve the active manuscript canvas, and retain mobile cover editing.
- Rename the live publication editor to Publication editor throughout navigation and controls; share measurement units and layer-order tools with the content-frame inspector.
- Choose millimetres, picas or DTP points for cover/title-matter frame and image measurements, page padding and spine width; remember the device preference and preserve physical dimensions across unit changes.
- Reorder overlapping frames one layer at a time or by exact layer number, as well as bringing them to the front/back; retain the same stacking order in OMI and HTML/PDF output.
- Add rich text and image frames to covers, title-matter pages and the spine, with independent frame geometry, shapes, fill, stroke and stacking order.
- Keep image dimensions, offsets, proportions and rotation separate from their clipping frame; support upload, clipboard image files and drag-and-drop.
- Set the spine width and rotate its text frames. An enabled spine combines the outside back cover, spine and outside front cover into one correctly sized HTML/PDF cover spread.
- Retain frame drafts and image assets through OMI save/reopen and revision history; include the same rich text, shapes and image transforms in HTML/PDF output.

## Unreleased — Rich notes in live publication pages

- Render stored footnote/endnote formatting in the live print and HTML layouts,
  including page continuations. Measure the same styled content used on screen
  and refresh cached notes after formatting-only or citation changes.
- Preserve the same rich note content in publication HTML and PDF input, while
  retaining legacy plain-text notes and generated citation labels.

## Unreleased — Rich notes from OJS

- Preserve footnote/endnote rich text when opening a DOCX source from OJS/OMP,
  including inherited character styles, formatting resets, links and paragraph
  breaks. Keep rich bodies during the note-integrity repair and OMI save/reopen.
  Existing plain-text launch payloads remain supported. Reopen from the original
  OJS source to recover formatting in previously flattened imports.

## Unreleased — Publication covers and title pages

- Add a separate volume/journal-issue workspace for four cover sides and four
  title-matter pages, with independent rich text, artwork and appearance.
- Preserve drafts and cover assets through OMI save/reopen and revision history;
  include enabled pages before/after publication HTML and PDF content. Existing
  manuscripts and editorial PDFs remain unchanged. See [page-editor details](docs/publication-covers-title-pages.md).

## Unreleased — Shared header formatting

- Provide one header formatting panel for the active main-text or note editor.
  Remove repeated formatting and reference-insertion bars from individual notes.
- Retain the selected text when operating header controls, including link and
  language fields, and preserve the existing contextual tools when the header
  panel is closed.
- Pin the desktop panel to keep it visible; remember that preference across
  reloads and document changes. Expose the same tools in the native mobile
  header and within the Notes dialog.

## Unreleased — Editable manuscript notes

- Edit and format notes directly in the bottom manuscript panel, with automatic
  saving, bold, italic, underline, strikethrough, small caps and super/subscript.
- Keep the focused note visible while its source anchor scrolls out of view;
  follow the mobile keyboard viewport and synchronize edits with note cards.
- Preserve footnote/endnote rich text during normal and large-document Word
  import, including inherited character styles, explicit formatting resets,
  hyperlinks from each note part, and paragraph/line breaks. ODT notes also
  retain text styles and paragraph/list structure. Previously flattened notes
  require reimporting the original document to recover their source formatting.

## Unreleased — Selective OJS metadata reconciliation

- Compare and transfer selected title, subtitle, abstract and keyword fields by language with OJS Integration plugin 1.8.0.0. Import license and copyright explicitly.
- Retain OJS control over contributor identity, DOI, issue assignment, publication date and status. Recheck native permissions and snapshot tokens before writes; record imports as revertible OMI revisions.
- Add model, revision history, proxy and native PHP contract coverage. See [operator notes](docs/ojs-metadata-reconciliation.md).

## 1.0.0-rc.2 — 2026-11-11 (prepared; publication acceptance pending)

- Fix the desktop Document menu: local/shared-device saving and cloud backup
  panels occupy readable grid columns instead of a single narrow track. Text and
  compact action buttons wrap within each panel; import cards retain their layout.
- Keep expanded cloud backup controls together inside their panel, with saved
  documents spanning the full menu width.
- Advance web/desktop/Android to **1.0.0-rc.2**, Windows MSI and Store MSIX to
  **1.0.1.0**, Android APK floor to **1359**, the Android Release run offset to
  **1203**, and the experimental iOS build to **27**.
- See [RC2 package and acceptance notes](docs/release/1.0.0-rc.2.md). Existing
  publication gates and the portable **OMI-SPEC-320@0.3.0** format are unchanged.

## Unreleased — Translation and Validation Models

- Add editable graphical text boxes, both standalone and over images. Preserve
  semantic rich text separately from font family, point size, color, background,
  padding, position, size and rotation. Retain these in OMI files and positioned
  HTML/PDF output; preserve text with explicit fallbacks in other exporters.
- Share Word drawing conversion with graphical-element import, retain standalone
  DrawingML/VML boxes and make imported picture labels independently editable.
  See [text-box details](docs/docx-picture-annotations.md).

- Preserve Word picture annotations as scalable artwork with their opaque
  backgrounds, layer order, fonts, per-run colors and original point sizes.
  Import only one compatible drawing representation. Apply this to both normal
  and large-document DOCX import; flag estimated positions for annotations
  anchored in the preceding paragraph. See [import details](docs/docx-picture-annotations.md).

- Version privacy/account-copy endpoints under `/api/v1` with shared legacy
  facades, bounded typed DTOs, standard errors and isolated identity repositories.
  Keep account copies explicitly partial and retain the optional-role migration fallback.

- Move the DeepL translation workspace into Translations. Machine results are
  editable, selectable suggestions; only explicit acceptance creates an unreviewed
  portable draft. Keep source text and existing translations unchanged.

- Keep password/passkey login and session restoration working when the optional
  working-role column has not been migrated yet. Fall back to the full workspace
  only for that missing column and migrate before rebuilding the live API.

- Add an account working-role preference and focused manuscript menus for
  authors, editors, reviewers, translators, language reviewers and layout editors.
  Verified OJS/OMP handoffs select the role for the active imported manuscript;
  existing assignment permissions remain authoritative. See `docs/working-roles.md`.

- Keep the print preview's page gaps visible above spanning table backgrounds,
  preserving the original gap size, with clearer page labels on desktop and mobile.

- Show the manuscript editor immediately after successful local OMI opening,
  confirmed Word/ODT/PDF import or cloud document opening from the Document menu.
  Keep import review, cancellation and error messages in the menu until resolved.
- Bring Word/ODT/PDF import source review into view and focus its heading after
  reading the file, with explicit instructions to select an option and click
  Create manuscript to finish the import.

- Extend frame layout with named page styles, per-page size/margins/background,
  insertion/deletion and editable odd/even running headers with page/title fields.
  Preserve story text when deleting pages. Add independent graphic-content size,
  ratio locking, offsets, rotation and clipping, shared by preview and HTML/PDF.

- Add a separate publication frame-layout workspace with text/graphic frames,
  shared and local styles, linked text stories, lossless splitting, arbitrary
  numeric rotation and editable polygon/ellipse outlines. Save layouts in OMI;
  add overflow-gated frame HTML/print output and mobile preview. Manuscript text
  is explicitly copied as plain text; scholarly rich text and notes stay in the
  continuous layout. See `docs/publication-frames.md`.

- Add per-cell quarter/half-turn text rotation and automatic/LTR/RTL writing
  direction, preserved in OMI, HTML and PDF. On mobile the live publication editor
  presents a read-only layout preview and a menu note in place of editing panels.

- Make manuscript tables responsive in the visual editor and HTML/PDF output.
  Add multiline cells, pointer/keyboard column resizing and a body-size or
  body-minus-one-point font choice. Long print tables flow between rows with
  repeated headers; the live page view inserts presentation-only row breaks.

- Add the experimental OMI-SPEC-180 Studio validation profile with authoring,
  OMI-exchange and publication-preflight checks; source-bound JSON reports;
  explicit error, warning and incomplete states; and local asset integrity checks.
- Add a responsive Validation menu in nine primary interface languages, report
  filtering, section navigation and stale-report detection. Checks preserve source
  editing and existing publication gates. See `docs/omi-spec-180-validation-model.md`.

- Add the experimental OMI-SPEC-170 Studio translation profile: portable language
  variants, source/object alignment, draft/review and equivalence states, translator
  notes, human/machine provenance, stale detection, explicit synchronization and
  archival, shared revision history, and gated parallel/target HTML text proofs.
- Add a responsive Translations menu in nine primary interface languages. DeepL
  previews save into the portable manuscript model using the captured request basis.
- Document profile scope and remaining canonical translation/publication work in
  `docs/omi-spec-170-translation-model.md`; upstream 170 remains Reserved.

- Add separately activated Family Trees and Relationship Networks modules sharing
  a user/workspace-scoped, editable research graph. Import core GEDCOM 5.5/5.5.1/7
  with an explicit preview, merge or replace choice, original-file preservation,
  Unicode/selected Windows encodings and parentage validation. Edit people,
  institutions, sources and dated relationships; drag, focus and zoom diagrams.
  Save locally, exchange editable JSON, export SVG/CSV and insert a diagram
  snapshot into a manuscript. See [genealogy modules](docs/genealogy-networks.md).

## 0.3.0-beta.13 — 2026-10-31 (prepared; release gates pending)

- Consolidates nine merged implementation-stabilization stages (PRs #786, #788–#795): core and notes, history, citations, containers, collaboration/review, publication, import/export, capability claims and extension API boundaries.
- Preserves author editing freedom, recursively renders nested publication content, validates ZIP/OMI JSON envelopes and rejects unsafe manifest declarations and forged claims without asserting full conformance.
- Version updates: Studio/Tauri **0.3.0-beta.13**, Windows MSI **0.3.0.13**, Android versionCode floor **1212**, iOS build **25** with numeric iOS version **0.3.0**. The OMI portable format remains **OMI-SPEC-320@0.3.0**.
- Draft OMI-SPEC models are not promoted; **#765, #770, #774 and #271** are explicit open security risk/approval gates. Publication and native store rollout require owner Go/No-Go and exact-commit CI evidence.
- See [beta.13 candidate release gates](docs/release/0.3.0-beta.13.md).

## 0.3.0-beta.12 — 2026-10-30

- Packages the merged native security and installer fixes after beta.11 into new application builds.
- Updates rustls-webpki to **0.103.16**, Tokio to **1.53.3** and the wasm32-only webpki-root-certs dependency to **1.0.10**; adds release-security regression gates.
- Includes tauri-plugin-opener **2.7.2** and tauri-plugin-persisted-scope **2.4.2**.
- Retries macOS DMG packaging only for transient hdiutil resource contention, without recompiling the application.
- Advances Studio to **0.3.0-beta.12**, Windows MSI to **0.3.0.12**, iOS build to **24** (short version **0.3.0**) and Android versionCode floor to **1211**.
- Keeps the portable format at **OMI-SPEC-320@0.3.0**. No database migration is added by this release.
- See [the release notes](docs/release/0.3.0-beta.12.md) for source PRs and distribution steps.

## 0.3.0-beta.11 — 2026-10-24

- Keeps long-document editing responsive by reusing unchanged line measurements and invalidating only edited blocks.
- Renders only the nearby print page guides while navigating, with an overscan buffer around the visible viewport.
- Advances the shared Studio version to **0.3.0-beta.11**, Windows MSI to **0.3.0.11**, iOS build to **23** (short version **0.3.0**) and Android versionCode floor to **1210**.
- Keeps the portable manuscript format at **OMI-SPEC-320@0.3.0**.
- See [the release notes](docs/release/0.3.0-beta.11.md) for packaging identities and deployment steps.

## 0.3.0-beta.10 — 2026-10-24

- Improves live publication editor responsiveness for long manuscripts by measuring print layout and footnotes in short, cancellable animation-frame chunks.
- Advances the shared Studio version to **0.3.0-beta.10**, Windows MSI to **0.3.0.10**, iOS build to **22** (short version **0.3.0**) and Android versionCode floor to **1209**.
- Keeps the portable manuscript format at **OMI-SPEC-320@0.3.0**.
- See [the release notes](docs/release/0.3.0-beta.10.md) for packaging identities and deployment steps.

## 0.3.0-beta.9 — 2026-10-24

- Improves Linux deep-link registration, lookup and unregistration error handling, and removes only this app's MIME association.
- Includes the returned Dutch and Polish translations across the shared Studio interface and research modules.
- Advances the shared Studio version to **0.3.0-beta.9**, Windows MSI to **0.3.0.9**, iOS build to **21** (short version **0.3.0**) and Android versionCode floor to **1208**.
- Keeps the portable manuscript format at **OMI-SPEC-320@0.3.0**.
- See [the release notes](docs/release/0.3.0-beta.9.md) for packaging identities and deployment steps.

# Changelog

Notable changes to Open Manuscript Studio are documented in this file.
Application release numbers are independent from the version identifiers of
the portable OMI document model and individual renderers.

## Unreleased
## 0.3.0-beta.7 — 2026-10-20

### Native applications and layout

- Packages all merged updates since beta.6 for web, Windows, Linux, macOS and Android, and updates iOS build metadata.
- Keeps the Android WebView and embedded EuroOffice controls inside the usable viewport above system navigation, with compact floating editor controls.
- Uses compact responsive desktop settings, wrapping language choices and balanced document-menu controls.

### External editors and recognition

- Adds standalone EuroOffice documents and recoverable save snapshots, with revision-bound final saves that cannot overwrite a newer document head.
- Adds Transkribus page-image recognition in the Critical text edition module, named public-model browsing, explicit credit consent and reviewed transcription insertion with source/rights metadata.
- Persists paid recognition request identities so interrupted/unknown submissions are not automatically resubmitted.
- Adds Preview ODT import/export with bounded ZIP validation and explicit source-attribution loss diagnostics.

### Localization and accounts

- Loads interface labels from PO-backed catalogs and fixes research-module translation loading in production bundles.
- Adds browser passkey authentication where the secure origin and authenticator are configured; native Tauri passkey handoff remains unsupported.
- Removes the redundant simple text editor while retaining the OMI, visual publication and EuroOffice workflows.

### Version identities and deployment

- Advances the shared Studio version to **0.3.0-beta.7**, Windows MSI to **0.3.0.7**, iOS build to **19** (short version **0.3.0**) and Android versionCode floor to **1206**.
- Corrects the Windows/iOS checked-in packaging metadata that had lagged behind the beta.6 release documentation.
- Keeps the portable manuscript format at **OMI-SPEC-320@0.3.0**.
- Existing servers must apply pending application and identity database migrations and deploy the API before these clients. See [the release notes](docs/release/0.3.0-beta.7.md).

## 0.3.0-beta.6 — 2026-10-11

### Semantic source attribution

- Adds a portable OMI-SPEC-225 relationship from each externally imported visual object to a bibliographic record.
- Reuses an existing matching record or creates a provisional record after the author confirms the source.
- Keeps citation rendering, import-file provenance, and author-declared own-work markers separate.
- Advances the portable manuscript format to OMI-SPEC-320@0.3.0. Studio explicitly rejects unsupported 0.2 files without silent migration.

### Version identities

- Advances the shared Studio version to **0.3.0-beta.6**.
- Advances the Windows MSI product version to **0.3.0.6**.
- Advances the iOS beta build number to **18** while retaining App Store short version **0.3.0**.
- Advances the checked-in Android versionCode floor to **1205**; release builds derive a strictly higher run-specific code.
- Advances the portable manuscript format to **OMI-SPEC-320@0.3.0**.

## 0.3.0-beta.5 — 2026-10-09

### Source review and provenance

- Adds source review before imported references are added to a reference library and before DOCX/PDF manuscript conversions are accepted.
- Preserves per-item origin for imported visual objects, including author-declared own work, without exposing private local filenames.
- Keeps OJS/OMP source attribution visible in editable manuscript projections and expands source-backed research excerpts to additional safe module fields.

### Platform diagnostics

- Shows the Android versionCode in Help alongside the shared application version.

### Reading and study notes

- Adds a bottom study-notes panel that lists only notes anchored to text currently visible in the manuscript viewport.
- Updates the list as the author scrolls, uses only the height needed up to half of the usable screen, and scrolls overflow within the panel.

### Version identities

- Advances the shared Studio version to **0.3.0-beta.5**.
- Advances the Windows MSI product version to **0.3.0.5**.
- Advances the iOS beta build number to **17** while retaining App Store short version **0.3.0**.
- Advances the checked-in Android versionCode floor to **1204**; release builds derive a strictly higher run-specific code.
- Keeps the portable manuscript format at **OMI-SPEC-320@0.2.0**. No schema or container-contract change was included in that release.

## 0.3.0-beta.4 — 2026-10-07

### Research modules

- Adds nine discipline-focused modules for history and archives, religious texts,
  critical text editions, corpus linguistics, musicology, cultural heritage,
  social research methods, legal sources and research reproducibility.
- Gives each module its own help coverage and portal-scoped research workflows,
  including source discovery and citation-aware manuscript research.

### Version identities

- Advances the shared Studio version to **0.3.0-beta.4**.
- Advances the Windows MSI product version to **0.3.0.4**.
- Advances the iOS beta build number to **16** while retaining App Store short
  version **0.3.0**.
- Advances the checked-in Android versionCode floor to **1203**; release builds
  derive a strictly higher run-specific code.
- Keeps the portable manuscript format at **OMI-SPEC-320@0.2.0**. No schema or
  container-contract change is required.

## 0.3.0-beta.3 — 2026-09-29

### Authoring and Word export

- Exports anchored OMI notes as linked Word footnotes by default and preserves
  explicit endnotes as Word endnotes.
- Formats inline note markers as superscript references and separates them from
  note text; unanchored notes remain clearly identified in an appendix.
- Shows spaces, non-breaking spaces, tabs, line breaks and paragraphs when
  non-printing marks are enabled.

### Collaboration

- Adds persistent, manuscript-scoped chat for accepted collaborators, with
  server-side checks for active membership and message validation.
- Completes localization and cancellation/reopen actions for collaboration
  invitations and shared-editing controls.

### Publication and interchange

- Separates standard DOCX, semantic HTML5 and PDF outputs, and distinguishes
  print PDF from the visual publication editor and styled HTML web view.
- Restores template-based exports with their block order, typography, citation,
  front matter, notes, headers, footers and page-number settings.
- Improves JATS 1.4 figure, image-package and accessibility output.
- Repairs InDesign IDML package structure and orders its required entries for
  compatibility.
- Clarifies the portable OMI ZIP package and single-file OMI JSON choices, and
  makes Export formats the single OMI-package download action while Tools
  handles preparation, integrity and verified opening.
- Keeps DOCX, PDF, HTML5, JATS, OMI and DTP exports available without removing
  their existing functions.

### Version identities

- Advances the shared Studio version to **0.3.0-beta.3**.
- Advances the Windows MSI product version to **0.3.0.3**.
- Advances the iOS beta build number to **15** while retaining App Store short
  version **0.3.0**.
- Advances the checked-in Android versionCode floor to **1202**; release builds
  derive a strictly higher run-specific code.
- Keeps the portable manuscript format at **OMI-SPEC-320@0.2.0**. No schema or
  container-contract change is required.

## 0.3.0-beta.2 — 2026-09-28

### Live manuscript collaboration

- Enables invitation-authorized Yjs manuscript collaboration in the production
  Studio. Invited authors gain access only after explicitly accepting their
  invitation in Studio.
- Adds an in-Studio invitation inbox so authors can review and accept pending
  manuscript invitations without relying on e-mail.
- Shows collaborator names and distinct colors beside live cursors and remote
  selections.
- Persists shared document updates and reconnects collaborators through the
  single-node collaboration service; the existing manuscript file format and
  save/import/export paths remain unchanged.
- Keeps review change tracking in the peer-review workflow, separate from live
  co-editing.

### Version identities

- Advances the shared Studio version to **0.3.0-beta.2**.
- Advances the Windows MSI product version to **0.3.0.2**.
- Advances the iOS beta build number to **14** while retaining App Store short
  version **0.3.0**.
- Advances the checked-in Android versionCode floor to **1201**; release builds
  derive a strictly higher run-specific code.
- Keeps the portable manuscript format at **OMI-SPEC-320@0.2.0**. No schema or
  container-contract change is required.

## 0.3.0-beta.1 — 2026-09-24

### Scholarly authoring and publication layout

- Adds section-level ruler controls with tab stops, columns and text-to-table
  conversion, together with consistent zoom behavior in HTML5 and print-layout
  publication editing.
- Adds an InDesign-compatible paragraph-style system with expanded paragraph
  controls and live rendering.
- Improves responsive space usage and sizes short numeric/fixed-length input
  fields to their expected content instead of stretching them across the form.

### Editorial workflow and publication assurance

- Adds Studio-native submission, editorial handling and peer-review workflow for
  journals and publishers that do not use OJS or OMP, while keeping OJS/OMP
  authoritative when those integrations are used.
- Adds native peer-review assurance and revision-bound website publication
  metadata, and completes editor assignment persistence for the native inbox.
- Reduces unnecessary work in large live-publication documents while keeping
  source-state changes immediate.

### Reusable references

- Adds an account-level personal reference library whose bibliographic records
  can be reused across multiple manuscripts.
- Copies selected records into each manuscript as portable OMI bibliographic
  snapshots so documents remain self-contained.
- Lets authors choose which uncited works appear in a document bibliography;
  cited works remain automatically included.
- Carries the same selection through semantic HTML, JATS, custom exports and
  Studio-native review snapshots.

### Localization and release metadata

- Applies the maintained supplemental multilingual translation queue and keeps
  the new publication/reference surfaces responsive on mobile.
- Advances the shared Studio version to **0.3.0-beta.1**.
- Advances the Windows MSI product version to **0.3.0.1**.
- Advances the iOS marketing/build identity to **0.3.0 / 13**.
- Raises the checked-in Android versionCode floor to **1200**; release builds
  derive a strictly higher run-specific code.
- Keeps the portable manuscript format at **OMI-SPEC-320@0.2.0**; no mandatory
  manuscript migration is required.


## 0.2.0-beta.4 — 2026-09-21

### Cross-platform catch-up and mobile stabilization

- Adds one shared cross-platform interface-language registry covering all 49
  Google Play locale entries. Regional English, Spanish, French and Portuguese
  store locales map to canonical Studio UI locales; Chinese variants remain
  distinct. The existing Irish and Maltese locales are retained, yielding 47
  selectable UI locales across web, desktop and mobile builds. Newly exposed
  locales without reviewed PO catalogues currently use the English reference
  fallback.

- Keeps the persistent mobile Studio header visible above the full-width Account
  workspace and removes the duplicate Account-local logout action; logout
  remains available only in the persistent top header.

- Makes the Account workspace use the full mobile viewport width, removing the
  side gutter/backdrop and constraining account cards and profile content to
  the phone width without horizontal overflow. The duplicate in-panel mobile
  close button is removed; the persistent top Account control becomes the only
  mobile close control while Account is open.

- Isolates the full-screen mobile manuscript navigation from the currently
  mounted workspace so sticky toolbars, popovers, and editor controls cannot
  bleed through the menu. External workspaces such as Lists, OMI Agents,
  Integrations, and Help now also open correctly as the first menu selection.

- Replaces the horizontally scrolling manuscript navigation on phone-sized views
  with a full-window grid. Horizontal scrolling is prevented; vertical scrolling
  remains available when the menu items exceed the available height. Selecting
  a workspace dismisses the navigation and reveals that workspace.

- Keeps interface language and logout controls in the persistent top header row,
  alongside menu, OMI Home, and personal account. Opening the manuscript menu
  from the editor now shows navigation only and does not implicitly activate
  Document; closing it returns to the unchanged editor workspace.

- Reorganizes the Studio header into two persistent rows: manuscript menu, OMI
  Home brand, and personal account stay in the top row at every responsive
  width, while editing, search, insert, save, language, and logout controls
  remain in the secondary row. Native mobile moves Account from bottom
  navigation to the permanent top row as well.

- Makes the OMI/Studio brand in the desktop and mobile header a keyboard-accessible
  Home control, matching the explicit Home action in manuscript navigation.

- Allows a personal profile to store separate encrypted OJS and OMP API keys
  for multiple publishing installations. Credentials are selected by provider
  and exact normalized installation URL; existing single OJS/OMP keys migrate
  automatically into the new collection.

- Keeps the current Studio workspace active when the manuscript navigation is
  opened and closed. Returning to the editor is now an explicit localized Home
  menu action instead of an automatic side effect of closing navigation.

- Collapses manuscript-menu navigation after choosing any workspace, including
  Help, Lists and Integrations. A header toggle reopens it without losing the
  current view; desktop and mobile content reclaim the navigation space.

- Shows the document selection toolbar after completed text selections,
  including delayed native touch selection and selection-handle changes.
  Scrolling repositions the menu instead of dismissing it; Escape, outside
  clicks and collapsed selections still dismiss it, while toolbar fields keep
  their focus and selection.

- Keeps live-publication page boundaries visible across the full sheet width,
  including while editing on mobile, with clearer outlines and wider page gaps.
  The mobile print-layout status and zoom controls wrap within the viewport.

- Places live-publication footnotes at the bottom of the sheet containing their
  reference, reserving space during pagination and preserving manuscript note
  numbering. Long notes continue on subsequent sheets; endnotes remain at the
  end. Layout recalculates after edits, zoom changes and font loading.

- Adds direct WordPress and generic website/newsletter publishing from the
  semantic HTML5 publication path. Personal credentials remain encrypted
  server-side; WordPress uses application passwords, preview/approval precedes
  external writes, and repeated sends update the same external post.

- Removes the obsolete native-mobile bottom navigation bar now that manuscript
  navigation and Account access live in the persistent top/menu surfaces. The
  editor reclaims the released viewport area and respects the device safe-area
  inset at the bottom.

- Adds a Word-style zoom control to normal manuscript editing: 50–200%,
  minus/slider/percentage/plus controls, one-click 100% reset, a compact mobile
  magnifier trigger, and device-local persistence without changing OMI
  manuscript data.

### Release metadata

- Advances the shared Studio version to **0.2.0-beta.4**.
- Advances the Windows MSI product version to **0.2.0.4**.
- Keeps the iOS marketing version at **0.2.0** and advances the experimental
  iOS build number to **12**.
- Raises the checked-in Android versionCode floor to **1100** and reserves
  beta.4 workflow-generated release codes above that floor.
- No OMI manuscript-format migration is required by this application release.

## 0.2.0-beta.3 — 2026-09-20

### Final stabilization beta

- Establishes this release as the final planned beta before the 1.0 release
  candidate, with Route A feature scope frozen around the already implemented
  authoring, review, publishing, identity and native-client capabilities.
- Removes the manuscript title from the application header so long titles no
  longer compress or collide with the Studio brand and global controls.
- Adds explicit central OMI-account, institutional OIDC and local Studio
  sign-in paths while keeping document and role authorization local to each
  Studio installation.

### OMI lifecycle and publication fidelity

- Adds a canonical all-features reference manuscript covering the portable OMI
  model and a real browser lifecycle gate for open/import, edit, save, close,
  reopen and export.
- Distinguishes portable-model completeness from publication-format fidelity:
  the all-features corpus must be blocked by the JATS publication release gate
  when fallback-only semantics would otherwise be silently reduced.
- Adds deterministic readiness evidence around the reference-manuscript
  lifecycle and existing publication release gates.

### OJS Stable acceptance

- Promotes the tested OJS integration baseline to a release-blocking Stable
  acceptance matrix for OJS 3.5.0-4 and 3.5.0-5.
- Verifies signed editor/author/reviewer launches, replay protection,
  double-anonymous reviewer projection, assignment-scoped file access,
  required native review forms, native recommendation persistence and
  separation of author-visible versus editor-only review feedback.
- Keeps OMP 3.5.x explicitly Preview; shared test infrastructure does not
  silently promote OMP to the OJS Stable support tier.

### Security, accessibility, recovery and distribution

- Adds a release-hardening gate for portable credential exclusion, identity and
  integration trust boundaries, native-auth return allowlisting and updater
  integrity.
- Adds desktop and mobile browser accessibility regression checks for labelled
  controls, accessible dialogs, image alternatives, duplicate IDs, tabindex
  policy and keyboard operation.
- Adds a real browser crash/session recovery round trip backed by IndexedDB.
- Adds Windows MSI install/uninstall, Linux DEB install/uninstall plus AppImage
  extraction, and Android APK package/signature checks to the native build
  matrix.
- Physical Android install → update → uninstall acceptance completed
  successfully on the recorded Redmi Note 13 Pro+ 5G reference device.

### Release metadata

- Advances the shared Studio version to **0.2.0-beta.3**.
- Advances the Windows MSI product version to **0.2.0.3**.
- Keeps the iOS marketing version at **0.2.0** and advances the experimental
  iOS build number to **11**.
- Raises the checked-in Android versionCode floor to **1050**, matching the
  latest Google Play upload for **0.2.0-beta.2**; the beta.3 Play build must use
  a strictly higher run-derived versionCode.
- No OMI manuscript-format migration is required by this application release.

## 0.2.0-beta.2 — 2026-09-19

### OJS/OMP publication workflow

- Replaces the legacy HTML-only publication transfer with the shared
  `omi-publication-artifact/1` protocol for provenance-bound HTML, validated
  JATS XML, print PDF and interactive PDF artifacts.
- Discovers destination-supported formats and size limits before transfer and
  keeps personal OJS/OMP editorial credentials server-side.
- Preserves native OJS galley and OMP Publication Format/proof semantics instead
  of flattening both systems into one generic upload model.
- Adds the native OMP Studio client for capability discovery, author revision
  upload, assignment-scoped reviewer attachments, review-form responses and
  `review-result-v2` writeback while keeping OMP authoritative for workflow
  completion and editorial decisions.
- Keeps OJS and OMP reviewer/author access bound to the concrete submission,
  assignment, review round and allowed file stages, with regression coverage for
  double-role accounts and cross-assignment/cross-round access.

### Reference management and scholarly metadata

- Adds a reference-manager integration layer with RIS, BibTeX and CSL JSON
  interchange, bulk import, deduplication and linked-record refresh support.
- Adds Mendeley OAuth integration with allowlisted callback handling and
  server-side redirect validation.
- Expands PKP-compatible contributor and submission metadata used by OJS/OMP,
  including structured contributor identity, affiliations, ORCID-compatible
  fields and conflict-of-interest metadata.
- Preserves given and family names separately so publication typography can
  format author names without losing contributor identity structure.

### Editing and interface

- Removes developer-facing implementation wording and placeholder/example text
  from end-user publication forms.
- Fixes paragraph-type changes that could move the selection to the end of the
  document and preserves the active paragraph after block-type changes.
- Removes the duplicate extended-metadata panel and keeps the publication
  metadata surface aligned with the PKP integration model.

### Security, compatibility and testing

- Adds OMP 3.5 native integration contract tests and full PKP E2E coverage for
  capability discovery, reviewer/author role boundaries and server-side
  writeback.
- Hardens OAuth callback redirects and native PKP workflow identifiers instead
  of trusting browser-supplied remote destinations or file associations.
- Keeps OMP 3.5.0-4 compatibility through feature detection where later PKP
  application APIs are unavailable.
- No OMI manuscript migration is required by this application release.

### Release metadata

- Advances the shared Studio version to **0.2.0-beta.2**.
- Reserves Android versionCode **1031**.
- Advances the Windows MSI product version to **0.2.0.2**.
- Keeps the iOS marketing version at **0.2.0** and advances the iOS build number
  to **10**.

## 0.2.0-beta.1 — 2026-09-18

### Validated publication pipeline

- Adds full offline **NISO JATS 1.4 Article Authoring / MathML 3 DTD**
  validation with a pinned local schema package and hardened XML trust boundary.
- Adds a machine-readable OMI → JATS conformance matrix and publication release
  gates so known semantic-fidelity fallbacks block release even when the XML is
  technically DTD-valid.
- Adds an offline **JATS4R** publication profile for the Article Authoring
  surface emitted by Studio, with release-blocking errors and advisory
  warnings.
- Adds deterministic JATS, semantic HTML and PDF publication-build provenance
  through portable `.omi-build.json` sidecars containing committed revision,
  state/profile digests, exact artifact SHA-256 and renderer identity.

### PDF and HTML artifacts

- Replaces the standard browser print-dialog PDF path with pinned
  **Vivliostyle CLI 11.0.4** server-side artifact generation.
- Keeps print/archive and interactive PDF behavior separate while rendering
  both through the same controlled paged-media pipeline.
- Fingerprints the exact self-contained HTML supplied to Vivliostyle for PDF
  provenance.
- Makes semantic HTML ZIP output reproducible by deriving package timestamps
  from the committed manuscript revision.

### Scholarly publishing metadata

- Adds the publication-venue registry and reusable publication-venue metadata
  workflow for integrated scholarly publishing destinations.
- Improves JATS contributor, affiliation, ORCID/ROR, permissions, licence and
  accessibility-oriented output required by the new validation profiles.
- Keeps private review/editorial annotations outside publication-facing JATS
  note output.

### Release quality and platform hardening

- Extends the 1.0 readiness evidence with JATS validation, JATS4R profile
  checks, publication release gates and a real Vivliostyle PDF smoke render.
- Strengthens Android release preparation, modern UI configuration and version
  code handling.
- Advances the shared application version to **0.2.0-beta.1**.
- Reserves Android versionCode **1030**, advances the Windows MSI product
  version to **0.2.0.1**, and advances the iOS marketing/build identity to
  **0.2.0 / 9**.

### Compatibility

- No OMI manuscript migration is required by this application release.
- OJS and OMP integration packages remain independently versioned.
- JATS4R validation is intentionally scoped to Studio's current Article
  Authoring output and does not claim to replace the complete official JATS4R
  Schematron validator.

## 0.1.1-beta.1 — 2026-09-15

### Google Play and Android release

- Advances the visible Studio version to **0.1.1-beta.1** after
  Google Play **0.1.0-beta.10**.
- Reserves Android versionCode **1025**, above the previously uploaded
  versionCode **1024**.
- Keeps the Android version name and build number consistent across the
  npm, Cargo and Tauri release metadata.

## 0.1.0-beta.9 — 2026-09-12

### Google Play and Android compatibility

- Includes the Play-specific update channel: Play builds open Google Play for
  updates and omit the APK installation permission; direct APK builds retain
  the verified native updater.
- Includes 16 KB link alignment for the arm64-v8a and x86_64 Studio libraries.
- Android Release verifies the actual AAB permissions, versionCode, 64-bit ELF
  alignment and 16 KB packaging before Play upload.
- Advances Android versionCode from 1010 to **1011**, above previously uploaded
  versionCode 1009. The displayed version is **0.1.0-beta.9**.
- Synchronizes npm, Cargo and Tauri versions, Windows MSI version 0.1.0.11,
  and iOS build number 8.
- The Android release must pass its artifact checks and device testing before
  rollout. Android edge-to-edge warnings remain a separate follow-up.

## 0.1.0-beta.7 — 2026-09-12

### Author signatures

- Fixed verified ORCID identity lookup to use the Identity database, matching
  the ORCID sign-in and linking flow.
- The owner confirmed the complete ORCID, passkey registration and manuscript
  revision signing flow on Android Chrome. This is a web-client acceptance
  check; the new packaged Android build still requires its own smoke test.

### Packaging

- Aligned application and installer versions for this beta.
- Set Android versionCode to 1007 so beta builds can advance beyond the
  semver-derived 1000 used by version 0.1.0. Confirm the highest code in Play
  Console before uploading if any build has been numbered manually.
- The ORCID correction requires an updated Studio API; client installation
  alone does not update a self-hosted server.

### Android authentication

- Added the Google Play App Signing certificate to the verified Android App
  Link association alongside the direct-release certificate.
- Replaced the browser-specific Android ORCID fallback intent with the
  registered `openmanuscript://auth` scheme, improving the return to Studio on
  Redmi/Chrome devices.

## 0.1.0-beta.6 — 2026-09-09

### Account lifecycle and privacy

- Added permanent, user-initiated Studio account deletion with explicit
  confirmation and safeguards for the final institutional or central owner.
- Removed account-scoped sessions, profiles, integration credentials, cloud
  metadata and submission records while retaining shared scholarly history
  only through an anonymized disabled principal.
- Added a responsive account-deletion interface for web, desktop and mobile.

### OJS and OMP launch continuity

- Preserved pending OJS and OMP manuscript launches while users authenticate,
  including password and federated sign-in returns.
- Added localized sign-in guidance and bounded tab-scoped token recovery
  without weakening launch signatures, permissions or server-side expiry.
- Added browser regression coverage for delayed launch consumption and
  automatic manuscript opening after authentication.

### DOCX import fidelity and performance

- Preserved Word content controls in document order and retained text boxes,
  note-only paragraphs, tables, images, notes and inline semantics across the
  standard and monograph import paths.
- Corrected generated-index cleanup while preserving exact index-entry
  locations.
- Reduced large-document memory pressure by caching the DOCX source buffer and
  replacing serialization-based revision cloning with detached structural
  cloning.
- Added complex DOCX integration fixtures and revision-detachment regression
  coverage.

### Compatibility

- No OMI document migration is required. OJS and OMP integration packages
  remain on their independent release lines.

## 0.1.0-beta.5 — 2026-09-08

### Direct publishing integration

- Added direct author submission from Studio to configured OJS and OMP
  installations with stored submission receipts and localized guidance.
- Opened imported OJS articles as standalone studies and preserved first-launch
  manuscripts during session restoration.
- Restored the production `/api` integration prefix and documented the complete
  direct-submission workflow.

### Android and release quality

- Added the native Android package-installer handoff for verified Studio
  updates.
- Aligned Android SDK, signing and release-build configuration and extended
  CodeQL analysis to the Tauri Android Kotlin sources.

### Compatibility

- No OMI document migration is required. OJS and OMP integration packages
  remain on their independent release lines.

## 0.1.0-beta.4 — 2026-09-07

### Updates and navigation

- Added cross-platform update notifications for hosted, desktop and mobile
  Studio clients, including GitHub release fallback when signed updater
  metadata is unavailable.
- Simplified Studio navigation to a one-step menu on desktop and mobile while
  preserving the same-position close control and responsive behavior.

### PDF and print export

- Added independent publication-content and PDF-behavior choices: typeset
  publication or neutral editorial manuscript, combined with print/archive or
  interactive PDF output.
- Preserved clickable internal and external links in interactive PDFs while
  removing active hyperlinks from print/archive output.
- Exposed the same PDF choices in the general Export panel and the publication
  print/export panel with regression coverage.

### Release engineering

- Made published releases immutable in CI: later `main` builds can no longer
  retarget an existing release or replace its downloadable assets.
- Release publication now requires the release tag to resolve to the exact
  build commit; a pre-existing release is never patched or uploaded with
  `--clobber`.
- Hardened current-release promotion so it only promotes a release whose tag
  resolves to the workflow run's exact source commit.

### Compatibility

- No OMI document migration is required. OJS and OMP integration packages are
  released separately on their own version lines.

## 0.1.0-beta.3 — 2026-09-05

### PKP workflow integration

- Added disposable, native OJS and OMP 3.5 workflow environments covering
  editor, author and double-anonymous reviewer launches.
- Verified assignment-scoped reviewer files, required native review forms,
  typesetting corrections, author-visible and editor-only feedback, and
  signed Studio-to-PKP writeback.
- Restricted OMP reviewer projections to the assigned study and excluded
  parent-monograph, sibling-study and contributor identity data.

### Documents and interface

- Added direct creation flows for OMI studies and monograph or edited-volume
  documents with editable title-page metadata.
- Improved the responsive login, menu, editor and footer layout across phone,
  desktop and packaged application views.
- Added Wiki links and updated specification-facing navigation.

### Compatibility

- No OMI document migration is required. OJS and OMP integration packages are
  released separately on their own version lines.

## 0.1.0-beta.2 — 2026-09-03

### Editing and navigation

- Added a full-screen live publication editor with a compact, Word-like top
  ribbon and dropdown panels on desktop and mobile.
- Kept long manuscripts visually continuous while retaining structured OMI
  sections, stable block identities and semantic editing in the background.
- Improved document navigation, paragraph splitting and current-study note
  handling without flattening scholarly structure.

### Publication design

- Added configurable print pages, mirrored margins, gutters, bleed, crop
  marks, running headers and page-number starts.
- Added language-aware, optional print hyphenation with lazy-loaded language
  modules and per-paragraph language support.
- Added InDesign-like paragraph styles with “Based on” inheritance, “Next
  style”, reusable definitions and portable block assignments.
- Replaced manually typed font-family fields with dropdowns and added
  permission-gated discovery of installed system fonts. Available Light,
  Medium, Semibold, Bold, Black and italic faces now appear as an
  InDesign-like font-style list, with searchable live type samples and a
  portable fallback catalog.
- Changed live pagination so ordinary paragraphs continue line by line onto
  the next page. Explicit keep rules and heading widow/orphan behaviour remain
  available where required.
- Preserved paragraph-style assignments in semantic HTML and print exports.

### Proofreading and peer review

- Added Word-like tracked changes, exact insertion/deletion comparisons,
  accept/reject controls, scoped comments and persisted review state.
- Added color-coded, icon-labelled proofing highlights for insertions,
  deletions, replacements and comments in the editor and peer-review view.
- Added visual typesetting corrections for optional hyphens, nonbreaking
  ranges, forced line breaks, page breaks and paragraph keep rules, each with
  its own color and legend.
- Restricted OJS review workspaces to an anonymous article view and OMP review
  workspaces to the assigned study instead of the parent monograph.
- Kept author and reviewer account identity out of double-blind projections.

### Compatibility

- No OMI document migration is required for this application release. The
  portable manuscript schema and renderer compatibility identifiers remain on
  their existing independently versioned lines.
