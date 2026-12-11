import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  canonicalizePdfPageTypography,
  parseCanonicalNoteMarker,
} from './pdfCanonicalTypography.js';
import {
  PdfImportCapacityError,
  rejectPdfImportAdmission,
} from './pdfImportAdmission.js';

import { buildPdfWorkerEnvironment } from '../../security/pdfWorkerEnvironment.js';
import { configuredPdfWorkerSocket, dispatchPdfWorkerTask } from '../../security/pdfWorkerTransport.js';
const execFileAsync = promisify(execFile);
export const MAX_PDF_BYTES = 100 * 1024 * 1024;
export const MAX_PAGES = 2_000;
export const MAX_PDF_IMPORT_LAYOUT_BYTES = 128 * 1024 * 1024;
const JOB_TTL_MS = 30 * 60 * 1000;

export type PdfImportStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface PdfImportWarning {
  code: string;
  message: string;
  page?: number;
}

export interface PdfImportBlock {
  kind: 'heading' | 'paragraph' | 'footnote';
  text: string;
  page: number;
  confidence: number;
  headingLevel?: number;
  noteMarker?: string;
  noteAnchors?: string[];
}

export interface PdfImportResult {
  source: {
    fileName: string;
    pageCount: number;
    kind: 'text' | 'scanned' | 'hybrid';
  };
  title: string;
  blocks: PdfImportBlock[];
  warnings: PdfImportWarning[];
  stats: {
    headings: number;
    paragraphs: number;
    footnotes: number;
    removedRunningHeaders: number;
  };
}

export interface PdfImportJobSnapshot {
  id: string;
  status: PdfImportStatus;
  pagesProcessed: number;
  pagesTotal: number;
  error?: string;
}

interface PdfImportJob extends PdfImportJobSnapshot {
  ownerUserId: string;
  fileName: string;
  createdAt: number;
  result?: PdfImportResult;
}

interface LayoutWord {
  text: string;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  rawText?: string;
  canonicalText?: string;
  script?: 'normal' | 'superscript' | 'subscript';
  fontHeight?: number;
  baselineOffset?: number;
  superscriptMarker?: string;
}

interface LayoutLine {
  page: number;
  pageWidth: number;
  pageHeight: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  text: string;
  words: LayoutWord[];
  column: 'full' | 'left' | 'right';
  noteAnchors?: string[];
}

interface PageFootnoteExtraction {
  page: number;
  bodyLines: LayoutLine[];
  footnotes: PdfImportBlock[];
  leadingContinuation: LayoutLine[];
}

interface NoteStartOccurrence {
  line: LayoutLine;
  lineIndex: number;
  marker: string;
  markerOffset: number;
  contentOffset: number;
}

const jobs = new Map<string, PdfImportJob>();

export function createPdfImportJob(
  ownerUserId: string,
  fileName: string,
  bytes: Buffer,
): PdfImportJobSnapshot {
  cleanupExpiredJobs();
  const admission = rejectPdfImportAdmission(jobs.values(), ownerUserId);
  if (admission) throw new PdfImportCapacityError(admission);
  // Revalidate the raw-byte contract at the service boundary: HTTP request
  // bodies may otherwise be strings, arrays or other attacker-controlled types.
  // Never use an unvalidated body's .length as a byte count.
  if (!Buffer.isBuffer(bytes)) {
    throw new Error('PDF import requires a binary Buffer body.');
  }
  if (bytes.byteLength < 5 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('The uploaded file is not a valid PDF document.');
  }
  if (bytes.byteLength > MAX_PDF_BYTES) {
    throw new Error('PDF import is limited to 100 MB per file.');
  }

  const job: PdfImportJob = {
    id: randomUUID(),
    ownerUserId,
    fileName: sanitizeFileName(fileName),
    status: 'queued',
    pagesProcessed: 0,
    pagesTotal: 0,
    createdAt: Date.now(),
  };
  jobs.set(job.id, job);
  setImmediate(() => void processJob(job, bytes));
  return publicSnapshot(job);
}

/** Check the process quota before allocating/parsing a large PDF upload body. */
export function getPdfImportAdmissionRejection(ownerUserId: string): PdfImportCapacityError | null {
  cleanupExpiredJobs();
  const code = rejectPdfImportAdmission(jobs.values(), ownerUserId);
  return code ? new PdfImportCapacityError(code) : null;
}

export function getPdfImportJob(ownerUserId: string, jobId: string): PdfImportJobSnapshot | null {
  cleanupExpiredJobs();
  const job = jobs.get(jobId);
  return job && job.ownerUserId === ownerUserId ? publicSnapshot(job) : null;
}

