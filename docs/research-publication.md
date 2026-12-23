# Reviewed research publication (OMI-SPEC-360)

The family-tree, relationship-network and mechanics workspaces offer
**Prepare public export** and **Prepare public metadata export** separately from
the existing full project, exchange-format and diagram downloads. The new
workflow is local and materializes separate JSON; it does not upload data to a
website, send a project to the application server, or publish a manuscript.

1. Open a validated, locally saved project. A graph with unsaved drafts or an
   unresolved cloud conflict cannot be reviewed. Resolve the project first.
2. Select metadata fields, graph entities and relationships, or mechanics result
   rows and columns. Initially nothing is selected. Graph labels have separate
   per-record inclusion controls; relationships require both selected endpoints.
3. Choose **Preview exact output**. Inspect the complete JSON text, the
   structured preview and the output SHA-256. Only the displayed artifact is the
   candidate for release; review identifying text and relationship topology.
4. Explicitly approve the exact preview, then choose **Save approved public
   JSON**. The download or native save dialog receives those exact bytes.
   Selection changes, project updates, closing the review and project switching
   invalidate outstanding approval or make a pending export fail its guard.
5. The separate **Save private review evidence** action asks for confirmation
   before saving a private file with the exact source and decision strings
   (`sourceText`, `decisionText`). Never publish or share that file. No
   private evidence is automatically appended to the public file.

The existing full backup/CSV/GraphML/GEXF/SVG downloads and manuscript insertion
are unchanged. Their data scope is different, and a public JSON review does not
approve those other outputs. The embedded-manuscript network is not reviewed
as a portable project by this workflow.

## Reference compatibility and scope

