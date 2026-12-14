# One-time institutional PDF export (LCC-13c)

This optional web workflow renders a reviewed, non-confidential snapshot on an
institution's own HTTPS service. It requires both deployment approval for
those exact bytes and confirmation from the signed-in user for each attempt.
It is disabled by default. Local rendering, shared server policy, the
[public two-page test](external-pdf-probe.md), PDF/X and OJS/OMP publication
keep their existing selection and approval rules. This experimental profile
falls within the Reserved scope of OMI-SPEC-311; see [ADR-039](adr-039-open-compute.md).

## Check the institutional provider before export

Open **Print and visual export** in the web Publication Editor. Expand
**One-time institutional PDF export** and select **Check provider without
a manuscript**. Studio checks membership and obtains the institution's
configured HTTPS origin and EU country. The browser requests the public
capabilities directly from that origin and checks any advertised rendering
environment. The provider sees the browser Origin and network metadata.
These requests carry no manuscript, document digest or Studio credentials
to the provider. No permit is requested and no job starts.

Review the destination, free service terms, size limits and renderer version.
Expand **Font revisions and digests** to see all declared fonts and ICC
profiles when available. The list describes the provider's inventory only.
A missing inventory is shown explicitly. A malformed or inconsistent
declaration prevents the offer from appearing.

The check does not prepare HTML or read a selected local reference.
**Prepare snapshot** checks membership and the current destination again,
then compares the fresh inventory with the document and local reference.
A previous inspection cannot authorize an upload or override a mismatch.

## Export and review

1. In the Publication Editor, open **Print and visual export**. Select the
   print or interactive PDF and the typeset or editorial view. Expand
   **One-time institutional PDF export** and choose **Prepare snapshot**.
2. Studio prepares the same self-contained HTML as regular PDF export. It
   checks your membership at the Studio API. The browser requests provider
   capabilities and the optional [rendering environment](pdf-environment.md).
   The provider sees the browser Origin and network metadata. Discovery
   sends no manuscript, filename or document digest.
3. Review the title, mode, provider, country, terms, byte count and SHA-256.
   **Save the exact input for local review (JSON)** saves the entire request,
   including images and metadata, on your device. Treat this file as a copy
   of the manuscript. Check it as text without opening the HTML as a page.
   The institution can verify its digest with `sha256sum institutional-pdf-input.json`.
   Follow the institution's review process before adding a digest. A digest
   by itself says nothing about confidentiality or the right to export.
4. A missing manifest, incomplete font check or unlisted family triggers
   an extra warning. Decide whether to accept possible substitution.
   Only for approved, non-confidential material, check the confirmation box
   and choose **Authorize and create PDF**. An unused confirmation expires
   after two minutes. Prepare again if review takes longer. Changed bytes
   require a new institutional approval. Changing the manuscript, account,
   export options or closing the panel invalidates the pending attempt.
5. The browser requests a one-job permit from Studio. The provider checks it
   before any source upload. Check the deletion status after processing.
   Download the verified PDF and its build JSON separately. The build hashes
   cover the returned PDF and raw HTML. The approval digest covers the exact
   JSON envelope, so these hashes serve different purposes.
