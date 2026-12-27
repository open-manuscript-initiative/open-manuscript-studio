import { importWordSequences, recordCaptionPosition } from './wordCaptionFields';
import { wordBreakNode, wordHeadingLabel } from './docxBreaks';
import { generatedWordRows } from './docxGeneratedRows';
import {
  readWordComments, WordCommentImporter, parseWordReviewXml, wordReviewParagraph,
  importWordParagraphRevision, serializeWordReviewElement, acceptedWordParagraphXml,
} from './docxReviewImport';
import { createSectionHeadingBlock } from '../model/atomicTextBlocks';
import { readDocxNotes, type ImportedNoteBody, type WordNoteIndexField } from './docxNoteImport';
import { prepareWordDrawings, type WordDrawingImage } from './docxDrawingImport';
import {
  createEmptyDocxImportStats,
  detectKeywordLine,
  headingLevelFromStyle,
  isAbstractStyle,
  isDuplicateDocumentTitleHeading,
  isAuthorStyle,
  isTitleStyle,
  mergeDetectedAuthors,
  parseDetectedAuthors,
  type DocxDetectedAuthor,
  type DocxImportWarning,
} from '../model/docxImport';
import { createImageBlock, createTextBoxBlock } from '../model/visualBlocks';
import { normalizeExternalHref, normalizeInlineLanguageTag } from '../model/richText';
import { withParentSectionId } from '../model/sectionStructure';
import type { OmiAnnotation, OmiBlock, OmiImportProvenance, OmiSection, OmiProofingChange } from '../types/omi';
import { hasWordIndexEntry, hasWordReference } from './docxIndexImport';
import { inlineWordBookmarkBoundaries, createMonographTableReader, createWordReferenceImport, parseParagraphInline, type DocxManuscriptImportPlan } from './docxManuscriptImport';

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

interface WordStyle {
  id: string;
  name?: string;
  outlineLevel?: number;
}

interface Relationship {
  target: string;
  type?: string;
  targetMode?: string;
}

interface TiptapMark {
  type: string;
  attrs?: Record<string, unknown>;
}

interface TiptapNode {
  type: string;
  attrs?: Record<string, unknown>;
  marks?: TiptapMark[];
  text?: string;
}

