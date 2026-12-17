# Studio 1.0 RC E02 — exact-commit cross-workflow evidence

> Proposed publication coupling: [exact-candidate owner evidence](rc-evidence.md) reuses this collector/assessor, adds a successful candidate-only native build step, actual per-file hashes and human acceptance before tagging. CLI dry-runs retain the behavior below. This does not create a real release approval.

**Status:** first executable E02 evidence aggregator; no RC tag, Stable claim or owner Go/No-Go.

The main Studio 1.0 Readiness job collects local tests, publication evidence, SBOMs and SHA-256 sums. It **does not** by itself prove that the external PKP, CodeQL, Android, desktop and conformance workflows succeeded for precisely the reviewed source commit. The manually dispatched `1.0 RC exact-commit evidence (E02)` workflow fills this gap without changing the established beta CI or automatically publishing releases.

## How to run a non-publishing RC dry-run

1. Select and record an immutable reviewed **main branch** 40-character commit SHA; avoid using a pull request's synthetic merge ref.
2. On that exact main commit, complete **all** named workflows: `OMI Studio CI/CD`, `1.0 Readiness`, `CodeQL`, `OMI-SPEC-320 conformance`, `PKP integration environment` with OJS 3.5.0-4/5/6/7 Stable and OMP 3.5.0-4/5/6/7 Preview targets, `Press PDF and ink production`, and `Tauri Builds and Releases` for Windows, Linux, both macOS previews and Android. Where `paths` filters skip a workflow, dispatch that existing workflow manually on `main`; never count a different commit or a PR run.
3. Open GitHub Actions → **1.0 RC exact-commit evidence (E02)** → Run workflow; choose `main` and paste that identical commit SHA as `reviewed_sha`.
4. The workflow's job fails closed if the reviewed SHA does not equal its checkout/dispatch SHA or when any required workflow/job/archive is missing, red, skipped, cancelled, stale (over 14 days), or attached to a different commit. The latest matching attempt wins; a successful earlier run never hides a later failed run.
5. On success, a content-neutral `omi-rc-e02-<sha>-<attempt>` artifact contains `evidence.json` and `evidence.md` with each run ID/attempt, immutable GitHub archive SHA-256 digest, byte count, and status. Review this **alongside**, not instead of, the `1.0 Readiness` artifact's own `SHA256SUMS.txt` and source manifest.

The E02 report is a **candidate evidence inventory**, even when all seven workflow classes pass. It does not modify tags, container images, installed client versions, PostgreSQL or any manuscript.

## PDF fidelity is separate (ADR-009/019)

