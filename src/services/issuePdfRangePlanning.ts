import { publicationProvenanceBudget } from './publicationProvenanceBudget';
import type { OmiPublicationBuild } from '../model/publicationBuild';
import { resolvePublicationProfile, type OmiPublicationProfile } from '../model/publicationProfile';
import { createPublicationBuildManifestAsync } from './publicationBuildManifest';
import { buildIssuePdfSliceAsync, type IssuePdfSliceDerivation } from './issuePdfSliceBuild';
import { BUILD_INFO } from '../version';
import type { OmiManuscript } from '../types/omi';
import { requireCompleteOmpChapterMapping } from '../model/ompChapterTransferTargets';
import { getDocumentStructureProfile } from '../model/documentProfile';
import { partitionManuscriptStudies } from '../model/sectionStructure';
import { normalizeIssuePdfText, proposeIssuePdfRanges, validateReviewedIssueRanges, type IssuePdfStudyAnchors, type IssuePdfRangeProposal } from '../model/issuePdfPageRanges';
import { applyPdfInteractionMode, pdfFileName } from './exportPdf';
import { renderStyleBasedHtml } from './publicationStyleExport';
import { publicationLayoutKey, type PublicationLayoutContext } from './styledPublicationArtifact';
import { inspectRenderedIssuePages, renderPdfArtifact, sliceRenderedIssuePdf, sliceRenderedIssuePdfBatch, MAX_ISSUE_BATCH_RANGES } from './vivliostylePdfApi';
import { capturePublicationProcessor, type PublicationProcessorSession } from './publicationProcessor';

export interface IssuePdfRangePlan {
  readonly pdf: Blob;
  readonly processor: PublicationProcessorSession;
  readonly scope?: 'omp-chapters';
  readonly parentBuild: OmiPublicationBuild;
  readonly profile: OmiPublicationProfile;
  readonly source: OmiManuscript;
  readonly layoutKey: string;
  readonly renderer: string;
  readonly rendererVersion: string;
  readonly pageCount: number;
  readonly proposals: readonly IssuePdfRangeProposal[];
}

function anchorTail(text: string): string {
  return normalizeIssuePdfText(text).split(' ').slice(-12).join(' ');
}

/** Derive textual evidence from the exact semantic HTML used for rendering. */
export function extractIssueStudyAnchors(html: string, source: OmiManuscript): IssuePdfStudyAnchors[] {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const elements = new Map<string, Element[]>();
  for (const element of document.querySelectorAll('section[data-omi-section-id]')) {
    const id = element.getAttribute('data-omi-section-id')!;
    elements.set(id, [...(elements.get(id) ?? []), element]);
  }
  return partitionManuscriptStudies(source.sections).map(study => {
    const title = study.sections.find(section => section.id === study.rootSectionId)?.title ?? '';
    const roots = elements.get(study.rootSectionId) ?? [];
    if (roots.length !== 1) return { rootSectionId: study.rootSectionId, title, startText: '', endText: '' };
    const root = roots[0]!;
    const heading = root.querySelector(':scope > :is(h2,h3,h4,h5,h6) .section-title');
    const blocks = [...root.querySelectorAll('[data-omi-block-id]')];
    const last = blocks.at(-1);
    // Do not pretend a final figure, table or empty heading establishes the
    // last page. Notes/references outside the root always require visual review.
    const textual = last && last.matches('p,blockquote,div') &&
      !last.querySelector('figure,table,img,svg,math') && !last.matches('figure,table');
    return { rootSectionId: study.rootSectionId, title,
      startText: heading?.textContent ?? '',
      endText: textual ? anchorTail(last.textContent ?? '') : '' };
  });
}

