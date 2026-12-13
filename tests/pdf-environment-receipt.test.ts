import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { parsePdfEnvironment, type PdfEnvironment, type ReviewedEnvironment } from '../src/services/pdfEnvironmentProtocol.ts';
import {
  createPdfEnvironmentReceipt, parsePdfEnvironmentReceipt, PDF_ENVIRONMENT_RECEIPT_MAX_BYTES,
} from '../src/services/pdfEnvironmentReceipt.ts';
import { reviewPdfEnvironment } from '../src/services/pdfEnvironmentReview.ts';
import { preparePublicationArtifactWithBuildSidecar } from '../src/services/publicationBuildSidecar.ts';
import { clonePublicationStyleTemplate } from '../src/services/publicationStyleExport.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const renderer = { renderer: 'vivliostyle-cli', rendererVersion: '11.0.4' } as const;
const selected = { family: 'eb garamond', versions: [65537, 65536] };
const icc = { version: '4.3.0', sha256: digest('profile') };
const inventory = {
  protocol: 'omi-pdf-environment/1', ...renderer,
  fonts: [{ family: 'Unused family', versions: [1] }, selected],
  iccProfiles: [{ condition: 'fogra52', version: '2.1.0', sha256: digest('other') }, { condition: 'fogra51', ...icc }],
};
function declaration(data = inventory) {
  const raw = JSON.stringify(data) + '\n';
  return { digest: digest(raw), manifest: parsePdfEnvironment(Buffer.from(raw)) };
}
const environment = declaration();
function parse(raw: string | null) {
  assert.ok(raw);
  return parsePdfEnvironmentReceipt(Buffer.from(raw));
}

async function setup(reference?: PdfEnvironment, declared: ReviewedEnvironment = environment, extra = '', fileName = 'private-title.pdf') {
  const manuscript = createVersionedTestManuscript();
  const style = clonePublicationStyleTemplate();
  const html = '<html><body>Private draft' + extra + '</body></html>';
  const pdf = '%PDF-1.7\nSynthetic PDF\n%%EOF\n';
  const report = reviewPdfEnvironment(manuscript, 'publication', style, html, declared, reference);
  const sidecar = await preparePublicationArtifactWithBuildSidecar({
    manuscript, profile: resolvePublicationProfile(manuscript), fileName,
    artifact: new Blob([pdf]), format: 'pdf-print', mediaType: 'application/pdf', ...renderer,
    rendererInput: { value: html, mediaType: 'text/html;charset=utf-8' },
  });
  return {
    provider: 'institutional' as const, view: 'publication' as const, sidecar, report,
    requestSha256: digest(JSON.stringify({ html, fileName: 'manuscript.pdf' })),
    pdfSha256: digest(pdf), substitutionAccepted: report.needsAcknowledgement,
  };
}

test('the receipt binds the unchanged build file, request, renderer input and verified PDF', async () => {
  const input = await setup(environment.manifest);
  const original = structuredClone(input.sidecar);
  const raw = createPdfEnvironmentReceipt(input);
  assert.ok(raw);
  const { receiptSha256, ...fields } = parse(raw);
  assert.equal(receiptSha256, digest(JSON.stringify(fields)));
  assert.equal(createPdfEnvironmentReceipt(input), raw);
  assert.deepEqual(input.sidecar, original);
  assert.equal(fields.buildId, original.buildId);
  assert.equal(fields.buildSha256, digest(original.sidecarText));
  assert.equal(fields.requestSha256, input.requestSha256);
  assert.equal(fields.rendererInputSha256, digest('<html><body>Private draft</body></html>'));
  assert.equal(fields.pdfSha256, input.pdfSha256);
  assert.equal(fields.declarationSha256, environment.digest);
  assert.deepEqual(fields.fonts, [selected]);
  assert.deepEqual(fields.printPreset.icc, icc);
  assert.equal(fields.reference, 'fonts-and-icc');
  for (const value of ['Unused family', 'Private draft', 'private-title', 'manuscript-test', digest('other')]) {
    assert.ok(!raw.includes(value));
  }
  assert.throws(() => createPdfEnvironmentReceipt({ ...input, pdfSha256: digest('another PDF') }));
  assert.throws(() => createPdfEnvironmentReceipt({ ...input, sidecar: { ...original, buildId: 'stale' } }));
});

test('missing families are counted without disclosing raw manuscript names, including ICC-only reviews', async () => {
  const input = await setup({ ...environment.manifest, fonts: [] }, environment,
    '<span data-omi-source-font="Private source title">x</span>');
  assert.throws(() => createPdfEnvironmentReceipt({ ...input, substitutionAccepted: false }));
  const raw = createPdfEnvironmentReceipt(input);
  assert.ok(raw);
  const receipt = parse(raw);
  assert.ok(!raw.includes('Private source title'));
  assert.equal(receipt.reference, 'icc');
  assert.equal(receipt.missingFamilies, 1);
  assert.equal(receipt.substitutionAccepted, true);
  assert.deepEqual(receipt.fonts, [selected]);
  const legacy = parse(createPdfEnvironmentReceipt(await setup(undefined, null)));
  assert.equal(legacy.missingFamilies, null);
  assert.equal(legacy.declarationSha256, null);
  assert.equal(legacy.printPreset.icc, null);
  assert.equal(legacy.substitutionAccepted, true);
  assert.deepEqual(legacy.fonts, []);
});

