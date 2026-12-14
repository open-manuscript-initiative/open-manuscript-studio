import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareOmpChapterProof, prepareOmpPublicationProof } from '../src/app/ompChapterProofActions.ts';
import { prepareJatsImages, type PublicationArtifactRequest, type PublicationArtifactTarget } from '../src/services/publicationArtifact.ts';
import { createPublicationBuildManifest } from '../src/services/publicationBuildManifest.ts';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';
import { createInitialVersioningEnvelope, extractManuscriptState } from '../src/model/versioning.ts';
import { requireCompleteOmpChapterMapping, type OmpChapterTransferTarget } from '../src/model/ompChapterTransferTargets.ts';
import { createVolumeFromOmpHandoff } from '../src/integrations/omp/importOmpVolume.ts';
import { issueStudyExportManuscriptId, projectIssueStudyForExport } from '../src/model/issueStudyExport.ts';
import { renderJatsArticle } from '../src/services/exportJats.ts';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><path d="M10 10Q30 0 40 20L40 40Z" fill="#123456"/></svg>';
const capability = { protocol: 'omi-jats-images/1' as const, mediaTypes: ['image/png', 'image/svg+xml'], maxBytes: 24 * 1024 * 1024,
  maxImages: 100, svg: { profile: 'omi-svg-static/1' as const, maxBytes: 4 * 1024 * 1024 } };
const identity = { installationId: 'press-a', contextId: 7, submissionId: 12, publicationId: 13 };

