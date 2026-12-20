# Studio discipline module framework

## Scope

A Studio module adds an optional research workflow for one or more disciplines.
The module system is separate from OMI manuscript semantics: modules may use
Studio services and external providers, but must not change the OMI document
model merely to store module-specific state.

The built-in modules are Studio features, opened through Studio's navigation; we do not maintain them as standalone apps or independently deployable interfaces. Module project data remains separate from manuscript content and may still be exported where documented.

The framework provides provider-neutral manifests, a validated in-process
registry, contribution slots, capability declarations, and two-level activation.
The Studio menu opens a module manager and hosts the built-in discipline
modules. The current catalog covers history and archives, religious texts,
critical text edition, corpus linguistics, musicology, archaeology and cultural
heritage, social research methods, legal sources, and research reproducibility. Their specific
workflows are described in the catalog below. Most discipline workspaces persist
in browser storage and provide JSON export; the server stores module activation
preferences separately by user and workspace. The Musicology parser accepts
uncompressed MusicXML, ignores external DTD identifiers, rejects entity
declarations, and does not render notation. Modules do not load remote code.

## Built-in module catalog

The initial catalog includes these modules:

| Module | Disciplines | Current scope |
| --- | --- | --- |
| History and archives | History, archival studies | Search Europeana and NARA, and navigate official archival portals including Italy's 2026 Archivi Nazionali unified portal, eLevéltár, the Vatican Apostolic Library and BeWeB. Historical SIUSA access remains available separately. |
| Religious texts | Theology, religious studies | Search Sefaria's Jewish text and commentary library live, display short excerpts with citation and edition metadata, and link to Bible, Qur'an, and Buddhist text portals. The first embedded full-text connector covers Sefaria only. |
| Critical text edition | Philology, classical philology, literary studies, philosophy | Manage transcriptions, textual variants, manuscript witnesses, critical apparatus, and digital editions; search philosophy and textual-studies scholarship in OpenAlex. |
| [Palaeography and handwriting recognition](../palaeography.hu.md) | Palaeography, history, philology, archival studies | Compare verified letterforms, ligatures, abbreviations, words and signs across folios and scribal hands. Search a line, page or range of up to 25 PDF pages locally with examples of one hand and form variant. Review candidate crops against the original. Rotate individual scans or PDF leaves in quarter turns while keeping source anchors unchanged. Detect rows on a page or column and correct their order and frames. Estimate line counts and gap positions locally from distinct bands or recurring ink density in dense handwriting. Adjust the count or insert, move and remove individual dividers before applying the preview. Straighten a selected column with a suggested or manually adjusted slope and curvature; keep source pixel coordinates and store strip geometry from project version 6. Version 7 adds editable word and letter group boundaries. Locally rank candidates by independent verified examples, visually similar corrections and word pairs from other verified lines of the same hand. A confirmed neighbour can resolve a close match. The adaptive preview leaves ambiguous parts open and can only insert an unverified draft into an empty line. Full-page transcription detects missing lines on the current scan or PDF leaf, respects saved geometry and hands, and prepares drafts locally for empty rows. Review each line against its crop, correct gaps and resume saved drafts. Optional local letter recognition scores alternative segmentations of unseen words against verified letters, ligatures and groups of the same hand. Temporary examples can be derived from aligned verified text on the current page and verified lines on one chosen teaching leaf. Inspect individual matches against the image and their source coordinates. Ambiguous regions remain gaps. Apply the review to the line editor before saving. Assemble line drafts from up to 12 verified keys of the same hand, choosing between competing readings and reviewing each fragment before insertion. Trace selected ink to SVG. Portable projects include drafts, while text export and manuscript insertion use verified text only. |
| Literary studies | Literary studies, comparative literature, narratology, poetics, reception studies, digital humanities | Catalogue works/editions, annotate exact quotations, examine word frequencies and concordances, record intertextual relations, and export project JSON or annotation CSV. |
| Corpus linguistics | Linguistics | Search corpora, produce concordances, align texts, and annotate linguistic features. |
| Musicology | Musicology | Import uncompressed MusicXML, catalog musical events, and link score events to recording timestamps. |
| Archaeology and cultural heritage | Archaeology, archaeometry, material culture, art history, museum studies | Document sites, contexts, stratigraphy, finds, samples and source records; describe heritage objects with provenance, rights and images; annotate image regions; search Pleiades, ARIADNE and Open Context. |
| Social research methods | Social sciences, behavioral sciences, economics | Record research design and ethics notes, maintain a variable codebook, and code selected transcript passages. |
| Legal sources | Law | Record jurisdiction, citations, dates, status, source links, and dated text versions; compare two saved versions side by side. Search EUR-Lex directly and open portal-scoped web searches for InfoCuria, the UN Treaty Collection, Roman law, and Vatican canon-law sources. External results are not imported. |
| Research reproducibility | Natural sciences, engineering | Link publications to versioned datasets, code, methods, software, supplements, repositories, persistent identifiers, licenses, and checksums. |
| Spatial research and GIS | Geography, GIS, spatial humanities | Register georeferenced objects, edit point coordinates, and import/export GeoJSON FeatureCollections while retaining declared coordinate reference information. No reprojection or map tile service is provided. |

