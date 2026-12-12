import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import {
  ensureManuscriptRevisionStateDigests,
  getRevisionStateDigest,
} from '../src/model/revisionIntegrity.ts';
import { canonicalizeManuscriptState } from '../src/model/stateDigest.ts';
import { extractManuscriptState } from '../src/model/versioning.ts';
import {
  createPublicationBuildManifest,
  createPublicationBuildManifestAsync,
  serializePublicationBuildManifest,
  type CreatePublicationBuildManifestInput,
} from '../src/services/publicationBuildManifest.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

const encode = (value: string) => new TextEncoder().encode(value);
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const DIGEST_JOBS = ['committed state', 'working state', 'profile', 'artifact', 'renderer input'] as const;

function fixture(): CreatePublicationBuildManifestInput {
  const manuscript = ensureManuscriptRevisionStateDigests(createVersionedTestManuscript());
  const head = manuscript.revisionHistory.revisions[0]!;
  head.id = 'revision-async-fixture';
  manuscript.headRevisionId = head.id;
  manuscript.revisionHistory.headRevisionId = head.id;
  manuscript.revisionHistory.rootRevisionId = head.id;
  return {
    manuscript,
    profile: structuredClone(resolvePublicationProfile(manuscript)),
    artifact: encode('%PDF-1.7\nárvíztűrő 😀\n%%EOF\n'),
    rendererInput: { value: '<html><body>árvíztűrő 😀</body></html>', mediaType: 'text/html;charset=utf-8' },
    output: { format: 'pdf-print', mediaType: 'application/pdf', fileName: 'article.pdf' },
    generator: {
      applicationVersion: '1.0.0-rc.12', applicationBuild: '42', applicationCommit: 'abcdef123',
      renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
    },
    createdAt: '2026-12-12T10:00:00.000Z',
  };
}

// Captured from the unchanged synchronous implementation before LCC-09k.
// Parity between two APIs sharing an assembler alone would miss common drift.
const LEGACY_SERIALIZED = `{
  "model": "omi-publication-build",
  "version": "0.1.0",
  "id": "urn:omi:publication-build:sha256:2885505aa1578bfbc6bdbf15e206ac7fa7a4d85f2f344b19ba07c32b79ce6d60",
  "createdAt": "2026-12-12T10:00:00.000Z",
  "manuscript": {
    "id": "manuscript-test",
    "revisionId": "revision-async-fixture",
    "stateDigest": {
      "algorithm": "sha256",
      "value": "d81f900a997ab6e001693c3e22cdf6f41fb7fe312c0178a735212bda24a3bae5",
      "canonicalization": "omi-manuscript-state-json-v1"
    }
  },
  "profile": {
    "id": "omi-generic-scholarly",
    "version": "0.2.0",
    "digest": {
      "algorithm": "sha256",
      "value": "e45db967eb17ddb4b7db70f7abc3b4bfbe87329d230aeb3ff8e2a5009ccb6cf1",
      "canonicalization": "omi-publication-profile-json-v1"
    }
  },
  "output": {
    "format": "pdf-print",
    "mediaType": "application/pdf",
    "fileName": "article.pdf",
    "byteLength": 34,
    "digest": {
      "algorithm": "sha256",
      "value": "0d2dd82d429794177457f4d089272978d75a8f025d369b90ad8e39e0c1645019"
    }
  },
  "rendererInput": {
    "mediaType": "text/html;charset=utf-8",
    "byteLength": 44,
    "digest": {
      "algorithm": "sha256",
      "value": "91f9baa6fb2f94969068a5a07abdc083ed4363422a6789d71e1ac8230751da45"
    }
  },
  "generator": {
    "application": "open-manuscript-studio",
    "applicationVersion": "1.0.0-rc.12",
    "applicationBuild": "42",
    "applicationCommit": "abcdef123",
    "renderer": "vivliostyle-cli",
    "rendererVersion": "11.0.4"
  }
}
`;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test('async and synchronous publication manifests retain the exact pre-refactor identity and serialization', async () => {
  const input = fixture();
  assert.equal(serializePublicationBuildManifest(createPublicationBuildManifest(input)), LEGACY_SERIALIZED);
  assert.equal(serializePublicationBuildManifest(await createPublicationBuildManifestAsync(input)), LEGACY_SERIALIZED);
});

