# LCC-11a — Server document-processing policy

Operators can disable the Studio API's shared document-processing operations
without disabling authentication, collaboration or deliberate publication
handoffs. The policy complements local processing and explicit destination
selection. It does not configure or install a workstation processor.

## Deployment configuration

Set these variables on the **Studio API service**, not on the isolated PDF
worker. The API reads and validates the configuration at startup.

```dotenv
STUDIO_COMPUTE_MODE=coordination-only
```

`coordination-only` denies every standalone operation listed below, regardless
of the individual flags. The default mode is `shared`, which retains the
existing deployment behavior. In shared mode, the following independent flags
accept only `true` or `false` and default to `true`:

| Setting | Standalone processing it permits |
| --- | --- |
| `STUDIO_REMOTE_RENDER_ENABLED` | HTML-to-PDF rendering; also required for press PDF rendering |
| `STUDIO_REMOTE_IMPORT_ENABLED` | New server-side PDF import jobs |
| `STUDIO_REMOTE_CONVERSION_ENABLED` | Press PDF conversion, press proofs, PDF page inspection and PDF slicing |
| `STUDIO_REMOTE_VALIDATION_ENABLED` | Standalone JATS DTD validation requests |

A press PDF requires both rendering and conversion. For example, an operator
can keep PDF imports while disabling publication rendering and conversion:

```dotenv
STUDIO_COMPUTE_MODE=shared
STUDIO_REMOTE_RENDER_ENABLED=false
STUDIO_REMOTE_IMPORT_ENABLED=true
STUDIO_REMOTE_CONVERSION_ENABLED=false
STUDIO_REMOTE_VALIDATION_ENABLED=true
```

Invalid mode or flag values prevent startup instead of silently enabling
processing. Update the API before deploying clients that require discovery:
an older API without the policy endpoint cannot authorize a shared upload in
the new client. Apply configuration changes through the normal service restart
procedure. This development change does not alter a deployed service's settings.

## Content-free discovery

`GET /api/v1/publication/compute-policy` returns a public, bounded configuration
document with `Cache-Control: no-store`. It contains no manuscript, account,
credential, filesystem path or worker diagnostic. The protocol is the Studio
implementation contract `omi-server-compute-policy/1`.

Deploy the API first. Existing clients can still read the identical policy at
`GET /api/publication/compute-policy`. A new client tries that alias once only
when v1 returns Studio's HTTP 404 JSON error with code `NOT_FOUND`. Both reads
share a five-second deadline, the selected server and session, and a 4096-byte
limit per response. Denial, redirects, malformed responses, credential changes
or unavailable discovery stop the operation. Neither a processing POST nor a
validator probe is retried at a legacy address.

The [OpenAPI document](../api/publication-compute-v1.openapi.json) covers these
two v1 operations. Regenerate it after the server build with
`node scripts/generate-publication-compute-openapi.mjs`. Both versions share
handlers, a server-generated request ID per call and the same admission rules.
Only legacy calls receive `Deprecation` and a successor `Link`. Their
`publication-compute-legacy-route` event contains only the fixed successor path.

```json
{
  "protocol": "omi-server-compute-policy/1",
  "mode": "coordination-only",
  "operations": {
    "renderPdf": false,
    "pressPdf": false,
    "pressProof": false,
    "inspectPdf": false,
    "slicePdf": false,
    "importPdf": false,
    "validateJats": false
  }
}
```

The booleans express deployment permission. A `true` value is not a worker
health check, a license entitlement or evidence that a rendering dependency is
installed. Existing authentication, entitlement, isolation and format checks
still apply to an allowed request.

| Operation | New processing request |
| --- | --- |
| `renderPdf` | `POST /api/publication/render/pdf` |
| `pressPdf` | `POST /api/publication/render/press` |
| `pressPdf` | `POST /api/v1/publication/validate/press-connection` (legacy: `POST /api/publication/validate/press-connection`) |
| `pressProof` | `POST /api/publication/render/press-proof` |
| `inspectPdf` | `POST /api/publication/inspect/pdf-pages` |
| `slicePdf` | `POST /api/publication/slice/pdf` |
| `importPdf` | `POST /api/import/pdf` |
| `validateJats` | `POST /api/publication/validate/jats` |

[Validator inspection and specimen checks](press-validation-integration.md)
reuse the press permission and isolated worker. Both paths count as processing
in load and collaboration measurements; a discovery GET is control traffic.
A successful sample is evidence for that specimen only.

## Admission and client behavior

The API authenticates a denied processing request and returns HTTP 503 with
`error.code: SERVER_COMPUTE_DISABLED` and the operation identifier. Policy
denial happens before JSON/raw body parsing and worker admission, including
when a binary endpoint receives a JSON content type. Existing import status
and result GET requests retain their authentication and ownership checks.

The client discovers policy only for an explicitly selected shared-server
action. Each shared processing POST checks a fresh policy before starting its
upload; the interface's earlier permission snapshot is not reused as an upload
authorization. Missing, malformed, oversized or unavailable policy responses
stop that shared operation. After discovery, the client rechecks the captured
server, processing selection, current-tab account session and native credential
before sending content. It does not retry on another destination. Routine
session activity does not invalidate a job; replacing the account session does.

Local pairing, local processing and browser printing do not need this API
lookup. The processing chooser and PDF import panel explain shared processing
availability and keep local choices available. They do not automatically move
an existing job when permission changes.

Discovery is a configuration snapshot, not an upload reservation. If the
server configuration changes after the GET, a request may already have sent
network bytes when the server rejects it. The guarantees are client-side
checking before starting a POST and server-side rejection before body parsing
or worker dispatch. This is not a claim that the network can never receive
bytes during a configuration race.

Account checks bind to the session observed by the current tab and, for native
clients, the captured bearer credential. A different browser tab replacing the
shared HttpOnly cookie is not observable through that snapshot. Cross-tab
session binding is outside this processing-policy contract and would require
server-side expected-session admission before body parsing.

## Preserved trust boundaries and scope

Authentication, session and role enforcement, PostgreSQL persistence,
collaboration, local processing and explicit OJS/OMP artifact delivery remain
available under their existing rules. Required JATS/EPUB or artifact checks at
publication receiving boundaries remain authoritative; disabling standalone
validation does not bypass publication acceptance.

The API policy does not stop or uninstall the isolated worker service, control
unrelated external research services, or make all Studio traffic local. It does
not complete LCC-09 through LCC-13, physical-device acceptance, independent
PDF/X certification or the multiuser load comparison tracked in #1391.

## Verification

Configuration tests cover defaults, independent flags, the mode override and
invalid values. HTTP regressions exercise the actual pre-parser admission
middleware with authenticated malformed and oversized JSON/raw requests,
anonymous requests, all seven permissions, both validator paths and unaffected coordination
requests. Parser and executor observations distinguish policy denial from a
later parser or worker failure.

Client and browser regressions cover disabled and unavailable policies,
per-operation permissions, policy changes, captured-server/selection/account changes,
explicit recovery and the absence of shared processing uploads on rejection.
Existing local transport and PDF delivery tests continue to exercise local
operation independently of server discovery. These tests establish admission
behavior; they are not server CPU or memory benchmarks.