The producer targets the independent reference profiles in [OMI #421](https://github.com/open-manuscript-initiative/omi/pull/421)
(metadata) and [OMI #422](https://github.com/open-manuscript-initiative/omi/pull/422)
(graph and result table). Its private decision binds the current project ID,
exact SHA-256 digests of the source and artifact, audience, and selection, plus
the exact resource identity for a resource projection. JSON is serialized once
for the preview and the same exact string is used for download. In the native
save dialog the currentness guard runs again before the write. A native linked project cannot be used as the publication or evidence destination.

## Select table and chart rows in batches

The source row filter searches the displayed row number and the first five
cells. **Select matches** and **Deselect matches** apply across pages and
preserve rows outside the filter. An empty filter matches all rows.
An addition that would exceed 500 selected rows leaves the selection intact.
Tables append new rows in source order after existing choices. Charts retain
source order throughout. Column selection remains explicit.

## Review all selected records

Use the page selector or search the public output before approving it.
Row numbers refer to positions in the public file and stay fixed when
filtering. Graph entities and relationships have separate searches and
page controls. Searches match public field values, including public IDs.
They cannot find private notes, omitted labels or unselected cells.

The chart follows the visible table rows. Pie and donut charts group all
other selected rows into the last legend entry so the denominator stays
fixed. Other charts can change scale between pages. The additional sector
exists only in the preview.

Search and paging leave the exact JSON, digest and approval unchanged.
Saving includes every selected record, even when the search has no matches.
For a table or chart, **Keep only matching rows** narrows the selection to
all public matches across pages. This action is available for a nonempty
proper subset. Pie and donut charts require at least one positive matched
value. The grouped sector is never a selectable row.

Undo restores the selection before the last batch action until the next
selection edit. Both a batch change and undo clear the preview and approval.
Review and approve the new output before saving either file.

## Verify a saved export

Open the same saved project revision and, for mechanics, select the reviewed
case. Choose **Verify saved export**, select the public JSON and the separate
private review evidence, then choose **Compare with current project**.
The Studio checks the exact source snapshot, rebuilds the recorded selection
and compares the original Studio decision and public bytes. Even a change to
an omitted private note can invalidate a review. Keep both files unchanged.
A mismatch calls for checking the files and project revision or making a
fresh review. Verification neither imports the private data into the project
nor restores approval. Both files stay on the device.

### Require a fingerprint when verifying an export

Under **Verify saved export**, select the public JSON and the private
evidence. Enable **Also require a matching source fingerprint**, select
the private fingerprint, and choose **Compare with current project**.
Studio checks the original pair and the current source. It then compares
the fingerprint and rechecks the source after reading the file.

The third file is mandatory while this option is enabled. Replacing a
file or changing the option clears the result and the action to reuse
the selection. If the fingerprint differs, check the project revision
and the original file. A successful check allows a new review with the
verified selection. It never restores consent. The two-file workflow
remains available with the option off.

### Did a project edit change the selected public data?

Open the edited project and use **Verify saved export** with the original
public file and private evidence. Leave **Also require a matching source
fingerprint** off for this comparison. With that option enabled, a source
mismatch stops verification before any impact report.

Studio checks the historical pair in memory. If the project ID matches, it
compares the original selection with the same fields, records or result
positions in the current revision. Studio never loads the old project into
the workspace or runs a calculation from the evidence.

- Changing an omitted note can leave the selected public data unchanged.
- Editing a selected title or label changes the public data. The report
  lists affected metadata fields or counts graph changes and shows up to
  ten positions per list, starting at 1. Positions follow the original
  selection order and cannot establish anyone's identity. Values stay hidden.
- If the graph resource descriptor changes, a selected record disappears
  or a selected value falls outside the public profile, Studio cannot
  safely reconstruct the selection. Check the project and files locally.

In all three cases the source check still fails. Start a fresh review,
select the data again and approve the new preview before publishing.
The independent OMI checker offers the same comparison with
`--source-impact public.json PRIVATE-review.json PRIVATE-current-source.json`
and numbers graph and matrix positions from zero.

#### Changes to a table or chart

For a result from the same run or linked manuscript block, a manual edit
to a selected cell changes the public data. Editing only an omitted
column can leave it unchanged. Studio reports the number of changed cells
and up to ten positions in selection order, starting at 1. It also flags
changes to column labels, units and chart type when the binding still
matches. Values and labels stay out of the report.

Positions describe the selected output. Inserting a row can shift later
records. The comparison preserves exact cell strings, so `2.00` and `2`
are different. A missing selection or invalid chart prevents comparison.
If the same complete selected rows occur equally often in a different
order, Studio says that only their order changed. Expand the details to
see which positions differ. A change to a heading, unit or chart type
prevents this message. So does swapping just the years while keeping
the corresponding names fixed. The OMI reader returns `rowOrderOnly: true`
for the same case under `--source-impact`. Check the chart again, especially
when the order determines how a line connects points. Omitted data can
still have changed. The previous approval remains invalid.

For matching by key, compare two public exports instead.

Studio rebuilds mechanics results from the open project and requires
the same source resource and case. A different run binding, linked block
or mechanics case stops comparison. In a linked block the binding also
includes the header and chart type. A change to either therefore requires
a fresh review without a detailed report.

### Family trees, relationship networks and project metadata

After the recorded decision and open project pass verification, Studio
compares the saved public file with the exact output rebuilt from the
project. For metadata, the summary identifies added, missing and modified
fields among title, description, language and keywords. Changing the order
of keywords counts as a modification.

For a graph, read the entity and relationship counts from approved to saved.
Studio counts differences at overlapping positions and shows the first ten
changed positions in each list, starting at 1. It identifies changes to
record type, relationship endpoints, directionality, parentage and certainty.
It also distinguishes a new, omitted or edited label. A new label may
expose a name. Inspect the file locally before deciding what to publish.

Numbers belong to the individual export. A person at position 2 may move
after another person is inserted. Never infer identity from these numbers.
A missing endpoint, an ancestry cycle or a private field prevents detailed
comparison. Reports omit names, identifiers and field values. Formatting
changes still fail the exact byte check. A difference report cannot
restore a selection or grant approval.

### Tables and charts

For a table or chart with a valid decision and current source, a byte
mismatch can also show changed dimensions, chart type, heading or unit
positions, and a count of changed cells in the overlapping area. The first
ten positions use one-based **public** row and column numbers, excluding
headings. Comparison is positional, so a moved row may affect several cells.
The report displays no values from the supplied file. Malformed structures
and byte differences with identical decoded values remain mismatches.

For a matrix mismatch with the same ordered column labels and units, expand
**Compare rows by key**. Select one or more public columns that identify a
row together, such as place and year. The comparison preserves JSON types,
case, whitespace and leading zeros. A null, blank or duplicate key on either
side stops pairing and identifies the first affected public row on that side.

A saved chart must also have the same chart type and at least one data row.
Studio checks labels and every series using the preview rules, including
rows beyond the first ten differences. Labels must be text. Series values
must be finite numbers stored as strings. A decimal comma permits one or
two fractional digits without an exponent. Pie and donut charts require
nonnegative values and at least one positive sector. If a row fails this
check, Studio keeps the positional summary and identifies the first
affected public cell when possible. Key comparison stays unavailable.
Table cells retain their original scalar types.

The list gives the approved and saved row numbers and changed column numbers,
ten entries per page. Insertions and removals do not affect the ordering of
shared keys. A row whose rank among shared keys changed can also have changed
cells. Editing a key counts as one removal and one addition. The key choice
is local to this comparison and clears when either file is replaced. Matching
rows by key never changes byte verification or enables selection reuse.

### Start a fresh review after an exact match

Choose **Start a new review with this selection**. Studio rebuilds the
source from the open workspace and checks the project ID, source kind,
complete snapshot and applicable resource descriptor again. If a private
note or an unselected resource changed after verification, repeat the
check against the correct revision. Studio never opens a project from
the private evidence file.

| Export | Editable choices copied into the new review |
| --- | --- |
| Family tree or network | Selected entities and relationships in their original order. All label checkboxes start off, including previously published names. |
| Graph or mechanics metadata | Selected field names in their original order. The current project supplies the values. |
| Result table or chart | Selected row and column IDs in their original order. |

Check the choices, opt in to any labels you want to disclose, then create
a new exact preview. Approve that preview before saving either output.
A new review starts without a preview or consent. Ordinary exports still
start with an empty selection. Even a graph without names may identify
people through their relationships.

### Independent verification

#### Save the complete current review source

Open **Prepare public export** or **Prepare public metadata export** and
expand **Offline source check**. Choose **Save private review source**.
Confirm only if you can keep `PRIVATE-current-source.json` confidential.
No selection or approval is needed. The unencrypted snapshot includes
omitted data such as notes, original imports, other project resources or
unselected cells. Use the smaller private fingerprint when a digest is enough.

Studio rebuilds the open review source and saves its exact UTF-8 bytes.
Changing the workspace invalidates the action, including while a native
file dialog is open. The file contains no new approval. Keep it outside
public folders, repositories and CI. The snapshot is specific to the
review source and may include a temporary calculation result.

For an earlier code result, a fresh review can have a different envelope
timestamp. After an exact match, choose **Start a new review with this
selection** to preserve that timestamp and rebuild the live data. Otherwise
use the impact comparison for the same run binding. Never copy the source
from the old evidence as a substitute for checking the current workspace.

#### Save a compact private fingerprint

1. Open **Prepare public export** or **Prepare public metadata export** for
   the same project and resource as the saved pair. In mechanics, select
   the same case. No selection, preview or approval is required.
2. Expand **Offline source check**, choose **Save private source fingerprint**
   and confirm. Save it separately from the public JSON and private evidence.
3. In the OMI specification repository, run the following command locally.

```sh
node scripts/review-studio-publication.mjs --check-fingerprint public.json PRIVATE-review.json PRIVATE-source-fingerprint.json
```

Studio rebuilds the source from the current workspace and checks it again
before delivery. The file contains a format and version, the UTF-8 byte
count and SHA-256 digest of the complete review source. It contains no
project text, selection, identifiers or decision. Keep it private because
it can link copies of the same source. Saving it does not grant approval.

`SOURCE_FINGERPRINT_MATCH` means the saved pair passed verification and
the fingerprint agrees with its source. Even an omitted note can affect
the result. If the check fails, confirm the revision and the three files.
Do not reformat the fingerprint. Its origin and freshness still matter.
A fingerprint copied from old evidence cannot establish the current state.

Code tables and charts use a timestamped envelope. For a previous run,
verify the pair in Studio and choose **Start a new review with this
selection** before saving the fingerprint. This retains the envelope time
while rebuilding the data from the current run. Starting an unrelated
review can change the timestamp even if all displayed cells are identical.

#### Check the current source before making a public export

Open **Offline source check** in the review editor, choose **Private
source fingerprint (JSON)** and select **Check fingerprint against current
source**. This works even with an empty selection. A match concerns only
the source. It cannot verify a publication or restore a saved selection.

Use the original fingerprint file (up to 256 bytes). Adding whitespace
or a final newline changes the file. If the project changes during the
check, reopen the review. For a saved code result from an earlier review,
use the three-file verification above to retain its original envelope time.

With a separate exact review source available, the corresponding OMI
command is

```sh
node scripts/review-studio-publication.mjs --check-source-fingerprint PRIVATE-current-source.json PRIVATE-source-fingerprint.json
```

#### Resolve a fingerprint mismatch

Both the standalone check and the optional third file in **Verify saved
export** use the same diagnostics. Follow the first applicable message.

| Message | What to check |
| --- | --- |
| Unsupported fingerprint | Choose the original compact fingerprint JSON. A project, a public export and private review evidence are different files. |
| Different formatting | Use the original download. Opening and saving JSON in a text editor can change a newline, encoding or field order. Other differences may also exist. |
| Different byte count | Check the project revision, resource and mechanics case. The count covers the full private source in UTF-8. |
| Same byte count, different digest | Compare the revisions locally, including unselected fields and private notes. Replacing a name with one of equal length can produce this result. |

These messages do not reveal file contents, counts or digests. They cannot
tell which file changed. An unreadable or oversized file has its own error.
If the workspace changes during the read, reopen the review and repeat the
check. A failed comparison never enables selection reuse.

#### Compare the full source bytes

The OMI reference reviewer can verify a pair against the snapshot inside
the evidence. For an independent check against a current private snapshot,
run from the OMI specification repository with its dependencies installed.

```sh
node scripts/review-studio-publication.mjs --check-current public.json PRIVATE-review.json PRIVATE-current-source.json
node scripts/review-studio-publication.mjs --source-impact public.json PRIVATE-review.json PRIVATE-current-source.json
```

The third input must be the exact UTF-8 bytes of a current Studio review
source, obtained independently. A portable project with different formatting
can differ byte for byte. Mechanics results include a temporary result
resource and code results use a run-specific envelope. Copying the old
`sourceText` out of the evidence cannot establish freshness. If an independent
snapshot is unavailable, use **Compare with current project** in Studio.
Keep both private inputs local. A match cannot authenticate a reviewer,
establish legal authorization or prove remote publication.

## Profile limits

Mechanics uses the selected case's existing calculator output as an ephemeral
`org.example.result-table` snapshot. The private snapshot contains the original
project and result resource, but the public artifact contains only selected
column headings, units and cells. It does not persist the experimental resource
type into the durable project or make it a general Studio import format.
The fixed machine-generated result matrix is converted only if numeric tokens
can be retained exactly. This is not a solver assessment or a claim that the
result can be used without its methodology or appropriate professional review.

## Code editor results

Successful runs can save the full, unfiltered console output as local text.
The optional **Publish and verify** panel is available on a table or chart
in the active entry file, including standalone runs. Resolve other drafts
first. Plain text, editing, local execution and insertion remain independent.

A temporary inline project binds the language, program, project files in run
order, input keys and raw output by digest. Private evidence retains the
complete result matrix. Keep it private. Readback reuses only the recorded
envelope time and rebuilds all data from the current run. A matching rerun
can be checked without restoring approval. This checks the selected Studio
cell strings, not the correctness of a calculation or the fidelity of parsing
the original console text.

Tables use the existing result-table profile. Charts keep selected rows and
columns in source order and require the first label column plus numeric series.
The public JSON carries the chart type and data, excluding titles, captions,
styles, formulas, source and run identifiers. Function plots export sampled
values only. A JSON chart is a data projection, not a rendered image.

### Stored manuscript results

Open the source block and expand **Linked results**. Choose the stored
table or chart to review its plain cell values, including manual edits.
No program runs. This uses the same selection, preview, approval and JSON
profiles as the live output. A matching pair confirms the reviewed data
and selection only. It cannot establish how the values were calculated.

Use **Verify saved export** on the same linked result. A separate digest
binds the manuscript, source and result IDs, applied run record, dependency
keys and digest, and header or chart interpretation. Neither file includes
the raw binding. The private file contains all cells, including omitted data.
Live-run and stored-result evidence are deliberately distinct.

Apply or discard drafts first. Manual links, missing run records, stale
dependencies and inconsistent runs require an explicit refresh. Switching
results, collapsing the list or editing the source clears the review.
Document and editing permissions are checked again at delivery, including
after a native save dialog.

The resource review profile also bounds each project/resource identifier to
256 UTF-16 code units. A project outside this narrower profile can remain
editable and use eligible metadata export; its resource projection is refused.

Reference graph and result-table profiles support bounded selections (1,000
entities, 2,000 edges, 24 columns, 500 result rows) and bounded input/decision/
artifact bytes. Source graph topology and labels may still identify people;
selecting a record is not proof of permission to disclose it. Recognizable URL
forms in selected text are rejected, but the check cannot detect every secret
or identify all sensitive data. This workflow does not claim anonymization,
authorization enforcement of an external publishing service, or full
SPEC-360 conformance.

The UI supplies Hungarian, German and English copy with English fallback.
The project observation suite includes the synthetic publication model tests.
The existing desktop Chromium family-tree regression now exercises the
selection, preview, approval, exact downloads and verification of saved
files at both desktop and narrow viewport widths.

## Reproduce the SPEC-360 interoperability samples

The synthetic generator exercises Studio preview, explicit approval and
private evidence serialization for eight fixed examples. It reads no user
files. Run from the Studio root with dependencies installed.

```sh
node --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs tests/fixtures/studio-publication-pairs.ts > studio-publication-pairs.json
node --test --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs tests/research-project.test.ts
```

Compare the generated file with `tests/project-publication/studio-publication-pairs.json`
in the OMI specification repository. Run that repository's
`node --test tests/project-resource-publication.test.mjs` to check the pairs
independently. Both suites pin the same digest of the compact array and use
the same 15 saved-chart cases and 24 graph and metadata cases. Review any byte changes before updating the
fixtures. Never substitute actual research projects or private review files.

### Automated Studio and OMI checks

On pull requests to main, pushes to main and manual observation runs,
Studio resolves OMI main to a full commit and checks out both repositories
with read-only access. To repeat the check, place the OMI checkout in
`../omi`, install the locked dependencies in both repositories and run
the following from Studio with Node 24.

```sh
node --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs scripts/check-publication-exchange.mjs
```

The 63 checks cover six shared fixture files, one byte-for-byte comparison
of the generated collection, and seven checks per export pair. These cover
current bytes, fingerprints, omitted and selected edits, altered output,
rejected decisions and private markers. The report in
`.generated/publication-exchange.json` records both revisions and individual
outcomes. Only that report is retained by this job. The website distinguishes
this partial SPEC-350 self-assessment of SPEC-360 publication behavior from
the local suites. No production project or external provider is exercised.

The distinct **Compare selected row order with OMI v1** step runs when
OMI supplies the matching synthetic fixture. To reproduce it with the
sibling OMI checkout above, run:

```sh
OMI_COMPARE_ROW_ORDER=1 node --test --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs tests/research-publication.test.ts
```

The two copies of `row-order-v1.json` must match exactly. A missing
reference on an older OMI branch yields a skipped CI step, never a pass.