test('async digests match synchronous manifests and independent hashes for Unicode, offset views and empty inputs', async t => {
  const binary = Uint8Array.of(0xee, 0xdd, 0, 0xff, 0x80, 0x61, 0xcc);
  const renderer = Uint8Array.of(0xaa, 0, 0x80, 0xff, 0xbb);
  const cases: Array<{ name: string; artifact: string | Uint8Array; rendererInput?: string | Uint8Array }> = [
    { name: 'Unicode strings', artifact: 'Árvíz — ελληνικά — українська 😀\ud800', rendererInput: '<p>Ősz 😀</p>' },
    { name: 'nonzero offset binary views', artifact: binary.subarray(2, 6), rendererInput: renderer.subarray(1, 4) },
    { name: 'empty artifact and present empty renderer input', artifact: new Uint8Array(), rendererInput: '' },
    { name: 'absent renderer input', artifact: 'standalone artifact' },
  ];
  for (const candidate of cases) {
    await t.test(candidate.name, async child => {
      const input = fixture();
      input.artifact = candidate.artifact;
      input.rendererInput = candidate.rendererInput === undefined ? undefined : {
        value: candidate.rendererInput, mediaType: 'application/octet-stream',
      };
      const expected = createPublicationBuildManifest(input);
      const submitted: Uint8Array[] = [];
      const realDigest = crypto.subtle.digest.bind(crypto.subtle);
      child.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
        assert.ok(ArrayBuffer.isView(bytes));
        submitted.push(bytes as Uint8Array);
        return realDigest(algorithm, bytes);
      });
      const actual = await createPublicationBuildManifestAsync(input);
      assert.equal(submitted.length, candidate.rendererInput === undefined ? 4 : 5);
      assert.deepEqual(actual, expected);
      assert.equal(serializePublicationBuildManifest(actual), serializePublicationBuildManifest(expected));
      assert.equal(new TextDecoder().decode(submitted[0]), canonicalizeManuscriptState(input.manuscript.revisionHistory.revisions[0]!.snapshot.state));
      assert.equal(new TextDecoder().decode(submitted[1]), canonicalizeManuscriptState(extractManuscriptState(input.manuscript)));
      assert.deepEqual(JSON.parse(new TextDecoder().decode(submitted[2])), input.profile);
      assert.equal(actual.manuscript.stateDigest.value, hash(submitted[0]!));
      assert.equal(actual.manuscript.stateDigest.value, hash(submitted[1]!));
      assert.equal(actual.profile.digest.value, hash(submitted[2]!));
      assert.equal(actual.output.digest.value, hash(candidate.artifact));
      assert.equal(actual.output.byteLength, typeof candidate.artifact === 'string'
        ? encode(candidate.artifact).byteLength : candidate.artifact.byteLength);
      if (candidate.rendererInput === undefined) assert.equal('rendererInput' in actual, false);
      else {
        assert.equal(actual.rendererInput!.digest.value, hash(candidate.rendererInput));
        assert.equal(actual.rendererInput!.byteLength, typeof candidate.rendererInput === 'string'
          ? encode(candidate.rendererInput).byteLength : candidate.rendererInput.byteLength);
      }
    });
  }
});

test('a missing optional revision digest remains supported without mutating the manuscript', async () => {
  const input = fixture();
  const head = input.manuscript.revisionHistory.revisions[0]!;
  Reflect.deleteProperty(head, 'stateDigest');
  const before = structuredClone(input.manuscript);
  const expected = createPublicationBuildManifest(input);
  assert.deepEqual(await createPublicationBuildManifestAsync(input), expected);
  assert.equal(expected.manuscript.stateDigest.value, hash(canonicalizeManuscriptState(head.snapshot.state)));
  assert.deepEqual(input.manuscript, before);
  assert.equal(getRevisionStateDigest(head), undefined);
});