export function getPdfImportResult(ownerUserId: string, jobId: string): PdfImportResult | null {
  cleanupExpiredJobs();
  const job = jobs.get(jobId);
  if (!job || job.ownerUserId !== ownerUserId || job.status !== 'completed') return null;
  return job.result ?? null;
}

async function processJob(job: PdfImportJob, bytes: Buffer): Promise<void> {
  job.status = 'processing';
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), 'omi-pdf-import-'));
    const inputPath = join(directory, 'source.pdf');
    const outputPath = join(directory, 'layout.html');
    await writeFile(inputPath, bytes, { flag: 'wx' });
    try {
      const workerSocket = configuredPdfWorkerSocket();
      if (workerSocket) {
        const layout = await dispatchPdfWorkerTask('import', bytes, job.ownerUserId, workerSocket, 135_000);
        await writeFile(outputPath, layout, { mode: 0o600 });
      } else {
        await execFileAsync('pdftotext', ['-bbox-layout', '-enc', 'UTF-8', inputPath, outputPath], {
          timeout: 120_000,
          maxBuffer: 4 * 1024 * 1024,
          env: buildPdfWorkerEnvironment('poppler'),
        });
      }
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';
      if (code === 'ENOENT') {
        throw new Error(
          'PDF import requires the Poppler pdftotext utility on the Studio server.',
          { cause: error },
        );
      }
      throw new Error(
        'The PDF text/layout extraction process failed.',
        { cause: error },
      );
    }

    if ((await stat(outputPath)).size > MAX_PDF_IMPORT_LAYOUT_BYTES) throw new Error('PDF layout exceeds the import limit.');
    const html = await readFile(outputPath, 'utf8');
    job.result = reconstructPdfFromBboxLayout(html, job.fileName, {
      onProgress(done, total) {
        job.pagesProcessed = done;
        job.pagesTotal = total;
      },
    });
    job.status = 'completed';
  } catch (error) {
    job.error = error instanceof Error ? error.message : 'PDF import failed.';
    job.status = 'failed';
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Shared reconstruction for the hosted service and the local workstation.
 * The layout must be generated from the exact PDF by the trusted extractor.
 */
export function reconstructPdfFromBboxLayout(
  html: string,
  fileName: string,
  options: { expectedPageCount?: number; onProgress?: (done: number, total: number) => void } = {},
): PdfImportResult {
  if (Buffer.byteLength(html, 'utf8') > MAX_PDF_IMPORT_LAYOUT_BYTES) throw new Error('PDF layout exceeds the import limit.');
  const pages = parseBboxLayout(html);
  if (!pages.length || !pages.some(page => page.lines.length)) {
    throw new Error('The PDF contains no extractable text. OCR import is not enabled yet.');
  }
  if (options.expectedPageCount !== undefined && pages.length !== options.expectedPageCount) {
    throw new Error('Extracted layout does not match the physical PDF page count.');
  }
  const lines = pages.flatMap((page, index) => {
    options.onProgress?.(index + 1, pages.length);
    return orderPageLines(page.lines, page.width);
  });
  const result = reconstructDocument(sanitizeFileName(fileName), pages.length, lines);
  if (pages.some(page => !page.lines.length)) {
    result.source.kind = 'hybrid';
    result.warnings.unshift({ code: 'pages-without-text', message: 'Some physical pages contain no extractable text. Review these pages; OCR and image reconstruction are not available.' });
  }
  return result;
}

function parseBboxLayout(html: string): Array<{ width: number; height: number; lines: LayoutLine[] }> {
  const pages: Array<{ width: number; height: number; lines: LayoutLine[] }> = [];
  const pagePattern = /<page\b([^>]*)>([\s\S]*?)<\/page>/gi;
  let pageMatch: RegExpExecArray | null;
  let pageNumber = 0;

  while ((pageMatch = pagePattern.exec(html)) !== null) {
    pageNumber += 1;
    if (pageNumber > MAX_PAGES) throw new Error(`PDF import is limited to ${MAX_PAGES} pages per file.`);
    const attrs = pageMatch[1] ?? '';
    const body = pageMatch[2] ?? '';
    const width = attrNumber(attrs, 'width');
    const height = attrNumber(attrs, 'height');
    const lines: LayoutLine[] = [];
    const linePattern = /<line\b([^>]*)>([\s\S]*?)<\/line>/gi;
    let lineMatch: RegExpExecArray | null;

    while ((lineMatch = linePattern.exec(body)) !== null) {
      const lineAttrs = lineMatch[1] ?? '';
      const words: LayoutWord[] = [];
      const wordPattern = /<word\b([^>]*)>([\s\S]*?)<\/word>/gi;
      let wordMatch: RegExpExecArray | null;

      while ((wordMatch = wordPattern.exec(lineMatch[2] ?? '')) !== null) {
        const wordAttrs = wordMatch[1] ?? '';
        const text = normalizeWhitespace(decodeXmlText(wordMatch[2] ?? '')).normalize('NFC');
        if (!text) continue;
        words.push({
          text,
          xMin: attrNumber(wordAttrs, 'xMin'),
          xMax: attrNumber(wordAttrs, 'xMax'),
          yMin: attrNumber(wordAttrs, 'yMin'),
          yMax: attrNumber(wordAttrs, 'yMax'),
        });
      }

      const text = normalizeWhitespace(words.map((word) => word.text).join(' '));
      if (!text) continue;
      lines.push({
        page: pageNumber,
        pageWidth: width,
        pageHeight: height,
        xMin: attrNumber(lineAttrs, 'xMin'),
        xMax: attrNumber(lineAttrs, 'xMax'),
        yMin: attrNumber(lineAttrs, 'yMin'),
        yMax: attrNumber(lineAttrs, 'yMax'),
        text,
        words,
        column: 'full',
      });
    }

    canonicalizePdfPageTypography(lines);
    pages.push({ width, height, lines });
  }

  return pages;
}

function orderPageLines(lines: LayoutLine[], pageWidth: number): LayoutLine[] {
  if (lines.length < 4 || pageWidth <= 0) return [...lines].sort(byPosition);
  const classified = lines.map((line) => {
    const lineWidth = Math.max(0, line.xMax - line.xMin);
    const center = (line.xMin + line.xMax) / 2;
    const column: LayoutLine['column'] = lineWidth >= pageWidth * 0.62
      ? 'full'
      : center < pageWidth * 0.48
        ? 'left'
        : center > pageWidth * 0.52
          ? 'right'
          : 'full';
    return { ...line, column };
  });
  const left = classified.filter((line) => line.column === 'left');
  const right = classified.filter((line) => line.column === 'right');
  if (left.length < 2 || right.length < 2) return classified.sort(byPosition);

  const full = classified.filter((line) => line.column === 'full').sort(byPosition);
  const result: LayoutLine[] = [];
  let lowerBound = -Infinity;
  for (const boundary of [...full, null]) {
    const upperBound = boundary?.yMin ?? Infinity;
    result.push(...left.filter((line) => line.yMin >= lowerBound && line.yMin < upperBound).sort(byPosition));
    result.push(...right.filter((line) => line.yMin >= lowerBound && line.yMin < upperBound).sort(byPosition));
    if (boundary) result.push(boundary);
    lowerBound = boundary?.yMax ?? upperBound;
  }
  return result;
}

function reconstructDocument(fileName: string, pageCount: number, sourceLines: LayoutLine[]): PdfImportResult {
  const warnings: PdfImportWarning[] = [];
  const repeatedMargins = findRepeatedMarginLines(sourceLines, pageCount);
  let removedRunningHeaders = 0;
  const lines = sourceLines.filter((line) => {
    const key = marginKey(line);
    if (key && repeatedMargins.has(key)) {
      removedRunningHeaders += 1;
      return false;
    }
    return true;
  });

  if (lines.length === 0) {
    throw new Error('The PDF contains no usable text after removing repeated page furniture.');
  }

  const heights = lines.map((line) => Math.max(1, line.yMax - line.yMin)).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)] ?? 10;
  const wordHeights = lines
    .flatMap((line) => line.words.map((word) => word.fontHeight ?? Math.max(1, word.yMax - word.yMin)))
    .sort((a, b) => a - b);
  const medianWordHeight = wordHeights[Math.floor(wordHeights.length / 2)] ?? medianHeight;
  const pageExtractions = extractPageLocalFootnotes(lines, pageCount, medianHeight, medianWordHeight);
  attachCrossPageFootnoteContinuations(pageExtractions);

  const blocks: PdfImportBlock[] = [];
  let paragraph: LayoutLine[] = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const first = paragraph[0]!;
    const text = joinLines(paragraph.map((line) => line.text));
    const noteAnchors = uniqueStrings(paragraph.flatMap((line) => line.noteAnchors ?? []));
    if (text) {
      blocks.push({
        kind: 'paragraph',
        text,
        page: first.page,
        confidence: 0.88,
        ...(noteAnchors.length ? { noteAnchors } : {}),
      });
    }
    paragraph = [];
  };

  const bodyLines = pageExtractions.flatMap((extraction) => extraction.bodyLines);
  const headingSizes = [...new Set(bodyLines
    .filter((line) => isHeadingCandidate(line, medianHeight))
    .map((line) => roundHeight(line)))]
    .sort((a, b) => b - a)
    .slice(0, 6);

  for (const extraction of pageExtractions) {
    for (const line of extraction.bodyLines) {
      const height = Math.max(1, line.yMax - line.yMin);
      if (isHeadingCandidate(line, medianHeight)) {
        flushParagraph();
        const size = roundHeight(line);
        const levelIndex = Math.max(0, headingSizes.indexOf(size));
        blocks.push({
          kind: 'heading',
          text: line.text,
          page: line.page,
          headingLevel: Math.min(6, levelIndex + 1),
          confidence: Math.min(0.98, 0.76 + (height / medianHeight - 1) * 0.18),
        });
        continue;
      }

      const previous = paragraph.at(-1);
      const gap = previous && previous.page === line.page && previous.column === line.column
        ? line.yMin - previous.yMax
        : Infinity;
      const sameParagraph = Boolean(previous) && gap >= -2.5 && gap <= medianHeight * 1.15;
      if (!sameParagraph) flushParagraph();
      paragraph.push(line);
    }
    flushParagraph();
    blocks.push(...extraction.footnotes);
  }
  flushParagraph();
  repairCrossPageHyphenation(blocks);

  const textCharacters = blocks.reduce((sum, block) => sum + block.text.length, 0);
  const kind: PdfImportResult['source']['kind'] = textCharacters < pageCount * 80 ? 'hybrid' : 'text';
  if (kind === 'hybrid') {
    warnings.push({
      code: 'low-text-density',
      message: 'Some pages contain little extractable text. Scanned regions may require OCR.',
    });
  }
  for (const block of blocks) {
    if (block.kind === 'footnote') {
      warnings.push({
        code: 'footnote-review',
        message: 'A probable footnote was matched after canonical page typography reconstruction and should be checked.',
        page: block.page,
      });
    }
  }

  const title = blocks.find((block) => block.kind === 'heading')?.text || stripPdfExtension(fileName) || 'Imported PDF';
  return {
    source: { fileName, pageCount, kind },
    title,
    blocks,
    warnings: warnings.slice(0, 100),
    stats: {
      headings: blocks.filter((block) => block.kind === 'heading').length,
      paragraphs: blocks.filter((block) => block.kind === 'paragraph').length,
      footnotes: blocks.filter((block) => block.kind === 'footnote').length,
      removedRunningHeaders,
    },
  };
}

