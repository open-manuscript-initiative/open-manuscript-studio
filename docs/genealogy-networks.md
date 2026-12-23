# Family trees and relationship networks

Two optional research modules share one project for the signed-in user and
workspace:

- `org.omi.genealogy`: people, parent–child relationships and partners, displayed
  in generations.
- `org.omi.relationship-networks`: the same people plus institutions, places,
  events, kinship, godparenthood, patronage, correspondence, teaching, membership,
  employment and custom relationships.

Enable either or both under Settings → Research modules. Both IDs are part of
the default server installation policy and the server preference validator.
Installations maintaining an explicit `STUDIO_ENABLED_MODULES` override must
include the IDs they wish to offer; the user cannot bypass that policy.

## Editing and diagrams

Add records, select one in the searchable list or diagram, edit its fields and
press Save. Names, alternative names, literal birth/death dates, places, notes
and source references remain editable after import. Relations have their own
sources, notes, start/end dates, direction and assertion status. Parentage can
be unspecified, biological, adoptive, foster or another recorded type.

Recorded/not challenged is not a claim that the information has been independently
verified. Dates are text: circa, before/after, ranges and calendar annotations
are not converted into invented exact dates. Missing records do not create
imaginary relatives. Parent cycles and self-links are rejected; repeated ancestors
in different branches (pedigree collapse) are supported.

Drag diagram nodes, pan the background, zoom, reset layout or focus on a selected
record to a chosen connection depth. Each view retains separate node positions.
The diagram shows at most 200 records; the searchable project and JSON backup
retain all data (up to 10,000 nodes and 30,000 relationships).

SVG exports contain only the currently displayed diagram. CSV exports contain
all relationships, record IDs, labels, dates, notes and source references.
“Insert diagram into manuscript” offers a reviewed SVG snapshot by default.
In the network view, select the editable-network checkbox to embed the complete
graph, including notes, original import files and records outside the displayed
view. Sharing this OMI hands the recipient the embedded data; insertion requires a
separate acknowledgement of that scope. Use the default SVG snapshot when
sharing only the visible figure. After opening an editable manuscript, choose
its figure under **Edit network in**.
Edits update the figure and its embedded graph together. Each inserted figure has
its own block identity and retains its manuscript dimensions.

## Reviewed public export

Use [reviewed research publication](research-publication.md) to explicitly
select project metadata, entities and individual relationships, inspect the
exact projected JSON and approve it before saving. The full editable project,
raw sources, notes and unrelated records are not included in that public file.
The ordinary exchange and editable exports above retain their original scope.

## Gephi exchange

On Android, open **Relationship networks** and use the file field under
**Import GEDCOM / JSON**. Choose a single `.graphml` file from Downloads or
another provider in the system picker. If prompted, confirm the selection.
Review **Entities / relationships** and any warnings in **Import preview**.
Choose **Add to this project** to keep existing records. **Replace this
project** replaces the current graph and asks for confirmation if it contains
data.

To check the workflow, open the [GraphML example](../tests/fixtures/gephi-917-mixed.graphml)
in an empty project. The preview should show **3 / 4**. After adding the
graph, check for **Sárospatak**. The [Android emulator run](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/49096235015/job/151025073461)
exercised the system picker and import on the RC13 pull request. Check other
providers on the devices you support.

Choose a GEXF 1.2/1.3 file, a GraphML file or both Gephi CSV tables in the file
picker. The CSV headers identify the node table (`Id`) and the edge table
(`Source`, `Target`), in either selection order. The preview reports direction,
attribute names and incompatible values. Selecting Add or Replace applies the
preview. Gephi project files can be exported from Gephi using File → Export →
Graph file. Time-dependent data is available in the original XML and has a
static projection in the editor.

Use GEXF ↓ or GraphML ↓ to export the current topology and labels. For a single
source exported to its original format, Studio updates the XML elements in
place to preserve extension elements, typed declarations and time intervals.
When combining sources or converting formats, the export uses the shared graph
fields. The manuscript and the portable project retain the original sources.

## GEDCOM import

Export a `.ged` file from the external genealogy program, preferably as UTF-8.
The importer reads core records from GEDCOM 5.5, 5.5.1 and 7:

- People and structured/alternative names, recorded sex, the first birth/death
  event's date and place, notes (including shared notes and line continuations),
  and source titles/authors/publication details with citation page locators.
