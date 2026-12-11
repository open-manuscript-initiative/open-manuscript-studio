# LCC-08c: workstation dependency review candidates

This is a non-publishing supply-chain evidence workflow, not a native
runtime installer. It resolves the exact direct npm recipe once, then
reuses that candidate lock for clean installations on Linux, Windows and
macOS CI runners (the actual runner architecture is recorded). The
resolution itself may change until an exact transitive lock is reviewed
and committed. The workflow never publishes a release or signs anything.

The candidate lock is checked before installation: all direct pins must
match, package locations must be ordinary registry slots, and tarballs
must be HTTPS npm-registry entries with SHA-512 integrity. Non-registry,
bundled or linked dependency forms fail closed pending explicit review.
Both resolution and installation disable dependency lifecycle scripts.
The resulting install is therefore review material, not proof of a
usable renderer or Chromium installation. No user manuscript or Studio
credentials are involved. CI uses read-only repository permissions.

## Review evidence

The workflow creates a common lock candidate and three platform review
artifacts. Each review artifact contains only:

- the exact recipe and transitive lock;
- a CycloneDX npm SBOM produced from the installed tree;
- a per-slot npm license inventory with declared license metadata,
  captured notice text and hashes, missing optional packages and install
  lifecycle script names;
- a manifest identifying the checked-out source SHA, actual platform
  and architecture, Node and npm versions, exact evidence file hashes
  and sizes, and the explicit pending approval state.

All platforms use the same lock. The inventory is advisory and npm-only;
missing notices, omitted packages, script requirements, transitive license
terms and native binaries require actual review. This is not a full
distribution SBOM, a vulnerability scan or a license clearance. Runner
artifacts have limited retention and do not contain node_modules or
native executable payloads.

## Offline evidence signature verification

Only after a reviewer inspects the exact evidence, an authorized reviewer
may sign its unchanged manifest externally with an Ed25519 key. Do not
store signing keys in the repository or PR workflow. For an independently
trusted reviewer key and a downloaded candidate directory:

```sh
# Example, on a trusted offline signing host; never use a CI-generated key.
openssl pkeyutl -sign -rawin -inkey /secure/reviewer-private.pem \
  -in evidence/manifest.json -out evidence/manifest.sig

node scripts/workstation-dependency-evidence.mjs verify evidence \
  /trusted/reviewer-public.pem REVIEWED_SOURCE_SHA linux x64
```

Replace the SHA and platform/architecture with the actual expected target.
Verification checks the detached signature, target, fixed file set,
bounded file sizes and exact SHA-256 payload identities. A valid signature
authenticates review evidence only; it deliberately leaves approval
pending and cannot authorize runtime installation or updates.

## Next acceptance work

Review and commit an exact transitive lock and license decisions, identify
native tool/runtime versions and official artifact digests for supported
platforms, approve redistributable components and notices, and build signed
installer candidates with platform-specific containment and rollback.
Chromium, Node, qpdf, Poppler, Ghostscript, Python, EPUBCheck/Java and ICC
files are outside this npm evidence package. Existing Studio release
approval/signature gates remain unchanged. No automatic dependency
download or server fallback is added to Studio.

The separate [native bootstrap candidate workflow](workstation-runtime-candidate.md) stages pinned Node executables without publishing them. Its evidence does not replace npm dependency review.
