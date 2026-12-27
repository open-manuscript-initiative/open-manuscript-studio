import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PKP_RELEASE_TARGETS } from './pkp-release-policy.mjs';

export const MAC_SAVE_CHECK = Object.freeze({
  job: 'Desktop (macos-aarch64)',
  step: 'Interrupted working-file Save (macos-latest)',
});

// Other matrix jobs list the same step as skipped. Only the successful
// Apple Silicon build itself can supply the interrupted-save evidence.
export function requiredStepPassed(jobs, check) {
  const parents = jobs.filter(job => job.name === check.job);
  if (parents.length !== 1) return false;
  const [parent] = parents;
  if (parent.status !== 'completed' || parent.conclusion !== 'success' || !Array.isArray(parent.steps)) return false;
  const steps = parent.steps.filter(step => step?.name === check.step);
  return steps.length === 1 && steps[0].status === 'completed' && steps[0].conclusion === 'success';
}

/**
 * E02 exact-commit cross-workflow gate. Pure assessment is exported for
 * synthetic tests; only the CLI retrieves GitHub API evidence.
 *
 * All selected workflow runs must be successful MAIN push/manual runs on
 * precisely the reviewed SHA. An older green run may not mask a later red run.
 * Digests identify immutable GitHub artifact archives, NOT signatures or
 * independent verification of each installer inside them.
 */
export const REQUIRED_WORKFLOWS = Object.freeze([
  {
    id: 'ci.yml',
    jobs: ['Build', 'Compile and test Studio',
      ...['provenance', 'print', 'editor', 'delivery'].map(suite => `Browser regressions (${suite}, no retries)`),
      ...[1, 2, 3, 4].map(shard => `Browser smoke (${shard}/4)`),
      ...['chrome-current', 'chrome-previous', 'edge-current', 'edge-previous', 'firefox-current'].map(target => `Release browser (${target})`),
      'Collaboration proxy checks', 'Integration state PostgreSQL gate'],
    artifacts: [],
  },
  {
    id: '1.0-readiness.yml',
    jobs: ['Build release evidence', 'Strict candidate readiness'],
    artifacts: ['omi-1.0-readiness-{attempt}'],
  },
  {
    id: 'codeql.yml',
    jobs: ['actions', 'javascript-typescript', 'rust', 'java-kotlin'].map(language => `Analyze (${language})`),
    artifacts: [],
  },
  {
    id: 'omi-spec-320-conformance.yml',
    jobs: ['conformance'],
    artifacts: [],
  },
  {
    id: 'pkp-integration-environment.yml',
    jobs: [
      'Select PKP acceptance targets',
      ...PKP_RELEASE_TARGETS.map(target => target.job),
    ],
    artifacts: PKP_RELEASE_TARGETS.map(target => target.artifact),
  },
  {
    id: 'press-production.yml',
    jobs: ['press-production', 'independent-generated-press-check', 'Long issue preview and delivery'],
    artifacts: ['long-issue-delivery-{attempt}'],
  },
  {
    id: 'tauri-desktop.yml',
    jobs: [
      'Desktop (linux-x86_64)',
      'Desktop (windows-x86_64)',
      'Desktop (macos-aarch64)',
      'Desktop (macos-x86_64)',
      'Android universal APK',
      ...['ubuntu-22.04', 'windows-latest'].map(platform => `Interrupted working-file Save (${platform})`),
    ],
    requiredSteps: [MAC_SAVE_CHECK],
    artifacts: [
      'open-manuscript-studio-linux-x86_64',
      'open-manuscript-studio-windows-x86_64',
      'open-manuscript-studio-macos-aarch64',
      'open-manuscript-studio-macos-x86_64',
      'open-manuscript-studio-android',
    ],
  },
]);

const EXACT_SHA = /^[0-9a-f]{40}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const MAX_AGE_DAYS = 14;

function error(code, workflow, detail) {
  return { code, workflow, detail };
}
const runTime = (run) => Date.parse(run?.created_at || '');
function recentEnough(run, now, maxAgeDays) {
  const when = runTime(run);
  const milliseconds = maxAgeDays * 24 * 60 * 60 * 1000;
  return Number.isFinite(when) && when <= now + 5 * 60 * 1000 && now - when <= milliseconds;
}
function sortedRuns(runs) {
  return [...runs].sort((a, b) =>
    runTime(b) - runTime(a) ||
    (Number(b.run_attempt ?? 0) - Number(a.run_attempt ?? 0)) ||
    (Number(b.id ?? 0) - Number(a.id ?? 0)));
}
function expectedArtifact(template, run) {
  return template.replace('{attempt}', String(run.run_attempt));
}
function mandatoryJobFound(jobs, wanted) {
  return jobs.some(job =>
    (typeof wanted === 'string' ? job.name === wanted : wanted.test(job.name || ''))
      && job.status === 'completed'
      && job.conclusion === 'success');
}