function fixture(chapterScope = true) {
  const source = createVersionedTestManuscript();
  source.sections[0]!.blocks = [{ id: 'svg', type: 'image', content: '', visual: { kind: 'image',
    src: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'), mediaType: 'image/svg+xml', alt: 'Synthetic figure', fileName: 'figure.svg' } }];
  Object.assign(source, createInitialVersioningEnvelope(extractManuscriptState(source), { summary: 'Synthetic image proof', timestamp: source.updatedAt, completeness: 'complete' }));
  const chapter = { ...identity, chapterId: 31, sourceChapterId: null, rootSectionId: source.sections[0]!.id, title: 'Chapter' } as OmpChapterTransferTarget;
  const template = `https://press.example.test/index.php/demo/omiIntegration/jatsImage/12/13/${chapterScope ? '31/21' : '0/0'}/IMAGE_SET/OMI_IMAGE_SHA256`;
  const target: PublicationArtifactTarget = { ...identity, protocol: 'omi-publication-artifact/1', title: 'Book', published: false,
    ...(chapterScope ? { chapterId: 31, sourceChapterId: null, chapterPublicationFormatId: 21 } : {}),
    locales: ['en'], genres: [{ id: 2, label: 'Book' }], workflowToken: 'a'.repeat(64),
    formats: [{ id: 'jats', label: 'JATS XML', mediaType: 'application/xml', extension: 'xml', maxBytes: 8388608, available: true, requires: null }],
    provenance: { required: true, model: 'omi-publication-build', version: '0.1.0', digest: 'sha256' },
    authority: { representation: 'publicationFormat', formatApprovedByDefault: false, formatAvailableByDefault: false, proofViewableByDefault: false },
    jatsImages: { imageSet: '', imageUrlTemplate: template, imageTransfer: structuredClone(capability) },
  };
  const calls: PublicationArtifactRequest[] = [];
  let validationDigests: string[] | null | undefined, transferDigests: string[] | null | undefined;
  let receiptImageSet: string | null | undefined;
  let current = true, preparations = 0;
  let bound = false;
  const send = async (request: PublicationArtifactRequest) => {
    calls.push(structuredClone(request));
    if (request.action === 'inspect') {
      if (!bound && target.jatsImages) {
        target.jatsImages.imageSet = request.jatsImageSet!;
        target.jatsImages.imageUrlTemplate = target.jatsImages.imageUrlTemplate.replace('IMAGE_SET', request.jatsImageSet!);
        bound = true;
      }
      return { target: structuredClone(target) };
    }
    const digestOverride = request.action === 'validate' ? validationDigests : transferDigests;
    const base = { ...identity, format: request.format, mediaType: request.mediaType, artifactFileName: request.fileName,
      ...(chapterScope ? { chapterId: target.chapterId, sourceChapterId: target.sourceChapterId, chapterPublicationFormatId: target.chapterPublicationFormatId } : {}),
      jatsImageSet: receiptImageSet === undefined ? request.jatsImageSet : receiptImageSet ?? undefined,
      sha256: request.build.output.digest.value, buildId: request.build.id, published: false as const,
      ...(digestOverride === null ? {} : { jatsImageDigests: digestOverride ?? request.jatsImages?.map(image => image.sha256) }),
    };
    if (request.action === 'validate') return { validation: { ...base, protocol: 'omi-publication-artifact-validation/1' as const,
      workflowToken: target.workflowToken!, validated: true as const } };
    return { receipt: { ...base, protocol: 'omi-publication-artifact/1' as const, publicationFormatId: 21, submissionFileId: 22,
      unchanged: false, provenanceVerified: true as const, formatApproved: false, formatAvailable: false, proofViewable: false } };
  };
  const prepare = async (remote: PublicationArtifactTarget) => {
    preparations++;
    const images = await prepareJatsImages(source, source.id, remote.jatsImages!.imageUrlTemplate, remote.jatsImages?.imageTransfer);
    const bytes = new TextEncoder().encode('<article><body><fig><graphic xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="' +
      remote.jatsImages!.imageUrlTemplate.replace('OMI_IMAGE_SHA256', images.images[0]!.sha256) + '"/></fig></body></article>');
    const build = createPublicationBuildManifest({ manuscript: source, profile: resolvePublicationProfile(source), artifact: bytes,
      output: { format: 'jats', mediaType: 'application/xml', fileName: 'chapter.xml' },
      generator: { applicationVersion: 'test', renderer: 'fixture', rendererVersion: '1' } });
    return { format: 'jats' as const, mediaType: 'application/xml', fileName: 'chapter.xml', bytes, build, artifactBase64: '', jatsImages: images.images };
  };
  const common = { format: 'jats' as const, prepare, manuscriptId: source.id, locale: 'en', genreId: 2,
    assertCurrent: () => { if (!current) throw new Error('Source changed'); }, send };
  return { source, target, calls, send, chapter, preparations: () => preparations,
    prepare: () => chapterScope ? prepareOmpChapterProof({ ...common, chapter, formatId: 21 }) :
      prepareOmpPublicationProof({ ...common, identity }),
    breakValidation: (value: string[] | null) => { validationDigests = value; },
    breakReceipt: (value: string[] | null) => { transferDigests = value; },
    breakImageSet: (value: string | null) => { receiptImageSet = value; },
    changeSource: () => { current = false; },
  };
}

test('OMP publication and chapter JATS negotiate exact SVG bytes before read-only validation and transfer', async () => {
  for (const chapterScope of [false, true]) {
    const f = fixture(chapterScope), before = JSON.stringify(f.source), staged = await f.prepare();
    assert.deepEqual(f.calls.map(c => c.action), ['inspect', 'validate']);
    const validation = f.calls[1]!;
    assert.equal(validation.expectedContextId, 7); assert.equal(validation.expectedInstallationId, 'press-a');
    assert.equal(validation.chapterId, chapterScope ? 31 : undefined);
    assert.match(validation.jatsImageSet!, /^[a-f0-9]{64}$/);
    assert.equal('nativeJats' in validation, false);
    if (validation.action === 'inspect') throw new Error('Expected validation.');
    assert.equal(Buffer.from(validation.jatsImages![0]!.contentBase64, 'base64').toString(), svg);
    assert.equal(validation.jatsImages![0]!.mediaType, 'image/svg+xml');
    assert.equal(JSON.stringify(f.source), before);
    const result = await staged.execute(true);
    assert.deepEqual(result.jatsImageDigests, staged.artifact.jatsImages!.map(i => i.sha256));
    assert.deepEqual(f.calls.map(c => c.action), ['inspect', 'validate', 'inspect', 'transfer']);
    assert.equal(new Set(f.calls.map(c => c.jatsImageSet)).size, 1);
    assert.equal(f.preparations(), 1);
    await assert.rejects(staged.execute(true), /replay/);
  }
});

test('OMP capability, template, bounds and workflow loss abort before any write without rerendering', async () => {
  for (const change of [
    (t: PublicationArtifactTarget) => { delete t.jatsImages; },
    (t: PublicationArtifactTarget) => { delete t.jatsImages!.imageTransfer; },
    (t: PublicationArtifactTarget) => { t.jatsImages!.imageTransfer!.svg = undefined; },
    (t: PublicationArtifactTarget) => { t.jatsImages!.imageTransfer!.mediaTypes = ['image/png']; },
    (t: PublicationArtifactTarget) => { t.jatsImages!.imageTransfer!.maxBytes = 1; },
    (t: PublicationArtifactTarget) => { t.jatsImages!.imageSet = '0'.repeat(64); },
    (t: PublicationArtifactTarget) => { t.jatsImages!.imageUrlTemplate = t.jatsImages!.imageUrlTemplate.replace('/31/21/', '/32/21/'); },
    (t: PublicationArtifactTarget) => { t.workflowToken = 'b'.repeat(64); },
    (t: PublicationArtifactTarget) => { t.formats[0]!.maxBytes = 1; },
  ]) {
    const f = fixture(), staged = await f.prepare(); change(f.target);
    await assert.rejects(staged.execute(true));
    assert.ok(!f.calls.some(c => c.action === 'transfer'));
    assert.equal(f.preparations(), 1);
  }
});

test('OMP scoped inspection and validation refuse a foreign press, chapter and missing image receipts', async () => {
  for (const change of [
    (t: PublicationArtifactTarget) => { t.contextId = 8; },
    (t: PublicationArtifactTarget) => { t.installationId = 'press-b'; },
    (t: PublicationArtifactTarget) => { t.chapterId = 32; },
    (t: PublicationArtifactTarget) => { t.chapterPublicationFormatId = 22; },
    (t: PublicationArtifactTarget) => { t.authority!.proofViewableByDefault = true; },
  ]) {
    const f = fixture(); change(f.target); await assert.rejects(f.prepare());
    assert.deepEqual(f.calls.map(c => c.action), ['inspect']); assert.equal(f.preparations(), 0);
  }
  for (const wrong of [null, [], ['0'.repeat(64)]]) {
    const f = fixture(); f.breakValidation(wrong); await assert.rejects(f.prepare(), /exact JATS images/);
    assert.ok(!f.calls.some(c => c.action === 'transfer'));
  }
});

test('OMP uncertain image receipt consumes the request, and source changes prevent sending it', async () => {
  for (const wrong of [null, [], ['0'.repeat(64)]]) {
    const f = fixture(), staged = await f.prepare(); f.breakReceipt(wrong);
    await assert.rejects(staged.execute(true), /exact JATS images/);
    await assert.rejects(staged.execute(true), /replay/);
    assert.equal(f.calls.filter(c => c.action === 'transfer').length, 1);
  }
  const f = fixture(), staged = await f.prepare(); f.changeSource();
  await assert.rejects(staged.execute(true), /Source changed/);
  assert.ok(!f.calls.some(c => c.action === 'transfer'));
});

test('OMP returned preview objects cannot mutate the privately staged native SVG request', async () => {
  const f = fixture(), staged = await f.prepare();
  staged.artifact.bytes.fill(0); staged.artifact.jatsImages![0]!.contentBase64 = 'AAAA';
  await staged.execute(true);
  const sent = f.calls.at(-1)!;
  if (sent.action !== 'transfer') throw new Error('Expected transfer.');
  assert.equal(Buffer.from(sent.jatsImages![0]!.contentBase64, 'base64').toString(), svg);
  assert.match(Buffer.from(sent.artifactBase64, 'base64').toString(), /<article>/);
});

test('OMP validation and transfer receipts must confirm the unique image set as well as image digests', async () => {
  for (const wrong of [null, '0'.repeat(64)]) {
    const invalid = fixture(); invalid.breakImageSet(wrong);
    await assert.rejects(invalid.prepare(), /exact JATS images/);
    assert.ok(invalid.calls.every(c => c.action !== 'transfer'));
    const f = fixture(), staged = await f.prepare(); f.breakImageSet(wrong);
    await assert.rejects(staged.execute(true), /exact JATS images/);
    await assert.rejects(staged.execute(true), /replay/);
  }
});

test('real OMP chapter projection binds its stable child manuscript ID and native image set', async () => {
  const volume = createVolumeFromOmpHandoff({ protocol: 'omi-integration/1', profile: 'omi-integration/1/omp', kind: 'volume',
    installation: { installationId: identity.installationId }, context: { externalId: String(identity.contextId) },
    volume: { externalId: String(identity.submissionId), publicationExternalId: String(identity.publicationId), primaryLocale: 'en', title: { en: 'Book' } },
    workType: 'edited-volume', mode: 'chapters', contributors: [{ externalId: '8', name: { given: 'Ada', family: 'Author' } }],
    chapters: [{ externalId: '31', publicationExternalId: '13', sequence: 1, title: { en: 'Chapter' }, contributorExternalIds: ['8'] }],
    sources: [{ chapterExternalId: '31', sourceDocument: { kind: 'docx', fileExternalId: '23', paragraphs: [{ text: 'Chapter body' }] } }],
  }, 'en');
  const chapter = requireCompleteOmpChapterMapping(volume)[0]!, f = fixture();
  volume.sections.find(s => s.id === chapter.rootSectionId)!.blocks.push(structuredClone(f.source.sections[0]!.blocks[0]!));
  f.target.chapterId = chapter.chapterId; f.target.sourceChapterId = chapter.sourceChapterId;
  const manuscriptId = issueStudyExportManuscriptId(volume.id, chapter.rootSectionId, 'omp-chapter');
  assert.notEqual(manuscriptId, volume.id);
  const before = JSON.stringify(volume);
  const prepare = async (target: PublicationArtifactTarget) => {
    const study = projectIssueStudyForExport(volume, chapter.rootSectionId, { scope: 'omp-chapter' });
    assert.equal(study.id, manuscriptId);
    const images = await prepareJatsImages(study, volume.id, target.jatsImages!.imageUrlTemplate, target.jatsImages!.imageTransfer);
    const profile = resolvePublicationProfile(study), xml = renderJatsArticle(images.study, profile).xml, bytes = new TextEncoder().encode(xml);
    const build = createPublicationBuildManifest({ manuscript: study, profile, artifact: bytes,
      output: { format: 'jats', mediaType: 'application/xml', fileName: 'chapter.xml' },
      generator: { applicationVersion: 'test', renderer: 'fixture', rendererVersion: '1' } });
    return { format: 'jats' as const, mediaType: 'application/xml', fileName: 'chapter.xml', bytes, build, artifactBase64: '', jatsImages: images.images };
  };
  const staged = await prepareOmpChapterProof({ chapter, formatId: 21, manuscriptId, format: 'jats', prepare,
    locale: 'en', genreId: 2, assertCurrent: () => {}, send: f.send });
  await staged.execute(true);
  assert.equal(JSON.stringify(volume), before);
  for (const request of f.calls) {
    assert.equal(request.manuscriptId, manuscriptId);
    if (request.action !== 'inspect') assert.equal(request.build.manuscript.id, manuscriptId);
  }
  const wrong = fixture(); wrong.target.sourceChapterId = chapter.sourceChapterId;
  await assert.rejects(prepareOmpChapterProof({ chapter, formatId: 21, manuscriptId: volume.id, format: 'jats', prepare,
    locale: 'en', genreId: 2, assertCurrent: () => {}, send: wrong.send }), /Invalid prepared OMP proof/);
  assert.ok(wrong.calls.every(c => c.action === 'inspect'));
});