Even seven successful classes leave `supplemental.pdfVectorFidelity.status` at `unverified`.
The mandatory Press workflow tests the harness and fixture reproducibility, generates press specimens, independently checks their structure and tests long-issue delivery. It has been required since [7 December 2026](https://github.com/open-manuscript-initiative/open-manuscript-studio/commit/a88824bec947fb8b962ecff2030921cbf88a25ca).
For actual SVG/PDF fidelity, dispatch the separate `press-vector-fidelity.yml` workflow on the reviewed ref and retain the
`svg-pdf-vector-fidelity` archive, including failures. Match `source.candidate_sha` to
`reviewedSha`; a dirty or unavailable checkout has no candidate SHA. Check the fixture,
route PDF digests and per-route object and visual results. A strict geometry pass does
not establish full appearance or independent PDF/X compliance. Do not waive rasterized
masks or flattened gradients on the strength of E02. The diagnostic has its own workflow ID: a failing or absent diagnostic does not replace a required Press attempt or waive a required Press job.

## Required evidence classes

| Workflow file | Required jobs/acceptance | Required SHA-256 GitHub archive |
|---|---|---|
| `ci.yml` | Aggregate Build, compilation, four smoke shards, four strict regression suites, five vendor browser targets, `Collaboration proxy checks` and `Integration state PostgreSQL gate` | A successful build; other CI artifacts are not accepted as RC installers |
| `1.0-readiness.yml` | Build release evidence and Strict candidate readiness (dispatch with `strict_release=true`) | `omi-1.0-readiness-<attempt>` |
| `codeql.yml` | Successful Actions, JavaScript/TypeScript, Rust and Java/Kotlin analyses | None |
| `omi-spec-320-conformance.yml` | Completed `conformance` job | None |
| `pkp-integration-environment.yml` | OJS 3.5.0-4/5/6/7 Stable and OMP 3.5.0-4/5/6/7 Preview matrix; all required jobs succeeded | Eight version/role-specific evidence archives tied to the run attempt |
| `press-production.yml` | Real PDF/X specimens, independent structural inspection and long-issue preview/delivery | `long-issue-delivery-<attempt>` |
| `tauri-desktop.yml` | Interrupted writes on Linux, Windows and macOS, desktop builds and Android APK | Five native binary archives |

A workflow must be a successful **push** or **workflow_dispatch** on the reviewed `main` commit, not merely a previously green pull request. Content-free failures remain in the Markdown report for traceability. All GitHub API calls are read-only and scoped by `actions: read`; no third-party service credentials are requested.

## Collaboration and Android handoff (2026-12-17)

[Studio #1559](https://github.com/open-manuscript-initiative/open-manuscript-studio/commit/06506176da2120b10dd2ac807df8740ff5d3b9a9) retired the synthetic collaboration demo. The required `ci.yml` job is now `Collaboration proxy checks`; the old `Collaboration demo checks` result is not a substitute. Its WebSocket probe and Plesk migration/rollback tests run without modifying the production host. The production `/collaboration/ws` location, actual two-client manuscript collaboration and PostgreSQL durability still require their own operational evidence. For an older Plesk installation follow [the one-time migration](../architecture/adr-024-production-manuscript-collaboration.md), preserving the production location even when it is nested inside old demo markers. Keep the two current deployment WebSocket probe results with the host acceptance evidence. The seven E02 workflow classes and all other required jobs and archives are unchanged by this replacement.

[Studio #1554](https://github.com/open-manuscript-initiative/open-manuscript-studio/commit/f339663210fa441539e39c16c2de29011d3ebdb1) separates Google Play upload/track commit from review submission and actual availability. The automatic version-triggered release and the default manual upload defer review submission to Play Console; an explicit manual `automatic` input requests review only when Google permits it. Record the candidate SHA, track, signed artifact and version code, Play acceptance and actual availability separately. See [Android release](../android-release.md). The mandatory Android APK in `tauri-desktop.yml` remains an E02 prerequisite; a green E02 or successful Play upload alone does not prove availability on any Play track.

## What E02 does **not** establish yet

- A GitHub archive SHA-256 digest identifies its immutable zipped artifact **container**; it does not prove the cryptographic signature of the enclosed MSI/APK or independently calculate the constituent files' digests.
- Both plugin checkouts are pinned. Each matrix archive includes `acceptance-source.json` with the observed plugin and Studio commits, platform and PKP version. E02 verifies archive identity.
- A green automation does **not** prove that the VPS really enforces #765 outbound network restrictions or #774 systemd PDF worker sandbox. Match the closed tickets’ redacted host observations to the actual deployment.
- The current Linux dependency graph resolves `glib 0.22.11`. Device acceptance and the issue disposition remain separate.
- No physical Android/Windows acceptance, production signing, trusted code-signing identity, accessibility assistive-technology review, external OMI normative validator or final release owner approval is inferred.
- The established [strict RC issue-label gate](../release/2026-11-01-route-a-audit.md) and exact SHA manual tag approval from PR #810 remain separately required. The publication job re-evaluates the E02 contract before creating a tag.

## Test and rollback

```bash
node --test tests/rc-evidence-aggregator.test.mjs
```

Regression tests cover valid exact-SHA aggregation, missing workflow evidence, PR/foreign branches, later red/cancelled runs, skipped PKP/Android targets, duplicates/expired/empty/unhashed archives, stale timestamps and rerun attempt artifact freshness.

**Rollback:** the E02 workflow can be disabled or the new script/test removed without changing the web/native applications, manuscript schemas, production API, regular beta build workflows, or existing release artifacts. This change intentionally creates no database or storage migrations.

## Explicit PKP regression policy — 15 December 2026

All eight declared targets remain mandatory even though OMP remains Preview. This is a regression evidence gate, not a Stable OMP capability claim. The separate owner receipt now has 15 required manual gates, including `ojs-3.5.0-7`; this inventory still does not approve any manual gate. See [ADR-033](../architecture/adr-033-pkp-support-and-release-evidence.md).