function extractPageLocalFootnotes(
  lines: LayoutLine[],
  pageCount: number,
  _medianLineHeight: number,
  medianWordHeight: number,
): PageFootnoteExtraction[] {
  const results: PageFootnoteExtraction[] = [];
  let lastConfirmedMarker: number | null = null;

  for (let page = 1; page <= pageCount; page += 1) {
    const pageLines = lines.filter((line) => line.page === page).sort(byPosition);
    if (!pageLines.length) {
      results.push({ page, bodyLines: [], footnotes: [], leadingContinuation: [] });
      continue;
    }

    const geometricAnchors = new Map<number, string[]>();
    for (let index = 0; index < pageLines.length; index += 1) {
      const markers = findSuperscriptNoteMarkers(pageLines[index]!, medianWordHeight);
      if (!markers.length) continue;
      geometricAnchors.set(index, markers);
    }

    const possibleStarts = pageLines.flatMap((line, lineIndex) =>
      findPossibleNoteStarts(line).map((occurrence) => ({ ...occurrence, line, lineIndex })),
    );
    const possibleMarkerSet = new Set(possibleStarts.map((item) => item.marker));

    const attachedTextAnchors = new Map<number, string[]>();
    for (let index = 0; index < pageLines.length; index += 1) {
      const line = pageLines[index]!;
      const attached = findAttachedInlineMarkers(line, possibleMarkerSet, medianWordHeight)
        .filter((marker) => !(geometricAnchors.get(index) ?? []).includes(marker));
      if (attached.length) attachedTextAnchors.set(index, attached);
    }

    const orderedMarkers: string[] = [];
    const anchorLinesByMarker = new Map<string, number[]>();
    for (let index = 0; index < pageLines.length; index += 1) {
      const markers = uniqueStrings([
        ...(geometricAnchors.get(index) ?? []),
        ...(attachedTextAnchors.get(index) ?? []),
      ]);
      orderedMarkers.push(...markers);
      for (const marker of markers) {
        const anchorLines = anchorLinesByMarker.get(marker) ?? [];
        anchorLines.push(index);
        anchorLinesByMarker.set(marker, anchorLines);
      }
    }

    if (!orderedMarkers.length) {
      results.push({ page, bodyLines: pageLines, footnotes: [], leadingContinuation: [] });
      continue;
    }

    const selectedMarkerSet = selectSequentialNoteMarkers(
      orderedMarkers,
      lastConfirmedMarker,
      possibleMarkerSet,
    );

    const pairedStarts = choosePairedNoteStarts(
      possibleStarts,
      selectedMarkerSet,
      anchorLinesByMarker,
      medianWordHeight,
    );

    if (!pairedStarts.length) {
      const bodyLines = pageLines.map((line, index) => attachSelectedAnchors(
        line,
        index,
        selectedMarkerSet,
        geometricAnchors,
        attachedTextAnchors,
      ));
      results.push({ page, bodyLines, footnotes: [], leadingContinuation: [] });
      continue;
    }

    const startsByLine = new Map<number, NoteStartOccurrence[]>();
    for (const occurrence of pairedStarts) {
      const group = startsByLine.get(occurrence.lineIndex) ?? [];
      group.push(occurrence);
      group.sort((left, right) => left.markerOffset - right.markerOffset);
      startsByLine.set(occurrence.lineIndex, group);
    }

    const consumedLineIndexes = new Set<number>();
    const footnotes: PdfImportBlock[] = [];

    for (let startIndex = 0; startIndex < pairedStarts.length; startIndex += 1) {
      const occurrence = pairedStarts[startIndex]!;
      const sameLineGroup = startsByLine.get(occurrence.lineIndex) ?? [];
      const positionInLine = sameLineGroup.indexOf(occurrence);
      const nextSameLine = sameLineGroup[positionInLine + 1];
      const nextPaired = pairedStarts[startIndex + 1];
      const line = pageLines[occurrence.lineIndex]!;
      const segmentEnd = nextSameLine?.markerOffset ?? line.text.length;
      const noteLines: string[] = [];
      const firstSegment = normalizeWhitespace(line.text.slice(occurrence.contentOffset, segmentEnd));
      if (firstSegment) noteLines.push(firstSegment);
      consumedLineIndexes.add(occurrence.lineIndex);

      if (!nextSameLine) {
        const hardEnd = nextPaired?.lineIndex ?? pageLines.length;
        let previousAcceptedLine = line;
        for (let index = occurrence.lineIndex + 1; index < hardEnd; index += 1) {
          const candidate = pageLines[index]!;
          if (startsByLine.has(index)) break;
          const forcedHyphenContinuation = isHyphenatedTextBreak(noteLines.at(-1) ?? '', candidate.text)
            && isPlausibleHyphenContinuationLine(candidate, previousAcceptedLine, medianWordHeight);
          if (!forcedHyphenContinuation
            && !isLikelyNoteContinuation(candidate, previousAcceptedLine, medianWordHeight)) break;
          noteLines.push(candidate.text);
          consumedLineIndexes.add(index);
          previousAcceptedLine = candidate;
        }
      }

      const text = joinLines(noteLines);
      if (text) {
        footnotes.push({
          kind: 'footnote',
          text,
          page,
          noteMarker: occurrence.marker,
          confidence: 0.94,
        });
      }
    }

    const bodyLines = pageLines
      .map((line, index) => ({ line, index }))
      .filter(({ index }) => !consumedLineIndexes.has(index))
      .map(({ line, index }) => attachSelectedAnchors(
        line,
        index,
        selectedMarkerSet,
        geometricAnchors,
        attachedTextAnchors,
      ));

    const lastPaired = pairedStarts.at(-1)?.marker;
    if (lastPaired) lastConfirmedMarker = Number(lastPaired);

    results.push({ page, bodyLines, footnotes, leadingContinuation: [] });
  }

  return results;
}

