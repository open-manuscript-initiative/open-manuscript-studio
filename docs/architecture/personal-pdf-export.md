# Personal VPS or provider PDF export (LCC-13d)

On a personal Studio installation, a signed-in user can send one reviewed,
non-confidential manuscript snapshot directly from the web or packaged Publication
Editor to a trusted HTTPS provider. Use a secure browser context. This
experimental profile supports a regular print or interactive PDF. It
leaves local rendering, shared processing,
[institutional approval](institutional-pdf-export.md), PDF/X and OJS/OMP
publication unchanged.

## Check a provider before preparing a snapshot

In **Print and visual export**, open the personal provider panel. Enter the
HTTPS origin, country and limits described below. Select **Check provider
without a manuscript** to review pricing, retention, time and size limits,
and the renderer version. Expand **Font revisions and digests** to inspect
the provider's declared fonts and ICC profiles when available. A declaration
does not establish which fonts will be used or certify PDF/X compliance.

This optional check runs only on request. Studio checks personal access
with a bodyless GET. If allowed, the browser requests the public capabilities
directly from the provider. It fetches the environment only for compatible
terms with an advertised digest. The provider sees the browser Origin and
network metadata. These GETs send no Studio credentials to the provider.
The check never prepares HTML, reads the local reference, computes a
manuscript digest, asks for a PDF key or starts a job.

Changing a setting or closing the panel clears the result. The displayed
offer is informational. **Prepare snapshot** checks the account, terms and
environment again and evaluates the actual input size, document fonts and
any local reference. Confirm the new offer separately for each export.

## Read-only inspection in the desktop app (LCC-13n)

In the native Publication Editor, open **Print and visual export** and
expand **Check personal PDF provider**. Enter the HTTPS provider origin,
country and limits, then choose **Check provider without a manuscript**.
The app checks your personal account at the selected HTTPS Studio API.
Only that API receives Studio credentials. The WebView contacts the
provider directly for public terms and any advertised inventory. It sends
no document, document digest or provider key. Font revisions here are raw
fontconfig integers. A question mark means the revision is unknown.

The reference provider disables this additional origin by default. To
enable it, keep the existing web origin and set
`OMI_PERSONAL_PDF_INSPECTION_ORIGIN` to the exact Origin sent by the
packaged WebView, then restart the provider. Choose one of
`tauri://localhost`, `http://tauri.localhost` or `https://tauri.localhost`.
The value must differ from the web origin. Unset the variable and restart
to revoke access. The extra origin can only read capabilities and the
optional environment declaration. Job requests from it are rejected.
Treat this inventory as public. A WebView origin does not identify a user.

A secure WebView context and compatible CORS configuration are required.
An opaque Origin or a blocked connection stops inspection. Changing the
selected Studio server clears the panel. This check does not change the
processor selection or enable native uploads. The separate one-time export panel requires explicit provider support.

## One-time native personal export (LCC-13o)

Run a dedicated personal provider instance with a separate key and HTTPS
host using the deployment instructions below. Replace the web origin setting
with e.g. `OMI_PERSONAL_PDF_NATIVE_EXPORT_ORIGIN=tauri://localhost`.
Choose the exact packaged origin displayed in the export panel from the
three values listed above. Leave both `OMI_PERSONAL_PDF_ORIGIN` and
`OMI_PERSONAL_PDF_INSPECTION_ORIGIN` unset for this instance. Never
rewrite the WebView Origin. A missing or opaque Origin is unsupported.
The provider exposes `X-OMI-Native-Export` on discovery. The app checks
that header twice and requires a signed admission bound to this caller
before sending the approved bytes. Keep the key private even on localhost.

Open **One-time PDF export on your VPS or external provider** in a secure
packaged WebView and follow the review steps below. Switching Studio servers
invalidates a pending approval. Studio receives only account checks for the
export. The provider receives the approved snapshot directly from the app.
Institutional export remains web-only.

Choose **Save PDF and verification JSON** after verification. Desktop saves
the JSON beside the PDF. Mobile document providers prompt separately.
Save the optional environment receipt separately. If a picker is cancelled,
retry saving while this result is open without paying for another render.
Changing the document, account or server discards the result.

## Review and export

1. In **Print and visual export**, select the PDF and view. Open **One-time PDF export
   on your VPS or external provider**. Enter the provider's HTTPS origin, for example
   `https://pdf.example.org:8443`, and select the required EU country.
   Use a separate DNS host from Studio and its API. Omit credentials,
   paths, queries and fragments. IP addresses and local names are refused.
