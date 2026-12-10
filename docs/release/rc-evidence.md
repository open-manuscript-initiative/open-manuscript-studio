# Exact-candidate RC evidence

The 1.0 publish guard supplements the existing strict issue/local gate. A green beta workflow or closed issue does not approve RC. No current candidate is approved by this document.

1. Build the exact proposed main SHA with `Tauri Builds and Releases`. Since #849, an ordinary 1.0 RC/stable main push is build-only and may supply the successful native run; the existing validator accepts main push or dispatch evidence. Reuse it instead of rebuilding identical bytes. Dispatch `candidate_only=true` only when a required candidate build is missing. Keep the immutable build run/artifacts.
2. Run Studio CI, CodeQL, OMI-SPEC-320 conformance, PKP integration and 1.0 Readiness for that exact main SHA; dispatch the path-filtered workflows explicitly when necessary. Finish all actual device, host, privacy, accessibility, recovery and performance acceptance on those artifacts. Record only redacted pass/fail references.
3. Prepare the `omi-studio-rc-evidence` JSON below. `artifacts` must name and hash **every file** produced by the publish job's stable-name preparation, excluding `SHA256SUMS.txt`. Download/relabel the candidate artifacts using the same names before reviewing. Do not include private manuscript data. This is an explicit owner attestation, not an independent signature or automatic test of physical devices.
4. Dispatch the same exact main SHA with `release_tag`, `release_reviewed_sha`, approval phrase `APPROVE_1_0_RELEASE`, `release_build_run_id` and `release_evidence_json`. The job validates the prior build's source/repository/path/jobs and downloads those exact artifacts. It checks receipt hashes against actual bytes and invokes the existing E02 collector/assessor (latest-attempt, freshness, mandatory jobs and artifact archive digest rules). Only the current publication orchestration is excluded from Tauri candidate selection; no older red candidate is hidden. The selected candidate and other workflow IDs must match the receipt before the strict issue gate and tag creation.
5. Missing, skipped mandatory, unavailable or mismatched evidence fails closed. E02 retains its existing mandatory-job matrix; skipped mandatory jobs are incomplete evidence. No automated date/score override exists. Keep the receipt with owner-controlled release records and the Actions run; final release SHA256/SBOM/signature rules still apply.

The E02 workflow now downloads only its selected native build, uses the same
stable-filename staging as publication, and includes `acceptance-draft.json`,
the seven actual installer hashes in `SHA256SUMS.txt`, and
`acceptance-next-steps.md` in its evidence artifact. All 15 manual gates stay
`pending`; owner, approval time and observation references stay empty. The
existing release validator rejects this unfinished draft. File hashes are not
signature verification. See [the final acceptance procedure](./2026-11-04-rc1-final-acceptance.md).

Receipt shape (`buildRunId`, `sourceSha`, hashes, dates and references below are placeholders; never paste them as real evidence):

```json
{
  "format": "omi-studio-rc-evidence", "version": "1",
  "sourceSha": "<exact 40-character main SHA>", "buildRunId": 123,
  "owner": "<reviewing owner>", "reviewedAt": "<ISO UTC timestamp>",
  "artifacts": { "<every prepared release filename>": "<SHA-256>" },
  "workflows": [
    { "path": ".github/workflows/ci.yml", "runId": 124 },
    { "path": ".github/workflows/codeql.yml", "runId": 125 },
    { "path": ".github/workflows/pkp-integration-environment.yml", "runId": 126 },
    { "path": ".github/workflows/1.0-readiness.yml", "runId": 127 },
    { "path": ".github/workflows/omi-spec-320-conformance.yml", "runId": 128 }
  ],
  "gates": [
    { "id": "host-egress", "status": "pass", "sourceSha": "<same SHA>",
      "observedAt": "<ISO UTC timestamp>", "evidenceRef": "https://<redacted acceptance record>" }
  ]
}
```

Supply every gate in `RC_MANUAL_GATES` from `scripts/rc-evidence.mjs`: host-egress, host-pdf-sandbox, private-manuscript-preservation, windows-device, linux-device, android-device, all four supported OJS versions (3.5.0-4, 3.5.0-5, 3.5.0-6 and 3.5.0-7), security-review, accessibility, performance, recovery and owner-go-no-go. The prior build must include successful Windows/Linux/macOS/Android build jobs; this does not promote macOS from Preview. OMP and iOS maturity are unchanged. No assertion can waive an open release blocker; independently assessed conformance remains a separate governance decision.

## PKP scope and historical receipts — 10 December 2026

The shared `scripts/pkp-release-policy.mjs` inventory requires OJS and OMP -4/-5/-6/-7 jobs and archives in E02, while OMP retains its Preview feature tier. Separate manual OJS gates now include `ojs-3.5.0-7`. The v1 envelope remains; the required gate inventory is 15. Old 13- and 14-gate evidence remains historical and fails current publication validation; regenerate a pending draft for the actual candidate/artifacts and record only real observations. No old receipt is rewritten or preapproved. See [ADR-033](../architecture/adr-033-pkp-support-and-release-evidence.md).