const pageBreakTag = /<w:br\b[^>]*\bw:type\s*=\s*["']page["']/i;

export interface MonographImportProgress {
  processedParagraphs: number;
  totalParagraphs: number;
}

export interface MonographImportOptions {
  onProgress?: (progress: MonographImportProgress) => void;
}

/** Match only outer table boundaries. Nested tables stay inside their
 * parent cell. Paragraph indices must still count every original cell. */
function monographTables(xml: string, paragraphs: readonly RegExpMatchArray[]) {
  const tables = new Map<number, { start: number; end: number; next: number }>();
  let depth = 0, start = 0, index = 0;
  for (const tag of xml.matchAll(/<\/?w:tbl\b[^>]*>/gi)) {
    if (tag[0].endsWith('/>')) continue;
    if (!tag[0].startsWith('</')) {
      if (depth++ === 0) start = tag.index;
      continue;
    }
    if (!depth) continue;
    depth--;
    if (depth) continue;
    const end = tag.index + tag[0].length;
    while (index < paragraphs.length && paragraphs[index]!.index! < start) index++;
    const first = index;
    while (index < paragraphs.length && paragraphs[index]!.index! < end) index++;
    if (index > first) tables.set(first, { start, end, next: index });
  }
  return tables;
}

export async function parseDocxMonograph(
  file: File,
  options: MonographImportOptions = {},
): Promise<DocxManuscriptImportPlan> {
  const archive = new DocxZipArchive(await file.arrayBuffer());
  if (!archive.has('word/document.xml')) {
    throw new Error('The DOCX file does not contain word/document.xml.');
  }

  const importedAt = new Date().toISOString();
  const provenance: OmiImportProvenance = {
    sourceFormat: 'docx',
    fileName: file.name,
    importedAt,
  };
  const warnings: DocxImportWarning[] = [];
  const stats = createEmptyDocxImportStats();
  const styles = archive.has('word/styles.xml')
    ? parseStyles(await archive.text('word/styles.xml'))
    : new Map<string, WordStyle>();
  const relationships = archive.has('word/_rels/document.xml.rels')
    ? parseRelationships(await archive.text('word/_rels/document.xml.rels'))
    : new Map<string, Relationship>();
  const { footnotes, endnotes } = await readDocxNotes(archive, warnings);
  const core = archive.has('docProps/core.xml')
    ? parseCoreProperties(await archive.text('docProps/core.xml'))
    : {};
  const drawings = await prepareWordDrawings(await archive.text('word/document.xml'), archive, relationships);
  const documentXml = drawings.xml;
  warnings.push(...drawings.warnings);

  let comments: ReturnType<typeof readWordComments> = new Map();
  if (archive.has('word/comments.xml')) {
    try {
      comments = readWordComments(parseWordReviewXml(await archive.text('word/comments.xml')),
        archive.has('word/commentsExtended.xml') ? parseWordReviewXml(await archive.text('word/commentsExtended.xml')) : undefined);
    } catch { warnings.push(makeWarning('comments-not-imported', 'Some Word comments could not be read.')); }
  }
  const commentImporter = new WordCommentImporter(comments);
  const reviewAnnotations: OmiAnnotation[] = [];
  const reviewChanges: OmiProofingChange[] = [];
  let retainedRevisionCount = 0;

  if (/<w:sdt\b/i.test(documentXml)) {
    warnings.push(makeWarning('content-controls-flattened', 'Word content-control metadata is flattened while its manuscript content is preserved.'));
  }
  if (/<w:txbxContent\b/i.test(documentXml)) {
    warnings.push(makeWarning('text-boxes-flattened', 'Text-box content is flattened into the main text flow.'));
  }
  if (/<m:oMath\b/i.test(documentXml)) {
    warnings.push(makeWarning('large-docx-equations-flattened', 'Word equations are flattened in large-document mode.'));
  }
  if (/\bCITATION\b/i.test(documentXml)) {
    warnings.push(makeWarning('large-docx-citations-flattened', 'Word citation fields are imported as visible text in large-document mode.'));
  }

  const sections: OmiSection[] = [];
  const wordIndexOnlyParagraphs = new Map<number, string>();
  const annotations: OmiAnnotation[] = [];
  const noteIndexFields: WordNoteIndexField[] = [];
  const { namedAnchors, wordReferences, captureBookmarks, resolveReferences } = createWordReferenceImport(warnings);
  const headingStack: Array<{ id: string; level: number }> = [];
  const authorGroups: DocxDetectedAuthor[][] = [];
  if (core.creator) authorGroups.push(parseDetectedAuthors(core.creator, 'core-properties'));

  let title = core.title?.trim() ?? '';
  let titleSource: DocxManuscriptImportPlan['titleSource'] = title ? 'core-properties' : 'filename';
  let abstract = '';
  let keywords: string[] = [];
  let frontMatter = true;

  // Nested w:p elements inside text boxes break the intentionally lightweight
  // paragraph matcher. Replace each text-box subtree with its visible text
  // first, so large-document mode preserves the content in reading order.
  const flattenedDocumentXml = inlineWordBookmarkBoundaries(flattenWordTextBoxes(documentXml));
  const paragraphMatches = Array.from(flattenedDocumentXml.matchAll(/<w:p\b[^>]*?(?:\/>|>[\s\S]*?<\/w:p>)/gi));
  const wordCaptionPositions = new Map<string, string>();
  let wordTocAfterBlockId: string | undefined;
  const generated = generatedWordRows(flattenedDocumentXml, paragraphMatches);
  const totalParagraphs = paragraphMatches.length;

  const tables = monographTables(flattenedDocumentXml, paragraphMatches);
  const reader = tables.size ? await createMonographTableReader(archive, documentXml, relationships, provenance,
    { footnotes, endnotes, annotations, noteIndexFields, warnings, stats }) : undefined;

  for (let index = 0; index < paragraphMatches.length; index += 1) {
    const table = tables.get(index);
    if (table && reader) {
      const xml = flattenedDocumentXml.slice(table.start, table.end);
      // The visual cell model cannot carry these block-level objects. Keep
      // their existing editable import path and warn only for affected tables.
      const needsFlow = commentImporter.hasActiveRanges ||
        /<w:(?:drawing|pict|object|sdt|bookmarkStart|bookmarkEnd|commentRangeStart|commentRangeEnd|commentReference|ins|del|moveFrom|moveTo|rPrChange)\b/i.test(xml)
        || hasWordReference(xml) || paragraphMatches.slice(index, table.next).some(p => generated.has(p));
      if (!needsFlow) {
        const block = reader.read(xml, index);
        if (block) {
          ensureSection(sections).blocks.push(block);
          frontMatter = false;
          index = table.next - 1;
          await maybeYield(index, totalParagraphs, options);
          continue;
        }
      }
      warnings.push(makeWarning('large-docx-tables-flattened',
        'A table with unsupported cell content was imported as paragraphs to preserve its contents.'));
    }
    const sourceParagraphXml = paragraphMatches[index]?.[0] ?? '';
    if (!sourceParagraphXml) continue;
    const hasRevision = /<w:(?:ins|del|rPrChange)\b/i.test(sourceParagraphXml);
    const paragraphXml = acceptedWordParagraphXml(sourceParagraphXml);
    // Resolve comments and revisions against the original Word markup.
    // Bookmarks and field runs use the accepted paragraph below.
    const reviewParagraph = hasRevision || commentImporter.hasActiveRanges || /<w:comment(?:RangeStart|RangeEnd|Reference)\b/i.test(sourceParagraphXml)
      ? wordReviewParagraph(sourceParagraphXml, documentXml) : undefined;

    if (generated.has(paragraphMatches[index]!)) {
      recordCaptionPosition(wordCaptionPositions, generated.captionStarts.get(paragraphMatches[index]!), sections);
      if (reviewParagraph) reviewAnnotations.push(...commentImporter.importParagraph(reviewParagraph, crypto.randomUUID(), importedAt));
      await maybeYield(index, totalParagraphs, options);
      continue;
    }
    // Exclude generated TOC/index caches before inspecting fields. Word can
    // split a single instruction over several runs. Keep ordinary text, notes
    // and XE-only paragraphs on the lightweight monograph path.
    const hasReference = hasWordReference(paragraphXml);
    const bookmarkParagraph = hasReference || /<w:bookmark(?:Start|End)\b/i.test(paragraphXml)
      ? (paragraphXml === sourceParagraphXml ? reviewParagraph : undefined) ?? wordReviewParagraph(paragraphXml, documentXml)
      : undefined;
    const readInline = (blockId: string) => hasReference && bookmarkParagraph
      ? parseParagraphInline(bookmarkParagraph, relationships, {
          blockId, footnotes, endnotes, annotations, noteIndexFields, warnings, stats, wordReferences,
          bibliographyByTag: new Map(), citations: [], citationClusters: [],
        })
      : parseInline(paragraphXml, blockId, footnotes, endnotes, annotations, relationships, stats, noteIndexFields);
    const styleId = firstAttribute(paragraphXml, 'w:pStyle', 'w:val');
    const style = styleId ? styles.get(styleId) : undefined;
    const plainText = extractVisibleText(paragraphXml).trim();
    const directOutline = numberAttribute(paragraphXml, 'w:outlineLvl', 'w:val');
    const headingLevel = headingLevelFromStyle(
      styleId,
      style?.name,
      directOutline ?? style?.outlineLevel,
    );
    const hasNoteReference = hasWordNoteReference(paragraphXml);
    const hasPageBreak = pageBreakTag.test(paragraphXml);

    if (headingLevel !== undefined && plainText && !hasNoteReference) {
      if (
        sections.length === 0 &&
        headingStack.length === 0 &&
        titleSource !== 'filename' &&
        isDuplicateDocumentTitleHeading(plainText, title)
        && !hasPageBreak
        && !reviewParagraph && !bookmarkParagraph
      ) {
        frontMatter = false;
        await maybeYield(index, totalParagraphs, options);
        continue;
      }
      frontMatter = false;
      while (headingStack.length && (headingStack.at(-1)?.level ?? 0) >= headingLevel) {
        headingStack.pop();
      }
      const id = crypto.randomUUID();
      const section = withParentSectionId(
        { id, title: plainText, blocks: [] },
        headingStack.at(-1)?.id,
      );
      if (bookmarkParagraph) captureBookmarks(bookmarkParagraph, id, 'section', section.title);
      if (hasPageBreak || reviewParagraph || hasReference) {
        // Match materializeSectionHeadingBlocks even when Word skips outline levels.
        // Keep the original Word level on the stack for comparing later siblings.
        const level = Math.min(6, headingStack.length + 1);
        const heading = createSectionHeadingBlock(plainText, level);
        const content = readInline(heading.id);
        if (hasPageBreak || (hasReference && content.some(node => node.type === 'hardBreak'))) {
          section.title = wordHeadingLabel(content) || plainText;
        }
        heading.content = JSON.stringify({ type: 'doc', content: [{ type: 'heading', attrs: { level }, content }] });
        if (hasReference) importWordSequences(heading, paragraphXml, warnings);
        section.blocks.push(heading);
        if (reviewParagraph) reviewAnnotations.push(...commentImporter.importParagraph(reviewParagraph, heading.id, importedAt));
      }
      sections.push(section);
      headingStack.push({ id, level: headingLevel });
      stats.sections += 1;
      await maybeYield(index, totalParagraphs, options);
      continue;
    }

    if (frontMatter && plainText && !hasPageBreak && !hasNoteReference && !reviewParagraph && !bookmarkParagraph) {
      if (isTitleStyle(styleId, style?.name)) {
        if (!title) {
          title = plainText;
          titleSource = 'title-style';
        }
        await maybeYield(index, totalParagraphs, options);
        continue;
      }
      if (isAuthorStyle(styleId, style?.name)) {
        authorGroups.push(parseDetectedAuthors(plainText, 'author-style'));
        await maybeYield(index, totalParagraphs, options);
        continue;
      }
      if (isAbstractStyle(styleId, style?.name)) {
        abstract = [abstract, plainText].filter(Boolean).join('\n');
        await maybeYield(index, totalParagraphs, options);
        continue;
      }
      const detectedKeywords = detectKeywordLine(plainText);
      if (detectedKeywords) {
        keywords = Array.from(new Set([...keywords, ...detectedKeywords]));
        await maybeYield(index, totalParagraphs, options);
        continue;
      }
    }

    const visuals = await extractImages(paragraphXml, archive, relationships, provenance, stats, drawings.images);
    const blockId = crypto.randomUUID();
    const inline = readInline(blockId);
    if (generated.tocStart && paragraphMatches[index + 1] === generated.tocStart && inline.at(-1)?.attrs?.omiBreakType === 'page') {
      wordTocAfterBlockId = blockId;
    }
    const meaningful = hasMeaningfulInlineContent(inline);
    const indexOnly = !meaningful && hasWordIndexEntry(paragraphXml);
    if (indexOnly) wordIndexOnlyParagraphs.set(index, blockId);
    const hasInlineContent = meaningful || indexOnly || Boolean(bookmarkParagraph);
    if (!hasInlineContent && !hasRevision && !reviewParagraph && visuals.length === 0) {
      await maybeYield(index, totalParagraphs, options);
      continue;
    }

    const section = ensureSection(sections);
    if (hasInlineContent || hasRevision || reviewParagraph) {
      section.blocks.push({
        id: blockId,
        type: 'paragraph',
        content: JSON.stringify({
          type: 'doc',
          content: [{ type: 'paragraph', content: inline }],
        }),
      });
      importWordSequences(section.blocks.at(-1)!, paragraphXml, warnings);
      if (bookmarkParagraph) captureBookmarks(bookmarkParagraph, blockId, 'block', section.blocks.at(-1)!.content);
      if (reviewParagraph) {
        reviewAnnotations.push(...commentImporter.importParagraph(reviewParagraph, blockId, importedAt));
        const current = section.blocks.at(-1)!.content;
        const revision = importWordParagraphRevision(reviewParagraph, blockId, current, importedAt, original => {
          const originalInline = parseInline(acceptedWordParagraphXml(serializeWordReviewElement(original)),
            blockId, footnotes, endnotes, [], relationships, createEmptyDocxImportStats());
          return JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: originalInline }] });
        });
        if (revision) { reviewChanges.push(revision.change); retainedRevisionCount += revision.count; }
      }
      stats.paragraphs += 1;
    }
    section.blocks.push(...visuals);
    frontMatter = false;
    await maybeYield(index, totalParagraphs, options);
  }

  for (const section of sections) {
    if (section.blocks.length === 0) section.blocks.push(createEmptyParagraphBlock());
  }
  if (sections.length === 0) {
    sections.push({ id: crypto.randomUUID(), title: '', blocks: [createEmptyParagraphBlock()] });
  }
  if (!title) {
    title = file.name.replace(/\.docx$/i, '').trim() || 'Imported manuscript';
    titleSource = 'filename';
    warnings.push(makeWarning('title-from-filename', 'The manuscript title was derived from the file name.'));
  }

  const authors = mergeDetectedAuthors(...authorGroups);
  if (authors.length > 0) {
    warnings.push(makeWarning('authors-from-docx-metadata', 'Author names were recovered from Word metadata or styles.'));
  }

  const crossReferences = resolveReferences(sections);
  stats.sections = sections.length;
  stats.notes = annotations.length;
  annotations.push(...reviewAnnotations);
  if (comments.size > commentImporter.seen.size || (/<w:commentReference\b/i.test(documentXml) && !reviewAnnotations.length)) {
    warnings.push(makeWarning('comments-not-imported', 'Some Word comments could not be anchored to editable manuscript blocks.'));
  }
  if (commentImporter.approximatedRanges) warnings.push(makeWarning('word-comment-range-approximated',
    'A Word comment spans paragraphs or has no selection; it is attached to its first text fragment or paragraph anchor.'));
  const revisionCount = Array.from(documentXml.matchAll(/<w:(?:ins|del|rPrChange|moveFrom|moveTo)\b/gi)).length;
  if (revisionCount > retainedRevisionCount) warnings.push(makeWarning('tracked-deletions',
    'Some tracked changes cannot be restored as editable block snapshots; accepted text is retained.'));
  stats.warnings = warnings.length;
  options.onProgress?.({ processedParagraphs: totalParagraphs, totalParagraphs });

  return {
    fileName: file.name,
    ...(reader?.locations.size ? { wordTableParagraphs: reader.locations } : {}),
    ...(wordIndexOnlyParagraphs.size ? { wordIndexOnlyParagraphs } : {}),
    ...(namedAnchors.length ? { namedAnchors } : {}),
    ...(crossReferences.length ? { crossReferences } : {}),
    ...(wordCaptionPositions.size ? { wordCaptionPositions } : {}),
    ...(wordTocAfterBlockId ? { wordTocAfterBlockId } : {}),
    ...(reviewChanges.length ? { proofing: { trackChanges: false, changes: reviewChanges } } : {}),
    title,
    titleSource,
    locale: normalizeInlineLanguageTag(core.language),
    abstract: abstract || undefined,
    keywords,
    authors,
    sections,
    annotations,
    ...(noteIndexFields.length ? { noteIndexFields } : {}),
    bibliographicRecords: [],
    citations: [],
    citationClusters: [],
    stats,
    warnings,
  };
}