function choosePairedNoteStarts(
  possibleStarts: readonly NoteStartOccurrence[],
  selectedMarkers: ReadonlySet<string>,
  anchorLinesByMarker: ReadonlyMap<string, readonly number[]>,
  medianWordHeight: number,
): NoteStartOccurrence[] {
  const paired: NoteStartOccurrence[] = [];

  for (const marker of selectedMarkers) {
    const anchorLines = anchorLinesByMarker.get(marker) ?? [];
    if (!anchorLines.length) continue;

    const candidates = possibleStarts.filter((item) => item.marker === marker);
    if (!candidates.length) continue;

    const pairCandidates = candidates.flatMap((start) =>
      anchorLines
        .filter((anchorLine) => anchorLine < start.lineIndex)
        .map((anchorLine) => {
          const startHeight = typicalWordHeight(start.line);
          const startSmallness = startHeight / Math.max(1, medianWordHeight);
          const startVertical = start.line.pageHeight > 0 ? start.line.yMin / start.line.pageHeight : 0;
          const separation = start.lineIndex - anchorLine;
          return { start, anchorLine, startSmallness, startVertical, separation };
        }),
    );
    if (!pairCandidates.length) continue;

    pairCandidates.sort((left, right) => {
      if (Math.abs(left.startSmallness - right.startSmallness) > 0.04) {
        return left.startSmallness - right.startSmallness;
      }
      if (Math.abs(left.startVertical - right.startVertical) > 0.04) {
        return right.startVertical - left.startVertical;
      }
      if (left.anchorLine !== right.anchorLine) return left.anchorLine - right.anchorLine;
      if (left.separation !== right.separation) return left.separation - right.separation;
      return left.start.lineIndex - right.start.lineIndex
        || left.start.markerOffset - right.start.markerOffset;
    });

    const chosen = pairCandidates[0]?.start;
    if (chosen) paired.push(chosen);
  }

  return paired.sort((left, right) => left.lineIndex - right.lineIndex || left.markerOffset - right.markerOffset);
}