export function assessRcEvidence({
  sha, repository, now = Date.now(), maxAgeDays = MAX_AGE_DAYS,
  workflows, required = REQUIRED_WORKFLOWS,
}) {
  if (!EXACT_SHA.test(sha || '')) throw new Error('Reviewed commit must be a full 40-character lowercase Git SHA.');
  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repository || '')) {
    throw new Error('Invalid GitHub repository name.');
  }
  if (!Number.isFinite(now) || !Number.isSafeInteger(maxAgeDays) || maxAgeDays <= 0 || maxAgeDays > 30) {
    throw new Error('Invalid evidence review window.');
  }

  const results = [], failures = [];
  for (const spec of required) {
    const record = {
      workflow: spec.id, status: 'missing', artifacts: [],
      jobsRequired: spec.jobs.length, jobsPassed: 0, archivesRequired: spec.artifacts.length,
      steps: (spec.requiredSteps ?? []).map(check => ({ ...check, passed: false })),
    };
    results.push(record);
    const data = workflows?.[spec.id];
    if (!data || !Array.isArray(data.runs)) {
      failures.push(error('MISSING_WORKFLOW_EVIDENCE', spec.id, 'Workflow evidence was not supplied.'));
      continue;
    }
    const matching = data.runs.filter(run =>
      run.head_sha === sha
      && run.head_branch === 'main'
      && ['push', 'workflow_dispatch'].includes(run.event)
    );
    const run = sortedRuns(matching)[0];
    if (!run) {
      failures.push(error('MISSING_EXACT_SHA_RUN', spec.id, 'No main-branch push/dispatch workflow run matches the reviewed SHA.'));
      continue;
    }

    Object.assign(record, {
      status: 'fail',
      runId: run.id, runAttempt: run.run_attempt,
      sha: run.head_sha, event: run.event, createdAt: run.created_at,
      url: run.html_url ?? null,
    });
    let bad = false;
    const fail = (code, detail) => {
      failures.push(error(code, spec.id, detail));
      bad = true;
    };

    if (!recentEnough(run, now, maxAgeDays)) {
      fail('STALE_RUN', 'Run predates the maximum evidence age or has an invalid/future timestamp.');
    }
    if (!Number.isSafeInteger(run.id) || run.id < 1) {
      fail('INVALID_RUN_ID', 'The selected run must have a positive numeric ID.');
    }
    if (run.status !== 'completed' || run.conclusion !== 'success') {
      fail('INCOMPLETE_OR_FAILED_RUN', 'Newest matching workflow attempt is not completed successfully.');
    }
    if (!Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) {
      fail('INVALID_RUN_ATTEMPT', 'No valid attempt number to bind artifact names.');
    }

    // These arrays must be fetched for the precise selected run, never
    // inherited from an older successful attempt or another branch.
    const jobs = data.jobs;
    if (!Array.isArray(jobs)) {
      fail('MISSING_JOB_EVIDENCE', 'Job list for selected run is missing.');
    } else {
      for (const wanted of spec.jobs) {
        if (!mandatoryJobFound(jobs, wanted)) {
          fail('MISSING_OR_SKIPPED_JOB', 'Mandatory job not successful: ' + String(wanted));
        } else {
          record.jobsPassed++;
        }
      }
      for (const step of record.steps) {
        step.passed = requiredStepPassed(jobs, step);
        if (!step.passed) fail('MISSING_OR_SKIPPED_STEP', 'Mandatory step not successful: ' + step.job + ' / ' + step.step);
      }
    }

    const artifacts = data.artifacts;
    if (!Array.isArray(artifacts)) {
      fail('MISSING_ARTIFACT_EVIDENCE', 'Artifact list for selected run is missing.');
    } else {
      for (const template of spec.artifacts) {
        const name = expectedArtifact(template, run);
        const matchingArtifacts = artifacts.filter(artifact => artifact.name === name);
        if (matchingArtifacts.length !== 1) {
          fail('MISSING_OR_DUPLICATE_ARTIFACT', 'Expected exactly one immutable archive: ' + name);
          continue;
        }
        const item = matchingArtifacts[0];
        const artifactTime = Date.parse(item.created_at || '');
        const attemptStart = Date.parse(run.run_started_at || '');
        const actualAttempt = Number(run.run_attempt) > 1;
        // GitHub may retain archives from earlier attempts of the same run.
        // Do not let a successful rerun borrow an old artifact if a build job
        // was skipped or failed to upload in the latest attempt.
        const wrongAttempt = actualAttempt &&
          (!Number.isFinite(artifactTime) || !Number.isFinite(attemptStart) ||
           artifactTime < attemptStart - 2 * 60 * 1000);
        if (!Number.isSafeInteger(item.id) || item.id < 1 || item.expired !== false ||
            (item.workflow_run && (item.workflow_run.id !== run.id ||
              item.workflow_run.head_sha !== sha || item.workflow_run.head_branch !== 'main')) ||
            !DIGEST.test(item.digest || '') ||
            !Number.isSafeInteger(item.size_in_bytes) || item.size_in_bytes <= 0 ||
            wrongAttempt) {
          fail('INVALID_ARTIFACT', 'Archive must be current-attempt, non-expired, nonempty and SHA-256-addressed: ' + name);
          continue;
        }
        record.artifacts.push({
          id: item.id, name, digest: item.digest, bytes: item.size_in_bytes,
        });
      }
    }
    if (!bad) record.status = 'pass';
  }
  return {
    schemaVersion: 1,
    kind: 'studio-1.0-rc-evidence-inventory',
    repository, reviewedSha: sha,
    generatedAt: new Date(now).toISOString(),
    maxEvidenceAgeDays: maxAgeDays,
    status: failures.length === 0 ? 'ready-for-manual-review' : 'blocked',
    counts: {
      required: required.length, passed: results.filter(item => item.status === 'pass').length,
      jobsRequired: results.reduce((sum, item) => sum + item.jobsRequired, 0),
      jobsPassed: results.reduce((sum, item) => sum + item.jobsPassed, 0),
      stepsRequired: results.reduce((sum, item) => sum + item.steps.length, 0),
      stepsPassed: results.reduce((sum, item) => sum + item.steps.filter(step => step.passed).length, 0),
      archivesRequired: results.reduce((sum, item) => sum + item.archivesRequired, 0),
      archivesValid: results.reduce((sum, item) => sum + item.artifacts.length, 0),
    },
    workflows: results, failures,
    supplemental: {
      pdfVectorFidelity: {
        status: 'unverified', required: false, workflow: 'press-vector-fidelity.yml',
        reason: 'E02 does not inspect rendered PDFs for vector fidelity. The separate manual diagnostic is not an E02 workflow class; inspect its candidate-bound results before claiming vector preservation, colour or PDF/X.',
      },
    },
    independentSecurityReviewVerified: false,
    publisherWorkflowPluginCommitPinned: false,
    deviceAcceptanceVerified: false,
    ownerGoNoGoApproved: false,
    caveat: 'Workflow/archive evidence only; neither binary signatures, artifact contents, the deployed server, third-party plugin commits, physical devices nor normative conformance are independently verified by this report.',
  };
}