function parseInline(
  paragraphXml: string,
  blockId: string,
  footnotes: ReadonlyMap<string, ImportedNoteBody>,
  endnotes: ReadonlyMap<string, ImportedNoteBody>,
  annotations: OmiAnnotation[],
  relationships: ReadonlyMap<string, Relationship>,
  stats: ReturnType<typeof createEmptyDocxImportStats>,
  noteIndexFields?: WordNoteIndexField[],
): TiptapNode[] {
  const output: TiptapNode[] = [];
  const tokenPattern = /<w:hyperlink\b[\s\S]*?<\/w:hyperlink>|<w:r\b[\s\S]*?<\/w:r>/gi;

  for (const match of paragraphXml.matchAll(tokenPattern)) {
    const token = match[0];
    const hyperlink = token.startsWith('<w:hyperlink');
    const relationshipId = hyperlink ? attributeFromStartTag(token, 'r:id') : undefined;
    const href = relationshipId ? normalizeExternalHref(relationships.get(relationshipId)?.target) : undefined;
    const linkMark = href ? { type: 'omiLink', attrs: { href } } : undefined;
    if (href) stats.links += 1;

    const runs = hyperlink ? Array.from(token.matchAll(/<w:r\b[\s\S]*?<\/w:r>/gi), (item) => item[0]) : [token];
    for (const run of runs) {
      if (/<w:instrText\b/i.test(run)) continue;
      const marks = runMarks(run);
      if (linkMark) marks.push(linkMark);
      // A single Word run can interleave text, note references, tabs and breaks.
      // Preserve source order so comment text offsets address the visible text.
      for (const part of run.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:(footnoteReference|endnoteReference|tab|br|cr)\b[^>]*\/?\s*>/gi)) {
        if (part[1] !== undefined) {
          const text = decodeXml(part[1]);
          if (text) output.push({ type: 'text', text, marks: marks.length ? marks : undefined });
          continue;
        }
        const kind = part[2];
        if (kind === 'tab') { output.push({ type: 'text', text: '\t', marks: marks.length ? marks : undefined }); continue; }
        if (kind === 'br' || kind === 'cr') {
          output.push(wordBreakNode(pageBreakTag.test(part[0]) ? 'page' : undefined));
          continue;
        }
        const sourceId = firstAttribute(part[0], `w:${kind}`, 'w:id');
        if (!sourceId || Number(sourceId) < 1) continue;
        const noteKind = kind === 'endnoteReference' ? 'endnote' : 'footnote';
        const noteBody = (noteKind === 'endnote' ? endnotes : footnotes).get(sourceId);
        const annotationId = `note-${crypto.randomUUID()}`;
        const anchorId = `anchor-${crypto.randomUUID()}`;
        for (const field of noteBody?.indexMarkers ?? []) {
          noteIndexFields?.push({ ...field, noteId: annotationId, blockId });
        }
        annotations.push({
          id: annotationId,
          type: 'note',
          noteKind,
          anchorId,
          targetBlockId: blockId,
          body: noteBody?.body ?? '',
          ...(noteBody ? { bodyContent: noteBody.bodyContent } : {}),
          ...(noteBody?.wordNoteBookmarks ? { wordNoteBookmarks: noteBody.wordNoteBookmarks } : {}),
          renderingHint: noteKind,
          createdAt: new Date().toISOString(),
          modifiedAt: new Date().toISOString(),
        });
        output.push({ type: 'omiNote', attrs: {
          noteId: annotationId, anchorId, label: String(annotations.length), noteType: noteKind,
        } });
      }
    }
  }

  return coalesceTextNodes(output);
}