- Families, partners, child links and reciprocal individual family pointers;
  marriage/divorce dates, marriage places, family sources and notes.
- Child-family pedigree types, challenged/disproven status, individual adoption
  events selecting one family partner, and individual associations.

Unicode UTF-8 and UTF-16 BOMs are detected. The encoding selector also supports
UTF-16 LE/BE and Windows-1250/1252. ANSI without a known code page is not guessed;
ANSEL is deliberately rejected with instructions to export Unicode from the
source program. GEDCOM input is limited to 8 MiB and 250,000 lines.

Import first shows a preview. Adding remaps internal IDs and never silently
conflates matching names or source-program identifiers. Replacing requires an
explicit confirmation when existing data is present. Undo can restore the
previous project after either operation or after deletion.

This is a core-data importer, not a complete GEDCOM editor or GEDZIP reader.
Photographs, multimedia payloads, all event variants, repositories and custom
program extensions are not modeled as editable fields. The preview discloses
that limitation, and the original decoded source plus original file bytes are
retained in JSON backups. The original file can be downloaded byte-for-byte.
Editing graph records does not rewrite the retained original import. GEDCOM
export is not provided; use editable project JSON for Studio round trips.

Format reference: [FamilySearch GEDCOM specifications](https://gedcom.io/specs/),
including [the version 7 specification](https://gedcom.io/specifications/FamilySearchGEDCOMv7.html).

## Storage and portability

Projects are cached in IndexedDB on the current device under project-ID keys,
within the user/workspace access scope. A separate binding selects the active project. Both mounted module views use one observable store and serialized
transactional writes, so one view cannot overwrite the other's current edits.
Controls remain disabled until the initial read completes. Failed writes leave
in-memory work intact and show a backup warning. A bounded local undo history
is available during the session.

The research dataset is not a shared server database and is not automatically
included in an OMI manuscript. Use **Project cloud file** to connect one project
file in a cloud-synchronized folder or OS file provider. While the module is
open, local changes are written after a short debounce and the file is checked
every three seconds for updates from another device. Reopen the same file on
each device; the provider may take time to propagate it. Export editable JSON
remains the graph-only legacy backup and does not include other project
resources. An OMI file containing the inserted SVG retains the diagram image,
not the graph editor dataset.

### Review simultaneous changes

When both copies change, automatic writes pause. **Compare changes** in the
project file panel shows the last synchronized base, this device and the file
version. The family tree and network views share the same project. Finish
editing open forms in both panels before applying a resolution.

- Independent edits are combined in the preview. Choose a side for each
  conflicting record, field or item. Pending entries show the file value
  provisionally. A deleted record can be selected explicitly.
- Names use unchanged, unique entries as anchors. Ambiguous changes require
  a decision for the whole field. Enable one citation per line only if that
  convention applies to all source fields. Changing modes clears decisions.
  An attribute and its Gephi type stay together, as do relationship endpoints
  and the identity of the relationship. Original imports are compared by ID.
- Use the review buttons or Ctrl+Z and Ctrl+Shift+Z while focus is inside the
  review. The last 1024 decision actions are available in this panel until
  the comparison changes or the panel closes. A changed local project or a
  newer file starts a new review. See the refresh rules below.
- **Apply and sync merge** requires complete decisions and a valid graph.
  Studio rereads the file, stages the result in local project history, checks
  the file again before writing and verifies the saved project. A further
  conflict can leave the staged edit in the workspace. **Undo last change**
  reverses the local merge as one edit. It can synchronize like any other
  change. It cannot retract copies already downloaded by someone else.

### Refresh after another edit to the linked file

Choose **Refresh comparison** while a conflict is open, including during a
partial review. Save a decision file first if you need the full history.
Cancelling, an unchanged file, an unreadable file or an incompatible manual
refresh leaves the current comparison in place. Refresh only reads the file.
Both open panels follow the new version, each with its own previous answers.

When the file changes, the new review starts with every conflict open. This
also applies if Studio detects a new version while trying to apply decisions.
**Review previous answers** offers active choices from the immediately preceding
review when the base, device version and source-line mode are unchanged. Studio
matches the record group, ID, field or item path and all three values, including
absence. An answer to a changed question is excluded even if you previously
chose the side that stayed the same. The counts refer to earlier answers.

Select the answers you want, inspect the preview and choose **Take selected**.
Studio rereads the linked file before accepting. A new review has its own undo
history. Old reset and redo steps stay behind. The usual 4096-conflict and
1024-action limits apply. Switching source mode, editing the local project or
closing the panel discards the suggestions. Earlier decision files still require
the original comparison. Save a new file to continue against the refreshed version.
Synchronizing the project always requires a separate action.

### Automatic local recovery after an unexpected close

In Family tree and Relationship network, the first decision starts an automatic
save on this device. Check the status after changes to answers, focus, undo,
redo or reset. Only a completed save can be recovered. The browser may evict
local data, especially in private mode. Use **Save decisions** for a portable
backup, if storage fails or before changing any of the three versions.

Reopen the same comparison in the same profile, account, workspace and panel.
Choose the same source-line setting. A hint identifies a save in the other mode.
**Review autosave** checks the decision file and the linked project. Inspect
the counts and preview, then **Resume review** or compare and take selected
answers. Studio rechecks both copies before accepting. No answer is applied
automatically. **Apply and sync merge** remains a separate action.

While a previous save awaits review, new edits stay in memory. Cancelling leaves
the save intact. **Delete autosave** removes that copy after confirmation and
leaves current decisions in place. The next edit starts a new save. If another
window changes the save, export current decisions to a file and reopen.

The device keeps one checkpoint per exact comparison and mode in IndexedDB,
including undo and redo, a timestamp and an opaque revision. It contains
linkable fingerprints, no project content, paths or credentials. Treat the
browser profile as private. Copies expire seven days after the last write and
are cleared on the next eligible review. Closing the panel does not erase them.

### Pause and resume a comparison with a decision file

In **Family tree** or **Relationship network**, use **Save decisions** before
closing the panel. Keep the downloaded `OMI-dontesek.json` separate from the
project. It includes the selected conflict, open choices and undo/redo history.
Older decisions remain in the starting state once the 1024-step window fills.
The file contains fingerprints and choices, including undone choices. Keep it
private. The checksum detects damage but cannot identify its author.

Reopen the same linked project and comparison with the same source-line
setting. Choose **Load decisions**, inspect the counts and graph status, then
choose **Resume review**. This replaces only this panel's decisions and history.
Cancel to retain current work. Studio rechecks the linked file before showing
the summary and again on confirmation. Changed versions require a new review.
A paused invalid combination can be corrected after loading. Synchronization
still requires **Apply and sync merge**.

### Recover earlier decisions after a restart

Before closing a review, use **Save decisions**. If the linked file may change,
keep a separate copy of the remote version used for that comparison. **Save
remote copy** asks for confirmation and exports the snapshot shown in the
panel, even if the linked file has since changed. This optional JSON file
contains the entire remote project, including private notes and raw imports.
Keep it private and separate from the linked project and the decision files.
No project content is added to the decision file.

After reopening the same base and device copy in the same source mode, choose
**Recover earlier decisions**. Select the earlier remote project (up to 8 MiB)
and one to eight matching decision files (up to 512 KiB each). **Check files**
reconstructs the old comparison and verifies every decision file against it.
A failed check leaves your work and redo steps intact. A decision file alone
cannot identify which values changed.

Review the counts of distinct earlier questions. Only unchanged questions
with active answers appear as proposals. Take the answers you want using the
usual comparison controls. Existing choices require explicit replacement.
The old history never replaces your current work. Save the updated decisions
separately. Project synchronization remains a separate action.

Studio uses its usual two-space JSON export for the remote copy. If indentation
would exceed 8 MiB, Studio saves compact JSON for recovery in Studio. Exchange
with the offline reviewer requires matching two-space Studio export bytes for
all versions.

### Compare decisions from two reviewers

Keep the first review open, or resume its saved file. Choose **Load decisions**
for the second file and select **Compare decisions**. Both files need the
same base, device version, linked file and source-line mode. Check that the
other reviewer used the same ordering for the two edited copies.

- The list puts disagreements first and shows the actual field or item values.
  Matching answers and current choices left open in the file stay intact.
- **Select only unanswered** replaces the selection with answers to open
  questions across all pages. To change an existing decision, explicitly
  select that row. **Clear selection** leaves the current review untouched.
- Check the remaining questions and graph status. **Take selected** rechecks
  the linked file before applying the selection. A fully decided combination
  that breaks graph integrity cannot be accepted.
- Each accepted answer becomes a separate undoable step in conflict order.
  This clears local redo and retains the most recent 1024 actions. Take up to
  1024 answers per batch. Only active choices transfer from the other file.
  A reset or redo in that file cannot remove or change decisions here.

Use **Save decisions** to keep a combined checkpoint. Project synchronization
still requires an explicit **Apply and sync merge**.

The experimental [decision file format](https://github.com/open-manuscript-initiative/omi/tree/6755afe3e3d05e7460464925f5f95f7222405a6c/tests/project-graph/visual)
supports up to 4096 conflicts and 512 KiB. For exchange with the offline
reviewer use the same three Studio project exports in base, device, file order.
Studio fingerprints each parsed snapshot using its project export encoding
(UTF-8, two-space JSON indentation, LF, no BOM or trailing newline). A manually
reformatted input in the offline reviewer produces a different fingerprint.
The decision file alone cannot restore the three projects or reconnect storage.

### Compare several decision files at once

In **Load decisions**, select two to eight files from the same comparison.
Studio verifies every file before showing any proposals. A damaged, unreadable
or unrelated file stops the whole import. Open one file on its own to resume
its history.

The numbered file list is local to the dialog. Check the numbers beside each
value to see which files chose it and which left the question open. A file name
does not identify a reviewer. **Select unanimous answers** replaces the current
selection across pages and covers only unanswered questions where every file
chose the same side. A majority, a missing answer or a change to your own
choice requires individual review. Select a value to take it, select it again
to deselect it, or select its alternative to switch sides.

Check the preview and choose **Take selected**. The usual undo, validation and
synchronization rules apply. File names and imported history stay out of the
saved decisions.

### Verify a saved project file

After creating a linked project, saving edits or writing a merge, expand
**Verified file write** in Family tree or Relationship network. Studio reads
the selected file again after closing the writer. It compares all bytes,
including the final newline, before recording the size and SHA-256 digest.
A local cache save, opening an existing file or accepting a remote version
does not create a receipt. A changed or unreadable readback stops the update
of the verified base. Inspect both copies before resolving a conflict.

**Save write receipt** rechecks the linked file and exports
`OMI-project-receipt.json`. Store this small JSON file separately from the
project. The fingerprint can link copies of the same file. The receipt contains
no path, title, handle or project content. Studio checks the saved receipt again
on restart and removes it from view when the file changes or is disconnected.
Older links acquire a byte revision on successful observation and a receipt
only on the next verified write.

Open **Check a saved receipt** to compare without importing a project. Select
the saved receipt (up to 64 KiB). Use **Read the linked file** to read the
file again, including during conflict review, or deselect it to choose another
file. Without a link, choose a file directly. Add an independent copy if
available (up to 64 MiB per file). Choose **Check files**. If only the
independent copy matches, preserve it before any recovery. A mismatch can
also mean a legitimate newer edit. No copy is restored automatically.
In the browser edition, **Download separate rescue copy** is offered only when
the independent copy matches the receipt and passes strict UTF-8 and canonical
project validation. It downloads the exact verified bytes as
`OMI-project-rescue.json` without opening a project, clearing pending decisions,
changing the binding or writing to the linked file. Keep the original and the
receipt; reopen the separate copy explicitly and recheck its receipt after
download. A matching receipt alone does not establish structural readability,
freshness, successful download or remote durability. Installed Windows, Linux and macOS editions also offer **Save separate rescue
copy**, using a dedicated native dialog and an unused `.omi-project.json` name.
The native command checks the exact transport size and SHA-256 before opening
the picker, stages and reads back the bytes before atomically publishing a new
name, and has no direct-write fallback. Existing names (including the linked
file) are refused. Unsupported filesystems fail safely. A location or directory
durability warning must not be interpreted as a verified durable save. Android
and iOS retain read-only comparison: provider new-copy semantics and physical
device verification remain separate gates.

The result describes the last read. Repeat the check after external changes.
Changing an input, closing the section or changing the linked snapshot clears
the corresponding result. This check creates no write receipt and changes no
merge choices. Byte comparison itself does not validate project structure; the separate rescue action does.

In the [offline verifier](https://github.com/open-manuscript-initiative/omi/tree/main/tests/project-graph/visual)
choose **Mentés ellenőrzése**. Supply the actual saved project file and receipt.
A new export with different whitespace is a different byte sequence. If available,
add an independently retained original to detect substitution of an older pair.
The receipt describes a selected file at readback. It cannot establish authorship,
freshness, upload completion or remote provider durability.

### Linked project limits

Link only a canonical OMI research project. A file containing a legacy/bare graph,
duplicate JSON members, non-finite numbers or unsafe integers cannot be used
for automatic synchronization. Import older projects explicitly using the
normal import workflow, keep the original and save a new canonical file.
If the linked file becomes invalid, synchronization stops without overwriting
it; disconnect the invalid link and keep editing the local project. If you
need the original numeric lexemes or formatting, keep the original file.

For projects up to 8 MiB of serialized JSON, Studio keeps the last verified
base with the file binding in local IndexedDB. Disconnecting removes that
binding and its base. Older connections need a successful synchronization
before a base is available. If there is no verified base, project identity
or other resources differ, records have been reordered or an added ID
collides, only explicit whole-copy resolution is offered. Save backups
before replacing a complete project.

This integration adapts the [SPEC-360 reference](https://github.com/open-manuscript-initiative/omi/tree/6755afe3e3d05e7460464925f5f95f7222405a6c/tests/project-graph)
to Studio's parsed project objects. JSON formatting is not preserved. The
native/browser file APIs do not expose atomic provider revision checks, so
a narrow simultaneous-write race remains. Avoid editing the same project
on two devices at the same time. File payloads move
directly between Studio and the selected file, never through the Studio API.
This adapter uses OS file providers and synchronized folders, not the separate
OAuth cloud-backup accounts in Settings. Provider-specific direct integrations
with revision-based compare-and-swap remain future work.

The workspace editor has English, Hungarian and German copy. Catalog names are
also localized in the other primary Studio languages, with English fallback.
No private manuscripts or genealogy files are included in the test fixtures.

See [ADR-036](architecture/adr-036-project-owned-research-data.md) for the
project-owned storage decision and the boundary of this synchronization adapter.

## Reviewed manuscript contribution

**Insert diagram into manuscript** first shows the exact SVG snapshot and an
editable source suggestion. Sources are suggested from displayed records/relations,
falling back to imported file names; these labels are not independently verified.
Confirm the source or explicitly declare own research data, then approve that exact
snapshot. Changing the source/declaration resets approval. Changes to the project,
view, active manuscript or section require a new preview.

External data inserts the diagram, adjacent source paragraph, provisional
bibliographic record and `author-confirmed` derivation relation as one reversible
manuscript change. The OMI save/history retains these objects; HTML/JATS retain the
visible source and warn where structured derivation is not supported. An own-work
declaration hides the visible source while carrying the author's declaration and
supplied source internally in a semantic annotation. It grants no peer-review or
verification status. It does not claim the diagram was authored outside OMI.

With the default snapshot option, the full graph, original GEDCOM and private research notes remain in workspace
storage/backup, separate from the reviewed manuscript snapshot. Insertion does not
create ongoing synchronization, overwrite later manuscript edits or restrict author
editing. See [ADR-035](architecture/adr-035-text-box-profile-and-research-diagram-provenance.md).

## Portable project compatibility and local ownership

The project file uses the canonical experimental OMI-SPEC-360 Draft 0.1.0 envelope.
Opening a project preserves its identity, creation timestamp and opaque inline
resources. Adding to the current project copies graph records only and keeps the
current identity; the preview explains the distinction. GEDCOM dataset replacement
also keeps the current identity. The two views always share the selected project.

Old bare graph JSON and the released numeric-version-1 project prototype remain
importable. Conversion requires preview acceptance; the original prototype is kept
inside the migration extension, and original files/legacy browser keys are left
untouched. Unsupported versions/path resources are refused before changing data.
Only single-JSON inline projects are currently supported, up to 64 MiB, 1,000
resources and JSON depth 64, alongside existing graph quotas.

Local package caches are keyed by project identity within the account/workspace
access scope, with a separate selected-project binding. Successful cache writes
precede changing that binding; errors keep the working data and report a local
failure. Other project caches remain retained, and in-session Undo can restore
previous project state. Keep portable backups for cross-device recovery. Local
save/download is not automatic cloud sync or a provider integrity receipt.