function attachSelectedAnchors(
  line: LayoutLine,
  index: number,
  selectedMarkers: ReadonlySet<string>,
  geometricAnchors: ReadonlyMap<number, readonly string[]>,
  attachedTextAnchors: ReadonlyMap<number, readonly string[]>,
): LayoutLine {
  const anchors = uniqueStrings([
    ...(geometricAnchors.get(index) ?? []),
    ...(attachedTextAnchors.get(index) ?? []),
  ]).filter((marker) => selectedMarkers.has(marker));
  return anchors.length ? { ...line, noteAnchors: anchors } : line;
}

function isLikelyNoteContinuation(
  line: LayoutLine,
  previousLine: LayoutLine,
  medianWordHeight: number,
): boolean {
  if (line.column !== previousLine.column) return false;
  const previousHeight = typicalWordHeight(previousLine);
  const lineHeight = typicalWordHeight(line);
  const maximumHeight = Math.max(previousHeight * 1.12, medianWordHeight * 0.98);
  if (lineHeight > maximumHeight) return false;

  const verticalGap = line.yMin - previousLine.yMax;
  const generousGap = Math.max(previousHeight * 3.2, 24);
  return verticalGap >= -2.5 && verticalGap <= generousGap;
}

function isPlausibleHyphenContinuationLine(
  line: LayoutLine,
  previousLine: LayoutLine,
  medianWordHeight: number,
): boolean {
  if (line.column !== previousLine.column) return false;
  const previousHeight = typicalWordHeight(previousLine);
  const lineHeight = typicalWordHeight(line);
  if (lineHeight > Math.max(previousHeight * 1.25, medianWordHeight * 1.08)) return false;
  const verticalGap = line.yMin - previousLine.yMax;
  return verticalGap >= -3 && verticalGap <= Math.max(previousHeight * 3.8, 30);
}

