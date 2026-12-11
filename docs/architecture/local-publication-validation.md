# LCC-05 — Local publication validation

Studio supports author-side JATS DTD and optional EPUBCheck validation through
the authenticated loopback workstation processor. Start the updated module
with the dependencies in the [workstation guide](../../local-typesetter/workstation.md).
The browser does not need to upload these artifacts to the Studio VPS.

## JATS 1.4 Article Authoring / MathML3

- The validator uses the same pinned `@jats4r/dtds@0.0.10` and
  `libxml2-wasm@0.7.2` as the hosted validator; the workstation verifies
  installed package versions before reporting them.
- Load the optional runtime lazily so other workstation operations do not
  require the JATS dependencies. The DTD tree is supplied by the local
  package. The existing pinned provider, custom entity/internal subset
  rejection, non-network parser configuration and diagnostic limits apply.
- The existing processor choice selects local or explicitly enabled hosted
  validation. The local request contains exact UTF-8 XML (max 6 MiB);
  its report contains the XML SHA-256. The client checks the pinned schema
  and engine identity, diagnostic structure and digest before acceptance.
  The existing authenticated hosted JATS API keeps its request/response
  contract. A local failure never triggers a hosted retry.
- JATS4R profile checks and the existing export release policy remain in
  place. Local validation is not a trusted attestation for a receiving
  publication service.

## EPUB

In Export formats, choose EPUB and enable **Validate with local EPUBCheck
before export**. Ordinary unvalidated EPUB download remains available as
before. A selected local preflight must complete successfully before that
export is delivered; errors and warnings prevent delivery in this mode.

The local route accepts exact EPUB bytes (max 32 MiB) and runs EPUBCheck
5.3.0 with `--failonwarnings`, a 512 MiB Java heap and a bounded subprocess
deadline. The operator configures the installed JAR and Java path; document
content cannot select executable paths. The returned report contains the
tool version, exact EPUB SHA-256, verdict and bounded diagnostic codes.
The client rejects mismatched bytes, stale processor sessions and unsupported
versions. A previous shared-server preference cannot authorize a local-only
EPUB preflight. There is no automatic fallback.

The existing receiving-server EPUBCheck gate remains independent and
authoritative for OJS/OMP transfers. This does not move that trust-boundary
validation to the author; a user-controlled receipt must not authorize
publication. The current isolated server worker retains its default tools
and settings.

## Acceptance and limitations

Browser tests cover local routing, digest rejection and no server upload.
The existing JATS schema test exercises the actual installed pinned packages.
The PKP journal EPUB acceptance script exercises the same valid and damaged
artifacts through both the hosted worker and local executable paths.

The paired workstation is not yet a browser-only validator or a bundled
native distribution. Install the exact dependencies and update the
downloadable module. Its OS user does not inherit the server's systemd
network and filesystem sandbox; run it unprivileged and use appropriate
local containment for untrusted publications. Java process execution is
bounded, but client timeout does not guarantee immediate cancellation of
an already-running local job. Full cross-platform and physical-device
acceptance remains tracked under #1391.
