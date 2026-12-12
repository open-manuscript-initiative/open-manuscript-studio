import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { createJournalIssueFromOjsHandoff } from '../src/integrations/ojs/importOjsIssue.ts';
import { createVolumeFromOmpHandoff, type OmpVolumeHandoff } from '../src/integrations/omp/importOmpVolume.ts';
import { requireCompleteOmpChapterMapping } from '../src/model/ompChapterTransferTargets.ts';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { partitionManuscriptStudies } from '../src/model/sectionStructure.ts';
import { createPublicationBuildManifest } from '../src/services/publicationBuildManifest.ts';
import {
  buildIssuePdfSlice,
  buildIssuePdfSliceAsync,
  type IssuePdfSliceBuildInput,
  type IssuePdfSliceBuildResult,
} from '../src/services/issuePdfSliceBuild.ts';
import type { OmiManuscript } from '../src/types/omi.ts';
import { createOjsIssueHandoffFixture } from './fixtures/ojsIssueHandoff.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

const encode = (value: string) => new TextEncoder().encode(value);
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const parentBytes = encode('%PDF-1.7\nSynthetic parent issue\n%%EOF\n');
const sliceBytes = encode('%PDF-1.7\nSynthetic study slice árvíz\n%%EOF\n');

function inputFor(source: OmiManuscript, rootSectionId: string): IssuePdfSliceBuildInput {
  const profile = structuredClone(resolvePublicationProfile(source));
  const parentBuild = createPublicationBuildManifest({
    manuscript: source, profile, artifact: parentBytes,
    output: { format: 'pdf-print', mediaType: 'application/pdf', fileName: 'issue.pdf' },
    generator: { applicationVersion: '1.0.0-rc.12', renderer: 'vivliostyle-cli', rendererVersion: '11.0.4' },
    createdAt: '2026-12-12T10:00:00.000Z',
  });
  return {
    source, profile, parentBuild, layoutKey: 'a'.repeat(64), rootSectionId,
    firstPage: 3, lastPage: 5, pageCount: 12, bytes: sliceBytes.slice(),
    fileName: 'study-1.pdf', applicationVersion: '1.0.0-rc.12',
  };
}

function studyFixture(): IssuePdfSliceBuildInput {
  const source = createVersionedTestManuscript();
  const head = source.revisionHistory.revisions[0]!;
  head.id = 'revision-slice-fixture';
  source.headRevisionId = head.id;
  source.revisionHistory.headRevisionId = head.id;
  source.revisionHistory.rootRevisionId = head.id;
  return inputFor(source, source.sections[0]!.id);
}

function issueFixture(): IssuePdfSliceBuildInput {
  const source = createJournalIssueFromOjsHandoff(createOjsIssueHandoffFixture(), 'hu');
  return inputFor(source, partitionManuscriptStudies(source.sections)[0]!.rootSectionId);
}

function chapterFixture(): IssuePdfSliceBuildInput {
  const handoff: OmpVolumeHandoff = {
    protocol: 'omi-integration/1', profile: 'omi-integration/1/omp', kind: 'volume',
    installation: { installationId: 'press-1' }, context: { externalId: '1' },
    volume: { externalId: '3', publicationExternalId: '4', primaryLocale: 'hu', title: { hu: 'Kötet' } },
    doi: '10.1234/book', workType: 'edited-volume', mode: 'chapters',
    contributors: [{ externalId: '8', name: { given: 'Ada', family: 'Author' } }],
    chapters: [
      { externalId: '12', publicationExternalId: '4', sequence: 2, title: { hu: 'Második' }, contributorExternalIds: ['8'] },
      { externalId: '11', publicationExternalId: '4', sequence: 1, title: { hu: 'Első' }, contributorExternalIds: ['8'] },
    ],
    sources: [
      { chapterExternalId: '12', sourceDocument: { kind: 'docx', fileExternalId: '22', paragraphs: [{ text: 'Body 22' }] } },
      { chapterExternalId: '11', sourceDocument: { kind: 'docx', fileExternalId: '21', paragraphs: [{ text: 'Body 21' }] } },
    ],
  };
  const source = createVolumeFromOmpHandoff(handoff, 'hu');
  const chapter = requireCompleteOmpChapterMapping(source)[0]!;
  return { ...inputFor(source, chapter.rootSectionId), ompChapter: chapter, fileName: 'chapter-11.pdf' };
}

