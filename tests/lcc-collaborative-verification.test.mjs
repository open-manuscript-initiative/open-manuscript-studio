import assert from 'node:assert/strict';
import test from 'node:test';
import { sha256, verifyBuild, verifyMarkers } from '../scripts/lcc-collaborative/verify.mjs';

const canonical = value => value !== null && typeof value === 'object'
  ? Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
    : '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
  : JSON.stringify(value);

// Transport-sized unit specimen only. Actual PDF acceptance additionally calls
// qpdf and Poppler in createPdfVerifier on the real browser downloads in CI.
function specimen() {
  const pdf = Buffer.from('%PDF-1.7\nSynthetic verifier unit specimen\n%%EOF\n');
  const expected = { manuscriptId: 'manuscript', revisionId: 'revision-a', canonicalState: '{"title":"Revision A"}',
    canonicalProfile: '{"id":"profile","version":"1"}', html: '<p>OMIKEEP OMIREMOVE OMIACCEPTED</p>' };
  const identity = { model: 'omi-publication-build', version: '0.1.0',
    manuscript: { id: expected.manuscriptId, revisionId: expected.revisionId,
      stateDigest: { algorithm: 'sha256', canonicalization: 'omi-manuscript-state-json-v1', value: sha256(expected.canonicalState) } },
    profile: { id: 'profile', version: '1', digest: { algorithm: 'sha256', canonicalization: 'omi-publication-profile-json-v1', value: sha256(expected.canonicalProfile) } },
    output: { format: 'pdf-print', mediaType: 'application/pdf', fileName: 'specimen.pdf', byteLength: pdf.length,
      digest: { algorithm: 'sha256', value: sha256(pdf) } },
    rendererInput: { mediaType: 'text/html;charset=utf-8', byteLength: Buffer.byteLength(expected.html),
      digest: { algorithm: 'sha256', value: sha256(expected.html) } },
    generator: { application: 'open-manuscript-studio', applicationVersion: '1.0.0-rc.12',
      renderer: 'vivliostyle-cli', rendererVersion: '11.0.4' } };
  const sidecarText = JSON.stringify({ ...identity, id: 'urn:omi:publication-build:sha256:' + sha256(canonical(identity)),
    createdAt: '2026-12-13T00:00:00.000Z' });
  return { pdf, sidecarText, fileName: 'specimen.pdf', expected };
}

test('independent source, profile, HTML, artifact and build identities agree', () => {
  const input = specimen();
  const proof = verifyBuild(input);
  assert.equal(proof.pdfSha256, sha256(input.pdf));
  assert.equal(proof.stateSha256, sha256(input.expected.canonicalState));
  assert.equal(proof.sidecarSha256, sha256(input.sidecarText));
  assert.equal(proof.revisionId, 'revision-a');
});

test('a later revision cannot relabel a PDF produced from an earlier capture', () => {
  for (const [field, replacement] of [['revisionId', 'revision-b'], ['canonicalState', '{"title":"Revision B"}'],
    ['canonicalProfile', '{"id":"other","version":"1"}'], ['html', '<p>OMIKEEP OMIACCEPTED</p>']]) {
    const input = specimen(); input.expected[field] = replacement;
    assert.throws(() => verifyBuild(input), /LCC_COLLABORATIVE_BUILD_MISMATCH/);
  }
});

test('changed PDF bytes, filename, declared renderer or manifest identity are rejected', () => {
  const bytes = specimen(); bytes.pdf = Buffer.from('%PDF-1.7\nDifferent\n%%EOF\n');
  assert.throws(() => verifyBuild(bytes), /LCC_COLLABORATIVE_BUILD_MISMATCH/);
  const name = specimen(); name.fileName = 'other.pdf';
  assert.throws(() => verifyBuild(name), /LCC_COLLABORATIVE_BUILD_MISMATCH/);
  for (const mutate of [build => { build.generator.rendererVersion = 'unknown'; },
    build => { build.id = 'urn:omi:publication-build:sha256:' + '0'.repeat(64); },
    build => { build.rendererInput.byteLength++; }]) {
    const input = specimen(), build = JSON.parse(input.sidecarText); mutate(build); input.sidecarText = JSON.stringify(build);
    assert.throws(() => verifyBuild(input), /LCC_COLLABORATIVE_BUILD_MISMATCH/);
  }
});