export function renderRcEvidence(report) {
  const rows = report.workflows.map(item =>
    '| `' + item.workflow + '` | ' + item.status + ' | ' +
    (item.runId ? '`' + item.runId + '` attempt ' + item.runAttempt : 'missing') + ' | ' +
    item.jobsPassed + '/' + item.jobsRequired + ' | ' +
    item.artifacts.length + '/' + item.archivesRequired + ' |');
  const problems = report.failures.map(item =>
    '- **' + item.code + '** (`' + item.workflow + '`): ' + item.detail.replaceAll('|', '\\|'));
  return [
    '# OMI Studio RC E02 cross-workflow evidence',
    '',
    '**Status:** ' + report.status,
    '**Reviewed commit:** `' + report.reviewedSha + '`',
    '**Generated:** ' + report.generatedAt,
    '**Required workflows:** ' + report.counts.passed + '/' + report.counts.required,
    '**Required jobs:** ' + report.counts.jobsPassed + '/' + report.counts.jobsRequired,
    '**Required steps:** ' + report.counts.stepsPassed + '/' + report.counts.stepsRequired,
    '**Valid archives:** ' + report.counts.archivesValid + '/' + report.counts.archivesRequired,
    '',
    '| Workflow | Result | Run | Jobs | Archives |',
    '|---|---|---|---:|---:|',
    ...rows, '',
    ...report.workflows.flatMap(item => item.steps.map(step =>
      '- ' + step.job + ' / ' + step.step + ': **' + (step.passed ? 'pass' : 'fail') + '**')), '',
    ...(problems.length ? ['## Blocking evidence gaps', '', ...problems, ''] : []),
    '## Boundaries of this automated check',
    '',
    '- PDF vector fidelity: **' + report.supplemental.pdfVectorFidelity.status + '**. ' +
      report.supplemental.pdfVectorFidelity.reason,
    '- Each listed archive digest is the GitHub Actions **archive** digest, not a per-installer signature.',
    '- This inventory checks archive metadata. The separate PKP report checks source and writeback records before draft preparation.',
    '- Host egress/PDF sandbox, reference hardware, signed installers and owner Go/No-Go must be accepted separately.',
    '- No private manuscripts, GitHub tokens or personal benchmark titles belong in evidence artifacts.',
    '',
  ].join('\n');
}

