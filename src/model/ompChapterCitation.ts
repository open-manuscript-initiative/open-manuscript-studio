import type { OmiManuscriptState } from '../types/omi';
import { readOmpVolumeOrigin } from './ompVolumeOrigin';
import { requireCompleteOmpChapterMapping } from './ompChapterTransferTargets';

export const OMP_CHAPTER_CITATION = 'urn:omi:studio:omp-chapter-citation:1';
export interface OmpChapterCitation {
  version: 1;
  status: 'planned';
  chapterDoi?: string;
  bookDoi?: string;
  bookTitle?: string;
  publisher?: string;
  printIsbn?: string;
  electronicIsbn?: string;
  seriesTitle?: string;
}
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() && value.length <= 1024 && !Array.from(value).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ? value.trim() : undefined;
}
function doi(value: unknown): string | undefined {
  const candidate = text(value)?.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  return candidate && /^10\.\d{4,9}\/[^\s<>"']+$/u.test(candidate) ? candidate : undefined;
}
function isbn(value: unknown): string | undefined {
  const candidate = text(value)?.replace(/[\s-]/g, '').toUpperCase();
  return candidate && /^(?:97[89]\d{10}|\d{9}[\dX])$/.test(candidate) ? candidate : undefined;
}
export function projectOmpChapterCitation(source: OmiManuscriptState, rootSectionId: string): OmpChapterCitation {
  const target = requireCompleteOmpChapterMapping(source).find(t => t.rootSectionId === rootSectionId);
  const origin = record(readOmpVolumeOrigin(source));
  if (!target || !Array.isArray(origin?.chapters)) throw new Error('Exact OMP chapter provenance required.');
  const chapter = origin.chapters.map(record).find(c => c?.externalId === String(target.chapterId) && c.publicationExternalId === String(target.publicationId));
  if (!chapter) throw new Error('Missing OMP chapter citation metadata.');
  const chapterDoi = doi(chapter.doi), bookDoi = doi(source.titleMatter?.doi);
  if (chapterDoi && bookDoi && chapterDoi.toLowerCase() === bookDoi.toLowerCase()) throw new Error('Chapter and book DOI must be distinct.');
  return { version: 1, status: 'planned', chapterDoi, bookDoi, bookTitle: text(source.title),
    publisher: text(source.titleMatter?.publisherName), printIsbn: isbn(source.titleMatter?.isbn),
    electronicIsbn: isbn(source.titleMatter?.electronicIsbn), seriesTitle: text(source.titleMatter?.seriesTitle) };
}
export function getOmpChapterCitation(source: Pick<OmiManuscriptState, 'extensions'>): OmpChapterCitation | undefined {
  const value = record(source.extensions?.[OMP_CHAPTER_CITATION]);
  if (value?.version !== 1 || value.status !== 'planned') return undefined;
  return { version: 1, status: 'planned', chapterDoi: doi(value.chapterDoi), bookDoi: doi(value.bookDoi),
    bookTitle: text(value.bookTitle), publisher: text(value.publisher), printIsbn: isbn(value.printIsbn),
    electronicIsbn: isbn(value.electronicIsbn), seriesTitle: text(value.seriesTitle) };
}
