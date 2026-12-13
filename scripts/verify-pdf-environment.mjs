/** Offline consistency check for the three downloaded files and optional archived declaration and request. */
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { parsePdfEnvironment, PDF_ENVIRONMENT_MAX_BYTES } from '../src/services/pdfEnvironmentProtocol.ts';
import { parsePdfEnvironmentReceipt, PDF_ENVIRONMENT_BUILD_MAX_BYTES, PDF_ENVIRONMENT_RECEIPT_MAX_BYTES } from '../src/services/pdfEnvironmentReceipt.ts';
import { INSTITUTIONAL_FILE, INSTITUTIONAL_INPUT_BYTES, INSTITUTIONAL_OUTPUT_BYTES } from '../src/services/institutionalPdfProtocol.ts';
import { PERSONAL_FILE, PERSONAL_LIMITS } from '../src/services/personalPdfProtocol.ts';

const usage = 'Usage: node scripts/verify-pdf-environment.mjs PDF BUILD_JSON RECEIPT_JSON [PROVIDER_DECLARATION_JSON] [--input REQUEST_JSON]';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const text = value => typeof value === 'string' && value.trim().length > 0;

function check(valid) {
  if (!valid) throw new Error('Verification failed.');
}

// Keep the read bounded even if the file grows. Never block on a pipe.
function read(path, limit) {
  const before = lstatSync(path);
  check(before.isFile() && before.size > 0 && before.size <= limit);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const unchanged = stat => stat.isFile() && stat.dev === before.dev && stat.ino === before.ino &&
      stat.size === before.size && stat.ctimeMs === before.ctimeMs;
    check(unchanged(fstatSync(fd)));
    const bytes = Buffer.alloc(before.size);
    for (let offset = 0; offset < bytes.length;) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      check(count > 0);
      offset += count;
    }
    check(unchanged(fstatSync(fd)));
    return bytes;
  } finally { closeSync(fd); }
}

function fields(value, required, optional = []) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    required.every(key => Object.hasOwn(value, key)) &&
    Object.keys(value).every(key => required.includes(key) || optional.includes(key)));
}

function digest(record, canonicalization) {
  fields(record, canonicalization ? ['algorithm', 'value', 'canonicalization'] : ['algorithm', 'value']);
  check(record.algorithm === 'sha256' && record.canonicalization === canonicalization &&
    typeof record.value === 'string' && /^[a-f0-9]{64}$/i.test(record.value));
}