function selectSequentialNoteMarkers(
  orderedMarkers: readonly string[],
  previousMarker: number | null,
  samePageNoteStarts: ReadonlySet<string>,
): Set<string> {
  const selected = new Set<string>();
  const ordered = orderedMarkers
    .map((marker) => ({ marker, value: Number(marker) }))
    .filter((item) => Number.isInteger(item.value) && item.value > 0);
  if (!ordered.length) return selected;

  let last = previousMarker;
  for (const item of ordered) {
    if (last === null) {
      selected.add(item.marker);
      last = item.value;
      continue;
    }

    if (item.value <= last) continue;
    const expected = last + 1;
    if (item.value === expected) {
      selected.add(item.marker);
      last = item.value;
      continue;
    }

    if (samePageNoteStarts.has(item.marker)) {
      selected.add(item.marker);
      last = item.value;
    }
  }

  return selected;
}

function attachCrossPageFootnoteContinuations(extractions: PageFootnoteExtraction[]): void {
  for (let index = 1; index < extractions.length; index += 1) {
    const current = extractions[index]!;
    if (!current.leadingContinuation.length) continue;
    const previous = extractions[index - 1]!;
    const target = previous.footnotes.at(-1);
    if (!target) continue;
    const continuation = joinLines(current.leadingContinuation.map((line) => line.text));
    if (!continuation) continue;
    target.text = joinLines([target.text, continuation]);
    target.confidence = Math.min(target.confidence, 0.9);
  }
}

