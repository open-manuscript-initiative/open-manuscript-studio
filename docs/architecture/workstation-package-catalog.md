# LCC-08k — Signed workstation catalog and explicit online installation

This adds an opt-in distribution channel for approved signed .omi-workstation
archives. It is separate from application updates, document processing,
subscriptions and synchronization. It sends only anonymous HTTPS GETs for
static catalog and archive files. It does not publish an actual channel.

## Build and publisher setup

The trusted desktop build must be compiled with both
OMI_WORKSTATION_PACKAGE_PUBLIC_KEY_HEX and
OMI_WORKSTATION_CATALOG_BASE_URL. The latter is a canonical HTTPS base
directory ending in slash, on a named host with default port 443, no
userinfo/query/fragment or encoded paths. The endpoint must serve static
files directly; redirects (including ordinary release/CDN redirects) are
not supported by this increment. No endpoint or production key is
committed or provisioned. The managed app-local store is the default; an explicit operator-configured
store takes precedence. Microsoft Store/MSIX-managed Windows, mobile, web and
builds without the trust configuration do not enable this channel.

Pack each separately approved directory with the LCC-08j pack command
and retain the JSON receipt; it now includes SHA-256 of the entire
transport as well as exact signed manifest identity, bytes, source commit,
target, module digest and release sequence. The publisher must independently
review each archive and its complete distribution evidence before catalog
signing. The catalog tooling never approves or signs anything.

Example (trusted publisher, UNIX timestamps in seconds):

```sh
node scripts/workstation-package-catalog.mjs prepare catalog.json \
  ISSUED_UNIX_SECONDS EXPIRES_UNIX_SECONDS linux-receipt.json windows-receipt.json
openssl pkeyutl -sign -rawin -inkey /secure/release-private.pem \
  -in catalog.json -out catalog.sig
node scripts/workstation-package-catalog.mjs seal catalog.json catalog.sig \
  /trusted/release.pub.pem catalog.omi-catalog
```

Signatures are raw 64-byte Ed25519 over the exact UTF-8 catalog JSON.
The transport is ASCII OMIWSC01, uint32 big-endian JSON byte length,
exact JSON, exact signature, with no trailing data. The strict format
omi-workstation-catalog/1 has issuedAt, expiresAt, and up to 64 entries.
Each entry has target, sourceSha, moduleSha256, releaseSequence,
manifestSha256, archiveSha256, bytes. No URLs, commands or arbitrary
release text. Lifetime is at most seven days, with up to 300 seconds
future issue-clock skew; expiry is strict. An empty signed catalog can
withdraw offers. Clock and local state are trusted operator inputs, not
hardware-backed freshness. A catalog signature uses the same reviewed
distribution key but a distinct format from package manifests.

On the configured host, publish each verified archive as
<archiveSha256>.omi-workstation, then atomically replace catalog.omi-catalog.
Do not overwrite a content-addressed asset. This is a publisher procedure,
not an automated upload or release action.

## User flow and network boundary

Stop the workstation, verify the private store (or confirm its absence), then explicitly
select **Check signed online catalog**. The native HTTPS client rejects
redirects, partial status, non-identity encoding and invalid signatures;
it does not use a system proxy, cookies, session credentials or a user URL.
Requests have connect/read/total deadlines and a bounded catalog body.
The client selects only the highest compatible target and exact embedded
module digest with a sequence greater than the verified local high-water.
The UI shows the verified available sequence and size; absence is distinct
from an error. It sends only sequence and digest expectations back to Rust.

Installation re-fetches the signed catalog, refuses a changed offer,
and requests separate OS confirmation with the selected generation and
download size. The native client streams only the content-addressed
archive to a private temporary sibling of the store, enforces exact signed
length and SHA-256 and a 20-minute overall request deadline, and checks
expiry again. Download completion alone does not activate anything.
The existing installer rechecks store state under the cooperative lock,
and verifies the independently signed package manifest identity, source,
sequence and whole transport digest again while staging and hashing all
files. The activation pointer changes only on a successful transaction.
The temporary archive is deleted on handled success or failure.
There is no automatic start or hosted compute fallback.

LCC-08l adds operation-scoped native transfer progress (phase, exact
received/expected bytes and attempt), an explicit cancel action, and
bounded automatic resume within the same confirmed operation. The UI
polls only the opaque operation identifier; no path, URL, credentials or
document data cross IPC. Cancellation is accepted before the atomic
installation phase, and the native state transition rejects a pending
cancellation. Once the verified install transaction begins, cancellation
is refused rather than falsely reporting a stopped activation.

After a transient network failure, the client can request the exact
remaining range of the same content-addressed asset. Up to three requests
share the original 20-minute overall deadline and original temporary file.
A 206 must contain exactly the expected Content-Range and remaining
length (if declared); 200 is a complete restart and truncates the partial
file before writing. No retry on invalid response framing, oversized
content, local write failure or final digest mismatch. All bytes, including
the earlier prefix, participate in the final signed SHA-256 verification.
The native installer independently verifies the same archive again.
The progress percentage may decrease if the server ignores Range.

Cancel or handled error drops the private temporary directory and
requires a new explicit catalog check/confirmation. No partial data is
reused across separate operations or application restarts. Cancellation
is checked at response/chunk boundaries; network stalls remain bounded
by connect/read/overall deadlines (not instantaneous cancellation).
Shutdown flags prevent starting a new activation after closing. The
network phase does not hold the store lock; final install rejects changed
state or a running processor. Abrupt-crash cleanup, persistent resume,
compression and proxy support remain separate future work. No arbitrary
parent-directory cleanup or deletion of other processes' stages is added.

## Tests and release limitations

The tests use ephemeral signing keys, actual Node-packed archive and
catalog fixtures, native verification and installation, wrong target/build,
expired/replayed/malformed catalog, changed signature or archive identity,
length/hash overflow and truncated transfer. A disposable loopback HTTP
fixture checks the actual response gate (redirects, 206, encoding and
oversize); it does not weaken the production HTTPS-only client. Existing
desktop Tauri tests run on each build runner. No production endpoint,
production TLS smoke, production trust key, approved dependency bundle or
online release is supplied. Full licensing/SBOM, vendor signatures and
physical device / platform acceptance remain separate required work.

The LCC-08l native regressions additionally exercise scoped cancellation and
its installation boundary, actual loopback partial-response retry, exact
206 resume, 200 restart, incorrect range refusal and complete digest checks.
