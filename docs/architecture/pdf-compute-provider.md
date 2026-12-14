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
It hashes the raw input before execution. The only successful response is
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

This experimental profile has no assigned OMI-SPEC identifier. The
[specification registry](https://github.com/open-manuscript-initiative/omi/blob/main/docs/governance/specification-registry.md)
already covers API interoperability (310), capability claims (350),
publication identity (230) and rendering profiles (240). A separate proposal
should first establish which job lifecycle rules independent implementations
need beyond those models. The working name in #1391 remains provisional.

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

LCC-13 remains open for general third-party delegation, native support and
broader tool discovery. The Studio API must never relay provider job content
or credentials.

[LCC-13h](personal-pdf-export.md#check-a-provider-before-preparing-a-snapshot)
adds a read-only check for personal provider terms and rendering inventory.
This check is independent of snapshot preparation and grants no upload permission.

[LCC-13i](institutional-pdf-export.md#check-the-institutional-provider-before-export)
extends read-only inspection to the institution's configured destination.
It requires membership and keeps job authorization separate.