function withoutCreationTime(result: IssuePdfSliceBuildResult) {
  return { ...result, build: { ...result.build, createdAt: '<generated timestamp>' } };
}

function assertExactDigests(result: IssuePdfSliceBuildResult, input: IssuePdfSliceBuildInput) {
  assert.equal(result.build.output.digest.value, hash(input.bytes));
  assert.equal(result.build.output.byteLength, input.bytes.byteLength);
  assert.equal(result.build.rendererInput!.digest.value, hash(result.derivationText));
  assert.equal(result.build.rendererInput!.byteLength, encode(result.derivationText).byteLength);
  assert.equal(result.build.rendererInput!.mediaType, 'application/json');
  assert.deepEqual(JSON.parse(result.derivationText), result.derivation);
  assert.equal(result.derivation.parentPdfSha256, hash(parentBytes));
  assert.equal(result.derivation.parentBuildId, input.parentBuild.id);
  assert.equal(result.build.manuscript.revisionId, input.source.headRevisionId);
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test('async study slices preserve the exact legacy parent and derived build identities', async () => {
  // Captured from buildIssuePdfSlice before the async refactor, with this
  // deterministic source revision and unchanged extraction instruction.
  const input = studyFixture();
  assert.equal(input.parentBuild.id, 'urn:omi:publication-build:sha256:5486797a89a63f7eebd702ab23eb8adfd8a6e0c2cb8f782e6352ef90ed814d2e');
  const sync = buildIssuePdfSlice(input);
  const result = await buildIssuePdfSliceAsync(input);
  assert.equal(sync.build.id, 'urn:omi:publication-build:sha256:4d8c0bdc5fc43f0fb9db581cc8c30534bab2bcc1cded5880ad9571f79b42f7ba');
  assert.deepEqual(withoutCreationTime(result), withoutCreationTime(sync));
  assertExactDigests(result, input);
  assert.equal(result.build.output.fileName, 'study-1.pdf');
  assert.equal(result.build.generator.renderer, 'open-manuscript-studio-issue-pdf-slice');
  assert.equal(result.derivation.ompChapter, undefined);
});

test('actual OJS issue and OMP chapter imports produce the same asynchronous slice provenance', async t => {
  for (const [name, create] of [['OJS issue study', issueFixture], ['OMP chapter', chapterFixture]] as const) {
    await t.test(name, async () => {
      const input = create();
      const before = structuredClone(input);
      const result = await buildIssuePdfSliceAsync(input);
      assert.deepEqual(withoutCreationTime(result), withoutCreationTime(buildIssuePdfSlice(input)));
      assertExactDigests(result, input);
      assert.deepEqual(input, before);
      if (input.ompChapter) {
        assert.deepEqual(result.derivation.ompChapter, {
          rootSectionId: input.rootSectionId, installationId: 'press-1', contextId: 1,
          submissionId: 3, publicationId: 4, chapterId: 11, sourceChapterId: null,
        });
        assert.equal(result.build.generator.renderer, 'open-manuscript-studio-omp-chapter-pdf-slice');
      }
    });
  }
});

test('invalid parent, committed state, profile, ranges and PDF bytes retain synchronous rejection behavior', async t => {
  const cases: Array<[string, RegExp, (input: IssuePdfSliceBuildInput) => void]> = [
    ['parent format', /Invalid study PDF derivation/, input => { input.parentBuild.output.format = 'pdf-interactive'; }],
    ['parent manuscript', /Invalid study PDF derivation/, input => { input.parentBuild.manuscript.id = 'other'; }],
    ['parent revision', /Invalid study PDF derivation/, input => { input.parentBuild.manuscript.revisionId = 'other'; }],
    ['unknown study', /Invalid study PDF derivation/, input => { input.rootSectionId = 'unknown'; }],
    ['invalid layout identity', /Invalid study PDF derivation/, input => { input.layoutKey = 'not-a-digest'; }],
    ['nonintegral first page', /Invalid study PDF derivation/, input => { input.firstPage = 1.5; }],
    ['first page below one', /Invalid study PDF derivation/, input => { input.firstPage = 0; }],
    ['reversed range', /Invalid study PDF derivation/, input => { input.lastPage = 2; }],
    ['range exceeds parent', /Invalid study PDF derivation/, input => { input.lastPage = 13; }],
    ['page count over limit', /Invalid study PDF derivation/, input => { input.pageCount = 2001; }],
    ['invalid PDF signature', /Invalid study PDF derivation/, input => { input.bytes = encode('not a PDF\n%%EOF\n'); }],
    ['missing PDF terminator', /Invalid study PDF derivation/, input => { input.bytes = encode('%PDF-1.7 incomplete'); }],
    ['parent profile digest', /Issue build snapshot changed/, input => { input.parentBuild.profile.digest.value = '0'.repeat(64); }],
    ['parent state digest', /Issue build snapshot changed/, input => { input.parentBuild.manuscript.stateDigest.value = '0'.repeat(64); }],
    ['changed profile', /Issue build snapshot changed/, input => { input.profile.description += ' changed'; }],
    ['uncheckpointed source', /requires a checkpoint/, input => { input.source.title = 'Uncommitted change'; }],
  ];
  for (const [name, message, change] of cases) {
    await t.test(name, async () => {
      const input = studyFixture();
      change(input);
      assert.throws(() => buildIssuePdfSlice(input), message);
      await assert.rejects(buildIssuePdfSliceAsync(input), message);
    });
  }
});

test('OMP native chapter identity tampering is rejected before hashing', async t => {
  const input = chapterFixture();
  let digests = 0;
  t.mock.method(crypto.subtle, 'digest', () => {
    digests++;
    return Promise.reject(new Error('Unexpected digest for invalid chapter'));
  });
  for (const changed of [
    { ...input.ompChapter!, chapterId: 12 },
    { ...input.ompChapter!, installationId: 'different-press' },
    { ...input.ompChapter!, publicationId: 5 },
    { ...input.ompChapter!, sourceChapterId: 999 },
  ]) {
    assert.throws(() => buildIssuePdfSlice({ ...input, ompChapter: changed }), /Invalid OMP chapter PDF derivation identity/);
    await assert.rejects(buildIssuePdfSliceAsync({ ...input, ompChapter: changed }), /Invalid OMP chapter PDF derivation identity/);
  }
  assert.equal(digests, 0);
});

test('pending native hashes retain exact bytes, captured parent expectations, ranges and OMP identity', async t => {
  const input = chapterFixture();
  const padded = new Uint8Array(input.bytes.byteLength + 7).fill(0xff);
  padded.set(input.bytes, 3);
  input.bytes = padded.subarray(3, padded.length - 4);
  const expected = buildIssuePdfSlice(input);
  const gate = deferred();
  const submitted: BufferSource[] = [];
  const realDigest = crypto.subtle.digest.bind(crypto.subtle);
  t.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
    const result = realDigest(algorithm, bytes);
    submitted.push(bytes);
    return Promise.all([result, gate.promise]).then(([digest]) => digest);
  });
  const pending = buildIssuePdfSliceAsync(input);
  try {
    assert.equal(submitted.length, 5);
    const artifactView = submitted[3] as Uint8Array;
    assert.equal(artifactView.buffer, padded.buffer);
    assert.equal(artifactView.byteOffset, input.bytes.byteOffset);
    assert.equal(artifactView.byteLength, input.bytes.byteLength);
    padded.fill(7);
    input.bytes = encode('replacement');
    input.parentBuild.id = 'late-parent';
    input.parentBuild.output.digest.value = '1'.repeat(64);
    input.parentBuild.profile.digest.value = '2'.repeat(64);
    input.parentBuild.manuscript.stateDigest.value = '3'.repeat(64);
    input.rootSectionId = 'late-root';
    input.layoutKey = '4'.repeat(64);
    input.firstPage = 8;
    input.lastPage = 9;
    input.pageCount = 99;
    input.fileName = 'late.pdf';
    input.applicationVersion = 'late-version';
    input.ompChapter!.chapterId = 999;
    input.ompChapter!.installationId = 'late-installation';
    input.ompChapter!.sourceChapterId = 123;
    input.profile.description += ' changed after capture';
    input.source.title = 'changed after capture';
  } finally { gate.resolve(); }
  assert.deepEqual(withoutCreationTime(await pending), withoutCreationTime(expected));
});