function hasWordNoteReference(paragraphXml: string): boolean {
  return /<w:(?:footnoteReference|endnoteReference)\b[^>]*\bw:id="([1-9]\d*)"/i.test(paragraphXml);
}

function runMarks(run: string): TiptapMark[] {
  const properties = /<w:rPr\b[\s\S]*?<\/w:rPr>/i.exec(run)?.[0] ?? '';
  const marks: TiptapMark[] = [];
  if (enabledProperty(properties, 'b')) marks.push({ type: 'bold' });
  if (enabledProperty(properties, 'i')) marks.push({ type: 'italic' });
  if (enabledProperty(properties, 'strike')) marks.push({ type: 'strike' });
  if (enabledProperty(properties, 'u')) marks.push({ type: 'omiUnderline' });
  if (enabledProperty(properties, 'smallCaps')) marks.push({ type: 'omiSmallCaps' });
  const vertical = firstAttribute(properties, 'w:vertAlign', 'w:val');
  if (vertical === 'superscript') marks.push({ type: 'omiSuperscript' });
  if (vertical === 'subscript') marks.push({ type: 'omiSubscript' });
  const language = normalizeInlineLanguageTag(firstAttribute(properties, 'w:lang', 'w:val'));
  if (language) marks.push({ type: 'omiLanguage', attrs: { lang: language } });
  return marks;
}

