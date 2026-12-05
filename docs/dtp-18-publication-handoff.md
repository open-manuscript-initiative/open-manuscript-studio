# DTP-18 — Verified portable publication handoff (first slice)

The publication export panel now prepares a native .omi snapshot using the
existing container builder and import verifier. No new archive format or
dependency is introduced. Preparation explicitly embeds the active publication
format via the existing document style extension, externalizes stored assets,
checkpoints the manuscript, and ensures revision state digests. The builder
checks asset payload sizes and SHA-256 values; the resulting archive is read
back using the standard importer before it can be offered for saving. The
verification checks import validity, manuscript/head identity and declared
checksums. It does not import into the active workspace.

The review shows archive size, head revision, revision/asset counts, verified
checksums, warnings and declared style font families from the verified
document (paragraph definitions, body/note style, frame styles and publication
matter). This is a partial font dependency inventory, not font embedding,
installation, licensing or actual glyph coverage verification. Fonts remain
external dependencies. The review holds the prepared immutable snapshot, not
a live export; saving delivers those reviewed bytes. It can be discarded
without downloading. Preparation aborts if the manuscript changes while
verification is running.

The container contains editorial history, potentially including unpublished
content; share only with authorized recipients. Existing portable credential
checks and importer safety limits remain in force. It is not a public release
package or a printer-approved PDF/X package. The existing STORE ZIP archive
and verification still operate in memory; asset-size precheck avoids one
obviously oversized case but does not guarantee low-memory operation.
Large-issue testing, streaming archives, full font inventories and licensed
font redistribution remain follow-up work.

Unit and browser regression coverage checks round-trip style preservation,
asset errors, review-before-download and discard. Labels are available in
English, Hungarian and German with English fallback.