async function getJson(repository, path, token) {
  const url = 'https://api.github.com/repos/' + repository + '/' + path;
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'omi-studio-rc-e02-evidence',
    },
  });
  if (!response.ok) throw new Error('GitHub evidence request failed (HTTP ' + response.status + ') for ' + path.split('?')[0]);
  return response.json();
}

export async function collectRcWorkflowEvidence(repository, sha, token, { publishingRunId } = {}) {
  // Only the publication caller may omit its own currently running Tauri
  // orchestration. Candidate build evidence is still the newest other run;
  // CLI dry-runs omit nothing and no earlier red candidate can be hidden.
  if (publishingRunId !== undefined && (!Number.isSafeInteger(publishingRunId) || publishingRunId < 1)) {
    throw new Error('Invalid current publication run ID.');
  }
  const results = {};
  for (const spec of REQUIRED_WORKFLOWS) {
    const path = 'actions/workflows/' + encodeURIComponent(spec.id) +
      '/runs?branch=main&head_sha=' + sha + '&per_page=100';
    const data = await getJson(repository, path, token);
    if (!Array.isArray(data.workflow_runs) || (data.total_count ?? 0) > 100) {
      throw new Error('Incomplete GitHub workflow pagination for ' + spec.id);
    }
    const eligible = data.workflow_runs.filter(run =>
      !(spec.id === 'tauri-desktop.yml' && run.id === publishingRunId));
    const matching = eligible.filter(run =>
      run.head_sha === sha && run.head_branch === 'main' &&
      ['push', 'workflow_dispatch'].includes(run.event));
    const selected = sortedRuns(matching)[0];
    if (!selected) {
      results[spec.id] = { runs: eligible, jobs: [], artifacts: [] };
      continue;
    }
    const id = selected.id;
    const [jobs, artifacts] = await Promise.all([
      getJson(repository, 'actions/runs/' + id + '/jobs?per_page=100', token),
      getJson(repository, 'actions/runs/' + id + '/artifacts?per_page=100', token),
    ]);
    if (!Array.isArray(jobs.jobs) || !Array.isArray(artifacts.artifacts) ||
        (jobs.total_count ?? 0) > 100 || (artifacts.total_count ?? 0) > 100) {
      throw new Error('Incomplete GitHub job/artifact pagination for ' + spec.id);
    }
    results[spec.id] = { runs: eligible, jobs: jobs.jobs, artifacts: artifacts.artifacts };
  }
  return results;
}

async function main(argv = process.argv.slice(2)) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    const value = argv[index + 1];
    if (!['--sha', '--json', '--markdown'].includes(name) || !value) {
      throw new Error('Usage: aggregate-rc-evidence.mjs --sha <40-hex> --json <path> --markdown <path>');
    }
    options[name.slice(2)] = value;
  }
  if (!options.sha || !options.json || !options.markdown || !EXACT_SHA.test(options.sha)) {
    throw new Error('Exact reviewed SHA and both output paths are mandatory.');
  }
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!repository || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are required.');
  const workflows = await collectRcWorkflowEvidence(repository, options.sha, token);
  const report = assessRcEvidence({ sha: options.sha, repository, workflows });
  for (const [outputPath, content] of [
    [options.json, JSON.stringify(report, null, 2) + '\n'],
    [options.markdown, renderRcEvidence(report)],
  ]) {
    const destination = resolve(outputPath);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, content);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFile } = await import('node:fs/promises');
    await appendFile(process.env.GITHUB_STEP_SUMMARY, renderRcEvidence(report));
  }
  console.log('E02 evidence: ' + report.status + ' (' + report.counts.passed + '/' + report.counts.required + ')');
  if (report.failures.length > 0) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : 'RC evidence collection failed');
    process.exitCode = 1;
  });
}
