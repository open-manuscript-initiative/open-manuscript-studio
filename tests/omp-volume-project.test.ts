import assert from 'node:assert/strict';
import test from 'node:test';
import { createVolumeFromOmpHandoff, isSameOmpVolume, OMP_VOLUME_ORIGIN, type OmpVolumeHandoff } from '../src/integrations/omp/importOmpVolume.ts';
import { getDocumentStructureProfile } from '../src/model/documentProfile.ts';
import { getPublicationMatter } from '../src/model/publicationMatter.ts';
import { getParentSectionId } from '../src/model/sectionStructure.ts';
import { migrateIdentityModel } from '../src/document/migrateIdentityModel.ts';
import { migrateVersioningModel } from '../src/document/migrateVersioningModel.ts';
import { extractManuscriptState } from '../src/model/versioning.ts';
import { calculateManuscriptStateDigestValue } from '../src/model/stateDigest.ts';

function fixture(): OmpVolumeHandoff {
  const source = (id: string, chapterExternalId: string | null) => ({ chapterExternalId,
    sourceDocument: { kind: 'docx' as const, fileExternalId: id, paragraphs: [{ text: 'Body ' + id }] } });
  return { protocol: 'omi-integration/1', profile: 'omi-integration/1/omp', kind: 'volume',
    installation: { installationId: 'press-1' }, context: { externalId: '1' },
    volume: { externalId: '3', publicationExternalId: '4', primaryLocale: 'hu', title: { hu: 'Kötet' } },
    doi: '10.1234/book', workType: 'edited-volume', mode: 'chapters',
    contributors: [{ externalId: '8', name: { given: 'Ada', family: 'Author' } },
      { externalId: '9', name: { given: 'Bela', family: 'Editor' }, isEditor: true }],
    chapters: [
      { externalId: '12', publicationExternalId: '4', sequence: 2, title: { hu: 'Második' }, contributorExternalIds: ['8'] },
      { externalId: '11', publicationExternalId: '4', sequence: 1, title: { hu: 'Első' }, contributorExternalIds: ['8'] },
    ], sources: [source('22', '12'), source('21', '11')] };
}
test('edited volume keeps ordered independent chapters and shared author identity', () => {
  const input = fixture();
  const result = createVolumeFromOmpHandoff(input, 'en');
  assert.equal(result.title, 'Kötet');
  assert.equal(result.titleMatter?.doi, '10.1234/book');
  assert.equal(getPublicationMatter(result)?.publicationKind, 'volume');
  assert.equal(getDocumentStructureProfile(result).volumeKind, 'edited-volume');
  const roots = result.sections.filter(section => !getParentSectionId(section));
  assert.deepEqual(roots.map(section => section.title), ['Első', 'Második']);
  assert.equal(result.agents.length, 2);
  const chapters = result.contributions.filter(item => item.targetId !== result.id);
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0]?.agentId, chapters[1]?.agentId);
  assert.deepEqual(chapters.map(item => item.targetId), roots.map(item => item.id));
  assert.doesNotMatch(JSON.stringify(result.sections), /Forrás: /);
  const origin = result.extensions?.[OMP_VOLUME_ORIGIN] as { mappings: Array<{ chapterExternalId: string; rootSectionId: string }> };
  assert.deepEqual(origin.mappings.map(item => item.chapterExternalId), ['11', '12']);
  assert.deepEqual(origin.mappings.map(item => item.rootSectionId), roots.map(item => item.id));
  assert.ok(isSameOmpVolume(result, { ...input, volume: { ...input.volume, publicationExternalId: '5' } }));
});
test('whole manuscript retains continuous monograph and does not infer external chapter boundaries', () => {
  const input = fixture();
  input.workType = 'authored-work'; input.mode = 'full-manuscript';
  input.sources = [{ chapterExternalId: null, sourceDocument: { kind: 'docx', fileExternalId: '23', paragraphs: [{ text: 'Full book body' }] } }];
  const result = createVolumeFromOmpHandoff(input, 'hu');
  assert.equal(getDocumentStructureProfile(result).volumeKind, 'monograph');
  assert.equal(getDocumentStructureProfile(result).noteNumberingScope, 'continuous');
  assert.match(JSON.stringify(result.sections), /Full book body/);
  const origin = result.extensions?.[OMP_VOLUME_ORIGIN] as { mappings: unknown[] };
  assert.equal(origin.mappings.length, 0);
});
test('mixed, incomplete and unknown chapter sources fail atomically', () => {
  const input = fixture();
  assert.throws(() => createVolumeFromOmpHandoff({ ...input, sources: input.sources.slice(0, 1) }, 'hu'));
  assert.throws(() => createVolumeFromOmpHandoff({ ...input, sources: [...input.sources, { ...input.sources[0]!, chapterExternalId: null }] }, 'hu'));
  assert.throws(() => createVolumeFromOmpHandoff({ ...input, chapters: [{ ...input.chapters[0]!, contributorExternalIds: ['999'] }, input.chapters[1]!] }, 'hu'));
});