test('an explicit null revision digest retains the legacy optional-evidence behavior', async () => {
  const input = fixture();
  const head = input.manuscript.revisionHistory.revisions[0]!;
  Reflect.set(head, 'stateDigest', null);
  const before = structuredClone(input.manuscript);
  const expected = createPublicationBuildManifest(input);
  assert.deepEqual(await createPublicationBuildManifestAsync(input), expected);
  assert.equal(expected.manuscript.stateDigest.value, hash(canonicalizeManuscriptState(head.snapshot.state)));
  assert.deepEqual(input.manuscript, before);
  assert.equal(getRevisionStateDigest(head), null);
});

test('uppercase supported revision evidence preserves its original spelling and manifest identity', async () => {
  const input = fixture();
  const digest = getRevisionStateDigest(input.manuscript.revisionHistory.revisions[0]!)!;
  const lowercase = digest.value;
  digest.value = lowercase.toUpperCase();
  const before = structuredClone(input);
  const expected = createPublicationBuildManifest(input);
  const actual = await createPublicationBuildManifestAsync(input);
  assert.deepEqual(actual, expected);
  assert.equal(actual.manuscript.stateDigest.value, lowercase.toUpperCase());
  assert.equal(actual.manuscript.stateDigest.value.toLowerCase(), hash(canonicalizeManuscriptState(input.manuscript.revisionHistory.revisions[0]!.snapshot.state)));
  assert.notEqual(actual.id, createPublicationBuildManifest({ ...input, manuscript: fixture().manuscript }).id);
  assert.deepEqual(input, before);
});

test('native semantic hashes preserve canonical nested image preview exclusions', async t => {
  const input = fixture();
  const figure = {
    id: 'nested-figure', type: 'image', content: '',
    visual: {
      kind: 'image' as const, assetId: 'asset-1', src: 'blob:committed-authoring-preview',
      mediaType: 'image/png', fileName: 'figure.png', alt: 'Árvíz 😀',
    },
  };
  input.manuscript.sections[0]!.blocks[0]!.children = [figure];
  const head = input.manuscript.revisionHistory.revisions[0]!;
  head.snapshot.state = extractManuscriptState(input.manuscript);
  const canonicalState = canonicalizeManuscriptState(head.snapshot.state);
  getRevisionStateDigest(head)!.value = hash(canonicalState);
  figure.visual.src = 'blob:current-authoring-preview';
  const before = structuredClone(input);
  const submitted: Uint8Array[] = [];
  const realDigest = crypto.subtle.digest.bind(crypto.subtle);
  t.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
    submitted.push(bytes as Uint8Array);
    return realDigest(algorithm, bytes);
  });
  const actual = await createPublicationBuildManifestAsync(input);
  assert.deepEqual(actual, createPublicationBuildManifest(input));
  assert.equal(submitted.length, DIGEST_JOBS.length);
  assert.equal(new TextDecoder().decode(submitted[0]), canonicalState);
  assert.equal(new TextDecoder().decode(submitted[1]), canonicalState);
  assert.equal(actual.manuscript.stateDigest.value, hash(canonicalState));
  assert.equal(JSON.parse(canonicalState).sections[0].blocks[0].children[0].visual.src, '');
  assert.deepEqual(input, before);
});

test('async build identity changes with output, renderer source, profile and generator while excluding creation time', async t => {
  const input = fixture();
  const baseline = await createPublicationBuildManifestAsync(input);
  const changes: Array<[string, (candidate: CreatePublicationBuildManifestInput) => void]> = [
    ['artifact', candidate => { candidate.artifact = 'changed artifact'; }],
    ['renderer input', candidate => { candidate.rendererInput!.value = '<p>Changed source</p>'; }],
    ['profile', candidate => { candidate.profile.description += ' Changed without a version bump.'; }],
    ['filename', candidate => { candidate.output.fileName = 'renamed.pdf'; }],
    ['generator version', candidate => { candidate.generator.rendererVersion = '11.0.5'; }],
  ];
  for (const [name, change] of changes) {
    await t.test(name, async () => {
      const changed = structuredClone(input);
      change(changed);
      const result = await createPublicationBuildManifestAsync(changed);
      assert.notEqual(result.id, baseline.id);
      assert.deepEqual(result, createPublicationBuildManifest(changed));
    });
  }
  const later = await createPublicationBuildManifestAsync({ ...input, createdAt: '2026-12-13T10:00:00.000Z' });
  assert.equal(later.id, baseline.id);
  assert.notEqual(later.createdAt, baseline.createdAt);
});

