// Run only against sibling checkouts of Studio and OMI. No user-supplied
// paths or research data. The report contains fixed case IDs and outcomes.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const studio = new URL('../', import.meta.url);
const omi = new URL('../omi/', studio);
const profiles = ['metadata', 'graph', 'mechanics', 'table', 'line', 'scatter', 'pie', 'donut'];
const checks = ['current', 'fingerprint', 'omitted-edit', 'selected-edit', 'tamper', 'rejected', 'privacy'];
const fixtures = ['public-row-comparison', 'public-chart-comparison', 'public-record-comparison',
  'fingerprint-mismatches', 'source-impact', 'result-source-impact'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const revision = root => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();

export async function exchange() {
  const cases = [];
  const report = {
    format: 'omi-publication-exchange/1', scope: 'synthetic self-assessment', coverage: 'partial',
    requirements: ['REQ-PRJ-021', 'REQ-PRJ-022'], studioCommit: revision(studio), omiCommit: revision(omi),
    runnerSha256: digest(readFileSync(fileURLToPath(import.meta.url))), at: new Date().toISOString(),
    environment: { node: process.version, os: process.platform, arch: process.arch }, cases,
  };
  // A thrown error is distinct from a completed check with unexpected behavior.
  function check(id, action) {
    const item = { id, status: 'error' };
    cases.push(item);
    try { item.status = action() === true ? 'pass' : 'fail'; } catch { /* never echo file contents */ }
  }
  for (const name of fixtures) {
    check('fixture/' + name, () => {
      const expected = readFileSync(new URL('tests/project-publication/' + name + '.json', omi));
      const actual = readFileSync(new URL('tests/fixtures/' + name + '.json', studio));
      return expected.equals(actual);
    });
  }
  const sources = new Map();
  let pairs, reader, producer;
  try {
    reader = await import(new URL('scripts/review-studio-publication.mjs', omi));
    producer = await import('../src/modules/researchPublication/review.ts');
    const { syntheticPublicationPairs } = await import('../tests/fixtures/studio-publication-pairs.ts');
    pairs = await syntheticPublicationPairs((name, source) => sources.set(name, source));
    const generated = Buffer.from(JSON.stringify(pairs, null, 2) + '\n');
    report.fixtureSha256 = digest(generated);
    check('producer/golden', () => isDeepStrictEqual(pairs.map(p => p.name), profiles) &&
      generated.equals(readFileSync(new URL('tests/project-publication/studio-publication-pairs.json', omi))));
  } catch { cases.push({ id: 'producer/golden', status: 'error' }); }
  for (const name of profiles) {
    const pair = pairs?.find(p => p.name === name), source = sources.get(name);
    let output, evidence, bytes, fingerprint;
    try {
      if (!pair || !source || !reader || !producer) throw Error();
      output = Buffer.from(pair.output);
      evidence = Buffer.from(pair.evidence);
      bytes = producer.privateReviewSource(source);
      fingerprint = Buffer.from(await producer.privateSourceFingerprint(source));
    } catch {
      for (const test of checks) cases.push({ id: name + '/' + test, status: test === 'current' ? 'error' : 'not-run' });
      continue;
    }
    const verify = current => reader.checkCurrentStudioSource(output, evidence, current);
    const measure = current => reader.compareStudioSourceImpact(output, evidence, current);
    check(name + '/current', () => isDeepStrictEqual(verify(bytes),
      { outcome: 'valid-within-scope', code: 'CURRENT_SOURCE_MATCH', approvalGranted: false }));
    check(name + '/fingerprint', () => reader.checkStudioSourceFingerprint(output, evidence, fingerprint).code ===
      'SOURCE_FINGERPRINT_MATCH' && reader.checkSourceFingerprint(bytes, fingerprint).code === 'SOURCE_ONLY_FINGERPRINT_MATCH');
    check(name + '/omitted-edit', () => {
      const project = JSON.parse(source.sourceText);
      project.updatedAt = '2026-12-23T12:00:00.000Z';
      const changed = Buffer.from(JSON.stringify(project, null, 2));
      return verify(changed).code === 'CURRENT_SOURCE_MISMATCH' &&
        reader.checkSourceFingerprint(changed, fingerprint).code === 'SOURCE_FINGERPRINT_MISMATCH' &&
        isDeepStrictEqual(measure(changed), { outcome: 'compared-within-scope', code: 'SOURCE_IMPACT',
          sourceChanged: true, impact: { kind: 'unchanged' }, approvalGranted: false });
    });
    check(name + '/selected-edit', () => {
      const project = JSON.parse(source.sourceText);
      const data = project.resources.at(-1).inline;
      if (name === 'metadata') project.title = 'REVISED';
      else if (name === 'graph') data.nodes[0].label = 'REVISED';
      else data.rows[0].values['column-2'] = name === 'mechanics' ? -1234 : '1234';
      const changed = Buffer.from(JSON.stringify(project, null, 2));
      const result = measure(changed);
      return result.code === 'SOURCE_IMPACT' && result.sourceChanged === true && result.approvalGranted === false &&
        result.impact.kind === (name === 'metadata' || name === 'graph' ? name : 'matrix') &&
        !/REVISED|1234|WITHHELD|synthetic/.test(JSON.stringify(result));
    });
    check(name + '/tamper', () => reader.checkCurrentStudioSource(Buffer.concat([output, Buffer.from(' ')]),
      evidence, bytes).code === 'OUTPUT_DIGEST_MISMATCH');
    check(name + '/rejected', () => {
      const record = JSON.parse(pair.evidence);
      const decision = JSON.parse(record.decisionText);
      record.decisionText = JSON.stringify({ ...decision, disposition: 'reject' });
      return reader.checkCurrentStudioSource(output, Buffer.from(JSON.stringify(record)), bytes).code === 'PUBLICATION_NOT_APPROVED';
    });
    check(name + '/privacy', () => !/WITHHELD|synthetic-|sourceText|decisionText|sourceSha256/.test(pair.output));
  }
  const expected = [...fixtures.map(name => 'fixture/' + name), 'producer/golden',
    ...profiles.flatMap(name => checks.map(test => name + '/' + test))];
  report.passed = expected.length === 63 && isDeepStrictEqual(cases.map(item => item.id), expected) &&
    cases.every(item => item.status === 'pass');
  return report;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const report = await exchange();
  const folder = new URL('.generated/', studio);
  mkdirSync(folder, {recursive: true});
  writeFileSync(new URL('publication-exchange.json', folder), JSON.stringify(report, null, 2) + '\n');
  for (const item of report.cases) if (item.status !== 'pass') console.error(item.id, item.status);
  console.log('Publication exchange:', report.cases.filter(c => c.status === 'pass').length, '/', report.cases.length);
  if (!report.passed) process.exitCode = 1;
}