function findPossibleNoteStarts(
  line: LayoutLine,
): Array<Pick<NoteStartOccurrence, 'marker' | 'markerOffset' | 'contentOffset'>> {
  const results: Array<Pick<NoteStartOccurrence, 'marker' | 'markerOffset' | 'contentOffset'>> = [];

  let rawCursor = 0;
  for (let index = 0; index < line.words.length; index += 1) {
    const word = line.words[index]!;
    const canonical = (word.canonicalText ?? word.text.normalize('NFKC')).trim();
    const raw = word.text;
    const marker = parseCanonicalNoteMarker(canonical.replace(/[.)]+$/u, ''));

    if (marker) {
      const next = line.words[index + 1];
      const nextCanonical = (next?.canonicalText ?? next?.text ?? '').trim();
      const plausibleContent = Boolean(nextCanonical) && /[\p{L}\p{M}\p{N}"“„'‘([]/u.test(nextCanonical);
      if (plausibleContent) {
        results.push({
          marker,
          markerOffset: rawCursor,
          contentOffset: rawCursor + raw.length + (index < line.words.length - 1 ? 1 : 0),
        });
      }
    }

    rawCursor += raw.length + (index < line.words.length - 1 ? 1 : 0);
  }

  const canonicalLine = normalizeWhitespace(line.words
    .map((word) => word.canonicalText ?? word.text.normalize('NFKC'))
    .join(' '));
  const pattern = /(?:^|\s)([1-9][0-9]{0,2})(?:[.)]?)[ \t]+(?=[\p{L}\p{M}\p{N}"“„'‘([])/gu;
  for (const match of canonicalLine.matchAll(pattern)) {
    const marker = match[1];
    if (!marker || match.index === undefined) continue;
    const markerOffsetCanonical = match.index + match[0].indexOf(marker);
    const existing = results.some((item) => item.marker === marker && Math.abs(item.markerOffset - markerOffsetCanonical) <= 2);
    if (existing) continue;
    results.push({
      marker,
      markerOffset: markerOffsetCanonical,
      contentOffset: markerOffsetCanonical + marker.length + (match[0].length - match[0].indexOf(marker) - marker.length),
    });
  }

  return results.sort((left, right) => left.markerOffset - right.markerOffset);
}

function findSuperscriptNoteMarkers(line: LayoutLine, medianWordHeight: number): string[] {
  if (!line.words.length || medianWordHeight <= 0) return [];
  const markers: string[] = [];

  for (let index = 0; index < line.words.length; index += 1) {
    const word = line.words[index]!;
    const marker = word.superscriptMarker
      ?? (word.script === 'superscript' ? parseCanonicalNoteMarker(word.canonicalText ?? word.text) : null);
    if (!marker) continue;

    if (word.superscriptMarker && !parseCanonicalNoteMarker(word.canonicalText ?? '')) {
      markers.push(marker);
      continue;
    }

    const previous = line.words[index - 1];
    if (!previous || !/[\p{L}\p{M}\p{P}]$/u.test(previous.rawText ?? previous.text)) continue;

    const horizontalGap = Math.max(0, word.xMin - previous.xMax);
    const localHeight = word.fontHeight ?? Math.max(1, word.yMax - word.yMin);
    if (horizontalGap > Math.max(7, localHeight * 0.85)) continue;

    markers.push(marker);
  }

  return uniqueStrings(markers);
}

function findAttachedInlineMarkers(
  line: LayoutLine,
  candidates: ReadonlySet<string>,
  medianWordHeight: number,
): string[] {
  const matches = new Set<string>();

  for (const marker of findSuperscriptNoteMarkers(line, medianWordHeight)) {
    if (candidates.has(marker)) matches.add(marker);
  }

  for (const word of line.words) {
    if (word.superscriptMarker && candidates.has(word.superscriptMarker)) {
      matches.add(word.superscriptMarker);
      continue;
    }

    const canonical = word.canonicalText ?? word.text.normalize('NFKC');
    const match = canonical.match(/[\p{L}\p{M}\p{P}]([1-9][0-9]{0,2})$/u);
    const marker = match?.[1];
    if (marker && candidates.has(marker)) matches.add(marker);
  }

  return [...matches];
}

function typicalWordHeight(line: LayoutLine): number {
  return medianNumber(line.words.map((word) => word.fontHeight ?? Math.max(1, word.yMax - word.yMin)))
    ?? Math.max(1, line.yMax - line.yMin);
}

function findRepeatedMarginLines(lines: LayoutLine[], pageCount: number): Set<string> {
  const occurrences = new Map<string, Set<number>>();
  for (const line of lines) {
    if (line.pageHeight <= 0) continue;
    const inMargin = line.yMin < line.pageHeight * 0.09 || line.yMax > line.pageHeight * 0.91;
    if (!inMargin) continue;
    const key = marginKey(line);
    if (!key) continue;
    const pages = occurrences.get(key) ?? new Set<number>();
    pages.add(line.page);
    occurrences.set(key, pages);
  }
  const threshold = Math.max(3, Math.ceil(pageCount * 0.4));
  return new Set([...occurrences.entries()].filter(([, pages]) => pages.size >= threshold).map(([key]) => key));
}

function marginKey(line: LayoutLine): string {
  const text = line.text.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
  return text.length >= 2 && text.length <= 160 ? text : '';
}

function isHeadingCandidate(line: LayoutLine, medianHeight: number): boolean {
  const height = Math.max(1, line.yMax - line.yMin);
  if (line.text.length > 180 || height < medianHeight * 1.22) return false;
  if (/^[\d\s.,:;()\-–—]+$/.test(line.text)) return false;
  return true;
}

function joinLines(lines: string[]): string {
  let result = '';
  for (const raw of lines) {
    const line = normalizeWhitespace(raw);
    if (!line) continue;
    if (!result) {
      result = line;
      continue;
    }
    if (isHyphenatedTextBreak(result, line)) {
      result = `${removeTerminalDiscretionaryHyphen(result)}${line}`;
    } else {
      result += ` ${line}`;
    }
  }
  return normalizeWhitespace(result);
}

function isHyphenatedTextBreak(previousText: string, nextText: string): boolean {
  const previous = normalizeWhitespace(previousText);
  const next = normalizeWhitespace(nextText);
  if (!/[\p{L}\p{M}][-\u00ad\u2010]$/u.test(previous)) return false;
  return /^[\p{Ll}\p{M}]/u.test(next);
}

function removeTerminalDiscretionaryHyphen(value: string): string {
  return value.replace(/[-\u00ad\u2010]$/u, '');
}

function repairCrossPageHyphenation(blocks: PdfImportBlock[]): void {
  const paragraphIndexesByPage = new Map<number, number[]>();
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]!;
    if (block.kind !== 'paragraph') continue;
    const indexes = paragraphIndexesByPage.get(block.page) ?? [];
    indexes.push(index);
    paragraphIndexesByPage.set(block.page, indexes);
  }

  const pages = [...paragraphIndexesByPage.keys()].sort((left, right) => left - right);
  for (const page of pages) {
    const currentIndexes = paragraphIndexesByPage.get(page) ?? [];
    const nextIndexes = paragraphIndexesByPage.get(page + 1) ?? [];
    const previousIndex = currentIndexes.at(-1);
    const nextIndex = nextIndexes[0];
    if (previousIndex === undefined || nextIndex === undefined) continue;

    const previous = blocks[previousIndex]!;
    const next = blocks[nextIndex]!;
    if (!isHyphenatedTextBreak(previous.text, next.text)) continue;

    const match = normalizeWhitespace(next.text).match(/^([\p{Ll}\p{M}][\p{L}\p{M}'’-]*)(?:\s+|$)([\s\S]*)$/u);
    if (!match?.[1]) continue;
    previous.text = `${removeTerminalDiscretionaryHyphen(previous.text)}${match[1]}`;
    next.text = normalizeWhitespace(match[2] ?? '');
  }
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function medianNumber(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
}

function byPosition(a: LayoutLine, b: LayoutLine): number {
  return a.yMin - b.yMin || a.xMin - b.xMin;
}

function roundHeight(line: LayoutLine): number {
  return Math.round(Math.max(1, line.yMax - line.yMin) * 2) / 2;
}

function attrNumber(attrs: string, name: string): number {
  const match = attrs.match(new RegExp(`${name}=["']([^"']+)["']`, 'i'));
  const value = Number(match?.[1] ?? 0);
  return Number.isFinite(value) ? value : 0;
}

function decodeXmlText(value: string): string {
  const withoutMarkupDelimiters = value.replace(/[<>]/g, '');
  return withoutMarkupDelimiters
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, digits: string) => decodeSafeCodePoint(Number(digits)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => decodeSafeCodePoint(Number.parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}

function decodeSafeCodePoint(codePoint: number): string {
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return '';
  if (codePoint === 0x3c) return '&lt;';
  if (codePoint === 0x3e) return '&gt;';
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return '';
  return String.fromCodePoint(codePoint);
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function sanitizeFileName(value: string): string {
  const normalized = value.trim().replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/]/g, '_');
  return normalized.slice(0, 240) || 'document.pdf';
}

function stripPdfExtension(value: string): string {
  return value.replace(/\.pdf$/i, '').trim();
}

function cleanupExpiredJobs(): void {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs) {
    if (job.createdAt < cutoff) jobs.delete(id);
  }
}

function publicSnapshot(job: PdfImportJob): PdfImportJobSnapshot {
  return {
    id: job.id,
    status: job.status,
    pagesProcessed: job.pagesProcessed,
    pagesTotal: job.pagesTotal,
    ...(job.error ? { error: job.error } : {}),
  };
}