function enabledProperty(xml: string, localName: string): boolean {
  const match = new RegExp(`<w:${localName}\\b([^>]*)\\/?\\s*>`, 'i').exec(xml);
  if (!match) return false;
  const value = /\bw:val="([^"]+)"/i.exec(match[1] ?? '')?.[1];
  return value === undefined || !/^(?:0|false|off|none)$/i.test(value);
}

async function extractImages(
  paragraphXml: string,
  archive: DocxZipArchive,
  relationships: ReadonlyMap<string, Relationship>,
  provenance: OmiImportProvenance,
  stats: ReturnType<typeof createEmptyDocxImportStats>,
  composedImages: ReadonlyMap<string, WordDrawingImage>,
): Promise<OmiBlock[]> {
  const blocks: OmiBlock[] = [];
  const seen = new Set<string>();
  for (const match of paragraphXml.matchAll(/<a:blip\b[^>]*\br:embed="([^"]+)"[^>]*>/gi)) {
    const relationshipId = match[1];
    const composed = relationshipId ? composedImages.get(relationshipId) : undefined;
    if (composed) {
      const { sourcePart, textBox, ...data } = composed;
      const block = textBox ? createTextBoxBlock(textBox) : createImageBlock(data);
      block.visual!.provenance = { ...provenance, sourcePart };
      blocks.push(block);
      if (!textBox) stats.images += 1;
      continue;
    }
    const target = relationshipId ? relationships.get(relationshipId)?.target : undefined;
    if (!target) continue;
    const archivePath = normalizeWordTarget(target);
    if (seen.has(archivePath) || !archive.has(archivePath)) continue;
    seen.add(archivePath);
    const bytes = await archive.bytes(archivePath);
    const mediaType = inferMediaType(archivePath);
    blocks.push(createImageBlock({
      src: bytesToDataUrl(bytes, mediaType),
      mediaType,
      fileName: archivePath.split('/').pop(),
      alt: firstAttribute(paragraphXml, 'wp:docPr', 'descr') ?? firstAttribute(paragraphXml, 'wp:docPr', 'name') ?? '',
      provenance: { ...provenance, sourcePart: archivePath },
    }));
    stats.images += 1;
  }
  return blocks;
}

