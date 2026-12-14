# Test an external PDF provider (LCC-13b)

The PDF processing dialog can check a separately operated HTTPS service using
the [fixed two-page sample](../../src/services/pdfProviderProtocol.ts). This
experimental protocol tests a renderer connection, job ownership, progress,
recovery, artifact verification and removal. It is an experimental binding under [ADR-039](adr-039-open-compute.md), not a certified provider.

## In Studio

1. Open **PDF processing → Test an external PDF provider**. Enter the
   provider's HTTPS origin, for example `https://pdf.example.org:8443`.
2. Select **Check capabilities**. The provider sees a request from your
   browser, including its Origin and network address. Studio sends no
   authorization header, manuscript, job details or cookies at this point.
3. Check the destination, renderer version, fee, retention and size limit.
   They are provider declarations. Only the free test profile is accepted.
4. Use a dedicated test key issued by the provider. Check the approval box
   for that destination and select **Run test**. One approval covers one
   attempt. It expires after two minutes if unused. The dialog clears the
   key field when you start, change the address, close the panel or let the
   approval expire.
5. Studio verifies the returned PDF in memory, displays its size and SHA-256,
   then reports whether the service acknowledged deletion. The application
   never opens, saves, caches or publishes this PDF. You can cancel during
   processing. If the connection is lost during deletion, the provider may
   retain the job until its deadline.

The probe does not select a processing destination. Workstation pairing,
regular PDF export, shared server policy, PDF/X, OJS and OMP retain their
existing behavior. The request constructor takes no document argument.
The only permitted body is the built-in sample, which includes accented
Hungarian text. Studio does not transfer an open manuscript or pass this
job through its API. Normal authentication and collaboration traffic may
still occur.

## Run the reference service

Use an isolated test environment with Node 24, a supported Chromium build,
and Vivliostyle CLI 11.0.4. The service uses the compiled renderer module,
without a Studio server, database connection or shared queue. From the
repository root, install the dependencies and build the module.

```sh
npm ci --prefix server --ignore-scripts
server/node_modules/.bin/tsc -p server/tsconfig.pdf-probe.json
```

Set `VIVLIOSTYLE_BIN` to the installed CLI if it is outside PATH, or use
`VIVLIOSTYLE_CLI_JS` for its absolute JavaScript entry point. Set
`VIVLIOSTYLE_EXECUTABLE_BROWSER` to the absolute Chromium executable.
Configure a browser-trusted TLS certificate for the provider's DNS name.
Supply `OMI_PROBE_TOKEN` through the process environment using a fresh
`omipdf1_` prefix followed by 32 cryptographically random bytes encoded
as 64 lowercase hex characters. Issue the same dedicated key to the test
user over a private channel. Never use a Studio token, workstation pairing
code or publishing credential.

```sh
export OMI_PROBE_HOST=pdf.example.org:8443
export OMI_PROBE_ORIGIN=https://studio.example.org
export OMI_PROBE_BIND=127.0.0.1
export OMI_PROBE_CERT=/path/to/fullchain.pem
export OMI_PROBE_KEY=/path/to/privkey.pem
node scripts/pdf-probe-provider.mjs
```

The example binds only to loopback. For a separate machine, select a
dedicated interface IP reachable by the test client and configure the DNS
name and certificate accordingly. The HTTPS authority must match Host
exactly. Omit the port from Host for the default 443. Avoid logging request
headers. A fresh process with a new key revokes the previous key after
shutdown. One instance serves a single authorized principal. The data
store and duplicate protection last only for that process.

Only the exact configured caller Origin is allowed. The reference service
accepts HTTPS, loopback HTTP for development and explicitly configured
`tauri://localhost` or `http://tauri.localhost`. Opaque origins are
unsupported. The client requires an ASCII HTTPS DNS origin distinct from
Studio and its configured API host. IP literals, local names, user info,
paths, query strings, fragments and redirects are refused. DNS resolution,
TLS validation, private network permission, CSP and CORS are browser or
WebView responsibilities. If they block the provider, Studio reports a
failure. It never uses a proxy or alternate destination.

## Wire contract

The root is `/omi/compute/v1`. Every job ID is 16 fresh random bytes
represented as 32 lowercase hexadecimal digits. All job requests carry
`Authorization: Bearer <provider test key>` and `X-OMI-Compute-Input`
with the SHA-256 of the fixed, UTF-8 encoded JSON request. Digests use
64 lowercase hexadecimal digits. Browser credentials, caching, redirects
and referrers are disabled.

