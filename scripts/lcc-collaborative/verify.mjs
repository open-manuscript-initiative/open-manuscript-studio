import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isolatedEnvironment } from '../lcc-load/postgres.mjs';

const execute = promisify(execFile);
export const sha256 = value => createHash('sha256').update(value).digest('hex');

function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value !== null && typeof value === 'object') return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

/** Hash captured source/input/output independently of the browser manifest
 * implementation. Raw manuscript, HTML and PDF bytes stay in the private
 * verification callback; only bounded digests and counts enter the receipt. */
export function verifyBuild({ pdf, sidecarText, fileName, expected }) {
  try {
    assert(pdf instanceof Uint8Array && pdf.byteLength > 5 && pdf.byteLength <= 16 * 1024 * 1024);
    assert.equal(Buffer.from(pdf.subarray(0, 5)).toString(), '%PDF-');
    assert(typeof sidecarText === 'string' && Buffer.byteLength(sidecarText) <= 64 * 1024);
    for (const key of ['canonicalState', 'canonicalProfile', 'html']) {
      assert(typeof expected[key] === 'string' && Buffer.byteLength(expected[key]) > 0 &&
        Buffer.byteLength(expected[key]) <= 4 * 1024 * 1024);
    }
    const build = JSON.parse(sidecarText);
    assert.equal(build.model, 'omi-publication-build');
    assert.equal(build.version, '0.1.0');
    assert.equal(build.manuscript.id, expected.manuscriptId);
    assert.equal(build.manuscript.revisionId, expected.revisionId);
    assert.equal(build.manuscript.stateDigest.algorithm, 'sha256');
    assert.equal(build.manuscript.stateDigest.canonicalization, 'omi-manuscript-state-json-v1');
    assert.equal(build.manuscript.stateDigest.value, sha256(expected.canonicalState));
    assert.equal(build.profile.digest.algorithm, 'sha256');
    assert.equal(build.profile.digest.canonicalization, 'omi-publication-profile-json-v1');
    assert.equal(build.profile.digest.value, sha256(expected.canonicalProfile));
    const profile = JSON.parse(expected.canonicalProfile);
    assert.equal(build.profile.id, profile.id); assert.equal(build.profile.version, profile.version);
    assert.equal(build.output.format, 'pdf-print');
    assert.equal(build.output.mediaType, 'application/pdf');
    assert.equal(build.output.fileName, fileName);
    assert.equal(build.output.byteLength, pdf.byteLength);
    assert.deepEqual(build.output.digest, { algorithm: 'sha256', value: sha256(pdf) });
    assert.equal(build.rendererInput.mediaType, 'text/html;charset=utf-8');
    assert.equal(build.rendererInput.byteLength, Buffer.byteLength(expected.html));
    assert.deepEqual(build.rendererInput.digest, { algorithm: 'sha256', value: sha256(expected.html) });
    assert.equal(build.generator.application, 'open-manuscript-studio');
    assert.equal(build.generator.renderer, 'vivliostyle-cli');
    assert.equal(build.generator.rendererVersion, '11.0.4');
    const { id, createdAt, ...identity } = build;
    assert.equal(id, 'urn:omi:publication-build:sha256:' + sha256(canonicalJson(identity)));
    assert.equal(new Date(createdAt).toISOString(), createdAt);
    return {
      revisionId: expected.revisionId, stateSha256: sha256(expected.canonicalState),
      profileSha256: sha256(expected.canonicalProfile), htmlSha256: sha256(expected.html),
      pdfSha256: sha256(pdf), byteLength: pdf.byteLength,
      sidecarSha256: sha256(sidecarText), buildId: id,
    };
  } catch { throw new Error('LCC_COLLABORATIVE_BUILD_MISMATCH'); }
}

/** Failure-only diagnostics. Matching across these bounded layout gaps never
 * makes a PDF acceptable and never returns document text or marker strings. */
