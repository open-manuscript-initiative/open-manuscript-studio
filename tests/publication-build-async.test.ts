import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import {
  ensureManuscriptRevisionStateDigests,
  getRevisionStateDigest,
} from '../src/model/revisionIntegrity.ts';
import {
  createPublicationBuildManifest,
  createPublicationBuildManifestAsync,
  serializePublicationBuildManifest,
  type CreatePublicationBuildManifestInput,
} from '../src/services/publicationBuildManifest.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

const encode = (value: string) => new TextEncoder().encode(value);
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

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
    await t.test(candidate.name, async () => {
      const input = fixture();
      input.artifact = candidate.artifact;
      input.rendererInput = candidate.rendererInput === undefined ? undefined : {
        value: candidate.rendererInput, mediaType: 'application/octet-stream',
      };
      const expected = createPublicationBuildManifest(input);
      const actual = await createPublicationBuildManifestAsync(input);
      assert.deepEqual(actual, expected);
      assert.equal(serializePublicationBuildManifest(actual), serializePublicationBuildManifest(expected));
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
  assert.deepEqual(input.manuscript, before);
  assert.equal(getRevisionStateDigest(head), undefined);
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

test('invalid committed state and required metadata are rejected before any raw-byte crypto job starts', async t => {
  let digests = 0;
  t.mock.method(crypto.subtle, 'digest', () => {
    digests++;
    return Promise.reject(new Error('Unexpected raw-byte digest during invalid input validation'));
  });
  const cases: Array<[string, RegExp, (input: CreatePublicationBuildManifestInput) => void]> = [
    ['missing head', /requires committed head revision/i, input => { input.manuscript.headRevisionId = 'missing-revision'; }],
    ['tampered committed snapshot', /state digest is mismatch/i, input => {
      input.manuscript.revisionHistory.revisions[0]!.snapshot.state.title = 'Tampered committed title';
    }],
    ['unsupported declared digest', /state digest is unsupported/i, input => {
      Object.assign(getRevisionStateDigest(input.manuscript.revisionHistory.revisions[0]!)!, { algorithm: 'sha1' });
    }],
    ['uncheckpointed changes', /requires a checkpoint/i, input => { input.manuscript.title = 'Uncommitted title'; }],
    ['empty output filename', /fileName must not be empty/i, input => { input.output.fileName = '  '; }],
    ['empty renderer version', /rendererVersion must not be empty/i, input => { input.generator.rendererVersion = ' '; }],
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

test('both byte views and all manifest metadata are captured before pending digest resolution', async t => {
  const input = fixture();
  const artifact = Uint8Array.of(0xee, 0xdd, 0, 0xff, 0x80, 0x61, 0xcc);
  const renderer = Uint8Array.of(0xaa, 0, 0x80, 0xff, 0xbb);
  input.artifact = artifact.subarray(2, 6);
  input.rendererInput = { value: renderer.subarray(1, 4), mediaType: 'application/octet-stream' };
  const expected = createPublicationBuildManifest(input);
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
    assert.equal(submitted.length, 2, 'both raw inputs must be submitted before the first await');
    for (const [index, original] of [input.artifact, input.rendererInput.value].entries()) {
      assert.ok(ArrayBuffer.isView(submitted[index]));
      const view = submitted[index] as Uint8Array;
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
    getRevisionStateDigest(head)!.value = 'a'.repeat(64);
    input.createdAt = '2099-01-01T00:00:00.000Z';
  } finally { gate.resolve(); }
  const result = await pending;
  assert.deepEqual(result, expected);
  assert.equal(serializePublicationBuildManifest(result), serializePublicationBuildManifest(expected));
});

test('failure of either WebCrypto digest propagates without synchronous hashing fallback', async t => {
  for (const failingCall of [1, 2]) {
    await t.test(`digest ${failingCall}`, async child => {
      const failure = new Error(`Synthetic WebCrypto failure ${failingCall}`);
      const realDigest = crypto.subtle.digest.bind(crypto.subtle);
      let calls = 0;
      child.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
        calls++;
        return calls === failingCall ? Promise.reject(failure) : realDigest(algorithm, bytes);
      });
      await assert.rejects(createPublicationBuildManifestAsync(fixture()), error => error === failure);
      assert.equal(calls, 2);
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
  assert.equal(digests, 2);
  current = false;
  gate.resolve();
  await rejected;
  assert.ok(checks >= 2);
});
