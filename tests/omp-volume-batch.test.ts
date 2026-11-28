import assert from 'node:assert/strict';
import test from 'node:test';
import { createVolumeFromOmpHandoff } from '../src/integrations/omp/importOmpVolume.ts';
import { prepareOmpVolumeBatch, type OmpBatchFormat } from '../src/app/ompVolumeBatchActions.ts';
import { createPublicationBuildManifest } from '../src/services/publicationBuildManifest.ts';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import type { PublicationArtifactRequest, PublicationArtifactTarget } from '../src/services/publicationArtifact.ts';

function fixture() {
  const source = createVolumeFromOmpHandoff({
    protocol: 'omi-integration/1', profile: 'omi-integration/1/omp', kind: 'volume',
    installation: { installationId: 'press-1' }, context: { externalId: '1' },
    volume: { externalId: '3', publicationExternalId: '4', primaryLocale: 'hu', title: { hu: 'Kötet' } },
    workType: 'authored-work', mode: 'full-manuscript', contributors: [], chapters: [],
    sources: [{ chapterExternalId: null, sourceDocument: { kind: 'docx', fileExternalId: '23', paragraphs: [{ text: 'Full book body' }] } }],
  }, 'hu');
  const identity = { installationId: 'press-1', contextId: 1, submissionId: 3, publicationId: 4 };
  const formats: OmpBatchFormat[] = ['pdf-print', 'pdf-interactive', 'epub'];
  const target: PublicationArtifactTarget = { ...identity, protocol: 'omi-publication-artifact/1', published: false, title: 'Book',
    workflowToken: 'a'.repeat(64), locales: ['hu'], genres: [{ id: 1, label: 'Book' }],
    formats: formats.map(id => ({ id, label: id, extension: id === 'epub' ? 'epub' : 'pdf', mediaType: id === 'epub' ? 'application/epub+zip' : 'application/pdf', maxBytes: 1024, available: true, requires: null })),
    provenance: { required: true, model: 'omi-publication-build', version: '0.1.0', digest: 'sha256' },
    authority: { representation: 'publicationFormat', formatApprovedByDefault: false, formatAvailableByDefault: false, proofViewableByDefault: false },
  };
  const calls: string[] = [];
  let invalid = false, uncertain = false, changed = false;
  const send = async (request: PublicationArtifactRequest) => {
    calls.push(request.action === 'inspect' ? 'inspect' : request.action + ':' + request.format);
    if (request.action === 'inspect') return { target: { ...target, workflowToken: changed ? 'c'.repeat(64) : target.workflowToken } };
    const base = { ...identity, format: request.format, mediaType: request.mediaType, artifactFileName: request.fileName,
      sha256: request.build.output.digest.value, buildId: request.build.id, published: false as const };
    if (request.action === 'validate') {
      if (invalid && request.format === 'epub') throw new Error('EPUB rejected');
      return { validation: { ...base, protocol: 'omi-publication-artifact-validation/1' as const, workflowToken: target.workflowToken!, validated: true as const } };
    }
    if (uncertain && request.format === 'pdf-interactive') throw new Error('Connection lost');
    return { receipt: { ...base, protocol: 'omi-publication-artifact/1' as const, publicationFormatId: 1, submissionFileId: 2,
      unchanged: false, provenanceVerified: true as const, formatApproved: false, formatAvailable: false, proofViewable: false } };
  };
  const prepare = async (format: OmpBatchFormat) => {
    const bytes = new TextEncoder().encode('synthetic ' + format);
    const mediaType = format === 'epub' ? 'application/epub+zip' : 'application/pdf';
    const fileName = format + (format === 'epub' ? '.epub' : '.pdf');
    const build = createPublicationBuildManifest({ manuscript: source, profile: resolvePublicationProfile(source), artifact: bytes,
      output: { format, mediaType, fileName }, generator: { applicationVersion: 'test', renderer: 'fixture', rendererVersion: '1' } });
    return { format, mediaType, fileName, bytes, build, artifactBase64: '' };
  };
  return { input: { source, target, formats, locale: 'hu', genreId: 1, assertCurrent: () => {}, send, prepare }, calls,
    invalidate: () => { invalid = true; }, lose: () => { uncertain = true; }, change: () => { changed = true; } };
}
test('all selected formats undergo native validation before confirmation and transfer', async () => {
  const f = fixture(), batch = await prepareOmpVolumeBatch(f.input);
  assert.deepEqual(f.calls, ['inspect', 'validate:pdf-print', 'validate:pdf-interactive', 'validate:epub']);
  assert.equal(batch.files.length, 3);
  assert.equal(await batch.preview('epub').blob.text(), 'synthetic epub');
  const result = await batch.execute(true);
  assert.equal(result.receipts.length, 3);
  assert.deepEqual(f.calls.slice(4), ['inspect', 'transfer:pdf-print', 'transfer:pdf-interactive', 'transfer:epub']);
  await assert.rejects(batch.execute(true), /replay/);
});
test('late EPUB rejection and changed workflow prevent all writes', async () => {
  const f = fixture(); f.invalidate();
  await assert.rejects(prepareOmpVolumeBatch(f.input), /EPUB rejected/);
  assert.ok(!f.calls.some(c => c.startsWith('transfer')));
  const g = fixture(), batch = await prepareOmpVolumeBatch(g.input); g.change();
  await assert.rejects(batch.execute(true), /changed/);
  assert.ok(!g.calls.some(c => c.startsWith('transfer')));
});
test('uncertain write stops remaining files while retaining confirmed receipts', async () => {
  const f = fixture(), batch = await prepareOmpVolumeBatch(f.input); f.lose();
  const result = await batch.execute(true);
  assert.equal(result.receipts.length, 1);
  assert.equal(result.failed?.outcome, 'unconfirmed');
  assert.ok(!f.calls.includes('transfer:epub'));
});