function parseStyles(xml: string): Map<string, WordStyle> {
  const styles = new Map<string, WordStyle>();
  for (const match of xml.matchAll(/<w:style\b[\s\S]*?<\/w:style>/gi)) {
    const block = match[0];
    const id = attributeFromStartTag(block, 'w:styleId');
    if (!id) continue;
    styles.set(id, {
      id,
      name: firstAttribute(block, 'w:name', 'w:val'),
      outlineLevel: numberAttribute(block, 'w:outlineLvl', 'w:val'),
    });
  }
  return styles;
}

function parseRelationships(xml: string): Map<string, Relationship> {
  const result = new Map<string, Relationship>();
  for (const match of xml.matchAll(/<Relationship\b([^>]*)\/?\s*>/gi)) {
    const attrs = match[1] ?? '';
    const id = /\bId="([^"]+)"/i.exec(attrs)?.[1];
    const target = /\bTarget="([^"]+)"/i.exec(attrs)?.[1];
    if (!id || !target) continue;
    result.set(id, {
      target: decodeXml(target),
      type: /\bType="([^"]+)"/i.exec(attrs)?.[1],
      targetMode: /\bTargetMode="([^"]+)"/i.exec(attrs)?.[1],
    });
  }
  return result;
}

function parseCoreProperties(xml: string): { title?: string; creator?: string; language?: string } {
  return {
    title: elementText(xml, 'dc:title'),
    creator: elementText(xml, 'dc:creator'),
    language: elementText(xml, 'dc:language'),
  };
}