| Experimental and laboratory research | Physics, chemistry, biology, materials science, agriculture, engineering, earth sciences | Organize investigations and studies with samples/materials, protocols, instruments/calibration, assays, measurements with units/uncertainty, and raw or derived artifacts. Profiles add agriculture field/plot/season, engineering system/design/test conditions, or geoscience sampling location/stratigraphy/coordinates. Search OpenAlex, USGS ScienceBase, INSPIRE-HEP, PubChem, and GBIF. |

Experimental and Laboratory Research uses an OMI module JSON schema with a versioned Investigation → Study → Assay structure. It supports physics, chemistry, biology, materials-science, agriculture, engineering, and earth-science profiles; sample/material registers; protocol steps; instrument and calibration records; measurements with unit, uncertainty, time, and instrument links; raw/derived/code artifacts; and local SHA-256 calculation. It does not upload selected local files or claim to serialize official ISA-Tab. Project records are stored in browser storage and can be imported/exported as module JSON.

Spatial Research and the combined Archaeology and Cultural Heritage module save project records in browser storage with portable exports. GeoJSON import preserves supported Point, LineString, Polygon, and Multi* geometry coordinates; the coordinate reference system is recorded as project metadata and is not transformed. Archaeology records group contexts and finds under one site/project and do not replace a formal excavation database. The combined module keeps the previous archaeology and cultural-heritage workspaces separate internally and preserves both storage keys when opening them together.

