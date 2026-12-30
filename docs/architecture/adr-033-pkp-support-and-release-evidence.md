# ADR-033 — PKP support matrix and release evidence

Date: 2026-11-07. Updated: 2026-12-10. Status: proposed reconciliation for review; preserves the requested OJS/OMP 3.5.0-4 through 3.5.0-7 compatibility. Refines ADR-010/019 and C06–C09, D08, E02–E05.

## Decision

| Platform | Versions | Studio feature tier | Required release evidence |
| --- | --- | --- | --- |
| OJS | 3.5.0-4, 3.5.0-5, 3.5.0-6, 3.5.0-7 | Stable acceptance scope | Separate same-SHA workflow/job/archive for each version, plus one owner manual gate per version. |
| OMP | 3.5.0-4, 3.5.0-5, 3.5.0-6, 3.5.0-7 | Preview | All four declared same-SHA regression jobs/archives remain mandatory E02 evidence; no separate Stable OMP manual gate or Stable feature promise. |

Support maturity and the explicitly declared automated regression matrix are different contracts. Preview does not promise complete feature coverage, but does not waive a named E02 regression job. Missing, red, skipped, cancelled, stale or foreign-SHA evidence for any of the eight targets blocks promotion. This explicitly reconciles the general ADR-019 Preview policy with the stricter, already implemented PKP matrix. Security, privacy and data-loss defects remain blockers for every tier. Keep all eight jobs, assertions and artifacts; do not add `continue-on-error` or count an older green run.

`scripts/pkp-release-policy.mjs` owns the release target inventory used by E02 and the manual gate list. Regression tests compare it with the actual CI matrix and readiness markers, including -7. The PHP adapters still use their existing signed application protocols; PKP retains workflow/review/private-file authority. No API/schema, credential or database contract changes.

## Alternatives and consequences

Making all OMP jobs optional would weaken the already declared cross-version regression contract; promoting OMP to Stable would promise unproven feature coverage. Both are rejected. Keeping the old 14-gate inventory would let OJS -7 inherit manual approval from another version. The selected policy retains the stronger automated matrix and requires a fresh per-version attestation, at the cost of additional acceptance work. Merge approval accepts this support/evidence scope, not the release itself.

## Manual acceptance and compatibility

Each of `ojs-3.5.0-4`, `ojs-3.5.0-5`, `ojs-3.5.0-6` and `ojs-3.5.0-7` requires separate acceptance. The receipt retains the existing v1 envelope and now requires exactly **15** manual gates. New drafts leave every gate pending, including the new one. OJS -7 needs the same exact-candidate source SHA, real observation timestamp and redacted HTTPS acceptance reference as the older Stable targets; record the external plugin SHA and exercised scopes in the referenced evidence. CI success does not fill in an owner attestation.

Historical 13- and 14-gate drafts/receipts retain their original bytes, timestamps, subject and installer hashes. They remain evidence of the former scope and cannot authorize the expanded scope. Generate a fresh draft for the selected candidate and actual artifact bytes; do not append a fabricated PASS or transplant an old approval. No release tag, application version bump, production PKP upgrade or RC approval is made by this repair.

## Implementation and operational evidence

The -6 source/installation work was merged in Studio #877, OJS-plugin #34, OMP-plugin #26 and OMI #190. Main CI observations on 2026-11-07: [Studio six-target PKP workflow](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/42344206487), [OJS installation matrix](https://github.com/open-manuscript-initiative/omi-ojs-plugin/actions/runs/42344311652), [OMP installation matrix](https://github.com/open-manuscript-initiative/omi-omp-plugin/actions/runs/42344357858) succeeded for their own source commits. These observations are historical inputs, not evidence for a subsequent repair commit or deployed upgrade.

OMP -6 uses exact release source `9e2a7fd0054ca73e5f5a04c40fdcf9da2545dc6c`, recursive submodules and locked dependencies on the -5 PHP/Apache image; the application version is checked before tests. Its CI runtime is not advertised as an official OMP -6 image. Existing plugin release downloads are not silently retagged.

## Required review

Keep the five EN/HU architecture baselines, public integration pages and current RC instructions aligned. Tests must reject missing/pending/wrong-SHA OJS -7 acceptance, retain all eight E02 job/archive requirements and generate an unapproved 15-gate draft. Existing installation, anonymity, access-control, writeback and native acceptance remain required; local contract tests do not replace them. Revisit on a version/tier change, a new manual gate or a distribution/support-scope change.

## 2026-12-30 — PKP gallery package and settings boundary

[OJS #70](https://github.com/open-manuscript-initiative/omi-ojs-plugin/commit/60829584b9f5ae917e46a0a0edc3ee78930e15a7) (`1.16.1.0` source) and [OMP #45](https://github.com/open-manuscript-initiative/omi-omp-plugin/commit/2f648e9927f45171323bd04dabb8d6beea893b78) (`1.9.1.0` source) restrict Studio addresses to HTTPS (HTTP only for localhost, 127.0.0.1 and [::1]), without embedded credentials, query, fragment or backslashes. Valid path prefixes remain supported. Invalid existing URLs disable launch; require explicit new secrets of at least 32 bytes, never render existing or failed submitted secrets, and preserve a pre-existing nonempty secret when its input is blank. Rotate weak legacy credentials in coordination with Studio, never silently. Native settings writes remain administrator-authorized POST operations. The signed connector contract, private-file authority and negotiated capabilities remain unchanged. Both plugins now build and test distributable ZIP/tar archives and checksums, exclude development/test files and test upgrades from checksum-pinned published artifacts. OJS requires the release tag to match the checked-out commit and does not overwrite existing release assets. CI success at these exact source commits is not a gallery approval, new release publication or deployment. The eight-target matrix and 15 gates above are unchanged; require real installation, settings/upgrade and connector acceptance for promotion.
