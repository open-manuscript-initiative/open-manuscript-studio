# A verified local PDF job (LCC-13a)

The first [LCC-13](https://github.com/open-manuscript-initiative/open-manuscript-studio/issues/1391)
adapter handles one operation, rendering a self-contained HTML document to a
regular PDF. The client must be able to tell two requests for identical HTML
apart and reject a truncated, changed or misdirected result before it reaches
a download, an issue range plan, a cached preview or a publication workflow.

Studio exposes a typed `PdfComputeProvider` on a captured local processing
session. Callers pass HTML, a file name and an optional cancellation signal.
The adapter receives only a function for this operation. The session retains
the paired credential, fixed route, admission queue and selection identity.
The client verifies the response before returning a Blob and renderer identity.
Build manifests and OJS/OMP approval continue to use their existing contracts.
Job IDs and credentials do not enter those manifests.

## Negotiation

The workstation listens on `http://127.0.0.1:43871` and accepts its configured
Studio origin, exact Host and per-process pairing code. All requests use
the pairing bearer token with browser credentials omitted, no referrer,
no caching and redirects rejected. Browsers can require local network
permission. There is no Studio proxy or third-party endpoint in this profile.

The user pairs with the existing authenticated `GET /capability`. A successful
response has status 200 and body `omi-workstation-pdf/1`. The client bounds
the body at 64 bytes. No dependency probe runs automatically. The response
header `X-OMI-Compute-Profile` determines how this session renders PDFs.

| Advertised value | Client action |
| --- | --- |
| Absent | Use the original workstation protocol. Per-job digest checking is unavailable. |
| Exactly `render-pdf/1` | Require the exchange below on every new render. |
| Other, empty or duplicated | Refuse PDF rendering before sending any document. Other operations retain their protocols. |

Reopen **PDF processing** to see the negotiated mode for the current pairing.
A replacement pairing invalidates previous sessions, even if the same code
was used. Updating the worker requires pairing again. Existing clients can
still send their original requests to an updated worker. The shared Studio
API continues to use its explicit selection and per-operation permission checks.

## The render-pdf/1 exchange

The provider accepts one `POST /render/pdf` without a query string. The UTF-8
request is the exact JSON serialization of `{ html, fileName }` used by Studio.
The media type is `application/json` and the accepted result is
`application/pdf`. The HTML limit is 48 MiB and the request limit is 96 MiB.
The request uses the existing offline source restrictions. The file name is
metadata and does not select a filesystem destination.

| Header | Request | Successful response |
| --- | --- | --- |
| `X-OMI-Compute-Profile` | `render-pdf/1` | Same value |
| `X-OMI-Compute-Job` | Fresh 16 random bytes as 32 lowercase hex digits | Same value |
| `X-OMI-Compute-Input` | SHA-256 of the entire transmitted body, 64 lowercase hex digits | Same value after verifying the received bytes |
| `X-OMI-Compute-Output` | Omitted | SHA-256 of the exact PDF bytes, 64 lowercase hex digits |
| `X-OMI-PDF-Renderer` | Omitted | `vivliostyle-cli` |
| `X-OMI-PDF-Renderer-Version` | Omitted | `11.0.4` |
| `Content-Length` | Actual request size | Actual PDF size, at most 96 MiB |

The worker rejects partial, duplicate, unexpected or misrouted compute fields.
It hashes the raw input before execution. For the negotiated profile, it then
strictly decodes UTF-8 and accepts only the compact two-string envelope in
canonical order, with nonempty HTML and filename and the decoded HTML byte
ceiling. It scans string tokens without parsing an untrusted JSON object, so
duplicate members (including escaped names), extra fields, BOM and trailing
data cannot reach execution. Temporary parser strings receive an admission
budget; legacy unbound requests retain their existing contract. The only successful response is
HTTP 200 with a binary PDF. Both ends check the PDF signature and terminal
EOF marker. The client checks the echoed fields, pinned renderer, media type
and exact length. It reserves verification memory before filling a single
bounded byte buffer, computes its own SHA-256 and checks cancellation and
session validity again before creating the Blob. No second PDF read is
needed for transport verification.

The job ID correlates a response to an attempt. The workstation maintains
no job ledger or replay cache. There is **one submission per attempt**.
An interrupted response has an uncertain outcome. Studio never resends it,
downgrades the profile or switches processors. A deliberate retry generates
a new ID. A user can abort the request or cancel the active local transfer.
The worker holds its slot through cleanup. Existing resource, queue and
delivery limits apply within a 20-minute overall client deadline.

| HTTP status | Worker error code | Meaning |
| --- | --- | --- |
| 400 | `COMPUTE_REQUEST_INVALID` | Invalid or incomplete compute headers |
| 422 | `COMPUTE_PROFILE_UNSUPPORTED` | Unsupported profile, method or route |
| 422 | `COMPUTE_INPUT_MISMATCH` | Input bytes do not match the request digest |
| 400 | `COMPUTE_ENVELOPE_INVALID` | Invalid strict UTF-8, closed canonical envelope or HTML byte ceiling |
| 503 | `COMPUTE_OUTPUT_INVALID` | Unexpected renderer, media type, size or PDF framing |

The worker retains existing authorization, admission and resource errors.
The adapter reports fixed error categories and discards untrusted diagnostics.
A matching digest establishes agreement on bytes. It cannot prove the fidelity
of a render, correct font installation, PDF/X compliance or printer approval.
A dishonest processor could manufacture both an artifact and its digest.

## Verification

- `tests/pdf-compute-provider.test.ts` exercises byte limits, interrupted
  verification, malformed responses, stale pairings and memory release.
- `server/src/services/workstationComputeProfile.test.ts` uses real loopback
  HTTP with a controlled executor to verify admission, authorization, CORS,
  exact input identity and compatibility with earlier clients.
- `e2e/lcc-13-compute-provider.spec.ts` checks the real browser client with
  controlled responses, repeated jobs, a changed PDF, credential isolation,
  compatibility and zero Studio processing requests.
- The [live collaborative export test](collaborative-revision-export.md)
  also checks the actual local request and response bytes independently
  during all three renders. Shared renders must carry no compute fields.

## Interoperability and further work

[OMI-SPEC-311](https://openmanuscript.org/docs/specifications/open-compute-interface/)
is Draft 0.1.0. This updated paired workstation receiver addresses its local
REQ-OCI-032–033 envelope checks; remote discovery and receipt parsers remain
separate. No full SPEC-311 conformance or Stable promotion is asserted.
[ADR-039](adr-039-open-compute.md) separates Studio authorization, direct
provider execution, rendering evidence and publication. Keep the existing
wire tokens; no broader conformance follows from a single profile test.

[LCC-13b](external-pdf-probe.md) adds an independent HTTPS provider and
asynchronous job lifecycle for a fixed two-page test. Its diagnostic
panel does not change the selected processor. A loopback pairing code
must never be used for remote jobs.

[LCC-13c](institutional-pdf-export.md) permits a reviewed non-confidential
snapshot to reach an institution's dedicated HTTPS provider after two
approvals. Its web export uses the same artifact verifier and build manifest.

[LCC-13d](personal-pdf-export.md) lets a signed-in user on a personal
installation choose an HTTPS provider and set a per-job fee, size and time
budget. Each export requires a separate review and explicit consent.

[LCC-13e](pdf-environment.md) checks the renderer and requested font families
before personal or institutional web exports. It shows font revisions and
ICC details for review. The browser checks the declaration's digest again
at admission.

[LCC-13f](pdf-environment.md#save-and-verify-an-environment-receipt) adds
an optional environment receipt to these web exports. It can be checked
offline against the PDF, build JSON and an archived provider declaration.

[LCC-13g](pdf-environment.md#check-the-approved-input-offline) optionally
checks the saved request and its embedded HTML against the receipt and
build without contacting the provider.

[LCC-13h](personal-pdf-export.md#check-a-provider-before-preparing-a-snapshot)
adds a read-only check for personal provider terms and rendering inventory.
This check is independent of snapshot preparation and grants no upload permission.

[LCC-13i](institutional-pdf-export.md#check-the-institutional-provider-before-export)
extends read-only inspection to the institution's configured destination.
It requires membership and keeps job authorization separate.

[LCC-13j](pdf-environment.md#save-and-verify-an-environment-receipt) lets
the user archive the exact reviewed provider declaration with the result.
[LCC-13k and LCC-13l](external-pdf-probe.md#interpreting-provider-responses-lcc-13l)
bound status recovery and reject ambiguous responses. A temporary status
failure never authorizes a second upload. [LCC-13m](pdf-environment.md#compare-two-declarations-locally-lcc-13m)
compares two saved inventories offline.

[LCC-13n and LCC-13o](personal-pdf-export.md#one-time-native-personal-export-lcc-13o)
separate native read-only discovery from one-time personal export. The
provider must explicitly enable the packaged caller for export. The
[LCC-13p simulation](institutional-pdf-export.md#native-offline-simulation-lcc-13p)
uses a bundled two-page sample without contacting an institution.

## LCC-13 verification at PR #1498

The regular PDF implementation covers the following paths. The selected
processor stays unchanged after a one-time export. Studio may authorize a
job but must never relay the provider key, manuscript payload or PDF result.

| Path | Evidence | Limit |
| --- | --- | --- |
| Paired workstation | Request binding, digest checks and compatibility negotiation | Legacy peers lack per-job verification |
| Public HTTPS probe | Fixed two-page render, retrieval, cancellation and deletion | No user document |
| Personal HTTPS export | Account and budget checks, signed admission, one upload, verified artifact and cleanup | Browser tests intercept traffic. Native tests simulate three packaged origins |
| Institutional web export | Membership, approved input, signed permit and isolated provider render | Reference services and test records only |
| Institutional native simulation | Missing membership, denied permission, corrupt output, successful verification and retry after cancelling save | Fixed sample and simulated file dialog only |

The [CI run](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/49204911675)
tested PR head `96a72d0`. Merge `a6d437c` has the same Git tree.
The [renderer job](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/49204911675/job/151370808934)
ran all three HTTPS integration cases with Vivliostyle 11.0.4, including
the private providers using a dedicated Unix socket. The
[browser job](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/49204911675/job/151370808704)
ran the local and external PDF scenarios without retries. These runs
establish reference behavior for this revision only.

### Remaining acceptance work

- On each supported packaged platform record the app version, WebView
  origin, OS and save outcome. Check cancellation, a server switch before
  approval and a successful personal export with a non-confidential sample.
  Compare the saved PDF digest with its build record. Check both file
  pickers on mobile and the sibling JSON on desktop.
- Keep native institutional use simulation-only. When a staging institution
  exists, test the web path with an approved sample, a revoked membership
  and a changed digest. Capture provider cleanup and compare Studio API
  and worker metrics with client traffic. Do not retain tokens or payloads.
  Live native institutional export would require separate implementation.
- Independent provider interoperability, broader tool discovery and
  independent print validation remain separate work. The reference tests
  do not certify PDF/X, production hosting or stable 1.0 readiness.