test('invalid structure and required metadata are rejected before any crypto job starts', async t => {
  let digests = 0;
  t.mock.method(crypto.subtle, 'digest', () => {
    digests++;
    return Promise.reject(new Error('Unexpected digest during invalid input validation'));
  });
  const cases: Array<[string, RegExp, (input: CreatePublicationBuildManifestInput) => void]> = [
    ['missing head', /requires committed head revision/i, input => { input.manuscript.headRevisionId = 'missing-revision'; }],
    ['empty output filename', /fileName must not be empty/i, input => { input.output.fileName = '  '; }],
    ['empty output media type', /mediaType must not be empty/i, input => { input.output.mediaType = '  '; }],
    ['empty renderer version', /rendererVersion must not be empty/i, input => { input.generator.rendererVersion = ' '; }],
    ['empty application version', /applicationVersion must not be empty/i, input => { input.generator.applicationVersion = ' '; }],
    ['empty renderer input media type', /rendererInput.mediaType must not be empty/i, input => { input.rendererInput!.mediaType = ' '; }],
    ['empty profile identifier', /profile.id must not be empty/i, input => { input.profile.id = ' '; }],
    ['non-finite committed state', /non-finite/i, input => {
      Reflect.set(input.manuscript.revisionHistory.revisions[0]!.snapshot.state, 'invalidNumber', Number.NaN);
    }],
    ['non-finite profile', /non-finite/i, input => { Reflect.set(input.profile, 'invalidNumber', Number.POSITIVE_INFINITY); }],
  ];
  for (const [name, message, change] of cases) {
    await t.test(name, async () => {
      const input = fixture();
      change(input);
      await assert.rejects(createPublicationBuildManifestAsync(input), message);
      assert.equal(digests, 0);
    });
  }
});

test('every unsupported revision digest declaration is rejected without native hashing', async t => {
  let digests = 0;
  t.mock.method(crypto.subtle, 'digest', () => {
    digests++;
    return Promise.reject(new Error('Unexpected digest for unsupported declaration'));
  });
  const declarations = [
    ['algorithm', { algorithm: 'sha1' }],
    ['canonicalization', { canonicalization: 'unknown-v2' }],
    ['scope', { scope: 'whole-document' }],
    ['media type', { mediaType: 'application/json' }],
    ['schema', { schema: 'unsupported-schema' }],
    ['non-array exclusions', { exclusions: 'versioning-envelope' }],
    ['missing exclusion', { exclusions: ['versioning-envelope'] }],
    ['extra exclusion', { exclusions: ['versioning-envelope', 'asset-backed-image-authoring-preview-src', 'title'] }],
    ['reordered exclusions', { exclusions: ['asset-backed-image-authoring-preview-src', 'versioning-envelope'] }],
    ['wrong exclusion', { exclusions: ['versioning-envelope', 'other'] }],
    ['short digest', { value: 'a'.repeat(63) }],
    ['non-hex digest', { value: 'g'.repeat(64) }],
  ] as const;
  for (const [name, declaration] of declarations) {
    await t.test(name, async () => {
      const input = fixture();
      Object.assign(getRevisionStateDigest(input.manuscript.revisionHistory.revisions[0]!)!, declaration);
      assert.throws(() => createPublicationBuildManifest(input), /state digest is unsupported/i);
      await assert.rejects(createPublicationBuildManifestAsync(input), /state digest is unsupported/i);
      assert.equal(digests, 0);
    });
  }
});

