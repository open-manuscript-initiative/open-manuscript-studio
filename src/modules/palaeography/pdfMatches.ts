import { overlaps, type Hit } from './matching';
import { exclusions, inside, searchExamples, type Project, type Reading, type Sample, type Size } from './model';
import { PDF_MAX_PAGES, pdfPageId, type PdfRef } from './pdfPage';

// A volume search is a transient snapshot. Never attach it to the exported project.
export const RANGE_LIMIT = 25;
export interface PdfMatch extends Hit {
  ref: PdfRef; size: Size; preview: string;
}
export interface PdfReview { match: PdfMatch; key: Reading; contrast: number }
export interface PdfReport {
  sha256: string; count: number; from: number; to: number; contrast: number;
  key: Reading; samples: Sample[]; completed: number; failed: number[]; matches: PdfMatch[];
}
type Volume = Pick<PdfRef, 'sha256' | 'count'>;

export function validRange(from: number, to: number, count: number) {
  return [from, to, count].every(Number.isSafeInteger) && from >= 1 && from <= to && to <= count &&
    count <= PDF_MAX_PAGES && to - from < RANGE_LIMIT;
}

export function startReport(volume: Volume, project: Project, key: Reading, contrast: number, from: number, to: number): PdfReport {
  const samples = searchExamples(project, key);
  if (!validRange(from, to, volume.count) || !samples.length ||
      !project.readings.includes(key) || !Number.isInteger(contrast) || contrast < 2 || contrast > 100)
    throw new RangeError('Invalid PDF search');
  return { sha256: volume.sha256, count: volume.count, from, to, contrast, key, samples,
    completed: 0, failed: [], matches: [] };
}

export function sameSearch(report: PdfReport, volume: Volume, key: Reading) {
  return report.sha256 === volume.sha256 && report.count === volume.count && key.status === 'verified' &&
    key.id === report.key.id && key.updated === report.key.updated && key.page === report.key.page;
}

// Check decisions again when returning from the reading desk. A rejection applies
// to this hand, form and reading only, using the same overlap rule as the worker.
export function remainingMatches(report: PdfReport, project: Project) {
  const pages = new Map(project.pages.filter(p => p.pdf?.sha256 === report.sha256)
    .map(p => [p.pdf!.number, { page: p, skip: exclusions(project, p, report.key) }]));
  return report.matches.filter(({ ref, size, box }) => {
    const target = pages.get(ref.number);
    return !target || (target.page.width === size.width && target.page.height === size.height &&
      !target.skip.some(other => overlaps(other, box)));
  });
}

export function reviewFits({ match, key }: PdfReview, page: Size, ref: PdfRef, project: Project) {
  return ref.sha256 === match.ref.sha256 && ref.number === match.ref.number && ref.count === match.ref.count &&
    match.size.width === page.width && match.size.height === page.height && inside(match.box, page) &&
    project.readings.some(r => r.id === key.id && r.updated === key.updated && r.status === 'verified');
}

// One full-resolution page at a time. A stopped or interrupted page is never
// counted as processed. Resume at that exact page with the original samples.
export async function scanRange(initial: PdfReport, signal: AbortSignal,
  analyze: (ref: PdfRef) => Promise<PdfMatch[]>, progress: (report: PdfReport) => void) {
  const { sha256, count, from, to } = initial;
  if (!validRange(from, to, count) || !Number.isSafeInteger(initial.completed) ||
      initial.completed < 0 || initial.completed > to - from + 1) throw new RangeError('Invalid PDF range');
  let result = initial;
  for (let number = from + initial.completed; number <= to; number++) {
    signal.throwIfAborted();
    const ref = { sha256, count, number };
    try {
      const matches = await analyze(ref);
      signal.throwIfAborted();
      result = { ...result, matches: result.matches.concat(matches) };
    } catch {
      signal.throwIfAborted();
      result = { ...result, failed: [...result.failed, number] };
    }
    result = { ...result, completed: result.completed + 1 };
    progress(result);
  }
  return result;
}

export function knownLeaf(project: Project, ref: PdfRef, size: Size) {
  const id = pdfPageId(ref);
  const known = project.pages.find(page => page.sha256 === id);
  if (known && (known.pdf?.count !== ref.count || known.width !== size.width || known.height !== size.height))
    throw new Error('PDF page does not match the saved scan');
  return known;
}
