# Check and record a PDF provider's rendering environment (LCC-13e–g and LCC-13j)

The Publication Editor compares a manuscript's font choices and print
settings with the environment declared by a [personal](personal-pdf-export.md)
provider on the web and in supported native apps. The live
[institutional](institutional-pdf-export.md) workflow is web-only.
This check runs on the client before upload. The provider publishes the same small JSON
manifest for every manuscript. It never needs a list of the fonts or print
conditions in the document to perform this check.

## Review a snapshot

Select the print or interactive PDF and view, then open the provider panel
in **Print and visual export**. If you have an approved environment file,
choose it under **Local reference (optional)** before pressing **Prepare
snapshot**. Open **Font revisions and digests** in the **Rendering
environment** report to see the details.

Without a local reference, use the following review rules.

| What Studio finds | What to do |
| --- | --- |
| All requested families appear in the manifest | Review the versions, then use the usual one-time approval. |
| A requested family is absent or the font review is incomplete | Ask the operator to check the fonts, change the document, or explicitly accept possible substitution in the extra checkbox. |
| A legacy provider advertises no manifest | Explicitly accept the unknown environment to continue. |
| An advertised manifest is invalid, unavailable or changed | Studio stops the attempt. Check the provider and prepare a fresh snapshot. |

The [local comparison](../../src/services/pdfEnvironmentReview.ts) reads the
body, note and paragraph styles of the selected publication. It checks text
and text frames on the enabled half-title, series, title, imprint and cover
sheets present in this export. It skips standalone frame layouts, unused
cover drafts and empty cover placeholders. The template can override author
fonts. Otherwise Studio includes author font declarations retained in the
HTML. The editorial view uses Georgia and retained author declarations.
Generic CSS families such as `serif` are skipped. The review flags an
incomplete list if a name exceeds 128 UTF-16 code units or the document
requests more than 128 distinct families.

Matching ignores case, repeated spaces and differences in Unicode NFC
composition. An omitted family might still be installed. Even
when names match, the declaration cannot guarantee a particular face, glyph
coverage, embedding, fallback choice, pagination or visual fidelity. Check
the finished PDF, especially line breaks, footnotes and multilingual text.

When a manifest is available, Studio shows the saved print condition and
standard, or the defaults (FOGRA51 and PDF/X-4), alongside the declared ICC
version and SHA-256 for that condition when available. ICC information is
advisory unless the local reference specifies ICC profiles. Every export
here produces an ordinary PDF without ICC conversion. Use the separate
[print production workflow](../print-production.md) for PDF/X conversion
and validation.

## Require a local reference