test('present falsy revision digest declarations are rejected before hashing rather than treated as missing', async t => {
  let digests = 0;
  t.mock.method(crypto.subtle, 'digest', () => {
    digests++;
    return Promise.reject(new Error('Unexpected digest for malformed declaration'));
  });
  for (const [name, declaration] of [['zero', 0], ['false', false], ['empty string', ''], ['NaN', Number.NaN]] as const) {
    await t.test(name, async () => {
      const input = fixture();
      Reflect.set(input.manuscript.revisionHistory.revisions[0]!, 'stateDigest', declaration);
      assert.throws(() => createPublicationBuildManifest(input));
      await assert.rejects(createPublicationBuildManifestAsync(input), /state digest is unsupported/i);
      assert.equal(digests, 0);
    });
  }
});

test('native semantic verification rejects changed state with committed integrity checked before checkpoint equality', async t => {
  const cases: Array<[string, RegExp, (input: CreatePublicationBuildManifestInput) => void]> = [
    ['tampered committed snapshot', /state digest is mismatch/i, input => {
      input.manuscript.revisionHistory.revisions[0]!.snapshot.state.title = 'Tampered committed title';
    }],
    ['mismatched declared digest', /state digest is mismatch/i, input => {
      getRevisionStateDigest(input.manuscript.revisionHistory.revisions[0]!)!.value = '0'.repeat(64);
    }],
    ['uncheckpointed title', /requires a checkpoint/i, input => { input.manuscript.title = 'Uncommitted title'; }],
    ['semantic collection reordering', /requires a checkpoint/i, input => { input.manuscript.keywords.reverse(); }],
    ['both committed and working snapshots differ', /state digest is mismatch/i, input => {
      input.manuscript.revisionHistory.revisions[0]!.snapshot.state.title = 'Tampered committed title';
      input.manuscript.title = 'Uncommitted title';
    }],
    ['missing declaration with uncheckpointed changes', /requires a checkpoint/i, input => {
      Reflect.deleteProperty(input.manuscript.revisionHistory.revisions[0]!, 'stateDigest');
      input.manuscript.title = 'Uncommitted title';
    }],
  ];
  for (const [name, message, change] of cases) {
    await t.test(name, async child => {
      const input = fixture();
      change(input);
      assert.throws(() => createPublicationBuildManifest(input), message);
      const realDigest = crypto.subtle.digest.bind(crypto.subtle);
      let digests = 0;
      child.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
        digests++;
        return realDigest(algorithm, bytes);
      });
      const rejected = assert.rejects(createPublicationBuildManifestAsync(input), message);
      assert.equal(digests, DIGEST_JOBS.length, 'all native inputs are submitted before awaiting semantic verification');
      await rejected;
    });
  }
});