2. Set input and output limits in whole MiB (1–16 and 1–32 respectively),
   runtime and retention in whole seconds (15–120 and 180–300) and a maximum
   fee from EUR 0 to 100. The default `0` allows only free offers. Both
   `0.25` and `0,25` allow up to 25 cents. Studio uses exact cents.
   The panel keeps settings in memory only.
3. Prepare the snapshot. The browser checks the Studio account and fetches
   the provider's advertised terms. The provider learns the browser Origin
   and network metadata. Neither check sends the manuscript, its digest or
   a provider key. Review the destination, country, terms, byte count and
   SHA-256. Review the optional [rendering environment](pdf-environment.md).
   A missing declaration, incomplete comparison or unlisted font family
   requires a separate acknowledgement. The optional local JSON download
   contains the exact input, including embedded images and metadata.
   Treat it as a manuscript copy and inspect it as text.
4. If the terms and content are acceptable, enter the dedicated provider key
   and confirm this single export. The prepared approval expires after two
   minutes. Prepare again after an edit, account change or change of limits.
   The browser repeats the Studio permission check and provider discovery
   before upload. The provider key is required again for each new attempt.
   A changed offer requires fresh consent, even at a lower price.
5. Check the deletion status and download the verified PDF and build JSON
   separately. The build hashes cover the raw HTML and final PDF. The
   reviewed digest covers the entire JSON request. Cancellation or an error
   never selects another processor or resends the manuscript.
