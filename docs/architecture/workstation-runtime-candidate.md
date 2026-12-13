# LCC-08d — Pinned native workstation bootstrap candidates

This increment creates a real, local staging directory with an official
Node executable, its exact vendor LICENSE notice, and Studio's built
workstation.mjs module. It is an unsigned **review candidate**, not an
installer, Tauri sidecar release, or complete publishing toolchain.

## Pinned targets and supply chain

The Node 24.24.0 LTS security release (2026-12-09) is explicitly pinned.
The four archive digests in local-typesetter/node-runtime-pins.json are
from the [version-specific upstream release announcement](https://nodejs.org/en/blog/release/v24.24.0).
They are checked before archive parsing, not dynamically trusted from the
download response. Verify the upstream signed SHASUMS independently before
release approval; this workflow does not claim to verify the vendor PGP
signature. A digest or successful bootstrap is not a redistribution license.

| Target | CI runner | Upstream archive |
| --- | --- | --- |
| Linux x64 (glibc) | ubuntu-24.04 | linux-x64.tar.xz |
| Windows x64 | windows-latest | win-x64.zip |
| macOS Apple Silicon | macos-15 | darwin-arm64.tar.xz |
| macOS Intel | macos-15-intel | darwin-x64.tar.xz |

The stage tool accepts only these exact release artifacts. It downloads
from the fixed HTTPS vendor path with bounded size and timeout, or takes
an operator-provided local copy and applies the same digest verification.
It copies only two named regular files from the verified archive; it
does not extract arbitrary archive paths or follow member links. The
module uses the shared esbuild entry also used by the embedded Studio
asset. The manifest includes exact input artifact and payload SHA-256
hashes, source commit, target, and pending approval.

## Isolated build and smoke

The PR workflow builds the real module once, then stages and runs the
actual target runtime on its corresponding CI architecture. The smoke
checks the executable-reported exact Node version and architecture,
bounded readiness, authenticated loopback v1 handshake, rejection of
an unauthenticated request and unapproved Origin, and owned process
cleanup. It does not send documents or call a hosted processing service.
Only manifest, smoke evidence and Node license are uploaded; the native
executable is not published. All jobs use read-only repository access.

Manual isolated staging from the repository root:

```sh
python3 scripts/workstation-runtime-candidate.py stage linux-x64 \
  dist/local-typesetter/workstation.mjs ./candidate REVIEWED_SOURCE_SHA
python3 scripts/workstation-runtime-candidate.py smoke linux-x64 \
  ./candidate REVIEWED_SOURCE_SHA ./smoke.json
```

Use a fresh output directory and a trusted locally built module on an
isolated test host; the existing port 43871 must be free. An offline
vendor archive can be supplied with --archive. Smoke verifies local
candidate hashes but must never execute an externally supplied unsigned
candidate merely because its self-described manifest matches its bytes.
The module can differ between platform/build environments; native launch
must still match the exact asset embedded in the installed app.

## Remaining work

The staged candidate contains no npm dependency tree, browser, PDF tools,
Java, Python, ICC profiles, fonts or external proof executable. The
workstation can start but the smoke does not certify publication output.
The LCC-08c transitive npm/license review remains separate. Obtain actual
distribution SBOM and legal review (including all bundled module
dependencies), independently verify upstream signatures, approve platform
binaries, sign the exact distributable manifest, and integrate atomic
installation/update/rollback and platform-specific containment before
including them in Studio. The existing operator-managed native adapter
and release gates are unchanged. No automatic user download, installation,
remote fallback or production distribution is enabled here.

## LCC-08e — Actual local publication candidates

The four-target runtime workflow now additionally resolves one candidate npm
lock, installs it unchanged in a fresh copy of the exact staged runtime and
module, and creates per-target npm SBOM/license evidence from that installed
tree. Lifecycle scripts are disabled. The candidate lock is not yet a
reviewed committed lock. The staged executable is not replaced by runner Node.

The repository's locked Playwright launcher selects and downloads full Chromium
on each CI host. Its launched version and executable SHA-256 are recorded.
This browser is an external test dependency, not a bundled or independently
signed Chromium distribution. There is no automatic browser download in Studio.

The isolated candidate runs the real Vivliostyle CLI and JATS DTD/WASM through
authenticated loopback using only synthetic specimens. The smoke checks PDF
bytes and renderer version, valid and invalid JATS with exact XML digests,
unsafe entity rejection and refusal of a non-embedded remote PDF resource.
The Linux runner checks qpdf JSON v2 support (qpdf 11 or later) before
installing Chromium. It exercises qpdf/Poppler page inspection, physical page extraction and
semantic PDF import through the same workstation. The other platforms explicitly
report those three operations as not tested; runner-installed Linux PDF tools
are not bundled. Receipt hashes bind the bootstrap, candidate lock evidence,
Chromium executable and the synthetic outputs. No PDF/X or EPUB claim is made.

Only metadata, receipts and license/SBOM review material are retained as CI
artifacts. The installed npm tree, Node executable, browser and generated
publications are not published or incorporated into release installers.
A passed smoke is evidence for one synthetic workload, not permission to
redistribute the dependencies or a substitute for OS containment, complete
signed package verification, recovery and platform acceptance.

## LCC-08f — Local EPUBCheck and press conversion candidates

The four desktop candidate jobs stage the existing PKP gate's exact
EPUBCheck 5.3.0 archive (pinned SHA-256), reject unsafe archive paths,
links, duplicate entries and oversized extraction, and use runner Java 21.
Valid and intentionally invalid synthetic EPUB 3.0 ZIPs travel only over
the existing authenticated loopback endpoint. The receipt binds their
exact digests and records the Java runtime version and executable hash,
EPUBCheck archive and JAR hashes. An invalid document must be rejected
with a validation diagnostic. Neither Java nor EPUBCheck is bundled or
approved for redistribution by this workflow.

A separate Debian Trixie Linux x64 runner stages the same Node/module/npm
candidate and lock-selected Chromium, with the distribution's Ghostscript
10.05+, Python/pypdf, and default CMYK printer profile. The real local
/render/press endpoint produces synthetic PDF/X-4 and PDF/X-1a artifacts;
their report, exact PDF and ICC hashes, embedded fonts, spot ink, trim and
bleed are checked. The existing independent pikepdf partial preflight
inspects those same returned bytes before temporary cleanup. Its scope is
partial, not complete ISO 15930 validation. Record actual runner tool
versions and hashes; no claim that the OS packages are reproducibly pinned
redistributable builds. Windows/macOS press conversion and automatic press
proof helpers remain untested by this candidate. No production artifact
or binary is uploaded, no install/update channel is enabled, and existing
publication and release gates are unchanged.

The independent partial preflight deliberately uses a separate CPython 3.12
virtual environment and the same SHA-256-pinned wheel lock as the existing
press-production gate (pikepdf 10.18.3 and Pillow 12.3.0). Debian's system
Python/pypdf remains the conversion runtime. Debian Trixie's pikepdf 9.5.2
lacks the newer check_pdf_syntax API; do not silently substitute an older
syntax test or mark a preflight error as success. Failed synthetic preflight
runs disclose only fixed check names and bounded status values.

See [LCC-08g signed package store](workstation-package-store.md) for the separate signed-package admission, activation pointer and rollback tests. The unsigned candidate workflow remains outside release authority.