Select an approved `omi-pdf-environment/1` JSON file from a trusted source.
Studio reads it locally and never sends the file or its name to the Studio
API or provider. It rejects malformed, empty or oversized files before
making any export requests. A valid reference must fit the
[wire format](#wire-contract) and contain at least one family or ICC profile.
Both the reference and the provider must specify Vivliostyle CLI 11.0.4.

| Reference contents | Requirements for this snapshot |
| --- | --- |
| Nonempty `fonts` | Every requested family must appear in both files with exactly the same set of raw revision numbers. Order is irrelevant. An unknown revision (`0`) or incomplete font check blocks export. Unrelated families are ignored. |
| Nonempty `iccProfiles` | Both files must include the saved or default print condition with the same ICC version and SHA-256. Other conditions are ignored. |
| Both lists populated | Both checks must pass. |

Use an empty `fonts` array for an ICC-only check. The usual font substitution
warning still applies. Use an empty `iccProfiles` array for a font-only
check. That check requires at least one requested family. The displayed
font revisions are rounded for readability. Studio compares the original
integers.

A missing provider manifest or failed reference check stops the export
before upload. The substitution checkbox cannot override it. Selecting
another file or choosing **Remove reference** discards the prepared
snapshot and its approvals. Prepare and review a new snapshot to proceed.

## Save and verify an environment receipt

After a successful personal or institutional web export, download the PDF
and its [verification JSON](publication-build-provenance.md). Choose
**Download environment JSON** to save the reviewed environment as
`<artifact filename>.omi-environment.json`. The browser creates the receipt
locally without another provider request. Each download requires a separate
click. If an unusually long title or identifier makes the build JSON exceed
64 KiB, Studio still offers the PDF and build JSON and explains why the
additional receipt is unavailable.

When the provider supplied a verified declaration, **Download provider
declaration (JSON)** saves the exact bytes reviewed for this export as
`<artifact filename>.omi-provider.json`. This optional download uses the
in-memory copy without contacting the provider again. Save it before
editing the document, changing settings or closing the panel. Legacy
providers without a declaration have no such download.

Unlike the receipt, this file lists the provider's entire declared inventory,
including unused fonts and ICC profiles. Review it before sharing. Keep it
separate from the local reference, which may have different contents.

Keep the three original files together. To check them offline, run the
[verifier](../../scripts/verify-pdf-environment.mjs) from the Studio
checkout with Node 24. For a PDF called `article.pdf`, run

```sh
node scripts/verify-pdf-environment.mjs article.pdf \
  article.pdf.omi-build.json article.pdf.omi-environment.json
```

The verifier checks the PDF bytes, build identity and receipt together.
To check the archived declaration digest, recorded font revisions and
selected ICC profile, append the downloaded file as the fourth argument.

```sh
node scripts/verify-pdf-environment.mjs article.pdf \
  article.pdf.omi-build.json article.pdf.omi-environment.json \
  article.pdf.omi-provider.json
```

Use regular files up to 32 MiB for the PDF, 64 KiB each for the build and
declaration, and 128 KiB for the receipt. An error gives a nonzero exit
status. Check that the files came from the same export and that no program
reformatted the JSON.

### Check the approved input offline

Before confirming export, choose **Save the exact input for local review
(JSON)**. Keep this optional file private. It contains the manuscript HTML
and embedded assets. Store it separately from any files you share.

Append `--input` and the saved file path after the three required files
and the optional provider declaration. For example, for an institutional
export with an archived provider declaration, run

```sh
node scripts/verify-pdf-environment.mjs article.pdf \
  article.pdf.omi-build.json article.pdf.omi-environment.json \
  article.pdf.omi-provider.json --input institutional-pdf-input.json
```

For a personal export, use `personal-pdf-input.json`. Both workflows accept
up to 16 MiB. The verifier checks the original compact request bytes against
`requestSha256`, validates the request format, then checks the UTF-8 length
and SHA-256 of the decoded HTML against the build and receipt. It never
renders or uploads the HTML. Without `--input`, the verifier only compares
the recorded HTML digests and cannot independently check the request digest.

### Receipt format

The [receipt](../../src/services/pdfEnvironmentReceipt.ts) uses UTF-8 JSON
with two-space indentation and one trailing LF. Keep its fields in this order.

| Fields | Meaning |
| --- | --- |
| `protocol`, `provider`, `view` | `omi-pdf-environment-receipt/1`, personal or institutional workflow and editorial or publication view. |
| `buildId`, `buildSha256` | Existing build identifier and SHA-256 of the entire original `.omi-build.json`, including its final LF. |
| `requestSha256`, `rendererInputSha256`, `pdfSha256` | Separate digests of the approved JSON request, the self-contained HTML and the final PDF. |
| `renderer`, `rendererVersion` | Renderer recorded in the build, currently `vivliostyle-cli` and `11.0.4`. |
| `declarationSha256`, `fonts` | Digest of the provider declaration and only the matched families in declaration order, with the original integer revisions. |
| `missingFamilies`, `incomplete`, `substitutionAccepted` | Count of unlisted families, whether the review was incomplete and whether the user accepted possible substitution. A legacy provider gives `null` for both the declaration digest and the count, with an empty font list. |
| `reference` | Scope of the local comparison, one of `none`, `fonts`, `icc` or `fonts-and-icc`. |
| `printPreset`, `iccApplied` | Saved or default standard and condition, with the declared ICC version and digest if available. Ordinary PDF export always sets `iccApplied` to `false`. |
| `receiptSha256` | SHA-256 of the compact UTF-8 `JSON.stringify` encoding of all preceding fields in file order, without the trailing LF. |

Review the receipt before sharing it. Font names and digests can link
exports. It omits unlisted names, unrelated inventory, file paths, the
reference file, provider address, account, job ID and credentials.
The receipt is unsigned. The verifier cannot authenticate the author, attest to the running
worker, establish which fonts appeared in the PDF or certify PDF/X compliance.
Publication approval and provider deployment remain unchanged.

## Compare two declarations locally (LCC-13m)

Open **PDF processing** and expand **Compare PDF environments**. Select
the previous and new provider declarations, up to 64 KiB each. Use the
original `omi-pdf-environment/1` files, not receipts or build records.
The comparison works offline once Studio is open. It does not upload the
files, change the selected processor or authorize a job. Collapse the panel
to clear both selections.

The panel lists added, removed and changed font families and ICC conditions.
Font names follow the same normalization as the export check. Revision order
does not matter. Values are raw fontconfig integers and a question mark
indicates an unknown revision. ICC entries compare both version and SHA-256.
Only declarations for the supported renderer version are accepted.

An unchanged report means the declared inventories agree. It cannot verify
the actual worker, installed font files, glyph coverage or printed layout.
When a file is invalid, the old comparison disappears until you replace it.

## Create a declaration on the worker

Run the [offline inspector](../../scripts/inspect-pdf-environment.mjs) under
the isolated worker's account with its renderer, fontconfig settings and
profile access. Use Node 24 on Linux. Build the server modules first.
The provider's renderer-only build suffices when no ICC profiles are
configured. To inspect ICC profiles, use a full server build from a prepared
checkout with the server dependencies and generated Prisma clients.

```sh
server/node_modules/.bin/tsc -p server/tsconfig.json
```

For each configured print condition, supply the worker's absolute ICC file
path and independently approved SHA-256 pin. For example, FOGRA51 uses
`PRINT_ICC_FOGRA51` and `PRINT_ICC_FOGRA51_SHA256`. The other suffixes are
`FOGRA52`, `FOGRA39` and `PRINTER_CMYK`. The inspector uses
`validatePressIcc` to check the CMYK printer profile header, size and digest.
It includes the profile's version and digest in the public declaration.
Omit both settings for an unconfigured condition.

Choose the exact, case-sensitive family names to publish. For a worker
with EB Garamond and Georgia installed, run the following from the checkout
in the worker environment. Write to a new file and check the exit status
before replacing a working declaration.

```sh
node scripts/inspect-pdf-environment.mjs 'EB Garamond' 'Georgia' > pdf-environment.next.json
```

The inspector checks Vivliostyle CLI 11.0.4 with `resolveRendererVersion`.
It reads fontconfig's `fc-list` output locally and includes only explicitly
requested names. A missing family fails inspection. To omit all font
declarations, use `--no-fonts` as the sole argument. This skips font
discovery and keeps the renderer and configured ICC checks.

Treat every field as public. Review the output before installation. It
contains no font files, ICC payloads or local paths. Keep host inventories,
account details, secrets and manuscript data out of this file.

## Publish and update

Install the reviewed bytes as a regular file readable by the HTTPS service.
Use a canonical absolute path without symlinks. Set the appropriate variable
on the provider and restart it.

| Provider | Environment variable | Route prefix |
| --- | --- | --- |
| Personal | `OMI_PERSONAL_PDF_ENVIRONMENT_FILE` | `/omi/personal-pdf/v1` |
| Institutional | `OMI_INSTITUTIONAL_PDF_ENVIRONMENT_FILE` | `/omi/institutional-pdf/v1` |

The provider loads and validates the file once at startup. An invalid
configured file prevents startup. Regenerate, review, install and restart
after changes to fonts, profiles or the renderer. The provider cannot
detect unreported changes to the worker. Upgrade clients before enabling
the manifest. A configured provider rejects older clients that omit the
digest at admission. To return to legacy mode, unset the variable and restart.

Test with a synthetic document before allowing exports. Compare
`sha256sum pdf-environment.next.json` with the digest advertised by
the provider. In the browser's network panel, confirm that preparation
performs only the two anonymous provider GETs and that switching between
documents does not generate per-family requests. Try an unlisted family
and check that the export waits for acknowledgement.

## Wire contract

The [versioned parser](../../src/services/pdfEnvironmentProtocol.ts) accepts
up to 65,536 bytes of compact UTF-8 JSON, optionally followed by one LF.
It rejects duplicate keys, unknown fields and unsupported versions.
The `omi-pdf-environment/1` record contains the renderer name and version,
up to 128 distinct font families and at most one profile per condition.
Each family lists 1–32 distinct unsigned 32-bit fontconfig revision numbers.
The inspector records an unavailable revision as zero. Each ICC record
identifies the condition, ICC version (2.x.x or 4.x.x) and lowercase SHA-256.

This compact example illustrates the shared manifest and reference format.
The revision numbers and all-zero ICC digest are synthetic test values.
Use verified worker data for deployment.

```json
{"protocol":"omi-pdf-environment/1","renderer":"vivliostyle-cli","rendererVersion":"11.0.4","fonts":[{"family":"EB Garamond","versions":[65536,98304]}],"iccProfiles":[{"condition":"fogra51","version":"4.3.0","sha256":"0000000000000000000000000000000000000000000000000000000000000000"}]}
```

1. A provider with a declaration adds `X-OMI-Compute-Environment` to
   `GET {prefix}/capabilities`. Its value is the 64 lowercase hex digits of
   SHA-256 over the **exact file bytes**, including the final LF if present.
2. The browser requests `GET {prefix}/environment` on the same origin. It
   checks the response header, body digest, format and renderer. These two
   GETs carry no credentials, user ID, source, requested family names or
   document digest. The provider can see the browser Origin and network
   metadata. The personal workflow rechecks the capabilities header before
   admission.
3. Both clients send the reviewed digest on the authenticated job `HEAD`
   and single `PUT`. The browser requires the `HEAD` response to echo the
   reviewed digest before sending the source. A removed declaration cannot
   silently turn a reviewed job into a legacy job. The configured provider
   checks the digest on both requests and refuses a mismatch with HTTP 412.
   A change between admission and upload can still let bytes reach the
   provider before it rejects the job.
   Preserve this header through proxies and expose it to the browser via CORS.

This comparison relies on HTTPS and the operator's declaration. The personal
HMAC and institutional Ed25519 messages remain unchanged. Neither signs the
environment digest. The digest confirms which declaration the browser
reviewed. It cannot attest to the running worker or certify the output.