test('only completed comparisons are recorded and blocked or unapproved reviews cannot issue receipts', async () => {
  const ref = { ...environment.manifest, iccProfiles: [] };
  const input = await setup(ref);
  assert.equal(parse(createPdfEnvironmentReceipt(input)).reference, 'fonts');
  assert.throws(() => createPdfEnvironmentReceipt({ ...input, substitutionAccepted: true }));
  const blocked = await setup(ref, null);
  assert.throws(() => createPdfEnvironmentReceipt({ ...blocked, substitutionAccepted: true }));
  const different = await setup({ ...ref, fonts: [{ ...selected, versions: [65536] }] });
  assert.throws(() => createPdfEnvironmentReceipt(different));
});

test('a full inventory stays bounded and an incomplete review still requires acknowledgement', async () => {
  const versions = Array.from({ length: 32 }, (_, i) => 0xffffffff - i);
  const fonts = Array.from({ length: 127 }, (_, i) => ({ family: 'Család ' + i, versions }));
  const declared = declaration({ ...inventory, fonts: [selected, ...fonts] });
  const html = [...fonts, { family: 'One too many' }].map(({ family }) =>
    '<span data-omi-source-font="' + family + '">x</span>').join('');
  const input = await setup(undefined, declared, html);
  const raw = createPdfEnvironmentReceipt(input);
  assert.ok(raw);
  assert.ok(Buffer.byteLength(raw) < PDF_ENVIRONMENT_RECEIPT_MAX_BYTES);
  const receipt = parse(raw);
  assert.equal(receipt.incomplete, true);
  assert.equal(receipt.substitutionAccepted, true);
  assert.equal(receipt.missingFamilies, 0);
  assert.equal(receipt.fonts.length, 128);
});

test('the receipt parser rejects altered encoding, duplicate fields and inconsistent rehashed claims', async () => {
  const raw = createPdfEnvironmentReceipt(await setup(environment.manifest));
  assert.ok(raw);
  // A normal JSON reader silently discards the first provider. Verify the
  // duplicate is rejected even though the decoded fields and checksum match.
  const duplicate = '{"provider":"personal",' + raw.slice(1);
  assert.deepEqual(JSON.parse(duplicate), JSON.parse(raw));
  assert.throws(() => parse(duplicate));
  for (const invalid of ['', raw.slice(0, -1), '\ufeff' + raw, raw.replace('institutional', 'personal'),
    raw.replace('65537', '65536')]) {
    assert.throws(() => parse(invalid));
  }
  assert.throws(() => parsePdfEnvironmentReceipt(Buffer.from([0xff])));
  assert.throws(() => parsePdfEnvironmentReceipt(Buffer.alloc(PDF_ENVIRONMENT_RECEIPT_MAX_BYTES + 1)));
  const { receiptSha256, ...fields } = parse(raw);
  assert.ok(receiptSha256);
  const preset = fields.printPreset;
  for (const change of [
    { protocol: 'omi-pdf-environment-receipt/2' }, { credential: 'x' }, { provider: 'shared' }, { view: 'other' },
    { rendererVersion: '11.0.5' }, { buildId: 'invalid' }, { pdfSha256: 'a'.repeat(65) }, { iccApplied: true },
    { declarationSha256: null }, { missingFamilies: -1 }, { missingFamilies: 1, substitutionAccepted: true },
    { substitutionAccepted: true }, { incomplete: true }, { reference: 'unknown' },
    { printPreset: { ...preset, icc: null } }, { printPreset: { ...preset, condition: 'unknown' } },
    { fonts: [] }, { fonts: [selected, selected] }, { fonts: [{ ...selected, versions: [0] }] },
    { fonts: [{ ...selected, path: 'file' }] },
  ]) {
    const changed = { ...fields, ...change };
    const rehashed = { ...changed, receiptSha256: digest(JSON.stringify(changed)) };
    assert.throws(() => parse(JSON.stringify(rehashed, null, 2) + '\n'));
  }
});

test('oversized UTF-8 build metadata leaves both original downloads intact without issuing a receipt', async () => {
  for (const title of ['a'.repeat(65_000), 'ű'.repeat(33_000)]) {
    const input = await setup(undefined, environment, '', title + '.pdf');
    const original = structuredClone(input.sidecar);
    assert.ok(Buffer.byteLength(original.sidecarText) > 65_536);
    assert.equal(createPdfEnvironmentReceipt(input), null);
    assert.deepEqual(input.sidecar, original);
  }
});