function markerGapDiagnostic(text, marker) {
  const gap = '([\\u00ad \\t\\r\\n\\f\\-\\u2010\\u2011]{0,8})';
  const pattern = new RegExp(Array.from(marker).join(gap), 'gu');
  let matches = 0, hardHyphens = 0, lineBreaks = 0, position = 0;
  for (const match of text.matchAll(pattern)) {
    matches = Math.min(9, matches + 1);
    for (let index = 1; index < match.length; index++) {
      const observed = match[index];
      if (observed.length && position === 0) position = index;
      hardHyphens = Math.min(9, hardHyphens + (observed.match(/[-\u2010\u2011]/gu)?.length ?? 0));
      // CRLF is one break; a PDF form feed is also a layout break.
      lineBreaks = Math.min(9, lineBreaks + (observed.match(/\r\n|[\r\n\f]/gu)?.length ?? 0));
    }
  }
  return `_G${matches}_H${hardHyphens}_L${lineBreaks}_P${position}`;
}

export function verifyMarkers(text, required, forbidden) {
  try {
    assert(typeof text === 'string' && Buffer.byteLength(text) <= 4 * 1024 * 1024);
    assert(Array.isArray(required) && required.length > 0 && required.length <= 8);
    assert(Array.isArray(forbidden) && forbidden.length <= 8);
    for (const marker of [...required, ...forbidden]) assert(typeof marker === 'string' && /^[A-Z0-9_]{3,80}$/.test(marker));
  } catch { throw new Error('LCC_COLLABORATIVE_PDF_MARKERS'); }
  // The actual print path inserts discretionary soft hyphens into ordinary
  // words. Ignore only that formatting character for semantic marker checks;
  // retain raw extraction identity and never join lines or remove hard hyphens.
  const normalized = text.replaceAll('\u00ad', '');
  const occurrences = (value, marker) => value.split(marker).length - 1;
  for (const [kind, markers, expected] of [['R', required, 1], ['F', forbidden, 0]]) {
    for (const [index, marker] of markers.entries()) {
      const observed = occurrences(normalized, marker);
      if (observed !== expected) {
        // Fixed indices and bounded counts, without document or marker text.
        const raw = Math.min(9, occurrences(text, marker));
        const diagnostic = markerGapDiagnostic(text, marker);
        throw new Error(`LCC_COLLABORATIVE_PDF_MARKERS_${kind}${index}_RAW${raw}_SOFT${Math.min(9, observed)}${diagnostic}`);
      }
    }
  }
  return { textSha256: sha256(text), normalizedTextSha256: sha256(normalized),
    textNormalization: 'remove-u00ad-only/1', softHyphenCount: text.length - normalized.length,
    requiredMarkers: required.length, forbiddenMarkers: forbidden.length, markersVerified: true };
}

export function createPdfVerifier(directory, signal) {
  let invocation = 0;
  return async input => {
    signal?.throwIfAborted();
    const build = verifyBuild(input);
    const path = join(directory, 'verified-' + ++invocation);
    await mkdir(path, { mode: 0o700 });
    const pdfPath = join(path, 'output.pdf');
    await writeFile(pdfPath, input.pdf, { flag: 'wx', mode: 0o600, signal });
    const options = { cwd: path, env: isolatedEnvironment(), timeout: 30000,
      maxBuffer: 4 * 1024 * 1024, encoding: 'utf8', signal };
    let pages, text;
    try {
      await execute('/usr/bin/qpdf', ['--check', pdfPath], options);
      pages = (await execute('/usr/bin/qpdf', ['--show-npages', pdfPath], options)).stdout.trim();
      text = (await execute('/usr/bin/pdftotext', ['-layout', '-enc', 'UTF-8', pdfPath, '-'], options)).stdout;
    } catch { throw new Error('LCC_COLLABORATIVE_PDF_INSPECTION_FAILED'); }
    if (!/^[1-9][0-9]?$/.test(pages) || Number(pages) > 20) throw new Error('LCC_COLLABORATIVE_PDF_PAGE_COUNT');
    return { ...build, pageCount: Number(pages),
      ...verifyMarkers(text, input.expected.requiredMarkers, input.expected.forbiddenMarkers) };
  };
}