test('repairing a bad parent digest while hashing cannot change the captured expected identity', async t => {
  for (const field of ['profile', 'state'] as const) {
    await t.test(field, async child => {
      const input = studyFixture();
      const parentDigest = field === 'profile' ? input.parentBuild.profile.digest : input.parentBuild.manuscript.stateDigest;
      const original = parentDigest.value;
      parentDigest.value = '0'.repeat(64);
      const gate = deferred();
      const realDigest = crypto.subtle.digest.bind(crypto.subtle);
      child.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
        const digest = realDigest(algorithm, bytes);
        return Promise.all([digest, gate.promise]).then(([result]) => result);
      });
      const rejected = assert.rejects(buildIssuePdfSliceAsync(input), /Issue build snapshot changed/);
      parentDigest.value = original;
      gate.resolve();
      await rejected;
    });
  }
});

test('stale slice callers fail before preparation and are checked again after hashing', async t => {
  await t.test('already stale', async child => {
    const input = studyFixture();
    input.rootSectionId = 'also-invalid';
    const reason = new Error('Reviewed plan was discarded');
    let digests = 0;
    child.mock.method(crypto.subtle, 'digest', () => { digests++; return Promise.reject(new Error('Unexpected digest')); });
    await assert.rejects(buildIssuePdfSliceAsync(input, () => { throw reason; }), error => error === reason);
    assert.equal(digests, 0);
  });
  await t.test('changed during hashing', async child => {
    const gate = deferred();
    const realDigest = crypto.subtle.digest.bind(crypto.subtle);
    child.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
      const digest = realDigest(algorithm, bytes);
      return Promise.all([digest, gate.promise]).then(([result]) => result);
    });
    let current = true;
    const reason = new Error('Issue or processor changed during hashing');
    const rejected = assert.rejects(buildIssuePdfSliceAsync(studyFixture(), () => {
      if (!current) throw reason;
    }), error => error === reason);
    current = false;
    gate.resolve();
    await rejected;
  });
});

test('any native semantic, profile or slice digest failure propagates without synchronous fallback', async t => {
  const jobs = ['committed state', 'working state', 'profile', 'artifact', 'derivation'];
  for (const [index, name] of jobs.entries()) {
    await t.test(name, async child => {
      const realDigest = crypto.subtle.digest.bind(crypto.subtle);
      const failure = new Error('Synthetic native digest failure');
      const nativeJobs: Promise<ArrayBuffer>[] = [];
      let calls = 0;
      child.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
        calls++;
        const job = calls === index + 1 ? Promise.reject(failure) : realDigest(algorithm, bytes);
        nativeJobs.push(job);
        return job;
      });
      try {
        await assert.rejects(buildIssuePdfSliceAsync(studyFixture()), error => error === failure);
        assert.equal(calls, jobs.length);
      } finally {
        // The rejected attempt retains admission until sibling native work
        // settles. Drain it before starting the next independent failure case.
        await Promise.allSettled(nativeJobs);
        await new Promise<void>(resolve => { setImmediate(resolve); });
      }
    });
  }
});