function extractVisibleText(xml: string): string {
  return Array.from(xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gi), (match) => decodeXml(match[1] ?? '')).join('');
}

function flattenWordTextBoxes(xml: string): string {
  return xml.replace(
    /<w:txbxContent\b[^>]*>([\s\S]*?)<\/w:txbxContent>/gi,
    (_match, content: string) => {
      const paragraphs = Array.from(
        content.matchAll(/<w:p\b[^>]*?(?:\/>|>[\s\S]*?<\/w:p>)/gi),
        (paragraph) => extractVisibleText(paragraph[0]).trim(),
      ).filter(Boolean);
      const text = paragraphs.length > 0
        ? paragraphs.join('\n')
        : extractVisibleText(content).trim();
      return `<w:txbxContent><w:t xml:space="preserve">${encodeXmlText(text)}</w:t></w:txbxContent>`;
    },
  );
}

function encodeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}


function firstAttribute(xml: string, tagName: string, attributeName: string): string | undefined {
  const escapedTag = tagName.replace(':', '\\:');
  const escapedAttribute = attributeName.replace(':', '\\:');
  return decodeXml(new RegExp(`<${escapedTag}\\b[^>]*\\b${escapedAttribute}="([^"]+)"`, 'i').exec(xml)?.[1] ?? '') || undefined;
}

