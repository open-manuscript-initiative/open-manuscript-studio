import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PKP_PLUGIN_COMMITS, PKP_RELEASE_TARGETS } from './pkp-release-policy.mjs';
import { selectAcceptanceBuild } from './prepare-rc-acceptance.mjs';

const checks = [
  'installationAndHealth', 'capabilityDiscovery', 'signedEditorAndAuthorLaunches',
  'reviewerDoubleAnonymousIsolation', 'assignmentScopedFileAccess', 'replayProtection',
  'requiredReviewFormGate', 'authorAndEditorFeedbackSeparation', 'reviewFormPersistenceInPkp',
];
const writebackChecks = [
  'authorVisibleCommentWritten', 'editorOnlyCommentWritten',
  'editorOnlyHiddenFromAuthor', 'reviewFormResponseWritten',
];
const runtime = 'tests/pkp-integration/runtime';

async function json(path, message = 'Missing or invalid PKP inventory JSON') {
  // Never emit snippets of the input, fixture identifiers or diagnostic logs.
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch { throw new Error(message); }
}

export async function verifyTarget(directory, platform, version, sha) {
  const target = PKP_RELEASE_TARGETS.find(t => t.platform === platform && t.version === version);
  if (!target || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('Invalid PKP target or Studio commit');
  const key = platform + '-' + version;
  const pluginCommit = PKP_PLUGIN_COMMITS[platform];
  const requireMatch = (condition, field) => {
    if (!condition) throw new Error('PKP evidence mismatch for ' + key + ' (' + field + ')');
  };
  const read = file => json(join(directory, file), 'Missing or invalid PKP record for ' + key + ' (' + file + ')');
  const [source, acceptance, fixture, writeback] = await Promise.all([
    read('acceptance-source.json'), read('acceptance-' + key + '.json'),
    read('fixture-' + key + '.json'), read('logs/review-writeback-' + key + '.json'),
  ]);
  for (const record of [source, acceptance, fixture, writeback]) {
    requireMatch(record?.platform === platform, 'platform');
  }
  requireMatch(source.version === version && acceptance.pkpVersion === version, 'version');
  requireMatch(acceptance.schemaVersion === 1 && acceptance.releaseTier === target.releaseTier &&
    acceptance.protocol === 'omi-integration/1/' + platform, 'profile');
  for (const record of [source, acceptance]) {
    requireMatch(record.studioCommit === sha, 'Studio SHA');
    requireMatch(record.pluginCommit === pluginCommit, 'plugin SHA');
  }
  requireMatch(typeof fixture.reviewAssignmentId === 'string' && /^[1-9]\d*$/.test(fixture.reviewAssignmentId) &&
    fixture.reviewAssignmentId === writeback.reviewAssignmentId, 'review assignment');
  for (const name of checks) requireMatch(acceptance.checks?.[name] === true, name);
  for (const name of writebackChecks) requireMatch(writeback[name] === true, name);
  // The installed OMP fixture does not exercise recommendation persistence.
  const recommendation = platform === 'ojs';
  requireMatch(acceptance.checks.reviewerRecommendationPersistenceInPkp === recommendation &&
    writeback.recommendationWritten === recommendation, 'recommendation scope');
  return {
    platform, version, releaseTier: target.releaseTier, pluginCommit,
    checksPassed: checks.length + Number(recommendation),
    writebackChecksPassed: writebackChecks.length + Number(recommendation),
    recommendation: recommendation ? 'verified' : 'outside-scope',
    manualGate: target.manualGate,
  };
}

export function selectedPkpArchives(report, sha, repository) {
  selectAcceptanceBuild(report, sha);
  const run = report.workflows.find(item => item.workflow === 'pkp-integration-environment.yml');
  if (report.repository !== repository || !Number.isSafeInteger(run.runAttempt) || run.runAttempt < 1 ||
      run.artifacts?.length !== PKP_RELEASE_TARGETS.length) throw new Error('Invalid PKP run');
  const archives = PKP_RELEASE_TARGETS.map(target => {
    const name = target.artifact.replace('{attempt}', String(run.runAttempt));
    const archive = run.artifacts.find(item => item.name === name);
    if (!Number.isSafeInteger(archive?.id) || archive.id < 1) throw new Error('Missing PKP archive ' + name);
    return { target, name, id: archive.id };
  });
  if (new Set(archives.map(a => a.id)).size !== archives.length) throw new Error('Duplicate PKP archive ID');
  return { runId: run.runId, archives };
}

async function main([mode, first, second, output]) {
  const { GITHUB_SHA: sha, GITHUB_REPOSITORY: repository } = process.env;
  if (mode === '--target') {
    const result = await verifyTarget(runtime, first, second, sha);
    console.log(JSON.stringify(result));
    return;
  }
  if (!repository || !['--select', '--matrix'].includes(mode)) throw new Error('Invalid PKP invocation');
  const { runId, archives } = selectedPkpArchives(await json(first), sha, repository);
  if (mode === '--select') {
    await appendFile(process.env.GITHUB_OUTPUT,
      'run_id=' + runId + '\nartifact_ids=' + archives.map(a => a.id).join(',') + '\n');
    return;
  }
  const targets = [];
  for (const { target, name, id } of archives) {
    const result = await verifyTarget(join(second, name, runtime), target.platform, target.version, sha);
    targets.push({ ...result, artifactId: id });
  }
  await writeFile(output, JSON.stringify({
    schemaVersion: 1, studioCommit: sha, runId, targets, manualAcceptanceGranted: false,
  }, null, 2) + '\n', { flag: 'wx' });
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = targets.map(t => '| ' + [t.platform, t.version, t.pluginCommit, t.checksPassed,
      t.writebackChecksPassed, t.recommendation, t.artifactId].join(' | ') + ' |');
    await appendFile(process.env.GITHUB_STEP_SUMMARY, [
      '## PKP records verified · manual acceptance still pending', '',
      '| Platform | Version | Plugin commit | Checks | Writeback | Recommendation | Archive ID |',
      '|---|---|---|---:|---:|---|---:|', ...rows, '',
    ].join('\n'));
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