6. To keep the reviewed environment with the export, choose
   [**Download environment JSON**](pdf-environment.md#save-and-verify-an-environment-receipt).

The exact input must fit both the user's and provider's size limits.
The provider's country must match. Its declared maximum output, runtime,
retention and fee must all fit the user's limits. For example, a provider
offering a 32 MiB output limit cannot be used with a 10 MiB cap, even for
a short manuscript.

The fee cap applies to the provider's declared price for **one attempt**.
Studio does not bill users, enforce an invoice or track cumulative spending.
Check the provider's terms for retries, cancellation and charges after an
interrupted submission. Verify the operator, location and retention policy
independently. A matching digest confirms byte agreement. It cannot certify
print quality or establish how the operator handles the manuscript.

## Studio deployment

**Upgrade:** explicitly set both `DEPLOYMENT_MODE=personal` and
`STUDIO_PERSONAL_PDF_ENABLED=true` and restart the API to allow this experiment.
An omitted value now denies access. Remove the flag or set it to `false`
and restart to disable new approvals. See [ADR-039](adr-039-open-compute.md).
Institutional deployments always deny access. The permission is independent
of server processing and works in `STUDIO_COMPUTE_MODE=coordination-only`.
Enabling it starts no job and contacts no provider.

The only Studio request for each check is an authenticated
`GET /api/v1/publication/personal-pdf` with no query or body. An active
session and account receive only the protocol `omi-personal-pdf/1`, mode
`personal` and current `userId`, with `Cache-Control: no-store`. The API
receives no provider URL, terms, job credentials, document or result. The
browser enforces this policy. The independent provider authenticates
possession of its own key and does not consult Studio. Disabling the API
permission cannot revoke that key or recall bytes already sent.

## Independent service

Use Node 24 on Linux. Install a dedicated [isolated PDF worker](../server/pdf-worker-systemd-rollout.md)
on the provider host with a private Unix socket, restricted network and
filesystem, temporary storage and resource limits. Use Vivliostyle CLI
11.0.4 and Chromium. Give only the provider service account access to this
worker. Keep it separate from Studio's worker, databases and secrets.
The launcher requires the socket and has no in-process renderer fallback.

Generate a dedicated 32-byte random key in a private directory outside the
checkout with shell tracing off.

```sh
umask 077
printf 'omipdf3_%s' "$(openssl rand -hex 32)" > personal-pdf.secret
```

Provision its contents as `OMI_PERSONAL_PDF_SECRET` through the provider's
service environment and deliver the key to its owner over a trusted channel.
Use a separate TLS key. Keep secrets, authorization headers and request
bodies out of URLs, logs and telemetry. To revoke access, stop the service,
replace the secret and restart. Distribute the replacement only to the
intended owner. Anyone with the key can authorize new jobs.

From the provider checkout, build the transport and launch the example on
loopback. Set the exact browser origin in `OMI_PERSONAL_PDF_ORIGIN` and
the provider authority in `OMI_PERSONAL_PDF_HOST`. The TLS certificate,
DNS name and browser destination must agree.

```sh
npm ci --prefix server --ignore-scripts
server/node_modules/.bin/tsc -p server/tsconfig.pdf-probe.json
export OMI_PERSONAL_PDF_HOST=pdf.example.org:8443
export OMI_PERSONAL_PDF_ORIGIN=https://studio.example.org
export OMI_PERSONAL_PDF_REGION=HU
export OMI_PERSONAL_PDF_CERT=/path/to/fullchain.pem
export OMI_PERSONAL_PDF_KEY=/path/to/privkey.pem
export OMI_PERSONAL_PDF_BIND=127.0.0.1
export PDF_WORKER_SOCKET=/run/personal-pdf/worker.sock
node scripts/personal-pdf-provider.mjs
```

Optional integer settings use the prefix `OMI_PERSONAL_PDF_`. The
[profile](../../src/services/personalPdfProtocol.ts) defines the limits.

| Suffix | Default | Accepted values |
| --- | ---: | --- |
| COST_MICROS | 0 | 0–100000000 in units of one millionth of a euro. Each cent is 10000 units. Only whole cents are accepted. |
| MAX_INPUT_BYTES | 16777216 | 1 byte to 16 MiB including the JSON envelope |
| MAX_OUTPUT_BYTES | 33554432 | 1 byte to 32 MiB for the PDF |
| MAX_RENDER_SECONDS | 120 | 15–120 seconds |
| RETENTION_SECONDS | 300 | 180–300 seconds from proof issuance |

For a EUR 0.25 quote, set `OMI_PERSONAL_PDF_COST_MICROS=250000`.
The service discards late results. Configure `VIVLIOSTYLE_TIMEOUT_SECONDS`
on the isolated worker at or below `OMI_PERSONAL_PDF_MAX_RENDER_SECONDS`
to bound its own renderer runtime. The worker default is 180 seconds.

Use one instance per authority and synchronize clocks. The in-memory ledger
allows one upload and one render, two retained receipts and 64 entries
including deletion markers. A restart rejects proofs issued before the
next whole second. Browser network restrictions, CSP and CORS can block
access. Test with synthetic material before entrusting any manuscript.

## Protocol

- Discovery uses a credential-free `GET /omi/personal-pdf/v1/capabilities`.
  The browser checks the complete offer. It sends no Studio cookie or
  referrer to the provider and rejects redirects.
- For each attempt, the browser creates a random 16-byte job ID and hashes
  the exact UTF-8 bytes of `JSON.stringify({html,fileName:"manuscript.pdf"})`
  with SHA-256. Both values use lowercase hexadecimal.
- Decode the 64 hex digits after `omipdf3_` to get the HMAC-SHA-256 key.
  The [proof function](../../src/services/personalPdfProtocol.ts) serializes
  `[protocol,direction,callerOrigin,providerOrigin,capabilities,job,input,issued]`
  as compact UTF-8 JSON with a canonical capabilities field order and
  integer Unix seconds. The browser uses direction `job` and sends
  `Authorization: Bearer omipdf3_<issued>.<hex-mac>` and
  `X-OMI-Compute-Input` on job requests. The shared key stays off the wire.
- `HEAD /omi/personal-pdf/v1/jobs/{job}` must return 204 and the hex MAC for
  direction `admit` in `X-OMI-Compute-Admission`. A reflected job proof
  fails. The browser verifies the response before its single PUT. HEAD
  reserves no capacity. Both checks and upload must finish within 30 seconds
  of issuance. The provider checks the exact input digest and offline HTML.
- The [institutional receipt and artifact lifecycle](institutional-pdf-export.md#protocol-and-limits)
  applies with protocol `omi-personal-pdf/1` and the agreed limits. The
  browser uses the quoted render time for the whole attempt. It can check
  the original job once after an uncertain submission. After a valid
  receipt it can [retry a temporary status failure](external-pdf-probe.md#wire-contract)
  twice within the quoted time. It keeps the same job ID and sends the
  manuscript once. On completion it
  fetches `/artifact`, verifies the headers and SHA-256 against the receipt
  and allows five seconds for an independent DELETE.
  A deletion acknowledgement confirms logical removal. A worker may
  still be draining and physical erasure cannot be verified remotely.

## Verification

After installing Studio and server dependencies and generating the Prisma
clients, run these checks. The Linux smoke requires Unix sockets, OpenSSL,
Vivliostyle, Chromium and Poppler.

```sh
npx tsc -p server/tsconfig.json
node --test --experimental-test-module-mocks server/dist/routes/personalPdfRoutes.test.js
node --test --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs tests/personal-pdf-client.test.ts
OMI_RUN_VIVLIOSTYLE_SMOKE=1 node --test tests/personal-pdf-provider.test.mjs
npx playwright test e2e/lcc-13d-personal-pdf.spec.ts --project=desktop-chromium --workers=1 --retries=0
```

The route tests use simulated database records. Browser tests intercept
both destinations. The provider smoke uses loopback TLS and a temporary
worker socket. These checks do not qualify a live provider.