function numberAttribute(xml: string, tagName: string, attributeName: string): number | undefined {
  const value = firstAttribute(xml, tagName, attributeName);
  if (value === undefined) return undefined;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function attributeFromStartTag(xml: string, attributeName: string): string | undefined {
  const start = /^<[^>]+>/i.exec(xml)?.[0] ?? '';
  const escaped = attributeName.replace(':', '\\:');
  return decodeXml(new RegExp(`\\b${escaped}="([^"]+)"`, 'i').exec(start)?.[1] ?? '') || undefined;
}

function elementText(xml: string, tagName: string): string | undefined {
  const escaped = tagName.replace(':', '\\:');
  const value = new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`, 'i').exec(xml)?.[1];
  return value === undefined ? undefined : decodeXml(value).trim() || undefined;
}

function decodeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function ensureSection(sections: OmiSection[]): OmiSection {
  const existing = sections.at(-1);
  if (existing) return existing;
  const section: OmiSection = { id: crypto.randomUUID(), title: '', blocks: [] };
  sections.push(section);
  return section;
}

function createEmptyParagraphBlock(): OmiBlock {
  return {
    id: crypto.randomUUID(),
    type: 'paragraph',
    content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }),
  };
}

function coalesceTextNodes(nodes: readonly TiptapNode[]): TiptapNode[] {
  const output: TiptapNode[] = [];
  for (const node of nodes) {
    const previous = output.at(-1);
    if (
      node.type === 'text' && previous?.type === 'text' &&
      // Merge runs of one link, never adjacent hyperlinks to the same URL.
      node.marks?.find(mark => mark.type === 'omiLink') === previous.marks?.find(mark => mark.type === 'omiLink') &&
      JSON.stringify(node.marks ?? []) === JSON.stringify(previous.marks ?? [])
    ) {
      previous.text = `${previous.text ?? ''}${node.text ?? ''}`;
    } else {
      output.push({ ...node });
    }
  }
  return output;
}

function hasMeaningfulInlineContent(nodes: readonly TiptapNode[]): boolean {
  return nodes.some((node) => {
    if (node.type === 'hardBreak') return node.attrs?.omiBreakType === 'page';
    if (node.type === 'text') return Boolean(node.text?.trim());
    return true;
  });
}

async function maybeYield(index: number, total: number, options: MonographImportOptions): Promise<void> {
  if ((index + 1) % 64 !== 0 && index + 1 !== total) return;
  options.onProgress?.({ processedParagraphs: index + 1, totalParagraphs: total });
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function makeWarning(code: string, message: string): DocxImportWarning {
  return { code, severity: 'warning', message };
}

function normalizeWordTarget(target: string): string {
  const normalized = target.replace(/\\/g, '/').replace(/^\.\//, '');
  return normalized.startsWith('word/') ? normalized : `word/${normalized.replace(/^\.\.\//, '')}`;
}

function inferMediaType(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.emf')) return 'image/emf';
  if (lower.endsWith('.wmf')) return 'image/wmf';
  return 'application/octet-stream';
}

function bytesToDataUrl(bytes: Uint8Array, mediaType: string): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return `data:${mediaType};base64,${btoa(binary)}`;
}

class DocxZipArchive {
  private readonly view: DataView;
  private readonly bytesView: Uint8Array;
  private readonly entries = new Map<string, ZipEntry>();

  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
    this.bytesView = new Uint8Array(buffer);
    this.readCentralDirectory();
  }

  has(name: string): boolean { return this.entries.has(name); }

  async text(name: string): Promise<string> {
    return new TextDecoder().decode(await this.bytes(name));
  }

  async bytes(name: string): Promise<Uint8Array> {
    const entry = this.entries.get(name);
    if (!entry) throw new Error(`DOCX part not found: ${name}`);
    const offset = entry.localHeaderOffset;
    if (this.view.getUint32(offset, true) !== 0x04034b50) throw new Error(`Invalid ZIP local header for ${name}.`);
    const fileNameLength = this.view.getUint16(offset + 26, true);
    const extraLength = this.view.getUint16(offset + 28, true);
    const dataOffset = offset + 30 + fileNameLength + extraLength;
    const compressed = this.bytesView.slice(dataOffset, dataOffset + entry.compressedSize);
    if (entry.method === 0) return compressed;
    if (entry.method !== 8) throw new Error(`Unsupported ZIP compression method ${entry.method}.`);
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot decompress DOCX files locally.');
    const stream = new Blob([compressed as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  private readCentralDirectory(): void {
    const eocd = this.findEndOfCentralDirectory();
    const entryCount = this.view.getUint16(eocd + 10, true);
    let offset = this.view.getUint32(eocd + 16, true);
    const decoder = new TextDecoder();
    for (let index = 0; index < entryCount; index += 1) {
      if (this.view.getUint32(offset, true) !== 0x02014b50) throw new Error('Invalid DOCX ZIP central directory.');
      const method = this.view.getUint16(offset + 10, true);
      const compressedSize = this.view.getUint32(offset + 20, true);
      const uncompressedSize = this.view.getUint32(offset + 24, true);
      const fileNameLength = this.view.getUint16(offset + 28, true);
      const extraLength = this.view.getUint16(offset + 30, true);
      const commentLength = this.view.getUint16(offset + 32, true);
      const localHeaderOffset = this.view.getUint32(offset + 42, true);
      const name = decoder.decode(this.bytesView.slice(offset + 46, offset + 46 + fileNameLength));
      this.entries.set(name, { name, method, compressedSize, uncompressedSize, localHeaderOffset });
      offset += 46 + fileNameLength + extraLength + commentLength;
    }
  }

  private findEndOfCentralDirectory(): number {
    const minimum = Math.max(0, this.bytesView.length - 0xffff - 22);
    for (let offset = this.bytesView.length - 22; offset >= minimum; offset -= 1) {
      if (this.view.getUint32(offset, true) === 0x06054b50) return offset;
    }
    throw new Error('DOCX ZIP end-of-central-directory record is missing.');
  }
}