test('independent PDF text must include the accepted edit and exclude the peer deletion', () => {
  assert.deepEqual(verifyMarkers('OMIKEEP OMIACCEPTED\n', ['OMIKEEP', 'OMIACCEPTED'], ['OMIREMOVE']),
    { textSha256: sha256('OMIKEEP OMIACCEPTED\n'), normalizedTextSha256: sha256('OMIKEEP OMIACCEPTED\n'),
      textNormalization: 'remove-u00ad-only/1', softHyphenCount: 0,
      requiredMarkers: 2, forbiddenMarkers: 1, markersVerified: true });
  assert.throws(() => verifyMarkers('OMIKEEP OMIREMOVE OMIACCEPTED', ['OMIKEEP', 'OMIACCEPTED'], ['OMIREMOVE']), /LCC_COLLABORATIVE_PDF_MARKERS/);
  assert.throws(() => verifyMarkers('OMIKEEP', ['OMIKEEP', 'OMIACCEPTED'], []), /LCC_COLLABORATIVE_PDF_MARKERS/);
});

test('semantic PDF checks ignore only soft hyphens and retain raw extraction identity', () => {
  const text = 'OMI\u00adKEEP OMI\u00adAC\u00adCEPT\u00adED\n';
  const proof = verifyMarkers(text, ['OMIKEEP', 'OMIACCEPTED'], ['OMIREMOVE']);
  assert.equal(proof.textSha256, sha256(text));
  assert.equal(proof.normalizedTextSha256, sha256('OMIKEEP OMIACCEPTED\n'));
  assert.equal(proof.softHyphenCount, 4);
  assert.notEqual(proof.textSha256, proof.normalizedTextSha256);
  for (const invalid of ['OMI-KEEP OMIACCEPTED', 'OMI-\nKEEP OMIACCEPTED',
    'OMI KEEP OMIACCEPTED', 'omikeep OMIACCEPTED', 'OMI\u200bKEEP OMIACCEPTED']) {
    assert.throws(() => verifyMarkers(invalid, ['OMIKEEP', 'OMIACCEPTED'], []),
      /LCC_COLLABORATIVE_PDF_MARKERS_R0_RAW0_SOFT0/);
  }
  assert.throws(() => verifyMarkers(text + 'OMI\u00adKEEP', ['OMIKEEP', 'OMIACCEPTED'], []),
    /LCC_COLLABORATIVE_PDF_MARKERS_R0_RAW0_SOFT2/);
  assert.throws(() => verifyMarkers(text + 'OMIRE\u00adMOVE', ['OMIKEEP', 'OMIACCEPTED'], ['OMIREMOVE']),
    /LCC_COLLABORATIVE_PDF_MARKERS_F0_RAW0_SOFT1/);
});

test('failed marker diagnostics distinguish bounded layout gaps from missing letters without accepting either', () => {
  const prefix = 'LCC_COLLABORATIVE_PDF_MARKERS_R0_RAW0_SOFT0';
  for (const gap of ['-\n', '\u2010\n', '\u2011\n', '-\r\n']) {
    assert.throws(() => verifyMarkers('OMIAC' + gap + 'CEPTED', ['OMIACCEPTED'], []),
      { message: prefix + '_G1_H1_L1_P5' });
  }
  for (const gap of ['\n', '\r\n', '\f']) {
    assert.throws(() => verifyMarkers('OMIAC' + gap + 'CEPTED', ['OMIACCEPTED'], []),
      { message: prefix + '_G1_H0_L1_P5' });
  }
  for (const gap of [' \t', ' '.repeat(8)]) {
    assert.throws(() => verifyMarkers('OMIAC' + gap + 'CEPTED', ['OMIACCEPTED'], []),
      { message: prefix + '_G1_H0_L0_P5' });
  }
  for (const missing of ['OMIAC-\nCPTED', 'OMIAC\u200bCEPTED', 'OMIAC\u00a0CEPTED',
    'OMIAC' + ' '.repeat(9) + 'CEPTED']) {
    assert.throws(() => verifyMarkers(missing, ['OMIACCEPTED'], []),
      { message: prefix + '_G0_H0_L0_P0' });
  }
  assert.throws(() => verifyMarkers('OMIAC-\nCEPTED '.repeat(12), ['OMIACCEPTED'], []),
    { message: prefix + '_G9_H9_L9_P5' });
  const longest = 'A'.repeat(79) + 'B';
  assert.throws(() => verifyMarkers('A'.repeat(79) + '-\nB', [longest], []), error => {
    assert.equal(error.message, prefix + '_G1_H1_L1_P79');
    assert.match(error.message, /^LCC_[A-Z0-9_]{1,70}$/);
    assert(error.message.length <= 74);
    return true;
  });
});