test('all canonical metadata and both byte views are captured before pending digest resolution', async t => {
  const input = fixture();
  const artifact = Uint8Array.of(0xee, 0xdd, 0, 0xff, 0x80, 0x61, 0xcc);
  const renderer = Uint8Array.of(0xaa, 0, 0x80, 0xff, 0xbb);
  input.artifact = artifact.subarray(2, 6);
  input.rendererInput = { value: renderer.subarray(1, 4), mediaType: 'application/octet-stream' };
  const expected = createPublicationBuildManifest(input);
  const expectedHead = canonicalizeManuscriptState(input.manuscript.revisionHistory.revisions[0]!.snapshot.state);
  const expectedWorking = canonicalizeManuscriptState(extractManuscriptState(input.manuscript));
  const expectedProfile = structuredClone(input.profile);
  const gate = deferred();
  const submitted: BufferSource[] = [];
  const realDigest = crypto.subtle.digest.bind(crypto.subtle);
  t.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
    // Let real WebCrypto snapshot immediately; defer only its completion.
    const digest = realDigest(algorithm, bytes);
    submitted.push(bytes);
    return Promise.all([digest, gate.promise]).then(([result]) => result);
  });
  const pending = createPublicationBuildManifestAsync(input);
  try {
    assert.equal(submitted.length, DIGEST_JOBS.length, 'all native inputs must be submitted before the first await');
    assert.equal(new TextDecoder().decode(submitted[0]), expectedHead);
    assert.equal(new TextDecoder().decode(submitted[1]), expectedWorking);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(submitted[2])), expectedProfile);
    for (const [index, original] of [input.artifact, input.rendererInput.value].entries()) {
      assert.ok(ArrayBuffer.isView(submitted[index + 3]));
      const view = submitted[index + 3] as Uint8Array;
      assert.equal(view.buffer, (original as Uint8Array).buffer, 'ordinary ArrayBuffer input needs no extra full JS copy');
      assert.equal(view.byteOffset, (original as Uint8Array).byteOffset);
      assert.equal(view.byteLength, (original as Uint8Array).byteLength);
    }
    artifact.fill(9);
    renderer.fill(8);
    input.artifact = 'replacement artifact';
    input.rendererInput.value = 'replacement renderer input';
    input.rendererInput.mediaType = 'text/plain';
    input.output.fileName = 'late.pdf';
    input.output.mediaType = 'text/plain';
    input.output.format = 'pdf-interactive';
    input.generator.renderer = 'changed-renderer';
    input.generator.rendererVersion = '99';
    input.generator.applicationVersion = '99';
    input.generator.applicationBuild = '99';
    input.generator.applicationCommit = 'late-commit';
    input.profile.id = 'changed-profile';
    input.profile.version = '99';
    input.profile.description += ' Late change.';
    input.manuscript.id = 'changed-manuscript';
    input.manuscript.title = 'Late manuscript change';
    const head = input.manuscript.revisionHistory.revisions[0]!;
    head.id = 'changed-revision';
    head.snapshot.state.title = 'Late committed snapshot change';
    head.snapshot.state.keywords.reverse();
    Object.assign(getRevisionStateDigest(head)!, {
      algorithm: 'sha1', canonicalization: 'late-canonicalization', value: 'a'.repeat(64),
    });
    input.createdAt = '2099-01-01T00:00:00.000Z';
  } finally { gate.resolve(); }
  const result = await pending;
  assert.deepEqual(result, expected);
  assert.equal(serializePublicationBuildManifest(result), serializePublicationBuildManifest(expected));
});

test('canonical snapshots and expected declarations are fixed before the first native submission', async t => {
  const input = fixture();
  const expected = createPublicationBuildManifest(input);
  const originalWorking = canonicalizeManuscriptState(extractManuscriptState(input.manuscript));
  const originalProfile = structuredClone(input.profile);
  const submitted: Uint8Array[] = [];
  const gate = deferred();
  const realDigest = crypto.subtle.digest.bind(crypto.subtle);
  t.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
    // The mutation occurs while the other four jobs have not yet been called.
    // Each job must use already captured bytes and expectations nevertheless.
    const digest = realDigest(algorithm, bytes);
    submitted.push(bytes as Uint8Array);
    if (submitted.length === 1) {
      input.manuscript.revisionHistory.revisions[0]!.snapshot.state.title = 'Changed inside native submission';
      input.manuscript.title = 'Changed working state inside native submission';
      input.profile.description += ' Changed inside native submission.';
      getRevisionStateDigest(input.manuscript.revisionHistory.revisions[0]!)!.value = '0'.repeat(64);
    }
    return Promise.all([digest, gate.promise]).then(([result]) => result);
  });
  const pending = createPublicationBuildManifestAsync(input);
  try {
    assert.equal(submitted.length, DIGEST_JOBS.length);
    assert.equal(new TextDecoder().decode(submitted[1]), originalWorking);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(submitted[2])), originalProfile);
  } finally { gate.resolve(); }
  assert.deepEqual(await pending, expected);
});