// Only called after checking the fixed depth, object fields and primitive types of a PDF build.
function canonical(value) {
  if (typeof value !== 'object') return JSON.stringify(value);
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

function verifyBuild(bytes, receipt) {
  check(sha256(bytes) === receipt.buildSha256);
  const personal = receipt.provider === 'personal';
  const inputLimit = personal ? PERSONAL_LIMITS.maxInputBytes : INSTITUTIONAL_INPUT_BYTES;
  const outputLimit = personal ? PERSONAL_LIMITS.maxOutputBytes : INSTITUTIONAL_OUTPUT_BYTES;
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const build = JSON.parse(raw);
  fields(build, ['model', 'version', 'id', 'createdAt', 'manuscript', 'profile', 'output', 'rendererInput', 'generator']);
  const { id, createdAt, ...identity } = build;
  const { manuscript, profile, output, rendererInput, generator } = identity;
  check(build.model === 'omi-publication-build' && build.version === '0.1.0' && id === receipt.buildId &&
    text(createdAt) && new Date(createdAt).toISOString() === createdAt);
  fields(manuscript, ['id', 'revisionId', 'stateDigest']);
  fields(profile, ['id', 'version', 'digest']);
  check([manuscript.id, manuscript.revisionId, profile.id, profile.version].every(text));
  digest(manuscript.stateDigest, 'omi-manuscript-state-json-v1');
  digest(profile.digest, 'omi-publication-profile-json-v1');
  fields(output, ['format', 'mediaType', 'fileName', 'byteLength', 'digest']);
  digest(output.digest);
  check(['pdf-print', 'pdf-interactive'].includes(output.format) && output.mediaType === 'application/pdf' &&
    text(output.fileName) && output.digest.value === receipt.pdfSha256 && Number.isSafeInteger(output.byteLength) &&
    output.byteLength > 0 && output.byteLength <= outputLimit);
  fields(rendererInput, ['mediaType', 'byteLength', 'digest']);
  digest(rendererInput.digest);
  check(rendererInput.mediaType === 'text/html;charset=utf-8' && rendererInput.digest.value === receipt.rendererInputSha256 &&
    Number.isSafeInteger(rendererInput.byteLength) && rendererInput.byteLength > 0 &&
    rendererInput.byteLength <= inputLimit);
  fields(generator, ['application', 'applicationVersion', 'renderer', 'rendererVersion'], ['applicationBuild', 'applicationCommit']);
  check(Object.values(generator).every(text) && generator.application === 'open-manuscript-studio' &&
    generator.renderer === receipt.renderer && generator.rendererVersion === receipt.rendererVersion);
  // Studio emits pretty JSON with a final LF. Round-tripping also rejects duplicate keys.
  check(raw === JSON.stringify(build, null, 2) + '\n');
  check(id === 'urn:omi:publication-build:sha256:' + sha256(canonical(identity)));
  return { length: output.byteLength, htmlLength: rendererInput.byteLength, inputLimit };
}

// Read the exact pre-approval review copy. Never render or log its private HTML.
function verifyInput(path, receipt, { inputLimit, htmlLength }) {
  const bytes = read(path, inputLimit);
  check(sha256(bytes) === receipt.requestSha256);
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const request = JSON.parse(raw);
  fields(request, ['html', 'fileName']);
  const { html, fileName } = request;
  check(fileName === (receipt.provider === 'personal' ? PERSONAL_FILE : INSTITUTIONAL_FILE));
  check(typeof html === 'string' && Buffer.byteLength(html) === htmlLength &&
    sha256(html) === receipt.rendererInputSha256 && raw === JSON.stringify({ html, fileName }));
}

function verifyDeclaration(bytes, receipt) {
  check(sha256(bytes) === receipt.declarationSha256);
  const declaration = parsePdfEnvironment(bytes);
  check(declaration.renderer === receipt.renderer && declaration.rendererVersion === receipt.rendererVersion);
  const selected = new Set(receipt.fonts.map(font => font.family));
  check(isDeepStrictEqual(declaration.fonts.filter(font => selected.has(font.family)), receipt.fonts));
  const { condition, icc } = receipt.printPreset;
  const match = declaration.iccProfiles.find(profile => profile.condition === condition);
  check(isDeepStrictEqual(match ? { version: match.version, sha256: match.sha256 } : null, icc));
}

function verify([pdfPath, buildPath, receiptPath, declarationPath], inputPath) {
  const receipt = parsePdfEnvironmentReceipt(read(receiptPath, PDF_ENVIRONMENT_RECEIPT_MAX_BYTES));
  const build = verifyBuild(read(buildPath, PDF_ENVIRONMENT_BUILD_MAX_BYTES), receipt);
  if (declarationPath !== undefined) verifyDeclaration(read(declarationPath, PDF_ENVIRONMENT_MAX_BYTES), receipt);
  if (inputPath !== undefined) verifyInput(inputPath, receipt, build);
  const { length } = build;
  const pdf = read(pdfPath, length);
  check(pdf.length === length && pdf.subarray(0, 5).toString() === '%PDF-' &&
    /%%EOF[\t\n\f\r ]*$/.test(pdf.subarray(-1024).toString()) && sha256(pdf) === receipt.pdfSha256);
  console.log('PDF, build and environment receipt agree.');
  console.log(declarationPath !== undefined ? 'Archived provider declaration matches.' : 'Provider declaration not checked.');
  if (inputPath !== undefined) console.log('Archived request and renderer HTML match.');
}

const args = process.argv.slice(2);
const inputIndex = args.indexOf('--input');
const paths = inputIndex === -1 ? args : args.slice(0, inputIndex);
if (args.length === 1 && args[0] === '--help') console.log(usage);
else if (![3, 4].includes(paths.length) ||
    (inputIndex !== -1 && (args.length !== inputIndex + 2 || args.at(-1) === '--input'))) {
  console.error(usage);
  process.exitCode = 2;
} else {
  try { verify(paths, inputIndex === -1 ? undefined : args.at(-1)); }
  catch {
    // Files, JSON fragments, native diagnostics and paths may be private.
    console.error('PDF environment verification failed. Check the original files and their digests.');
    process.exitCode = 1;
  }
}