/** Render once. The same immutable PDF blob is inspected and later sliced. */
export async function prepareIssuePdfRangePlan(
  source: OmiManuscript, context: PublicationLayoutContext, scope?: 'omp-chapters',
): Promise<IssuePdfRangePlan> {
  if (getDocumentStructureProfile(source).kind !== 'volume') throw new Error('Select an edited volume or journal issue.');
  if (scope === 'omp-chapters') requireCompleteOmpChapterMapping(source);
  publicationProvenanceBudget.assertAvailable();
  const snapshot = structuredClone(context);
  const profile = { ...resolvePublicationProfile(source), publicationStyle: snapshot.style };
  const html = await renderStyleBasedHtml(source, profile, 'print', { ...snapshot, embedAssets: true });
  const rendererInput = applyPdfInteractionMode(html, 'print', 'publication');
  const anchors = extractIssueStudyAnchors(rendererInput, source);
  if (!anchors.length) throw new Error('No studies to export.');
  const processor = await capturePublicationProcessor();
  const rendered = await renderPdfArtifact(rendererInput, pdfFileName(source, 'print'), undefined, processor);
  const pages = await inspectRenderedIssuePages(rendered.blob, processor);
  const assertProcessorCurrent = () => processor.assertCurrent();
  assertProcessorCurrent();
  const parentBuild = await createPublicationBuildManifestAsync({
    manuscript: source, profile, artifact: rendered.blob,
    rendererInput: { value: rendererInput, mediaType: 'text/html;charset=utf-8' },
    output: { format: 'pdf-print', mediaType: 'application/pdf', fileName: pdfFileName(source, 'print') },
    generator: { applicationVersion: BUILD_INFO.version, renderer: rendered.renderer, rendererVersion: rendered.rendererVersion },
  }, assertProcessorCurrent);
  assertProcessorCurrent();
  return { pdf: rendered.blob, processor, ...(scope ? { scope } : {}), parentBuild, profile, source, layoutKey: publicationLayoutKey(snapshot),
    renderer: rendered.renderer, rendererVersion: rendered.rendererVersion,
    pageCount: pages.length, proposals: proposeIssuePdfRanges(pages, anchors) };
}

export interface ReviewedIssuePdfArtifact {
  rootSectionId: string;
  pdf: Blob;
  fileName: string;
  build: OmiPublicationBuild;
  derivation: IssuePdfSliceDerivation;
  derivationText: string;
}

export async function extractReviewedIssuePdfRanges(
  plan: IssuePdfRangePlan,
  ranges: readonly { rootSectionId: string; firstPage: number; lastPage: number }[],
  options: { confirmed: true; currentSource: () => OmiManuscript; currentLayoutKey: () => string },
): Promise<ReviewedIssuePdfArtifact[]> {
  const assertCurrent = () => {
    plan.processor.assertCurrent();
    if (options.confirmed !== true || options.currentSource() !== plan.source || options.currentLayoutKey() !== plan.layoutKey) {
      throw new Error('Confirm the ranges for the current unchanged issue and layout.');
    }
  };
  assertCurrent();
  const reviewed = ranges.map(({ rootSectionId, firstPage, lastPage }) => ({ rootSectionId, firstPage, lastPage }));
  validateReviewedIssueRanges(plan.pageCount, plan.proposals.map(item => item.rootSectionId), reviewed);
  const chapterTargets = plan.scope === 'omp-chapters' ? requireCompleteOmpChapterMapping(plan.source) : undefined;
  const result: ReviewedIssuePdfArtifact[] = [];
  const batchSize = plan.processor.kind === 'workstation' && plan.processor.batchSliceSupported === true
    ? MAX_ISSUE_BATCH_RANGES : 1;
  for (let offset = 0; offset < reviewed.length; offset += batchSize) {
    assertCurrent();
    publicationProvenanceBudget.assertAvailable();
    const group = reviewed.slice(offset, offset + batchSize);
    const first = group[0]!;
    const pdfs = group.length > 1
      ? await sliceRenderedIssuePdfBatch(plan.pdf, group, plan.pageCount, plan.parentBuild.output.digest.value, plan.processor)
      : [await sliceRenderedIssuePdf(plan.pdf, first.firstPage, first.lastPage, plan.processor)];
    assertCurrent();
    for (const [index, range] of group.entries()) {
      assertCurrent();
      const pdf = pdfs[index]!;
      const chapter = chapterTargets?.find(item => item.rootSectionId === range.rootSectionId);
      if (chapterTargets && !chapter) throw new Error('Unmapped OMP chapter.');
      const fileName = chapter ? `chapter-${chapter.chapterId}.pdf` : `study-${result.length + 1}.pdf`;
      // Await each slice's provenance before moving to the next range. The
      // transport batch limit must not become a parallel hashing fan-out.
      const evidence = await buildIssuePdfSliceAsync({
        source: plan.source, profile: plan.profile, parentBuild: plan.parentBuild, layoutKey: plan.layoutKey,
        rootSectionId: range.rootSectionId, firstPage: range.firstPage, lastPage: range.lastPage,
        pageCount: plan.pageCount, bytes: pdf, fileName,
        applicationVersion: BUILD_INFO.version, ...(chapter ? { ompChapter: chapter } : {}),
      }, assertCurrent);
      assertCurrent();
      result.push({ rootSectionId: range.rootSectionId, pdf, fileName, ...evidence });
    }
  }
  return result;
}
