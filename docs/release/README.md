# Release-readiness evidence

[Studio 1.0.1](https://github.com/open-manuscript-initiative/open-manuscript-studio/releases/tag/v1.0.1) was published on 31 December 2026 from
[commit 4e5c8b7](https://github.com/open-manuscript-initiative/open-manuscript-studio/commit/4e5c8b76fc08cb9ebc9d06218574094c49c10833).
The [release notes](./1.0.1.md) cover upgrading from [1.0.0](./1.0.0.md),
package identifiers and the [checksums for all seven direct downloads](https://github.com/open-manuscript-initiative/open-manuscript-studio/releases/download/v1.0.1/SHA256SUMS.txt).
The [native build](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/52817062882),
[E02 review](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/52901985219) and
[publication run](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/52903099640) are separate records for this commit.

## Preparing the next release

Each patch requires fresh evidence for the final main commit, including
manual acceptance and an explicit release decision.
Earlier candidates include [RC15](./1.0.0-rc.15.md), [RC14](./1.0.0-rc.14.md), [RC13](./1.0.0-rc.13.md), [RC12](./1.0.0-rc.12.md), [RC11](./1.0.0-rc.11.md), [RC10](./1.0.0-rc.10.md), [RC9](./1.0.0-rc.9.md), [RC8](./1.0.0-rc.8.md), [RC7](./1.0.0-rc.7.md), [RC6](./1.0.0-rc.6.md), [RC5](./1.0.0-rc.5.md), [RC4](./1.0.0-rc.4.md) and [RC3](./1.0.0-rc.3.md).
The current PKP policy is [ADR-033](../architecture/adr-033-pkp-support-and-release-evidence.md): OJS/OMP -4/-5/-6/-7 automated evidence and 15 manual gates, with OMP remaining Preview. For a new candidate, follow the [E02 procedure](rc-e02-evidence.md) and
[owner receipt instructions](rc-evidence.md). Strict checks run automatically
on 1.0 RC and stable pushes to main. Wait for the successful main runs and
dispatch E02 with the reviewed SHA. Keep all manual gates pending until
the corresponding observations are recorded.

## Scope and historical evidence

- [`evidence/1.0.0-rc.1/e1200268ad549c0a40ace8724715cd2405e9d03c/`](./evidence/1.0.0-rc.1/e1200268ad549c0a40ace8724715cd2405e9d03c/) for the operator's 4 November Windows/Android/web/PKP observations and the partially completed receipt (**not final release approval; full gates remain pending**);
- [`2026-11-04-rc1-final-acceptance.md`](./2026-11-04-rc1-final-acceptance.md) for historical platform test procedures only. Use the current 15-gate inventory above.
- [`1.0.0-rc.1.md`](./1.0.0-rc.1.md) for staged RC package identities and publication behavior (**unreleased; acceptance still required**);
- [`1.0-scope.md`](./1.0-scope.md) for Stable, Preview, and Experimental targets;
- [`1.0-blocker-policy.md`](./1.0-blocker-policy.md) for non-negotiable gates;
- [`readiness.config.json`](./readiness.config.json) for machine-readable checks.
- [`2026-11-03-rc1-acceptance-record.md`](./2026-11-03-rc1-acceptance-record.md) for the dated, evidence-linked RC1 GO/NO-GO acceptance record (**currently NO-GO; not a release authorization**).
- [`2026-11-03-rc1-final-operator-actions.md`](./2026-11-03-rc1-final-operator-actions.md) as a historical 13-gate worksheet; current acceptance uses the [15-gate procedure](./rc-evidence.md) (**no automatic GO**).

Run the local structural checks with:

```bash
npm run release:readiness -- --strict-local
```

Run the publication-output release gates with:

```bash
npm run test:jats-validation
npm run test:jats4r-profile
npm run test:vivliostyle-pdf
npm run test:publication-release
npm run test:web-publication
```

To generate the machine-readable and human-readable publication gate evidence:

```bash
npm run publication:release:gate -- \
  --strict \
  --json benchmark-results/publication-release.json \
  --markdown benchmark-results/publication-release.md
```

Create a synthetic DOCX and measure the complete import/editor pipeline with:

```bash
npm run benchmark:docx:generate -- \
  --output benchmark-results/synthetic-large.docx \
  --words 250000

npm run benchmark:docx -- \
  --input benchmark-results/synthetic-large.docx \
  --label synthetic-large \
  --json benchmark-results/synthetic-large.json \
  --assert-roundtrip
```

For a real manuscript, use a path outside the repository and omit `--label`.
The resulting identifier is then a short SHA-256 digest. The harness never
prints the file name, path, manuscript text, metadata, notes, or images.

The **1.0 Readiness** GitHub workflow runs the local checks, tests, web build,
server typecheck, JATS 1.4 DTD/JATS4R/conformance release gates, a real pinned
Vivliostyle PDF smoke render, three content-neutral DOCX benchmarks, SBOM
generation, and a SHA-256 evidence manifest. The artifact contains
`publication-release.json` and `publication-release.md` alongside the other
evidence. It is diagnostic evidence, not a release.