| Method and relative path | Success | Contract |
| --- | --- | --- |
| GET `/capabilities` | 200 | No credentials. Return the exact `PROBE_CAPABILITIES` JSON object. |
| PUT `/jobs/{id}` | 202 or 200 | Send `PROBE_BODY` as `application/json`. The service compares the exact bytes. Repeating a known job returns its receipt. |
| GET `/jobs/{id}` | 200 | Return a receipt for the same ID and input. |
| GET `/jobs/{id}/artifact` | 200 | After completion, return the binary PDF with the [render-pdf/1 headers](pdf-compute-provider.md#the-render-pdf1-exchange). |
| DELETE `/jobs/{id}` | 204 | Cancel if active, remove the public receipt and artifact, and prevent readmission of that ID. A repeated DELETE also succeeds. |

The versioned [protocol constants and receipt type](../../src/services/pdfProviderProtocol.ts)
define the exact field set. This profile fixes the renderer, zero fee,
300-second retention, 4 KiB input ceiling and 4 MiB output ceiling.
Discovery and receipt JSON are each limited to 4 KiB of decoded data.
The provider cannot specify URLs for polling, artifact retrieval or cleanup.
CORS preflight permits only route-specific methods and the request headers
`Authorization`, `Content-Type` and `X-OMI-Compute-Input`. Expose all
render verification headers to the configured browser origin.

A receipt contains `protocol`, `job`, `input`, `status`, `progress`
and `output`. The state can start at queued, running or an already
completed result. Progress stays between 0 and 99 while active and cannot
decrease. A running job cannot go back to queued. Only a completed job
may have progress 100 and an output digest. Failed and cancelled jobs
terminate the attempt without artifact retrieval. In the reference
implementation, 10 means rendering has started. It is a milestone,
not an estimate of elapsed time.

After an ambiguous submission, the client can query the original ID once
to recover its receipt. Further polling follows only a valid receipt.
The client never repeats the PUT.

After a valid queued or running receipt, the probe, personal and
institutional clients can repeat a failed status GET on the same job
(LCC-13k). Only HTTP 502, 503 and 504 qualify. The first retry waits one
second and the second waits two seconds. The two retries are shared across
the entire job, including failures separated by successful polls. They
count toward the existing 160-poll limit and original render deadline.
Cancellation interrupts the wait. The last valid receipt remains the
baseline for checking job identity and progress.

A visible `Retry-After` header stops automatic recovery. Expose this header
through CORS on error responses if the service uses it. Network failures
without a readable HTTP status, authorization failures, HTTP 429 and
invalid receipts stop polling. This retry rule does not apply to the single
lookup after an ambiguous submission, admission, upload, download or
cleanup. No new job or alternative processor is selected.

The probe allows 10 seconds for discovery,
120 seconds for the attempt, at most 160 status polls, and a separate
five-second DELETE. The final job and input identities, output digest,
pinned renderer and version, media type, exact length, PDF signature and
EOF marker are checked using the same verifier as local workstation jobs.
The client hashes the actual PDF and compares it with both the completed
receipt and the artifact headers. This cannot prove layout, font fidelity,
content correctness or print compliance.

The reference service admits one render at a time, retains up to eight
receipts and caps the ledger at 64 entries including removed job IDs.
Live entries expire 300 seconds after admission. DELETE leaves only the
ID for another 300 seconds to prevent delayed requests from recreating
the job. The acknowledgement confirms logical removal. An already
running renderer can still be draining, and its slot stays occupied until
cleanup finishes. The server-side render has a 180-second ceiling.

Error responses include a fixed code in `error.code`. HTTP 401/403
indicates denied access, 404 an unknown job, 409 a pending artifact,
410 a removed job, 422 an input mismatch, 429 a full service and 503 an
unavailable service. The UI displays local messages only. A failed
verification still triggers best-effort deletion.

### Interpreting provider responses (LCC-13l)

The sample, personal and institutional clients require unique JSON keys
in capability declarations and job receipts. Each of these version 1
records is flat and uses only comma-free scalar values. Duplicate fields
invalidate the whole record, even when both values agree. An invalid
capability response blocks approval. An ambiguous job receipt stops
delivery and triggers the usual cleanup attempt.

The web client uses local messages. A 410 response on an authenticated
job request means the provider reports that the job is gone. HTTP 422
on upload means the provider rejected the input. Neither message confirms
deletion or billing. Check the separate cleanup acknowledgement and the
provider's records before authorizing another paid attempt. If Studio
reports a verification failure, do not treat the job as a verified PDF.
Provider diagnostic bodies are never displayed.

## Verification and limits

Run the following on Linux after installing the root development dependencies
with `npm ci` and building the renderer module. These checks use OpenSSL,
Poppler, Vivliostyle and Chromium installed.

```sh
node --test --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs tests/external-pdf-probe.test.ts
OMI_RUN_VIVLIOSTYLE_SMOKE=1 node --test tests/pdf-probe-provider.test.mjs tests/pdf-probe-provider-cli.test.mjs
npx playwright test e2e/lcc-13b-external-pdf-probe.spec.ts --project=desktop-chromium --workers=1 --retries=0
```

The CLI check uses a temporary certificate, an independent process, real
TLS over loopback and a real two-page PDF. Browser tests use controlled
responses to exercise user approval, expiry, cancellation and credential
isolation. These checks do not certify a third-party installation.

The probe route accepts only the sample. [LCC-13c](institutional-pdf-export.md)
provides a separate route for one reviewed, non-confidential snapshot with
institutional authorization and explicit confirmation. Never reuse probe
keys for manuscript transfer.