import { publicationShortcodeValues } from '../src/model/publicationShortcodes.ts';
test('volume publication matter keeps distinct print and electronic identifiers and localized series', () => {
  const input = fixture();
  input.publicationMatter = { publisher: 'Kiadó', pressName: { hu: 'Kiadó', en: 'Press' }, publicationPlace: 'Sárospatak',
    series: { title: { hu: 'Sorozat', en: 'Series' }, position: 5, printIssn: '1234-5679', onlineIssn: '2049-3630' },
    formats: [{ physical: true, identifiers: [{ type: '15', value: '978-963-000-000-1' }] },
      { physical: false, identifiers: [{ type: '15', value: '9789630000025' }] }] };
  const volume = createVolumeFromOmpHandoff(input, 'hu');
  assert.equal(volume.titleMatter?.isbn, '9789630000001');
  assert.equal(volume.titleMatter?.electronicIsbn, '9789630000025');
  assert.equal(volume.titleMatter?.seriesTitle, 'Sorozat');
  assert.equal(publicationShortcodeValues(volume, 'en').series, 'Series');
  assert.equal(publicationShortcodeValues(volume)['electronic-isbn'], '9789630000025');
  assert.equal(publicationShortcodeValues(volume)['series-number'], '5');
  (input.publicationMatter.formats as unknown[]).push({ physical: false, identifiers: [{ type: '15', value: '9789630000032' }] });
  const ambiguous = createVolumeFromOmpHandoff(input, 'hu');
  assert.ok(!ambiguous.titleMatter?.electronicIsbn);
});

import { validateSavedOmpVolume } from '../src/integrations/omp/savedOmpVolume.ts';
import { buildOmiContainer } from '../src/services/omiContainer.ts';
import { inspectOmiContainer } from '../src/services/omiContainerImport.ts';

test('saved OMP volume recovery preserves the original ID and revision, including a newer native publication', async () => {
  const input = fixture();
  const original = createVolumeFromOmpHandoff(input, 'hu');
  const packed = await buildOmiContainer(original);
  const plan = await inspectOmiContainer(packed.bytes);
  const next = { ...input, volume: { ...input.volume, publicationExternalId: '5' },
    chapters: input.chapters.map(chapter => ({ ...chapter, publicationExternalId: '5' })) };
  const restored = validateSavedOmpVolume(plan, next, [], original.id);
  assert.equal(restored.id, original.id);
  assert.equal(restored.headRevisionId, original.headRevisionId);
  assert.deepEqual(restored.sections, JSON.parse(JSON.stringify(original.sections)));
  assert.ok(restored.extensions?.[OMP_VOLUME_ORIGIN]);
  assert.match(OMP_VOLUME_ORIGIN, /^urn:/);
  assert.throws(() => validateSavedOmpVolume(plan, input, [], 'wrong-id'));
  assert.throws(() => validateSavedOmpVolume(plan, { ...input, installation: { installationId: 'other-press' } }, []));
  assert.throws(() => validateSavedOmpVolume(plan, { ...input, context: { externalId: '7' } }, []));
  assert.throws(() => validateSavedOmpVolume(plan, { ...input, volume: { ...input.volume, externalId: '9' } }, []));
  assert.throws(() => validateSavedOmpVolume(plan, input, [original]));
  assert.throws(() => validateSavedOmpVolume(plan, input, [createVolumeFromOmpHandoff(input, 'hu')]));
  assert.throws(() => validateSavedOmpVolume({ ...plan, validForImport: false }, input, []));
});

import { LEGACY_OMP_VOLUME_ORIGIN, readOmpVolumeOrigin } from '../src/model/ompVolumeOrigin.ts';
test('legacy in-memory OMP origin remains readable without rewriting history; dual origins are rejected', () => {
  const input = fixture();
  const current = createVolumeFromOmpHandoff(input, 'hu');
  const legacy: typeof current = { ...current, extensions: { ...current.extensions, [LEGACY_OMP_VOLUME_ORIGIN]: current.extensions?.[OMP_VOLUME_ORIGIN] } };
  assert.equal(readOmpVolumeOrigin(legacy), undefined);
  assert.equal(isSameOmpVolume(legacy, input), false);
  delete legacy.extensions?.[OMP_VOLUME_ORIGIN];
  assert.equal(isSameOmpVolume(legacy, input), true);
  assert.equal(legacy.revisionHistory, current.revisionHistory);
});


