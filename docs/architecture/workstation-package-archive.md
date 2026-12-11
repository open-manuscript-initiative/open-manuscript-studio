# LCC-08j — Single-file signed workstation transport

A release publisher can now package a previously approved and signed
directory into one platform-specific .omi-workstation file. Studio can
select that file directly using the native operating-system file picker
and install it into the existing signed package store. No external
unpacking program, generic archive extraction, shell or package hook is
needed. The existing directory package option remains supported.

## Publisher workflow

On a trusted workstation, after independent distribution approval and
external Ed25519 signing of the existing v1 directory manifest:

```sh
node scripts/workstation-package-store.mjs pack ./approved-package \
  /trusted/release.pub.pem /trusted/workstation.mjs windows-x64 \
  ./studio-workstation-windows-x64.omi-workstation
```

The target is explicit, so a publisher can package a reviewed Windows,
Linux or macOS target without executing its binaries. The independent
public key and exact target Studio module must come from trusted external
paths. Only an already valid approved-distribution signature is accepted.
The packer never signs, grants approval, uploads or alters its input.
It opens a new output file exclusively, streams and hashes each member
and removes incomplete output on handled failure. It returns content-free
release metadata (target, source commit, module digest, sequence, signed
manifest digest and archive length) for later distribution catalog use.
Do not publish an interrupted or otherwise unverified output.

## Wire format: omi-workstation-archive/1

| Position | Content |
| --- | --- |
| 0–7 | ASCII OMIWS001 |
| 8–11 | Unsigned big-endian uint32 exact manifest byte length |
| Next | Exact UTF-8 signed manifest bytes |
| Next 64 bytes | Raw detached Ed25519 signature |
| Remaining | Exact file bytes in manifest.files array order |

No compression, filenames, extra metadata or padding appear in the payload.
This deliberately simple framing uses the manifest as the only extraction
index. Bounds: manifest 16 MiB; 60,000 signed files; 512 MiB per file;
4 GiB total signed payload; the existing smaller Node/module limits also
apply. Empty signed files are supported. Any missing or appended byte
is rejected. The exact manifest format and signature are unchanged.
Uncompressed packages can be large; compression and delivery optimization
are separate future work.

## Native import and update

The same compile-time trust key and managed or explicitly configured store
are required. Verify the store (or confirm its absence), stop the local processor and use
**Install or update from a package file**. The OS picker returns a file
only to Rust; no paths or keys are accepted from the WebView. Confirm the
operation. The native reader checks framing, the independent Ed25519
signature, platform, exact embedded module, sequence, all paths and
declared length bounds before payload copying. It then copies and hashes
exactly each signed entry into a fresh private stage and verifies the
complete staged directory. The directory and archive installers share the
same content-addressed generation commit, cooperative lock and anti-replay
state. Failed validation cannot activate a package; rollback remains explicit.
No automatic start, download, hosted fallback or update-channel trust is
introduced.

Cross-language tests use the actual Node publisher and Rust installer,
ephemeral test keys, signature/header/payload tampering, truncated and
appended data, wrong build, stale confirmation, running lease, update and
rollback. They do not execute transported binaries or approve distribution.

## Release boundary

This creates the local single-file distribution format and packing/import
mechanism, not a released package or online updater. No production trust
key, approved distribution bundle, online catalog or network fetch is
provisioned. The existing candidate evidence is still not redistribution
approval. Independent license/SBOM, vendor signatures and physical
acceptance remain necessary. Next: signed platform catalog, explicit
download selection and bounded transfer with exact archive identity.

LCC-08k adds the [signed catalog and explicit online installation](workstation-package-catalog.md), using the complete transport digest and the same signed store transaction. No production channel is configured.