6. To keep the reviewed environment with the export, choose
   [**Download environment JSON**](pdf-environment.md#save-and-verify-an-environment-receipt).

No institutional choice is saved as a default. Cancellation or an error never
switches to another processor. Browser network restrictions and CSP can
block this feature. Use a secure browser context. Native clients, arbitrary
third-party origins, confidential manuscripts, paid jobs and automatic
publication are outside this profile.

## Deployment

Configure a dedicated signing key pair per institution and service. Generate
it in an operator-only directory, with shell tracing off, and provision the
resulting files through the respective service secret managers.

```sh
umask 077
openssl genpkey -algorithm ED25519 -out signing.pem
openssl pkey -in signing.pem -outform DER | openssl base64 -A > signing.b64
openssl pkey -in signing.pem -pubout -outform DER | openssl base64 -A > verify.b64
```

Only the Studio API needs the private key. The provider receives the public
key. Use a separate TLS key. Never send keys in a URL, browser configuration
or logs. Keep headers and bodies out of access logs and telemetry.

### Studio API

Use `DEPLOYMENT_MODE=institutional` and the existing `FRONTEND_ORIGIN`.
Set the following environment variables with the prefix
`STUDIO_INSTITUTIONAL_PDF_`. Restart the API to apply changes.

| Suffix | Value |
| --- | --- |
| INSTITUTION_ID | One active institution UUID from the identity database |
| MEMBERSHIPS | Comma-separated institution membership UUIDs, up to 256, individually approved by the operator |
| ORIGIN | Canonical HTTPS DNS origin of the provider, for example `https://pdf.example.org:8443`, without a trailing slash |
| REGION | Two-letter uppercase EU country code, such as `HU` |
| SIGNING_KEY | Contents of signing.b64, Ed25519 PKCS#8 DER in base64 |
| APPROVED_INPUTS | Up to 256 comma-separated `membershipUUID:sha256` pairs. Use the lowercase SHA-256 of the reviewed JSON bytes. Empty means discovery only. |

Use the membership record ID shown by the institution profile API, distinct
from the user and institution IDs. Use no whitespace or wildcards. Invalid
settings disable access. Check the institution, recipient and review scope
before granting access. **Upgrade:** a bare digest is accepted only when
exactly one member is configured. For multiple members replace each bare
digest with explicit pairs before restart. A bare digest in a multi-member
list or a pair for an unlisted member disables the configuration. To remove
a member, remove their pairs as well. A digest cannot retrieve a document.
The signed provider permit contains neither the user nor the membership ID.

Both discovery and issuance require an authenticated session, active account,
active institution and a listed OWNER, ADMIN or MEMBER membership. Invitations,
self-declared affiliations and subscriptions alone grant no access. Deleting
and recreating a membership changes its ID. An explicitly disabled service
grant vetoes access. This operation adds no billing or dependency on a paid
subscription. Remove the membership or digest from configuration to stop new
permits after restart. An already issued permit has a short independent
lifetime. Stop the provider to revoke outstanding access immediately.

### Independent provider

Use Node 24 on Linux. On the institution's processing host, install a dedicated
[isolated worker](../server/pdf-worker-systemd-rollout.md) with its own Unix
socket and account, restricted network and filesystem, bounded resources,
private temporary storage, Vivliostyle CLI 11.0.4 and Chromium. Set
`VIVLIOSTYLE_TIMEOUT_SECONDS=120` on the worker. Confirm cleanup and isolation
before enabling review. Never point this service at Studio's shared worker.
The provider launcher requires the socket and has no in-process fallback.

From a checkout on the provider host, build the renderer transport and launch
the service. Supply `OMI_INSTITUTIONAL_PDF_VERIFY_KEY` with the contents of
verify.b64 through the service environment.

```sh
npm ci --prefix server --ignore-scripts
server/node_modules/.bin/tsc -p server/tsconfig.pdf-probe.json
export OMI_INSTITUTIONAL_PDF_HOST=pdf.example.org:8443
export OMI_INSTITUTIONAL_PDF_ORIGIN=https://studio.example.org
export OMI_INSTITUTIONAL_PDF_REGION=HU
export OMI_INSTITUTIONAL_PDF_CERT=/path/to/fullchain.pem
export OMI_INSTITUTIONAL_PDF_KEY=/path/to/privkey.pem
export OMI_INSTITUTIONAL_PDF_BIND=127.0.0.1
export PDF_WORKER_SOCKET=/run/institutional-pdf/worker.sock
node scripts/institutional-pdf-provider.mjs
```

Bind to a dedicated reachable interface for remote users. The example listens
on loopback. DNS, certificate, Host and provider origin must agree. Configure
the exact Studio browser origin, without a path. Synchronize clocks and run
one instance per authority. The volatile job ledger belongs to one process.
A restart refuses permits from before the next whole second. Use a new key
pair for rotation. The service admits one upload and one render, up to two
retained receipts and 64 ledger entries including deletion markers.

## Protocol and limits

The [profile](../../src/services/institutionalPdfProtocol.ts) fixes regular
PDF, Vivliostyle 11.0.4, zero price, one country, 16 MiB UTF-8 request and
32 MiB result limits. Browser checks compare the complete profile. Region,
fee and retention are operator declarations. Verify the deployment separately.

- Studio `GET /api/v1/publication/institutional-pdf` returns exactly
  `{protocol, origin, region, userId}`. A credential-free provider
  `GET /omi/institutional-pdf/v1/capabilities` returns the profile.
- After confirmation, Studio accepts one compact JSON POST to the same API
  path, at most 1024 bytes. Fields are `userId, origin, region, job, input,
  proof, approved`, with approval true. Job is 16 random bytes in lowercase
  hex. Input is SHA-256 of UTF-8 `JSON.stringify({html,fileName:"manuscript.pdf"})`.
  Proof is SHA-256 of a new 32-byte random browser nonce. Both digests are
  lowercase hex. The API receives neither the nonce nor provider credentials.
- The API returns `{permit}`. The permit is the integer Unix issuance time,
  a dot and the unpadded base64url Ed25519 signature over UTF-8
  `JSON.stringify(["omi-institutional-pdf/1",origin,region,job,input,proof,iat])`.
  The final field is numeric. The browser adds its nonce to form
  `Authorization: Bearer omipdf2_<permit>.<nonce-hex>`. The nonce, permit,
  account ID and job ID stay out of build manifests.
- The browser talks directly to `/omi/institutional-pdf/v1/jobs/{job}` on
  the approved provider, with the bearer and `X-OMI-Compute-Input`. HEAD
  requires 204 before the single PUT. Both requests validate admission
  within 30 seconds of issuance. HEAD reserves no resources. The provider
  verifies the exact bytes and offline HTML constraints on PUT.
- Job polling, one status lookup after ambiguous submission, GET of
  `/artifact`, verification and independent DELETE follow the
  [probe lifecycle](external-pdf-probe.md#wire-contract) with protocol
  `omi-institutional-pdf/1`. The client allows 120 seconds and five more
  for cleanup. The browser never follows redirects or sends cookies to
  the provider. The API never relays the job body or result.
- The provider removes logical access to the result on DELETE or at 300
  seconds from issuance. A marker prevents replay. Cancellation discards
  late results. A dispatched worker may still be draining and cleaning up
  after acknowledgement. No acknowledgement proves physical erasure.
  Digest checks establish byte agreement, without certifying print fidelity.

## Verification

Run the following after a full Studio and server dependency install and
Prisma client generation. The Linux smoke requires Unix sockets, OpenSSL,
Vivliostyle, Chromium and Poppler.

```sh
npx tsc -p server/tsconfig.json
node --test --experimental-test-module-mocks server/dist/routes/institutionalPdfRoutes.test.js
node --test --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs tests/institutional-pdf-client.test.ts
OMI_RUN_VIVLIOSTYLE_SMOKE=1 node --test tests/institutional-pdf-provider.test.mjs
npx playwright test e2e/lcc-13c-institutional-pdf.spec.ts --project=desktop-chromium --workers=1 --retries=0
```

The HTTP route tests substitute session and database records. Browser tests
intercept both destinations and compare the approved bytes, requests,
downloads and digests. The separate Linux smoke uses a real signature, TLS
process and socket worker to render Hungarian text. It also checks refusal
after the worker disappears. These checks do not qualify a live institution.

## Native offline simulation (LCC-13p)

In the native Publication Editor, open **Print and visual export** and
**Try institutional PDF export**. Choose a scenario and start the simulation.
No institutional installation, membership, token or server configuration is
needed. The panel has no live mode and never reads the current manuscript.
It does not change processor settings or generate a real institution permit.

- **Successful export** shows the sample input digest and a simulated HU
  provider. Approve once within two minutes. Studio checks the bundled PDF
  using its normal job, input and output verification and offers a native
  save dialog. If cancelled, retry saving without repeating approval.
- **Missing membership** stops before approval.
- **Document permission denied** refuses the approved sample.
- **Corrupt PDF** alters a byte before verification. No save is offered.

Changing the scenario or closing the panel clears the trial. The two-page
PDF is marked SIMULATION on both pages. It was generated in advance using
Vivliostyle 11.0.4. To refresh the fixture, build the server and run
`node scripts/build-institutional-pdf-sample.mjs` with the pinned CLI and
browser available. Review both pages and commit the regenerated sample
and digests together. Live server authorization, transport, rendering and
deletion remain untested by this simulation.