test('repairing semantic state or a declaration while hashing cannot change the captured verification result', async t => {
  for (const field of ['declared digest', 'committed state', 'working state'] as const) {
    await t.test(field, async child => {
      const input = fixture();
      const head = input.manuscript.revisionHistory.revisions[0]!;
      const declared = getRevisionStateDigest(head)!;
      const originalDigest = declared.value;
      const originalTitle = head.snapshot.state.title;
      if (field === 'declared digest') declared.value = '0'.repeat(64);
      else if (field === 'committed state') head.snapshot.state.title = 'Tampered committed state';
      else input.manuscript.title = 'Uncommitted working state';
      const gate = deferred();
      const realDigest = crypto.subtle.digest.bind(crypto.subtle);
      let digests = 0;
      child.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
        const digest = realDigest(algorithm, bytes);
        digests++;
        return Promise.all([digest, gate.promise]).then(([result]) => result);
      });
      const rejected = assert.rejects(createPublicationBuildManifestAsync(input),
        field === 'working state' ? /requires a checkpoint/i : /state digest is mismatch/i);
      try {
        assert.equal(digests, DIGEST_JOBS.length);
        declared.value = originalDigest;
        head.snapshot.state.title = originalTitle;
        input.manuscript.title = originalTitle;
      } finally { gate.resolve(); }
      await rejected;
    });
  }
});

test('failure of any semantic, profile or raw WebCrypto digest propagates without synchronous fallback', async t => {
  for (const [index, name] of DIGEST_JOBS.entries()) {
    const failingCall = index + 1;
    await t.test(name, async child => {
      const failure = new Error(`Synthetic WebCrypto failure ${failingCall}`);
      const realDigest = crypto.subtle.digest.bind(crypto.subtle);
      const nativeJobs: Promise<ArrayBuffer>[] = [];
      let calls = 0;
      child.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
        calls++;
        const job = calls === failingCall ? Promise.reject(failure) : realDigest(algorithm, bytes);
        nativeJobs.push(job);
        return job;
      });
      try {
        await assert.rejects(createPublicationBuildManifestAsync(fixture()), error => error === failure);
        assert.equal(calls, DIGEST_JOBS.length);
      } finally {
        // A fail-fast rejection leaves sibling native jobs admitted. Finish
        // their promises and cleanup before the next independent failure case.
        await Promise.allSettled(nativeJobs);
        await new Promise<void>(resolve => { setImmediate(resolve); });
      }
    });
  }
});

test('an already stale caller is rejected before validation or WebCrypto submission', async t => {
  const reason = new Error('Export document was closed');
  let calls = 0;
  t.mock.method(crypto.subtle, 'digest', () => {
    calls++;
    return Promise.reject(new Error('Unexpected digest for stale caller'));
  });
  const input = fixture();
  input.manuscript.headRevisionId = 'also-invalid';
  await assert.rejects(createPublicationBuildManifestAsync(input, () => { throw reason; }), error => error === reason);
  assert.equal(calls, 0);
});

test('currentness is checked again after pending digests and obsolete results are discarded', async t => {
  const gate = deferred();
  const realDigest = crypto.subtle.digest.bind(crypto.subtle);
  let digests = 0;
  t.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
    const digest = realDigest(algorithm, bytes);
    digests++;
    return Promise.all([digest, gate.promise]).then(([result]) => result);
  });
  const reason = new Error('Export source changed during digest computation');
  let current = true;
  let checks = 0;
  const pending = createPublicationBuildManifestAsync(fixture(), () => {
    checks++;
    if (!current) throw reason;
  });
  const rejected = assert.rejects(pending, error => error === reason);
  assert.equal(digests, DIGEST_JOBS.length);
  current = false;
  gate.resolve();
  await rejected;
  assert.ok(checks >= 2);
});

test('a late currentness failure takes precedence over a captured semantic mismatch', async t => {
  const input = fixture();
  input.manuscript.revisionHistory.revisions[0]!.snapshot.state.title = 'Tampered committed state';
  const gate = deferred();
  const realDigest = crypto.subtle.digest.bind(crypto.subtle);
  t.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
    const digest = realDigest(algorithm, bytes);
    return Promise.all([digest, gate.promise]).then(([result]) => result);
  });
  const reason = new Error('Export document changed before semantic verification completed');
  let current = true;
  const rejected = assert.rejects(createPublicationBuildManifestAsync(input, () => {
    if (!current) throw reason;
  }), error => error === reason);
  current = false;
  gate.resolve();
  await rejected;
});
