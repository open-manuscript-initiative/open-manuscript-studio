import { reconcileWordReviewTargets } from './docxReviewImport';
import { materializeSectionHeadingBlocks } from '../model/atomicTextBlocks';
import { MAX_VISUAL_IMPORT_BYTES } from '../model/visualBlocks';
import {
  attachWordGeneratedLists,
  preflightWordGeneratedLists,
} from './docxGeneratedListImport';
import { attachWordIndexData } from './docxIndexImport';
import { attachWordIndexLocations } from './docxIndexLocationImport';
import { parseDocxManuscriptWithInlineSemantics } from './docxInlineSemanticsImport';
import {
  parseDocxManuscript,
  readDocxHyphenation,
  type DocxManuscriptImportPlan,
} from './docxManuscriptImport';
import { parseDocxMonograph } from './docxMonographImport';
import {
  attachWordTableOfContents,
  preflightWordTableOfContents,
} from './docxTocImport';

export const LARGE_DOCX_THRESHOLD_BYTES = 1024 * 1024;
export const MONOGRAPH_DOCX_THRESHOLD_BYTES = 4 * 1024 * 1024;
export const MONOGRAPH_DOCUMENT_XML_THRESHOLD_BYTES = 8 * 1024 * 1024;
export const MAX_DOCX_PACKAGE_BYTES = 200 * 1024 * 1024;

export type DocxImportStage = 'preparing' | 'parsing' | 'finalizing';

export type DocxImportRoute = 'regular' | 'large' | 'monograph';

export interface DocxImportProgress {
  route: DocxImportRoute;
  documentXmlBytes: number;
  stage: DocxImportStage;
  largeDocumentMode: boolean;
  monographMode: boolean;
  processedParagraphs?: number;
  totalParagraphs?: number;
}

export interface DocxImportOptions {
  onProgress?: (progress: DocxImportProgress) => void;
}

export async function parseDocxForStudio(
  file: File,
  options: DocxImportOptions = {},
): Promise<DocxManuscriptImportPlan> {
  if (!/\.docx$/i.test(file.name)) throw new Error('A DOCX file is required.');
  if (file.size > MAX_DOCX_PACKAGE_BYTES) {
    throw new Error(`DOCX import is limited to ${Math.round(MAX_DOCX_PACKAGE_BYTES / 1024 / 1024)} MB per file.`);
  }

  // Every DOCX analysis stage reads the same immutable package. Cache the
  // browser-provided ArrayBuffer once so preflights, parsers and semantic
  // attachers do not each allocate another complete copy of a large file.
  const packageBuffer = await file.arrayBuffer();
  const bufferedFile = createBufferedDocxFacade(file, packageBuffer);
  // A highly compressible monograph can fit in a sub-MiB package. Read the
  // central directory for every package without inflating the document.
  const documentXmlBytes = inspectDocumentXmlUncompressedBytes(packageBuffer);
  const route: DocxImportRoute = isMonographComplexity({ fileSize: file.size, documentXmlBytes })
    ? 'monograph'
    : isLargeDocx(file) ? 'large' : 'regular';
  const selection = {
    route,
    documentXmlBytes,
    largeDocumentMode: route !== 'regular',
    monographMode: route === 'monograph',
  };

  options.onProgress?.({ stage: 'preparing', ...selection });

  // Word stores the visible results of TOC, caption-list and INDEX fields as
  // pagination-dependent cached paragraphs. Detect all of them before the body
  // parser starts so only their semantic OMI definitions survive the import.
  const [tocPreflight, generatedListPreflight] = await Promise.all([
    preflightWordTableOfContents(bufferedFile),
    preflightWordGeneratedLists(bufferedFile),
  ]);

  await yieldToBrowser();
  options.onProgress?.({ stage: 'parsing', ...selection });

  const parsedPlan = route === 'monograph'
    ? await parseDocxMonograph(bufferedFile, {
        onProgress: ({ processedParagraphs, totalParagraphs }) => options.onProgress?.({
          stage: 'parsing', ...selection, processedParagraphs, totalParagraphs,
        }),
      })
    : route === 'large'
      ? await parseDocxManuscript(createLargeDocxFacade(bufferedFile))
      : await parseDocxManuscriptWithInlineSemantics(bufferedFile);
  const plan: DocxManuscriptImportPlan = {
    ...parsedPlan,
    ...(selection.monographMode ? { wordHyphenation: await readDocxHyphenation(bufferedFile) } : {}),
    sections: materializeSectionHeadingBlocks(parsedPlan.sections),
  };

  const reviewBlockLocations = plan.sections.flatMap(section => section.blocks.map(block => ({ id: block.id, sectionId: section.id })));
  options.onProgress?.({ stage: 'finalizing', ...selection });

  // Generated rows were excluded at their Word field boundaries. Never
  // discard a real block by comparing its text with a cached result.
  const indexedPlan = await attachWordIndexData(bufferedFile, plan);
  const locatedIndexPlan = await attachWordIndexLocations(bufferedFile, indexedPlan);
  const tocPlan = await attachWordTableOfContents(bufferedFile, locatedIndexPlan, tocPreflight);
  const cleanPlan = attachWordGeneratedLists(tocPlan, generatedListPreflight);
  reconcileWordReviewTargets(cleanPlan, reviewBlockLocations);
  await yieldToBrowser();
  return cleanPlan;
}

export function isLargeDocx(file: Pick<File, 'size'>): boolean {
  return file.size >= LARGE_DOCX_THRESHOLD_BYTES;
}

export function isMonographComplexity(input: { fileSize: number; documentXmlBytes: number }): boolean {
  return input.fileSize >= MONOGRAPH_DOCX_THRESHOLD_BYTES || input.documentXmlBytes >= MONOGRAPH_DOCUMENT_XML_THRESHOLD_BYTES;
}

function inspectDocumentXmlUncompressedBytes(buffer: ArrayBuffer): number {
  try {
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const minimum = Math.max(0, bytes.length - 0xffff - 22);
    let eocd = -1;
    for (let offset = bytes.length - 22; offset >= minimum; offset -= 1) {
      if (view.getUint32(offset, true) === 0x06054b50) { eocd = offset; break; }
    }
    if (eocd < 0) return 0;
    const entryCount = view.getUint16(eocd + 10, true);
    let offset = view.getUint32(eocd + 16, true);
    const decoder = new TextDecoder();
    for (let index = 0; index < entryCount; index += 1) {
      if (view.getUint32(offset, true) !== 0x02014b50) return 0;
      const uncompressedSize = view.getUint32(offset + 24, true);
      const fileNameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + fileNameLength));
      if (name === 'word/document.xml') return uncompressedSize;
      offset += 46 + fileNameLength + extraLength + commentLength;
    }
  } catch {}
  return 0;
}

function createBufferedDocxFacade(file: File, buffer: ArrayBuffer): File {
  return new Proxy(file, {
    get(target, property) {
      if (property === 'arrayBuffer') return async () => buffer;
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function createLargeDocxFacade(file: File): File {
  if (file.size <= MAX_VISUAL_IMPORT_BYTES) return file;
  return new Proxy(file, {
    get(target, property) {
      if (property === 'size') return MAX_VISUAL_IMPORT_BYTES;
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function' && typeof window !== 'undefined') {
      requestAnimationFrame(() => window.setTimeout(resolve, 0));
      return;
    }
    setTimeout(resolve, 0);
  });
}
