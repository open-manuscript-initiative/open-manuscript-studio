# Exact-candidate RC evidence

The 1.0 publish guard supplements the existing strict issue/local gate. A green beta workflow or closed issue does not approve RC. No current candidate is approved by this document.

1. Build the exact proposed main SHA with `Tauri Builds and Releases`. Since #849, an ordinary 1.0 RC/stable main push is build-only and may supply the successful native run; the existing validator accepts main push or dispatch evidence. Reuse it instead of rebuilding identical bytes. Dispatch `candidate_only=true` only when a required candidate build is missing. Keep the immutable build run/artifacts.
2. Check Studio CI, CodeQL, OMI-SPEC-320, Press PDF and ink production, the full PKP matrix and 1.0 Readiness on that same SHA. Strict readiness runs automatically on main for 1.0 RC and stable. If the matching PKP matrix is missing, dispatch it with `platform=both`.
3. Dispatch [E02](rc-e02-evidence.md) on main with that exact `reviewed_sha`. Check the successful run and its PKP summary. Complete the manual checks on the selected artifacts. Fill in the generated draft privately using redacted HTTPS references.
4. Dispatch the same exact main SHA with `release_tag`, `release_reviewed_sha`, approval phrase `APPROVE_1_0_RELEASE`, `release_build_run_id` and `release_evidence_json`. The job validates the prior build's source/repository/path/jobs and downloads those exact artifacts. It checks receipt hashes against actual bytes and invokes the existing E02 collector/assessor (latest-attempt, freshness, mandatory jobs and artifact archive digest rules). Only the current publication orchestration is excluded from Tauri candidate selection; no older red candidate is hidden. The selected candidate and other workflow IDs must match the receipt before the strict issue gate and tag creation.
5. Missing, skipped or mismatched mandatory evidence blocks release. Confirm the interrupted-save step succeeded inside the Apple Silicon desktop job in the reviewed Tauri run. No automated date/score override exists. Keep the receipt with owner-controlled release records and the Actions run. Final release SHA256/SBOM/signature rules still apply.

## What to keep

Use the generated `acceptance-draft.json` as the complete v1 template.
Do not hand-copy run IDs from other builds. E02 and publication use the
same [seven filenames](../../scripts/prepare-release-assets.mjs) and
require a complete, matching set even if a partial receipt matches a partial directory.

| Record | Evidence |
| --- | --- |
| `sourceSha`, `buildRunId` | Exact main commit and the selected Tauri run |
| `workflows` | Six run IDs covering CI, Readiness, CodeQL, SPEC-320, PKP and Press |
| `artifacts` | SHA-256 of both DMGs, DEB, AppImage, MSI, EXE and APK. Compare against `SHA256SUMS.txt` |
| `pkp-acceptance.json` | Separate E02 summary of the eight checked versions, outside the receipt |
| `gates` | Each starts pending. An actual pass requires the same `sourceSha`, UTC `observedAt` and redacted HTTPS `evidenceRef` |
| `owner`, `reviewedAt` | Reviewer's name and actual UTC review time after the explicit decision |

The seven direct files exclude Store MSIX and Google Play AAB. For those
channels retain the [Store](../windows-msix-signing.md) and
[Play](../android-release.md) build IDs, candidate source, package version,
signer and installed upgrade observations with the Windows, Android and
security review references. An installer digest alone cannot establish
a store signature or device delivery. The generated draft leaves all 15
manual gates pending and cannot authorize publication.

Supply every gate in `RC_MANUAL_GATES` from `scripts/rc-evidence.mjs`: host-egress, host-pdf-sandbox, private-manuscript-preservation, windows-device, linux-device, android-device, all four supported OJS versions (3.5.0-4, 3.5.0-5, 3.5.0-6 and 3.5.0-7), security-review, accessibility, performance, recovery and owner-go-no-go. The prior build must include successful Windows/Linux/macOS/Android build jobs; this does not promote macOS from Preview. OMP and iOS maturity are unchanged. No assertion can waive an open release blocker; independently assessed conformance remains a separate governance decision.

## PKP scope and historical receipts — 10 December 2026

The shared `scripts/pkp-release-policy.mjs` inventory requires OJS and OMP -4/-5/-6/-7 jobs and archives in E02, while OMP retains its Preview feature tier. Separate manual OJS gates now include `ojs-3.5.0-7`. The v1 envelope remains; the required gate inventory is 15. Old 13- and 14-gate evidence remains historical and fails current publication validation; regenerate a pending draft for the actual candidate/artifacts and record only real observations. No old receipt is rewritten or preapproved. See [ADR-033](../architecture/adr-033-pkp-support-and-release-evidence.md).