import { requireCompleteOmpChapterMapping } from '../src/model/ompChapterTransferTargets.ts';
import { buildIssuePdfSlice } from '../src/services/issuePdfSliceBuild.ts';
import { createPublicationBuildManifest } from '../src/services/publicationBuildManifest.ts';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';

test('chapter PDF derivation is bound to native chapter and exact parent build', () => {
  const source = createVolumeFromOmpHandoff(fixture(), 'hu');
  const targets = requireCompleteOmpChapterMapping(source);
  assert.deepEqual(targets.map(t => t.chapterId), [11, 12]);
  const profile = resolvePublicationProfile(source);
  const bytes = new TextEncoder().encode('%PDF-1.7\nSynthetic pages\n%%EOF');
  const parentBuild = createPublicationBuildManifest({ manuscript: source, profile, artifact: bytes,
    output: { format: 'pdf-print', fileName: 'volume.pdf', mediaType: 'application/pdf' },
    generator: { applicationVersion: 'test', renderer: 'fixture', rendererVersion: '1' } });
  const input = { source, profile, parentBuild, layoutKey: 'a'.repeat(64), rootSectionId: targets[0]!.rootSectionId,
    firstPage: 3, lastPage: 5, pageCount: 10, bytes, fileName: 'chapter-11.pdf', applicationVersion: 'test',
    ompChapter: targets[0]! };
  const result = buildIssuePdfSlice(input);
  assert.equal(result.derivation.ompChapter?.chapterId, 11);
  assert.equal(result.derivation.parentPdfSha256, parentBuild.output.digest.value);
  assert.equal(result.derivation.firstPhysicalPage, 3);
  assert.equal(result.derivation.lastPhysicalPage, 5);
  assert.equal(result.build.manuscript.id, source.id);
  assert.throws(() => buildIssuePdfSlice({ ...input, ompChapter: { ...targets[0]!, chapterId: 12 } }));
  assert.throws(() => buildIssuePdfSlice({ ...input, ompChapter: { ...targets[0]!, installationId: 'other' } }));
});

test('chapter PDF extraction refuses incomplete mappings and whole-manuscript imports', () => {
  const input = fixture();
  const source = createVolumeFromOmpHandoff(input, 'hu');
  const raw = source.extensions?.[OMP_VOLUME_ORIGIN] as { mappings: unknown[] };
  const incomplete = { ...source, extensions: { ...source.extensions, [OMP_VOLUME_ORIGIN]: { ...raw, mappings: raw.mappings.slice(0, 1) } } };
  assert.throws(() => requireCompleteOmpChapterMapping(incomplete));
  input.mode = 'full-manuscript'; input.workType = 'authored-work';
  input.sources = [{ chapterExternalId: null, sourceDocument: { kind: 'docx', fileExternalId: '23', paragraphs: [{ text: 'Full book body' }] } }];
  assert.throws(() => requireCompleteOmpChapterMapping(createVolumeFromOmpHandoff(input, 'hu')));
});


import { projectIssueStudyForExport } from '../src/model/issueStudyExport.ts';
import { getOmpChapterCitation } from '../src/model/ompChapterCitation.ts';
import { renderHtmlArticle } from '../src/services/exportHtml.ts';
import { renderJatsArticle } from '../src/services/exportJats.ts';