The History and Archives entry has on-demand Europeana Search API and U.S.
National Archives Catalog searches, plus a direct link to the official
eLevéltár archival search portal for Hungarian holdings. Europeana results link
to their Europeana record and, where available, the source institution; NARA
results link to the original catalog record. eLevéltár search opens in the
provider's portal because no supported public API endpoint has been confirmed.
The Vatican Apostolic Library is available as a link to its official online
catalogue, which includes archive and manuscript holdings; it opens at the
provider because no supported public search API has been confirmed.
**Italy — Archivi Nazionali (27 October 2026).** The History and Archives
module now makes ICAR's new unified [Portale Archivi Nazionali](https://archivinazionali.cultura.gov.it/it/)
the primary Italian entry point, replacing the obsolete SAN portal URL. The
provider's verified public pages are linked by archival entity and workflow:
[archival holdings](https://archivinazionali.cultura.gov.it/it/patrimoni-documentari),
[archival/documentary units](https://archivinazionali.cultura.gov.it/it/unit%C3%A0),
[explore resources, advanced search and finding aids](https://archivinazionali.cultura.gov.it/it/esplora-le-risorse),
and [Sala studio](https://archivinazionali.cultura.gov.it/it/sala-studio)
for institution-operated reading-room reservations and consultation/reproduction
requests. The portal covers descriptions of Italian state, public and private
archives; digital objects are available only where linked. Parts of the reading-room
workflow can require the researcher's own authentication and institution approval.

These are **external provider navigation links**, not a working embedded
search API or automated digital-item import. A stable, documented public
programmatic search contract has not been verified, and the module does not
scrape results, persist external credentials, assume reproduction rights, or
claim that every described archival record has digital images. Researchers
should retain the custodian institution, archival fonds/series, reference
code, provider record URL and reuse conditions when citing or inserting
material. SIUSA remains in the selectable list as a *legacy* catalogue; saved
source visibility preferences are not reset. The Italian portal is visible
by default only for newly created source selections.

Official announcements: [ICAR, 27 October 2026](https://icar.cultura.gov.it/archivio-notizie/notizia/nasce-il-portale-archivi-nazionali-un-unico-accesso-al-patrimonio-archivistico-italiano);
[Archivi Nazionali portal](https://archivinazionali.cultura.gov.it/it/).

BeWeB links to the Italian Episcopal Conference's archival catalogue, which
describes holdings from participating diocesan and other ecclesiastical
institutions; coverage depends on the institutions that have published data.
It opens at the provider and does not import or mirror catalogue records.
These sources do not cover every archive or replace a provider's catalogue.

The Religious Texts module searches Sefaria's library on demand through its
public search API. It displays short excerpts, citations, edition and language
metadata, and links each result back to Sefaria. The panel also links to Bible,
Qur'an, and Buddhist text portals; those are external searches, not embedded
Studio connectors. Sefaria documents public API access without API keys. Texts
are requested live and are not mirrored.

Critical Text Edition stores project metadata, manuscript witness descriptions,
text loci, edited readings, variant types, and editorial notes in browser
storage. It builds an apparatus from witness readings and supports project JSON
import/export plus TEI XML download. Browser storage is device-local; use JSON
export for backup or transfer. Review and validate the TEI output against the
project's target schema before publication.

Literary Studies (`org.omi.literary-studies`) is a distinct interpretive workspace, not a replacement for Critical Text Edition or Corpus Linguistics. The versioned project JSON stores works (creator, genre, date, edition, language, source, rights and text), UTF-16-offset anchored quotations, categories, researcher interpretations, evidence and intertextual relations. The text editor detects stale annotations after source changes and can reanchor only unique exact matches; ambiguous matches require manual review. The panel provides Unicode word-frequency counts, a bounded concordance, text-file import, and JSON/CSV export. Content remains in the browser's per-user/workspace local storage; it does not synchronize or verify source metadata. The manuscript excerpt projection includes only unchanged quotations with a nonempty source citation, never research interpretations or arbitrary project data. TEI P5 full-text export, IIIF manuscript alignment, automated distant reading, machine translation and provider searches are future integrations, not implemented features.

Corpus Linguistics stores corpus metadata, text documents, character-offset
annotations, and manually aligned parallel passages in browser storage. It
provides Unicode-aware concordance search with context, case and whole-word
options; annotation categories for part of speech, lemma, morphology, named
entities, semantics, and other labels; DOCX, TXT, and MD text import; project
JSON import/export; and CSV export of the current concordance. Browser storage
is device-local; use JSON export for backup or transfer. Additional disciplines can add modules through the same manifest and contribution system.

The Statistical Analysis module imports CSV/TSV datasets and converts measurement records from Experimental Laboratory project JSON into an analysis table. It calculates descriptive summaries, t-based confidence intervals, Welch's independent two-group t-test, one-way ANOVA, and ordinary least-squares simple linear regression. Its JSON report records the dataset, selected variables, methods, results, and caveats. Calculations run in the browser and data stays in local workspace storage; this initial implementation does not replace R/Python, assumption diagnostics, power analysis, nonparametric methods, or multiple-testing correction.

The combined Archaeology and Cultural Heritage workspace links to Pleiades, ARIADNE and Open Context searches. ARIADNE provides an aggregated archaeological catalogue; Open Context exposes a read-only search portal. These searches open at the provider and do not copy records into Studio. The Social Research Methods workspace also provides live ERIC search for education research. Experimental and Laboratory Research provides selectable live searches in INSPIRE-HEP (high-energy physics literature), PubChem (chemical compound records) and GBIF (biodiversity occurrence records). Search results stay inside the module with bounded bibliographic or record metadata and a link to the provider's individual record. The provider selection is stored per user, workspace and module. Queries are sent only after an explicit search action; protocol, ethics, participant and manuscript fields are never transmitted. Search records are not copied into the OMI manuscript automatically. Rights are displayed only when the provider supplies an explicit rights value; full-text availability is not treated as a reuse licence.\n\nThese discipline workspaces are research aids and do not verify legal validity, resolve authorities, or provide shared storage. Legal Sources does not ingest external search results; researchers record and verify primary-source links themselves. MusicXML import covers uncompressed XML files.

The ERIC, INSPIRE-HEP, PubChem, GBIF, OpenAlex and USGS ScienceBase connectors do not require API credentials in the current implementation. OpenAlex searches scholarly works across disciplines; ScienceBase provides USGS data releases and catalog records. Their public APIs are called from the Studio server using fixed HTTPS endpoints; the application does not proxy arbitrary URLs or store provider responses as manuscript content.\n\nConfigure the server-side module allow-list with `STUDIO_ENABLED_MODULES`, the
Europeana key as `EUROPEANA_API_KEY`, and the read-only NARA key as
`NARA_CATALOG_API_KEY`. Neither key may be exposed in
frontend configuration. Searches are on demand; catalogues are not mirrored. The NARA search displays the attribution notice required by its API terms.

## Module manifest

A module has a stable qualified ID, semantic version, supported module API
version, host translation keys, optional discipline IDs, required capability
IDs, and declared contributions. The host validates manifests and rejects
duplicate IDs, invalid identifiers, duplicate contributions, and unsupported
API versions.

Contribution slots in API version 1 are:

- `workspace-home`: an entry on a research workspace landing page.
- `workspace-tools`: an action or tool exposed in a workspace.
- `research-navigation`: a module destination in research navigation.

Translations stay in Studio's locale system. Manifests refer to translation
keys rather than shipping untranslated user-facing strings.

## Activation and authority

There are two separate decisions:

1. An installation administrator enables a module for the Studio installation.
2. A researcher activates an enabled module for a specific workspace.

The shared resolver expresses those states for UI and policy evaluation. The
installation operator controls the allow-list through the server-side
`STUDIO_ENABLED_MODULES` setting. User selections are stored in the Studio
database by authenticated user and workspace ID, with revision checks to avoid
stale updates. The client imports existing browser selections once when no
server preference exists. Current module scopes are user-owned; shared-workspace
membership is not yet part of the module authorization model.

The server checks the installation allow-list, the authenticated user's
workspace-scoped active-module preference, and the module's declared capability
on every protected operation. A successful check creates a request-scoped
execution grant and writes an audit event without storing the external search
query. The external search routes use the versioned `/api/v1/modules/...`
namespace. Capability declarations describe the operation being requested;
they do not grant access by themselves. Preference writes use a monotonically
increasing revision and return a conflict for stale updates.

## Loading and integration rules

Version 1 registers trusted modules in Studio's own source tree. A registry
entry is metadata only; module code remains part of the reviewed Studio build.
Do not evaluate arbitrary JavaScript, HTML, or remote bundles from a manifest.
When third-party distribution is considered, it needs a separate signed,
sandboxed extension design and a security review.

A module should integrate through named contribution slots and provider-neutral
service interfaces. It must not import another discipline module's internals,
access Prisma or databases directly, or put service credentials in OMI files.
External archives and other providers belong behind server-side connectors;
provider credentials and authorization stay server-side. Every external provider
or record link in a module must open in a new tab or window with
`target="_blank"` and `rel="noopener noreferrer"`, so the researcher keeps the
Studio workspace open.

## Manuscript contribution and data boundary

The editor's **Insert module section** action inserts only the module's localized
title and description. A separate **Select saved excerpt** action reads the
supported local module project only after the researcher opens it, exposes
allow-listed fields for explicit selection, and requires a non-empty source,
exact excerpt/source preview and an acknowledgement before inserting a visible
source line. The current typed projections cover verified diplomatic readings with their
source, scribal hand and pixel coordinates, critical-edition lemmas,
corpus documents, musicology events, cultural-heritage descriptions, legal-source
versions, reproducibility notes, spatial-feature notes, archaeological contexts,
laboratory protocol steps and the social-research methodology. Transcript,
participant, coding and ethics fields are never projected by this action. The
source may be edited by the researcher; Studio does not independently verify
that bibliographic claim. Other modules retain section insertion until they
have a reviewed projection. No action serializes raw project JSON or copies
arbitrary fields. Existing manuscript sections are unaffected.

Research workspace records remain separately owned, locally stored module data.
Their current project JSON downloads are user-initiated backups or transfers;
they are not OMI manuscript snapshots and do not acquire OMI-SPEC-320
compatibility guarantees. Browser storage may be cleared, unavailable, or
device-specific. Users should retain an explicit export for important records;
sensitive projects require an appropriate storage and retention policy.

The excerpt projection uses the existing OMI source-attribution contract. Each
non-empty excerpt paragraph and its label links to a provisional bibliographic
record containing the exact source approved by the researcher. The visible
source line remains editable; the relation is an author-confirmed derivation
claim, not an independently verified bibliographic citation. A label is an
ordinary formatted paragraph, so insertion does not create a new manuscript
section. Blocks, record and relations are staged together in the same revision
batch. Continuous editing removes relations for deleted blocks, retains them in
revision history, and recovers them when ordinary undo restores the same
non-tombstoned block ID and the bibliographic target still exists. The portable
OMI retains the relation and the existing export loss
diagnostics identify formats that cannot represent it. Authorization for
confidential datasets and a versioned cross-module contribution contract remain
follow-up gates before claiming stable module interchange.

Every later module-to-manuscript contribution must declare a typed, versioned
projection with an allow-list of fields, provenance and loss diagnostics.
Every copied excerpt must have a required source record/citation or clearly
identified researcher-authored source, represented in the portable manuscript
and visibly rendered beside the excerpt. Before insertion the researcher must
see the exact text and source together and explicitly confirm both. The projection must exclude confidential or identifying material by
default, validate the resulting OMI blocks, and run through an application
command with undo/revision behavior. A source label by itself does not authorize copying confidential records, and
anonymous projections must not expose participant or reviewer identity. No
module may treat its raw workspace record as Tiptap or OMI content. Review-confidential data needs a separate
authorization and de-identification boundary.

## Follow-up implementation

Add installation-administrator UI for the server-owned module allow-list and
integrate shared-workspace membership when the server workspace model is ready.
Expand the History and Archives module with other provider adapters and add jurisdiction-specific legal-source connectors where official APIs are available.


## Mathematics equations and function plots

`org.omi.mathematics` adds the existing equation authoring feature to the module
catalog, server installation allow-list and per-workspace activation settings.
New equation insertion lives in Modules and Insert → Research modules → Mathematics.
Existing equation blocks remain visible and editable even when the module is off.
The shared EquationEditor provides source entry, MathML preview, diagnostics and
selection-aware templates for fractions, roots, scripts, sums, integrals, matrices,
cases and aligned equations. It inserts the existing portable equation visual block
through `stageInsertBlocks`; no OMI schema changes or separate equation store are added.

The previous handwritten LaTeX parser could silently change mathematical meaning
(combined scripts, operators and unsupported commands). The pinned KaTeX 0.19.0
adapter replaces only that parser: it generates MathML, retains original LaTeX,
uses fresh macro state per call, disallows trusted link/image/HTML commands, and
bounds input length, macro expansion and user-specified sizes. Parse errors are
shown during editing, prevent new insertion, and fail HTML/JATS publication
validation. Exporters continue to consume the same adapter. KaTeX supports a
mathematical subset of LaTeX, not arbitrary packages, documents or symbolic algebra.
No CDN or external rendering service is needed. HTML and JATS renderer versions
advance to `0.1.0-alpha.2` to identify the changed mathematical output.
The JATS XML safety scanner examines brackets only inside the DOCTYPE
declaration, so preserved LaTeX annotations such as `\\sqrt[3]{x}` no longer
trigger a false internal-subset alarm. Actual internal subsets remain rejected.

The Mathematics panel also inserts Cartesian function plots. Its shared editor
can generate literal calls for the Python, JavaScript and TypeScript runners.
Generation never starts a run. A bounded expression parser samples up to four
curves locally. A standard line chart carries the numerical matrix and an
optional `functionPlot` descriptor for formulas, domains and axis labels. Empty
ordinates break paths. The renderer reads saved samples without executing the
source code. HTML and PDF print input embed inline SVG. JATS retains the plot
descriptor and samples in chart media. Linked updates and history restoration
replace the matrix and descriptor together while preserving publication style.

Theorem/proof domain objects, inline editor nodes and symbolic calculation
remain outside this module. External file/clipboard objects still
use the existing reviewed source/provenance import boundary.


Module display order in Settings, Modules and the module insertion menu follows
the localized display title using the current locale's collation. Registry IDs,
installation allow-lists and persisted activation preferences are unchanged.

## Psychology and Medical / Health Sciences

See [health research modules](health-research-modules.md) for structured protocols, instrument descriptions, ethics metadata, local-storage limits and allowlisted manuscript summary insertion. Both modules use the shared statistics workspace rather than introducing another computation engine.


## Research-project ownership reconciliation — 2026-11-15

Genealogy and relationship networks now use the canonical OMI-SPEC-360 Draft 0.1.0
inline-project adapter and an account-scoped selection binding to a project-ID
cache. Other modules retain their documented local formats pending explicit
migration. Opening retains source identity and opaque inline resources; adding
copies only graph records into the destination. Canonical project packages remain
separate from OMI manuscript snapshots. See [ADR-036](adr-036-project-owned-research-data.md)
for legacy recovery, cache failure/undo and the still-planned provider-direct storage
and public projection work. Local writes/downloads are not remote-save evidence.