test('OMP chapter semantic export retains distinct chapter and book citation data, not sibling text or editors', () => {
  const input = fixture();
  input.chapters = input.chapters.map(chapter => ({ ...chapter, doi: '10.1234/chapter-' + chapter.externalId }));
  const source = createVolumeFromOmpHandoff(input, 'hu');
  const target = requireCompleteOmpChapterMapping(source)[0]!;
  const before = JSON.stringify(source);
  const study = projectIssueStudyForExport(source, target.rootSectionId, { scope: 'omp-chapter' });
  const citation = getOmpChapterCitation(study);
  assert.equal(citation?.chapterDoi, '10.1234/chapter-11');
  assert.equal(citation?.bookDoi, '10.1234/book');
  assert.equal(citation?.bookTitle, 'Kötet');
  assert.equal(study.agents.length, 1);
  assert.match(JSON.stringify(study.sections), /Body 21/);
  assert.doesNotMatch(JSON.stringify(study.sections), /Body 22/);
  assert.equal(study.extensions?.[OMP_VOLUME_ORIGIN], undefined);
  const html = renderHtmlArticle(study, resolvePublicationProfile(study)).html;
  assert.match(html, /name="citation_doi" content="10\.1234\/chapter-11"/);
  assert.match(html, /name="omi-book-doi" content="10\.1234\/book"/);
  assert.doesNotMatch(html, /citation_journal_title|chapter-12|Body 22/);
  const jats = renderJatsArticle(study, resolvePublicationProfile(study)).xml;
  assert.match(jats, /<meta-name>omi-chapter-doi<\/meta-name><meta-value>10\.1234\/chapter-11<\/meta-value>/);
  assert.match(jats, /<meta-name>omi-book-doi<\/meta-name><meta-value>10\.1234\/book<\/meta-value>/);
  assert.doesNotMatch(jats, /chapter-12|Body 22/);
  assert.equal(JSON.stringify(source), before);
});
test('chapter export refuses a reused book DOI rather than misidentifying a chapter', () => {
  const input = fixture();
  input.chapters = input.chapters.map(chapter => ({ ...chapter, doi: input.doi }));
  const source = createVolumeFromOmpHandoff(input, 'hu');
  const target = requireCompleteOmpChapterMapping(source)[0]!;
  assert.throws(() => projectIssueStudyForExport(source, target.rootSectionId, { scope: 'omp-chapter' }), /DOI/);
});

test('the common OMP template renders current book identifiers and keeps series fields reusable', async () => {
  const { builtinPublicationTemplates, OMP_VOLUME_TEMPLATE_ID, prepareTemplatedPublication, capturePublicationTemplate } = await import('../src/services/publicationTemplates.ts');
  const { resolvePublicationMatterText } = await import('../src/model/publicationShortcodes.ts');
  const input = fixture();
  input.publicationMatter = { pressName: { hu: 'Próbakiadó' }, series: { title: { hu: 'Sorozat' }, position: 5 } };
  const book = createVolumeFromOmpHandoff(input, 'hu');
  const standard = builtinPublicationTemplates().find(item => item.id === OMP_VOLUME_TEMPLATE_ID)!;
  const applied = await prepareTemplatedPublication(book, standard);
  const titlePage = getPublicationMatter(applied)!.pages.find(page => page.kind === 'title-page')!;
  assert.match(resolvePublicationMatterText(titlePage.content, applied).content, /Kötet/);
  const seriesPage = getPublicationMatter(applied)!.pages.find(page => page.kind === 'series-page')!;
  assert.match(resolvePublicationMatterText(seriesPage.content, applied).content, /Sorozat/);
  const saved = await capturePublicationTemplate(applied, standard.profile.publicationStyle!, 'Saját sorozat', 'Sorozat');
  assert.equal(saved.defaults.doi, undefined);
  assert.equal(saved.textDefaults?.title, undefined);
  const next = fixture();
  next.volume = { ...next.volume, title: { hu: 'Új kötet' } };
  next.doi = '10.1234/next';
  const nextBook = await prepareTemplatedPublication(createVolumeFromOmpHandoff(next, 'hu'), saved);
  const imprint = getPublicationMatter(nextBook)!.pages.find(page => page.kind === 'imprint-page')!;
  assert.match(resolvePublicationMatterText(imprint.content, nextBook).content, /10.1234\/next/);
});

test('OMP volume remains identical to its committed snapshot after workspace normalization', () => {
  const volume = createVolumeFromOmpHandoff(fixture(), 'hu');
  const loaded = migrateVersioningModel(migrateIdentityModel(volume));
  const head = volume.revisionHistory.revisions.find(revision => revision.id === volume.headRevisionId)!;
  assert.equal(loaded.headRevisionId, volume.headRevisionId);
  assert.equal(loaded.revisionHistory.revisions.length, 1);
  assert.equal(calculateManuscriptStateDigestValue(extractManuscriptState(volume)),
    calculateManuscriptStateDigestValue(head.snapshot.state));
  assert.equal(calculateManuscriptStateDigestValue(extractManuscriptState(loaded)),
    calculateManuscriptStateDigestValue(head.snapshot.state));
  assert.deepEqual(loaded.contributions, volume.contributions);
  assert.deepEqual(loaded.sections, volume.sections);
});
