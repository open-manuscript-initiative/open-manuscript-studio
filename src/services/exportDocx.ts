import { resolveSequenceRanges } from '../model/wordSequence';
import { wordCaptionLists } from './wordCaptionFields';
import { nativeOmml } from './wordEquationExport';
import { WordCellWriter, type WordCellOptions, type CellBoundary } from './wordCellExport';
import { WordImageRegistry } from './wordImageExport';
import { WORD_TEXT_BOX_LINK_EXTENSION, normalizeWordTextBoxLink } from '../model/wordTextBoxLink';
import { textBoxDocument, boxNumber, boxColor, boxFont, visualTextBoxText } from '../model/textBoxes';
import { wordTocInstruction } from '../model/tableOfContents';
import { normalizeExternalHref } from '../model/richText';
import { isWordBookmarkSpan, type WordBookmarkEdge, isWordBookmarkName, isWordNoteBookmark, type WordNoteBookmark, toPortableBookmarkName, normalizeWordBookmarkRange, simpleBookmarkParagraphText, type WordBookmarkRange } from '../model/namedAnchors';
import { normalizeWordCrossReferenceField, type WordCrossReferenceField } from '../model/wordCrossReference';
import { RUNNING_VARIANTS, normalizeRunningVariants, type RunningKind, type RunningParagraph } from '../model/wordRunningMatter';
import { wordSectionGeometryXml } from '../model/wordSectionLayout';
import { DEFAULT_SECTION_COLUMN_GAP_MM } from '../model/sectionLayout';
import { tableCellFormat, tableColumnWidths, tableHeaderRows, tableMergeLayout, tableRowSplitPolicy, tableRowHeight, tableCellDocument, effectiveCellParagraphAttrs, cellDocumentWithDefaults, cellNestedTable } from '../model/tableLayout';
import { normalizeListAttribute } from '../model/directListFormatting';
import { SourceWordStyleRegistry } from './sourceWordStyleExport';
import { resolveSourceStyle } from '../model/sourceWordStyles';
import { WORD_HYPHENATION_EXTENSION, wordHyphenationSettingsXml } from '../model/wordHyphenation';
import { isSectionHeadingBlock } from '../model/atomicTextBlocks';
import { looksLikeIndexHeading } from './docxGeneratedIndexCleanup';
import { getDocumentStructureProfile } from '../model/documentProfile';
import { getAppliedPublicationTemplate } from '../model/publicationTemplates';
import { resolvePublicationParagraphStyle } from './publicationStyleExport';
import { paragraphFormattingWordXml } from '../model/directParagraphFormatting';
import { directFormattingFromMarks, directFormattingWordXml } from '../model/directFormatting';
import { publicationSemanticLossDiagnostics, semanticLossWarnings, type PublicationSemanticLoss } from '../model/publicationSemanticLoss';
import { publicPublicationManuscript } from '../model/publicationAnnotations';
import { officeMetadataConversion, metadataConversionWarnings, type MetadataConversionObservation } from '../model/metadataConversion';
import {
  extractOmiInlineRuns,
  inlineLanguageFromMarks,
  inlineLinkFromMarks,
  inlineLinkTitleFromMarks,
  inlineSourceFontFamilyFromMarks,
  inlineSourceWordStyle,
  semanticKindsFromMarks,
  type OmiInlineRun,
  type OmiInlineSemanticKind,
} from '../model/inlineSemantics';
import { DEFAULT_INDEX_ID, resolveWordIndexMarker, type OmiIndexEntry, type OmiGeneratedIndex } from '../model/indexing';
import { getNoteKind, getNoteCustomMark, isNoteAnnotation } from '../model/notes';
import { getManuscriptFundingStatement } from '../model/semanticFields';
import { createNoteBodyDocument, type NoteJsonNode } from '../model/noteRichText';
import { contributorNameParts } from '../model/contributorName';
import { buildPublicationRenderingContext, type OmiRenderedContributor } from '../model/publicationRendering';
import { resolvePublicationProfile } from '../model/publicationProfile';
import type { OmiBlock, OmiManuscript, OmiTableBlockData, OmiTextBox } from '../types/omi';
import { createStoreZip, textZipEntry } from './simpleZip';

export interface DocxExportResult {
  blob: Blob;
  bytes: Uint8Array;
  fileName: string;
  semanticLosses: PublicationSemanticLoss[];
  warnings: string[];
  metadataConversion: MetadataConversionObservation[];
}

/**
 * Produces a portable WordprocessingML DOCX from the shared publication view.
 * Headings use real Word Heading styles and inline OMI semantics use named
 * Word character styles instead of direct font formatting.
 *
 * OMI index markers remain semantic during editing. DOCX export writes real XE
 * fields at their target paragraphs plus a generated INDEX field. Word can then
 * calculate and deduplicate page numbers from the final pagination.
 */
export function buildDocxExport(manuscript: OmiManuscript, options: WordCellOptions & { svgFallbacks?: ReadonlyMap<string, Uint8Array> } = {}): DocxExportResult {
  const review = manuscript.annotations;
  manuscript = publicPublicationManuscript(manuscript, { preserveHiddenText: true, preserveWordCells: true });
  const profile = resolvePublicationProfile(manuscript);
  const context = buildPublicationRenderingContext(manuscript, profile);
  const metadataConversion = officeMetadataConversion(manuscript, context);
  const semanticLosses = publicationSemanticLossDiagnostics(manuscript, 'DOCX');
  const warnings: string[] = [...metadataConversionWarnings(metadataConversion), ...semanticLossWarnings(semanticLosses)];
  if (JSON.stringify(manuscript).includes('omiHiddenText')) warnings.push('Editable DOCX preserves hidden text. Hidden formatting is not redaction; do not distribute this file as a redacted document.');
  const body: string[] = [];
  const textBoxes=new WordTextBoxRegistry(context.sections,warnings);
  const images=new WordImageRegistry(warnings, options.svgFallbacks);
  const bookmarkRegistry=new WordBookmarkRegistry(manuscript,context.sections,warnings);
  const cellWriter = new WordCellWriter(images, bookmarkRegistry, review, options, warnings);
  const resolveCrossReference=(id:string)=>bookmarkRegistry.reference(id);
  const sourceStyles = new SourceWordStyleRegistry();
  const documentLinks=new WordHyperlinkRegistry(warnings);
  const footnoteLinks=new WordHyperlinkRegistry(warnings);
  const endnoteLinks=new WordHyperlinkRegistry(warnings);
  const numbering = new WordListNumbering();
  const fundingStatement = profile.rules.notes.fundingStarNote
    ? getManuscriptFundingStatement(manuscript)
    : '';
  const localNoteLayout = profile.rules.notes.localNotePlacement ?? 'inline';
  const { byBlock: indexEntriesByBlock, byNote: indexEntriesByNote } = groupIndexEntries(manuscript.indexEntries ?? []);
  const indexTypes=wordIndexTypes(manuscript,warnings);
  const fieldsFor = (id: string): WordIndexFields => ({ entries: indexEntriesByBlock.get(id) ?? [], indexTypes, warnings });
  if (manuscript.indexEntries?.some(entry => entry.source?.format === 'docx-xe' && !entry.targetBlockId && !entry.noteTarget && (!entry.relation || entry.relation === 'location'))) {
    warnings.push('Unbound Word XE fields could not be exported. Check the index anchors before publication.');
  }
  const annotationsById = new Map(
    manuscript.annotations.filter(isNoteAnnotation).map((annotation) => [annotation.id, annotation]),
  );
  const footnotes: WordNoteBody[] = [];
  const endnotes: WordNoteBody[] = [];
  const publicationStyle=getAppliedPublicationTemplate(manuscript)?.style;
  const continueFootnotes=publicationStyle?resolvePublicationParagraphStyle(publicationStyle,publicationStyle.paragraphStyles.items.find(item=>item.role==='note')?.id).footnoteContinueOnNextPage!==false: true;
  const noteReferenceIds = { footnote: new Map<string, number>(), endnote: new Map<string, number>() };
  const referencedNoteIds = new Set<string>();

  body.push(paragraph(context.title, 'Title'));
  if (context.subtitle) body.push(paragraph(context.subtitle, 'Subtitle'));
  if (context.contributors.length) {
    body.push(authorParagraph(context.contributors));
  }
  if (context.abstract) {
    body.push(paragraph(localizedLabel(context.locale, 'abstract'), 'Heading1'));
    body.push(paragraph(context.abstract));
  }
  if (context.keywords.length) {
    body.push(paragraph(`${localizedLabel(context.locale, 'keywords')}: ${context.keywords.join('; ')}`));
  }
  const toc=manuscript.tableOfContents;
  // Defer insertion until the source block is rendered. If it was removed
  // or excluded from this export, retain the usual front matter position.
  let tocPosition = body.length;
  const tocParagraphs: string[] = [];
  if(toc){
    const instruction=wordTocInstruction(toc);
    if(instruction){
      // Writer drops an empty result between page breaks. Keep one space
      // until the editor recalculates the heading list and its page numbers.
      if(toc.title?.trim())tocParagraphs.push(paragraph(toc.title));
      tocParagraphs.push('<w:p><w:fldSimple w:instr="'+xml(instruction)+'" w:dirty="true"><w:r><w:t xml:space="preserve"> </w:t></w:r></w:fldSimple></w:p>');
      if(toc.maxLevel>6)warnings.push('Word TOC levels 7–9 exceed Studio’s six editable heading levels.');
      if(toc.source?.instruction&&/(?:^|\s)\\(?:t|b|f|l|s|d|p|w|x|z)(?:\s|$)/i.test(toc.source.instruction))warnings.push('Some source Word TOC switches are not supported and were omitted.');
    }else warnings.push('Invalid table of contents heading range; native TOC omitted.');
  }

    const resolveNote = (noteId: string): WordNoteReference | undefined => {
      const note = annotationsById.get(noteId);
      if (!note) {
        warnings.push(`DOCX note anchor ${noteId} has no matching OMI note.`);
        return undefined;
      }
      const semanticKind = getNoteKind(note);
      if (semanticKind === 'author-note' && localNoteLayout !== 'with-notes') {
        referencedNoteIds.add(noteId);
        if (localNoteLayout === 'margin') {
          warnings.push(`DOCX margin placement for local note ${noteId} is not supported; the note is preserved inline in parentheses.`);
        }
        return { text: ` (${note.body})`, semantics: [] };
      }
      const kind = semanticKind === 'endnote' ? 'endnote' : 'footnote';
      let id = noteReferenceIds[kind].get(noteId);
      if (id === undefined) {
        id = noteReferenceIds[kind].size + 1;
        noteReferenceIds[kind].set(noteId, id);
        referencedNoteIds.add(noteId);
        const citationRules = manuscript.embeddedPublicationProfile?.rules.citations;
        const precedingNotes = manuscript.annotations
          .slice(0, manuscript.annotations.indexOf(note))
          .filter(isNoteAnnotation);
        const previouslyCitedTargets = [...new Set(precedingNotes.flatMap((annotation) =>
          annotation.noteCitations?.map((citation) => citation.target) ?? [],
        ))];
        const noteDocument = createNoteBodyDocument(
          note,
          manuscript.bibliographicRecords ?? [],
          citationRules?.noteFirstStyle ?? manuscript.citationStyle ?? 'apa-7',
          manuscript.locale,
          {
            subsequentStyle: citationRules?.noteSubsequentStyle,
            previouslyCitedTargets,
          },
        );
        const target = kind === 'footnote' ? footnotes : endnotes;
        target.push({ id, body: noteDocument, customMark:getNoteCustomMark(note),
          bookmarks: bookmarkRegistry.noteRanges(note.wordNoteBookmarks, warnings),
          indexEntries: indexEntriesByNote.get(noteId) });
      }
      return { kind, id, customMark:getNoteCustomMark(note) };
    };

  const noteScope=getDocumentStructureProfile(manuscript).noteNumberingScope;
  const restartNotes=noteScope!=='continuous';
  let lastLayout:import('../types/omi').OmiSectionLayout|undefined;
  const captionLists = wordCaptionLists(manuscript.generatedListDefinitions, warnings, xml);
  body.push(...captionLists.after(''));
  const runningParts=new WordRunningMatterRegistry();
  let evenAndOddHeaders=false;
  const sectionXml=()=>'<w:sectPr>'+runningParts.references(lastLayout?.wordSection)+(restartNotes?'<w:footnotePr><w:numRestart w:val="eachSect"/></w:footnotePr><w:endnotePr><w:numRestart w:val="eachSect"/></w:endnotePr>':'')+wordSectionGeometryXml(lastLayout?.wordSection,lastLayout?.columns,lastLayout?.columnGapMm??DEFAULT_SECTION_COLUMN_GAP_MM,restartNotes?'continuous':undefined)+(lastLayout?.wordSection?.differentFirstPage===true?'<w:titlePg/>':lastLayout?.wordSection?.differentFirstPage===false?'<w:titlePg w:val="0"/>':'')+'</w:sectPr>';
  const layoutKey=(layout:typeof lastLayout)=>JSON.stringify([layout?.wordSection??null,layout?.columns??1,layout?.columnGapMm??DEFAULT_SECTION_COLUMN_GAP_MM]);
  let lastScope:string|undefined;
  let lastHeading = { title: '', position: -1 };
  const renderSections = (sections: typeof context.sections,studyRoot?:string) => {
    for (const section of sections) {
      const root=studyRoot??section.id;
      const scope=noteScope==='study'?root:section.id;
      if(lastScope!==undefined&&((restartNotes&&lastScope!==scope)||layoutKey(lastLayout)!==layoutKey(section.layout)))body.push('<w:p><w:pPr>'+sectionXml()+'</w:pPr></w:p>');
      lastScope=scope;
      lastLayout=section.layout;
      if(lastLayout?.wordSection?.evenAndOddHeaders===true)evenAndOddHeaders=true;
      const level = Math.min(6, section.depth + 1);
      // Studio materializes an editable first block for a section heading.
      // Its XE fields and both bookmark identities belong on the native Word
      // heading, not on a second copy of the title in the following paragraph.
      const first = section.blocks[0];
      const sharedHeading = isSectionHeadingBlock(first) && !first.visual && section.title.trim()
        && blockPlainText(first) === section.title.replace(/\s+/g, ' ').trim();
      const number = manuscript.sectionNumberingStyle === 'none' ? undefined : section.number;
      if (sharedHeading) {
        const heading = richParagraph(
          renderWordContent(first.content, resolveNote, resolveCrossReference),
          { ...fieldsFor(first.id), sequences: first.wordSequences },
          first.content, sourceStyles, documentLinks, [...bookmarkRegistry.ranges(section.id), ...bookmarkRegistry.ranges(first.id)], { level, number },
        );
        body.push(bookmarkRegistry.wrap(section.id, bookmarkRegistry.wrap(first.id, heading)));
      } else if (section.title.trim()) {
        const ranges = bookmarkRegistry.ranges(section.id);
        const heading = ranges.length
          ? richParagraph([{ text: section.title, semantics: [] }], { entries: [], indexTypes, warnings },
              '', sourceStyles, documentLinks, ranges, { level, number })
          : paragraph(number ? number + ' ' + section.title : section.title, 'Heading' + level);
        body.push(bookmarkRegistry.wrap(section.id, heading));
      } else if (bookmarkRegistry.has(section.id)) body.push(bookmarkRegistry.wrap(section.id, paragraph('')));
      if (section.title.trim()) lastHeading = { title: section.title.trim(), position: body.length };
      body.push(...captionLists.after(section.id));
      for (const [i, block] of section.blocks.entries()) {
        if (i > 0) body.push(...captionLists.after(section.blocks[i - 1]!.id));
        if (sharedHeading && block === first) continue;
        const fields = { ...fieldsFor(block.id), sequences: block.wordSequences };
        const indexFields = block.visual ? renderWordIndexEntryFields(
          fields.entries.filter(entry => entry.source?.wordMarker?.tableParagraph === undefined), indexTypes,
        ) : '';
        if (block.visual?.kind === 'table' && block.visual.cells.length && block.visual.cells.some(row=>row.length)) {
          if (indexFields) body.push(paragraph('', undefined, indexFields));
          if (block.visual.caption?.trim()) body.push(paragraph(block.visual.caption));
          const pending = new Map<string, OmiIndexEntry[]>();
          for (const entry of fields.entries) {
            const path = entry.source?.wordMarker?.tableParagraph;
            if (path === undefined) continue;
            const bucket = pending.get(path) ?? [];
            bucket.push(entry);
            pending.set(path, bucket);
          }
          const wordCells = block.visual.wordCells;
          const takeFields = (path: string, scheduleEnd?: ScheduleCellEnd) => {
            const entries = pending.get(path);
            pending.delete(path);
            const source = wordCells?.[path];
            return source ? { ...fields, entries: entries ?? [], cell: (text: string) => cellWriter.events(source, text, block.id, source.originalPath ?? path, scheduleEnd) }
              : entries && { ...fields, entries };
          };
          body.push(wordTable(block.visual, warnings, numbering, sourceStyles,resolveNote,9026,documentLinks,takeFields));
          if (pending.size) warnings.push('A Word XE table destination no longer exists. Check the index anchors before publication.');
          continue;
        }
        if(block.visual?.kind==='equation'&&block.visual.notation==='omml'){
          const equation=nativeOmml(block.visual.source);
          if(equation){
            body.push('<w:p>'+equation+indexFields+'</w:p>');
            if(block.visual.caption?.trim())body.push(paragraph(block.visual.caption));
            continue;
          }
        }
        if(block.visual?.kind==='image'){
          const picture=images.render(block.visual,indexFields);
          if(picture){body.push(picture);if(block.visual.caption?.trim())body.push(paragraph(block.visual.caption));continue;}
        }
        if(block.visual?.kind==='text-box'){
          if(block.visual.caption?.trim())body.push(paragraph(block.visual.caption));
          body.push(textBoxes.render(block.visual.textBox,indexFields));
          continue;
        }
        if (block.visual) {
          const text = blockPlainText(block);
          if (text || indexFields) body.push(paragraph(text, undefined, indexFields));
          warnings.push(`Structured ${block.visual.kind} object ${block.id} was exported as descriptive text in DOCX.`);
          continue;
        }
        const lists = renderWordLists(block.content, numbering, resolveNote, fields, sourceStyles,resolveCrossReference,documentLinks);
        if (lists !== undefined) { body.push(bookmarkRegistry.wrap(block.id,lists)); continue; }
        const rendered = renderWordContent(block.content, resolveNote,resolveCrossReference);
        if (rendered.length || fields.sequences?.length) {
          body.push(bookmarkRegistry.wrap(block.id,richParagraph(rendered, fields, block.content, sourceStyles,documentLinks,bookmarkRegistry.ranges(block.id))));
          if (toc?.source?.format === 'docx-toc' && toc.source.afterBlockId === block.id) tocPosition = body.length;
        } else {
          const text = blockPlainText(block);
          const fallback = renderWordIndexEntryFields(fields.entries, indexTypes);
          if (text || fallback || bookmarkRegistry.has(block.id)) body.push(bookmarkRegistry.wrap(block.id,paragraph(text, undefined, fallback)));
        }
      }
      const last = section.blocks.at(-1);
      if (last) body.push(...captionLists.after(last.id));
      renderSections(section.children,root);
    }
  };
  renderSections(context.sections);
  body.push(...captionLists.remaining());

  const unanchoredNotes = manuscript.annotations.filter(
    (annotation) => isNoteAnnotation(annotation) && !referencedNoteIds.has(annotation.id),
  );
  if (unanchoredNotes.length) {
    warnings.push(`${unanchoredNotes.length} OMI note(s) have no inline anchor and were omitted from DOCX notes.`);
    body.push(paragraph(localizedLabel(context.locale, 'unanchoredNotes'), 'Heading1'));
    unanchoredNotes.forEach((note, index) => {
      body.push(paragraph(`${index + 1}. ${note.body}`));
    });
  }

  const usedIndexes = new Set<string>();
  for (const entries of indexEntriesByBlock.values()) {
    for (const entry of entries) usedIndexes.add(entry.indexId ?? DEFAULT_INDEX_ID);
  }
  for (const note of [...footnotes, ...endnotes]) {
    for (const entry of note.indexEntries ?? []) usedIndexes.add(entry.indexId ?? DEFAULT_INDEX_ID);
  }
  for(const index of manuscript.generatedIndexes??[]){
    // Legacy generated indexes were keyed by kind, before explicit indexId was introduced.
    const candidates=(manuscript.indexDefinitions??[]).filter(definition=>definition.kind===index.kind);
    const key=index.indexId??(candidates.length===1?candidates[0]!.id:DEFAULT_INDEX_ID);
    if (!usedIndexes.has(key)) continue;
    if(key!==DEFAULT_INDEX_ID&&!indexTypes.has(key))continue;
    const title=index.title?.trim()||manuscript.indexDefinitions?.find(d=>d.id===key)?.title||localizedIndexLabel(context.locale);
    // Retain a dedicated source heading immediately preceding its generated
    // index, even if the current UI locale would give it a different label.
    const hasTitle = lastHeading.position === body.length && (
      lastHeading.title === title ||
      (key === DEFAULT_INDEX_ID && !index.title && looksLikeIndexHeading(lastHeading.title))
    );
    if (!hasTitle) body.push(paragraph(title, 'OMIIndexTitle'));
    body.push(renderWordGeneratedIndexField(context.locale,index,indexTypes.get(key)));
  }

  if (tocParagraphs.length) body.splice(tocPosition, 0, ...tocParagraphs);
  if(fundingStatement){
    // Allocate after ordinary note IDs, but put the anchor at the title.
    // Word custom marks do not advance automatic numbering.
    const id=footnotes.length+1;
    footnotes.unshift({id,customMark:'*',funding:true,body:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:fundingStatement}]}]}});
    body[0]=paragraph(context.title,'Title',wordNoteReference('footnote',id,'*'));
  }
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14"><w:body>${body.join('')}${sectionXml()}</w:body></w:document>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/></w:style>
${style('OMIIndexTitle', 'OMI index title', 28, true)}${style('Title', 'Title', 32, true)}${style('Subtitle', 'Subtitle', 24, false)}${style('Author', 'Author', 22, false)}${noteParagraphStyle('FundingNote', 'funding note')}
${noteParagraphStyle('FootnoteText', 'footnote text')}${noteParagraphStyle('EndnoteText', 'endnote text')}
${characterStyle('FootnoteReference', 'footnote reference', '<w:vertAlign w:val="superscript"/>')}${characterStyle('EndnoteReference', 'endnote reference', '<w:vertAlign w:val="superscript"/>')}
${[1,2,3,4,5,6].map((level) => headingStyle(level)).join('')}
${characterStylesXml()}${sourceStyles.xml()}
</w:styles>`;

  const settingsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${wordHyphenationSettingsXml(manuscript.extensions?.[WORD_HYPHENATION_EXTENSION])}${evenAndOddHeaders?'<w:evenAndOddHeaders/>':''}<w:updateFields w:val="true"/></w:settings>`;

  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(context.title)}</dc:title><dc:language>${xml(context.locale)}</dc:language><cp:lastModifiedBy>Open Manuscript Studio</cp:lastModifiedBy><dcterms:modified xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:modified></cp:coreProperties>`;

  // Render note parts first so their own relationship registries are complete.
  const footnoteXml=footnotes.length?renderWordNotes('footnote',footnotes,continueFootnotes,footnoteLinks,indexTypes,warnings):undefined;
  const endnoteXml=endnotes.length?renderWordNotes('endnote',endnotes,true,endnoteLinks,indexTypes,warnings):undefined;
  const cellParts = cellWriter.finish(manuscript.bibliographicRecords ?? []);
  const entries = [
    textZipEntry('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>${numbering.size ? '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' : ''}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${footnotes.length ? '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>' : ''}${endnotes.length ? '<Override PartName="/word/endnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml"/>' : ''}${runningParts.contentTypes()}${images.contentTypes()}${cellParts.types}</Types>`),
    textZipEntry('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`),
    textZipEntry('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>${numbering.size ? '<Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' : ''}${footnotes.length ? '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>' : ''}${endnotes.length ? `<Relationship Id="rId${footnotes.length ? 4 : 3}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/endnotes" Target="endnotes.xml"/>` : ''}${runningParts.relationships()}${documentLinks.relationships()}${images.relationships()}${cellParts.rels}</Relationships>`),
    textZipEntry('word/document.xml', documentXml),
    textZipEntry('word/styles.xml', stylesXml),
    textZipEntry('word/settings.xml', settingsXml),
    ...runningParts.entries(),
    ...images.entries(),
    ...cellParts.entries,
    ...(numbering.size ? [textZipEntry('word/numbering.xml', numbering.xml())] : []),
    textZipEntry('docProps/core.xml', core),
    ...(footnoteXml?[textZipEntry('word/footnotes.xml',footnoteXml)]:[]),
    ...(endnoteXml?[textZipEntry('word/endnotes.xml',endnoteXml)]:[]),
    ...footnoteLinks.entries('footnotes'),
    ...endnoteLinks.entries('endnotes'),
  ];
  const bytes = createStoreZip(entries);
  const copy = bytes.slice();
  return {
    semanticLosses,
    bytes,
    blob: new Blob([copy.buffer], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
    fileName: `${fileStem(manuscript)}.docx`,
    warnings,
    metadataConversion,
  };
}

/** Create new internal OPC relationships; source IDs and paths are never reused. */
class WordRunningMatterRegistry{
  private readonly parts:Array<{kind:RunningKind;name:string;id:string;body:string}>=[];
  private readonly keys=new Map<string,string>();
  references(layout:import('../model/wordSectionLayout').WordSectionLayout|undefined):string{
    let result='';
    for(const kind of ['header','footer'] as const){
      const variants=normalizeRunningVariants(layout?.[kind==='header'?'headers':'footers']);
      for(const variant of RUNNING_VARIANTS){
        const paragraphs=variants?.[variant];
        if(!paragraphs)continue;
        const body=this.render(kind,paragraphs),key=kind+':'+body;
        let id=this.keys.get(key);
        if(!id){
          const number=this.parts.filter(part=>part.kind===kind).length+1;
          const name=kind+number+'.xml';
          id='rId'+(kind==='header'?'Header':'Footer')+number;
          this.keys.set(key,id);this.parts.push({kind,name,id,body});
        }
        result+='<w:'+kind+'Reference w:type="'+variant+'" r:id="'+id+'"/>';
      }
    }
    return result;
  }
  private render(kind:RunningKind,paragraphs:RunningParagraph[]):string{
    const tag=kind==='header'?'hdr':'ftr';
    const contents=paragraphs.map(p=>'<w:p>'+(p.align?'<w:pPr><w:jc w:val="'+p.align+'"/></w:pPr>':'')+p.tokens.map(token=>{
      if(token.kind==='text')return '<w:r><w:t xml:space="preserve">'+xml(token.text)+'</w:t></w:r>';
      if(token.kind==='field')return '<w:fldSimple w:instr=" '+token.field+' "><w:r><w:t>1</w:t></w:r></w:fldSimple>';
      return token.kind==='tab'?'<w:r><w:tab/></w:r>':'<w:r><w:br/></w:r>';
    }).join('')+'</w:p>').join('')||'<w:p/>';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:'+tag+' xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'+contents+'</w:'+tag+'>';
  }
  contentTypes():string{return this.parts.map(p=>'<Override PartName="/word/'+p.name+'" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.'+p.kind+'+xml"/>').join('');}
  relationships():string{return this.parts.map(p=>'<Relationship Id="'+p.id+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/'+p.kind+'" Target="'+p.name+'"/>').join('');}
  entries(){return this.parts.map(p=>textZipEntry('word/'+p.name,p.body));}
}

/** Allocate unique, case-insensitive Word names for semantic block/section targets.
 * No source XML or arbitrary field instructions are copied. */
/** Relationships are local to the containing document/footnote/endnote part. */
class WordHyperlinkRegistry{
  private readonly ids=new Map<string,string>();
  private readonly warnings:string[];
  constructor(warnings:string[]){this.warnings=warnings;}
  wrap(href:string|undefined,title:string|undefined,content:string):string{
    if(!href||!content)return content;
    const target=/^(https?:|mailto:)/i.test(href.trim())?normalizeExternalHref(href):undefined;
    if(!target||! /^(https?:|mailto:)/i.test(target)){
      if(!this.warnings.includes('Unsupported hyperlink target preserved as text in DOCX.'))this.warnings.push('Unsupported hyperlink target preserved as text in DOCX.');
      return content;
    }
    let id=this.ids.get(target);
    if(!id){id='rIdHyperlink'+(this.ids.size+1);this.ids.set(target,id);}
    const tooltip=typeof title==='string'&&title.length<=1024&&!Array.from(title).some(character => character.charCodeAt(0) < 32)?' w:tooltip="'+xml(title)+'"':'';
    return '<w:hyperlink r:id="'+id+'"'+tooltip+'>'+content+'</w:hyperlink>';
  }
  relationships():string{return [...this.ids].map(([target,id])=>'<Relationship Id="'+id+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="'+xml(target)+'" TargetMode="External"/>').join('');}
  entries(part:'footnotes'|'endnotes'){return this.ids.size?[textZipEntry('word/_rels/'+part+'.xml.rels','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+this.relationships()+'</Relationships>')]:[];}
}

/** Native legacy VML text boxes, regenerated from the bounded content profile.
 * Names are unique per document; invalid, missing or cyclic links are omitted. */
class WordTextBoxRegistry {
  private readonly names=new Map<OmiTextBox,string>();
  private readonly next=new Map<OmiTextBox,string>();
  constructor(sections:ReturnType<typeof buildPublicationRenderingContext>['sections'],warnings:string[]){
    const boxes:OmiTextBox[]=[];
    const visit=(items:typeof sections)=>{for(const section of items){for(const block of section.blocks)if(block.visual?.kind==='text-box')boxes.push(block.visual.textBox);visit(section.children);}};
    visit(sections);
    const bySource=new Map<string,OmiTextBox>(),duplicate=new Set<string>(),used=new Set<string>();
    const metadata=(box:OmiTextBox)=>normalizeWordTextBoxLink(box.extensions?.[WORD_TEXT_BOX_LINK_EXTENSION]);
    for(const box of boxes){
      const source=metadata(box);
      if(source){
        if(bySource.has(source.name))duplicate.add(source.name);
        else bySource.set(source.name,box);
      }
      let name=source?.name??'OMIBox'+(this.names.size+1),suffix=2; const base=name;
      while(used.has(name.toLowerCase()))name=base.slice(0,70)+'_'+suffix++;
      used.add(name.toLowerCase());this.names.set(box,name);
    }
    const edges=new Map<OmiTextBox,OmiTextBox>(),incoming=new Set<OmiTextBox>();
    for(const box of boxes){
      const source=metadata(box);if(!source?.next)continue;
      const target=bySource.get(source.next);
      if(!target||target===box||duplicate.has(source.name)||duplicate.has(source.next)||incoming.has(target)){warnings.push('Unresolved or ambiguous Word text-box link omitted.');continue;}
      edges.set(box,target);incoming.add(target);
    }
    for(const [box,target] of edges){
      const seen=new Set([box]);let cursor:OmiTextBox|undefined=target,cyclic=false;
      while(cursor){if(seen.has(cursor)){cyclic=true;break;}seen.add(cursor);cursor=edges.get(cursor);}
      if(cyclic){warnings.push('Cyclic Word text-box link omitted.');continue;}
      const name=this.names.get(target);if(name)this.next.set(box,name);
    }
  }
  render(box:OmiTextBox,suffix=''):string{
    const name=this.names.get(box)??'OMITextBox';
    const pt=(n:unknown,fallback=0,min=-100000,max=100000)=>String(Math.round(boxNumber(n,fallback,min,max)*75)/100)+'pt';
    const next=this.next.get(box);
    const style='position:absolute;width:'+pt(box.width,240,1)+';height:'+pt(box.height,90,1)
      +(next?';mso-next-textbox:#'+next:'')
      +(box.x?';margin-left:'+pt(box.x):'')+(box.y?';margin-top:'+pt(box.y):'')
      +(box.rotation?';rotation:'+boxNumber(box.rotation,0,-360,360):'');
    const padding=box.padding??[4,4,4,4];
    const inset=[padding[3],padding[0],padding[1],padding[2]].map(value=>pt(value,4,0,1000)).join(',');
    const fill=boxColor(box.background);
    const body=textBoxDocument(box.content,box.contentProfile).content?.map(p=>{
      const align=p.attrs?.textAlign==='justify'?'both':String(p.attrs?.textAlign??'left');
      const before=Math.round(boxNumber(p.attrs?.spaceBefore,0,0,1000)*15),after=Math.round(boxNumber(p.attrs?.spaceAfter,0,0,1000)*15);
      const line=Math.round(boxNumber(p.attrs?.lineHeight,1.15,0.5,10)*240);
      const runs=(p.content??[]).map(n=>{
        if(n.type==='hardBreak')return '<w:r><w:br/></w:r>';
        const marks=n.marks??[],has=(type:string)=>marks.some(m=>m.type===type),font=marks.find(m=>m.type==='textBoxStyle')?.attrs;
        const props=(has('bold')?'<w:b/>':'')+(has('italic')?'<w:i/>':'')+(has('underline')?'<w:u w:val="single"/>':'')+(has('strike')?'<w:strike/>':'')+(has('omiSmallCaps')?'<w:smallCaps/>':'')+(has('omiSuperscript')?'<w:vertAlign w:val="superscript"/>':has('omiSubscript')?'<w:vertAlign w:val="subscript"/>':'')
          +(font?'<w:rFonts w:ascii="'+xml(boxFont(font.fontFamily))+'" w:hAnsi="'+xml(boxFont(font.fontFamily))+'"/><w:color w:val="'+boxColor(font.color,'#000000').slice(1)+'"/><w:sz w:val="'+Math.round(boxNumber(font.fontSize,16,1,400)*1.5)+'"/>':'');
        return '<w:r>'+(props?'<w:rPr>'+props+'</w:rPr>':'')+(n.text??'').split(/(\t)/).map(part=>part==='\t'?'<w:tab/>':part?'<w:t xml:space="preserve">'+xml(part)+'</w:t>':'').join('')+'</w:r>';
      }).join('');
      return '<w:p><w:pPr><w:spacing w:before="'+before+'" w:after="'+after+'" w:line="'+line+'" w:lineRule="auto"/><w:jc w:val="'+align+'"/></w:pPr>'+runs+'</w:p>';
    }).join('')||'<w:p/>';
    return '<w:p><w:r><w:pict><v:shape id="'+xml(name)+'" style="'+xml(style)+'"'+(fill==='transparent'?' filled="f"':' fillcolor="'+fill+'"')+'><v:textbox inset="'+inset+'"><w:txbxContent>'+body+'</w:txbxContent></v:textbox></v:shape></w:pict></w:r>'+suffix+'</w:p>';
  }
}

type WordRangeEntry = { id: number; name: string; range: WordBookmarkRange };
type WordBoundary = CellBoundary;
function bookmarkTag(item: { id: number; name: string }, closing: boolean) {
  return closing ? '<w:bookmarkEnd w:id="' + item.id + '"/>'
    : '<w:bookmarkStart w:id="' + item.id + '" w:name="' + item.name + '"/>';
}
class WordBookmarkRegistry {
  private readonly used = new Set<string>();
  private readonly boundaries = new Map<string, { before: string[]; after: string[]; inline: WordBoundary[] }>();
  private add(target: string, edge: WordBookmarkEdge, item: { id: number; name: string }, closing: boolean) {
    if (!this.boundaries.has(target)) this.boundaries.set(target, { before: [], after: [], inline: [] });
    const group = this.boundaries.get(target)!;
    const tag = bookmarkTag(item, closing);
    if (typeof edge === 'object') group.inline.push({ offset: edge.offset, closing, xml: tag });
    else if (closing) group[edge].unshift(tag);
    else group[edge].push(tag);
  }
  private allocate(base: string) {
    let name = base, n = 2;
    while (this.used.has(name.toLowerCase())) {
      const suffix = '_' + n++;
      name = base.slice(0, 40 - suffix.length) + suffix;
    }
    this.used.add(name.toLowerCase());
    return { name, id: this.used.size };
  }
  noteRanges(bookmarks: WordNoteBookmark[] | undefined, warnings: string[]) {
    return bookmarks?.flatMap(bookmark => {
      if (!isWordNoteBookmark(bookmark)) {
        warnings.push('Invalid Word note bookmark omitted.');
        return [];
      }
      return [{ ...bookmark, ...this.allocate(bookmark.name) }];
    });
  }
  private readonly byId=new Map<string,{id:number;name:string;targetId:string}>();
  private readonly cellPaths = new Map<string, string>();
  private readonly targets = new Map<string, string>();
  cellBookmark(id: string, block: string, path: string) {
    const item = this.byId.get(id);
    return item?.targetId === block && this.cellPaths.get(id) === path ? item : undefined;
  }
  cellTarget(name: string) { return this.targets.get(name) ?? name; }
  private readonly references:Map<string,NonNullable<OmiManuscript['crossReferences']>[number]>;
  constructor(manuscript:OmiManuscript,sections:ReturnType<typeof buildPublicationRenderingContext>['sections'],warnings:string[]){
    this.references=new Map((manuscript.crossReferences??[]).map(ref=>[ref.id,ref]));
    const tables = new Map<string, NonNullable<OmiTableBlockData['wordCells']>>();
    const allowed=new Set<string>(), blockText=new Map<string,string>();
    const visit = (items: typeof sections) => {
      for (const section of items) {
        allowed.add(section.id);
        blockText.set(section.id, section.title);
        for (const block of section.blocks) if (!block.visual) {
          allowed.add(block.id);
          const text = simpleBookmarkParagraphText(block.content);
          if (text !== undefined) blockText.set(block.id, text);
        } else if (block.visual.kind === 'table' && block.visual.wordCells) {
          tables.set(block.id, Object.fromEntries(Object.entries(block.visual.wordCells).map(([path, p]) => [p.originalPath ?? path, p])));
        }
        visit(section.children);
      }
    };
    visit(sections);
    const order = new Map(Array.from(allowed, (id, index) => [id, index] as const));
    for(const anchor of manuscript.namedAnchors??[]){
      const path = anchor.source?.wordCellPath;
      if (path) {
        const cell = tables.get(anchor.targetId)?.[path];
        if (Array.isArray(cell?.features) && cell.features.some(f => f?.kind === 'bookmark' && f.id === anchor.id)) {
          const item = this.allocate(isWordBookmarkName(anchor.name) ? anchor.name : toPortableBookmarkName(anchor.name));
          this.byId.set(anchor.id, { ...item, targetId: anchor.targetId });
          this.cellPaths.set(anchor.id, path);
          this.targets.set(anchor.source?.originalName ?? anchor.name, item.name);
        } else warnings.push('A Word bookmark no longer has a table cell.');
        continue;
      }
      if(!allowed.has(anchor.targetId)){warnings.push('Word bookmark '+anchor.name+' has no supported exported target.');continue;}
      const range=normalizeWordBookmarkRange(anchor.source?.wordRange);
      if(anchor.source?.wordRange!==undefined&&(!range||blockText.get(anchor.targetId)!==range.text)){warnings.push('Word bookmark '+anchor.name+' range no longer matches its paragraph; native reference omitted.');continue;}
      const span = anchor.source?.wordSpan;
      if (span !== undefined && (!isWordBookmarkSpan(span) || range || !allowed.has(span.endTargetId)
          || order.get(span.endTargetId)! <= order.get(anchor.targetId)!
          || (typeof span.start === 'object' && span.start.text !== blockText.get(anchor.targetId))
          || (typeof span.end === 'object' && span.end.text !== blockText.get(span.endTargetId)))) {
        warnings.push('A Word bookmark endpoint changed or was reordered. Its native range was omitted.');
        continue;
      }
      const original = anchor.source?.originalName;
      const base = original === anchor.name && isWordBookmarkName(original)
        ? original : toPortableBookmarkName(anchor.exportName || anchor.name);
      const item = { ...this.allocate(base), targetId: anchor.targetId };
      this.add(anchor.targetId, range ? { text: range.text, offset: range.start } : span?.start ?? 'before', item, false);
      this.add(span?.endTargetId ?? anchor.targetId, range ? { text: range.text, offset: range.end } : span?.end ?? 'after', item, true);
      this.targets.set(original ?? anchor.name, item.name);
      this.byId.set(anchor.id, item);
    }
  }
  has(targetId: string): boolean { return this.boundaries.has(targetId); }
  reference(id:string):NativeWordField|undefined{
    const reference=this.references.get(id);
    const target=reference?.targetKind==='bookmark'?this.byId.get(reference.targetId):undefined;
    const field=normalizeWordCrossReferenceField(reference?.wordField);
    return target&&field?{...field,name:target.name}:undefined;
  }
  ranges(targetId: string) { return this.boundaries.get(targetId)?.inline ?? []; }
  wrap(targetId: string, body: string): string {
    const group = this.boundaries.get(targetId);
    if (!group || (!group.before.length && !group.after.length)) return body;
    const open = group.before.join(''), close = group.after.join('');
    // Keep the bookmark in the first generated paragraph, after paragraph properties.
    return body.replace(/^<w:p>(<w:pPr>[\s\S]*?<\/w:pPr>)?([\s\S]*?)<\/w:p>/,(_all,properties:string|undefined,content:string)=>'<w:p>'+(properties??'')+open+content+close+'</w:p>');
  }
}

type NumberingGroup = { id: number; levels: Map<number,string>; overrides: Map<number,number> };
class WordListNumbering {
  private readonly groups: NumberingGroup[] = [];
  private readonly bySource = new Map<string,NumberingGroup>();
  get size(): number { return this.groups.length; }
  register(node: NoteJsonNode, depth: number, parent?: NumberingGroup): { group: NumberingGroup; level: number } {
    const attrs = node.attrs;
    const v = (name: Parameters<typeof normalizeListAttribute>[0]) => normalizeListAttribute(name,attrs?.[name]);
    // The tree depth reflects current editing (including indent/outdent).
    // Imported roots can themselves start at a non-zero Word level.
    const level = Math.min(8, Math.max(0, depth));
    const source = v('omiListId');
    const format = v('omiListFormat') ?? (node.type === 'bulletList' ? 'bullet' : 'decimal');
    const start = normalizeListAttribute('omiListStart',attrs?.start) ?? v('omiListStart') ?? 1;
    const label = v('omiListLabel') ?? (node.type === 'bulletList' ? '•' : '%' + (level+1) + '.');
    const left = v('omiListLeft') ?? (level+1)*720;
    const hanging = v('omiListHanging') ?? 360;
    const definition = '<w:lvl w:ilvl="' + level + '"><w:start w:val="' + start + '"/><w:numFmt w:val="' + format + '"/><w:lvlText w:val="' + xml(String(label)) + '"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + left + '" w:hanging="' + hanging + '"/></w:pPr></w:lvl>';
    let group = typeof source === 'string' ? this.bySource.get(source) : parent;
    if (!group || (group.levels.has(level) && group.levels.get(level) !== definition)) {
      group = {id:this.groups.length+1,levels:new Map(parent?.levels ?? []),overrides:new Map(parent?.overrides ?? [])};
      this.groups.push(group);
      if (typeof source === 'string') this.bySource.set(source,group);
    }
    group.levels.set(level,definition);
    const override = v('omiListOverrideStart');
    if (typeof override === 'number') group.overrides.set(level,override);
    return {group,level};
  }
  xml(): string {
    const abstracts = this.groups.map(group => '<w:abstractNum w:abstractNumId="' + group.id + '"><w:multiLevelType w:val="multilevel"/>' + [...group.levels].sort(([a],[b])=>a-b).map(([,definition])=>definition).join('') + '</w:abstractNum>').join('');
    const nums = this.groups.map(group=>'<w:num w:numId="' + group.id + '"><w:abstractNumId w:val="' + group.id + '"/>' + [...group.overrides].sort(([a],[b])=>a-b).map(([level,start])=>'<w:lvlOverride w:ilvl="'+level+'"><w:startOverride w:val="'+start+'"/></w:lvlOverride>').join('') + '</w:num>').join('');
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' + abstracts + nums + '</w:numbering>';
  }
}
function renderWordLists(content: string, numbering: WordListNumbering, resolveNote: (id:string)=>WordNoteReference|undefined, fields: WordIndexFields | undefined, sourceStyles: SourceWordStyleRegistry,resolveCrossReference?:ResolveWordCrossReference,links?:WordHyperlinkRegistry,nextCellFields?:()=>WordIndexFields|undefined): string | undefined {
  let root: NoteJsonNode;
  try { root = JSON.parse(content) as NoteJsonNode; } catch { return undefined; }
  const list = (node: NoteJsonNode) => node.type === 'orderedList' || node.type === 'bulletList';
  const nodes = root.type === 'doc' ? root.content ?? [] : [root];
  if (!nodes.some(list)) return undefined;
  const output: string[] = [];
  const renderParagraph = (node: NoteJsonNode, numPr = '') => {
    const runs = renderJsonNode(node,resolveNote,resolveCrossReference);
    const last = runs.at(-1);
    if (last && !('kind' in last) && last.paragraphEnd) runs.pop();
    const sourceParagraph = node.attrs?.omiWordParagraphStyle;
    const styleId = sourceStyles.register(sourceParagraph);
    const properties = (styleId ? '<w:pStyle w:val="'+styleId+'"/>' : '') + numPr + paragraphFormattingWordXml(node.attrs);
    const inline = renderParagraphRuns(runs, run => 'kind' in run
      ? wordNoteReference(run.kind, run.id, run.customMark)
      : wordRun(run, sourceStyles, sourceParagraph, links), nextCellFields ? nextCellFields() : output.length ? undefined : fields);
    output.push('<w:p>' + (properties ? '<w:pPr>'+properties+'</w:pPr>' : '') + inline + '</w:p>');
  };
  const renderList = (node: NoteJsonNode, depth: number, parent?: NumberingGroup) => {
    const {group,level} = numbering.register(node,depth,parent);
    for (const item of node.content ?? []) {
      if (item.type !== 'listItem') continue;
      let first = true;
      for (const child of item.content ?? []) {
        if (list(child)) { renderList(child,level+1,group); continue; }
        const numPr = first ? '<w:numPr><w:ilvl w:val="'+level+'"/><w:numId w:val="'+group.id+'"/></w:numPr>' : '';
        renderParagraph(child,numPr);
        first = false;
      }
    }
  };
  for (const node of nodes) {
    if (list(node)) {
      const level = normalizeListAttribute('omiListLevel',node.attrs?.omiListLevel);
      renderList(node,typeof level === 'number' ? level : 0);
    } else renderParagraph(node);
  }
  return output.join('');
}

type ScheduleCellEnd = (through: { paragraphs: number; offset: number; text: string }) => boolean;

/** Native editable tables with paragraph-local Word ranges. */
function wordTable(table: OmiTableBlockData, warnings: string[],numbering:WordListNumbering,sourceStyles:SourceWordStyleRegistry,resolveNote:(id:string)=>WordNoteReference|undefined,availableWidth=9026,links?:WordHyperlinkRegistry,
  takeFields?:(path:string, scheduleEnd?: ScheduleCellEnd)=>WordIndexFields|undefined, prefix=''): string {
  const widths = tableColumnWidths(table.cells, table.columnWidths).map(percent=>Math.max(1,Math.round(percent*availableWidth/100)));
  const headerRows = tableHeaderRows(table.cells, table.headerRows);
  const layout = tableMergeLayout(table.cells,table.cellMerges,headerRows);
  let partial = false;
  const rows = table.cells.map((row,r)=>{
    const cells = widths.map((width,c)=>{
      const merge=layout.at(r,c);
      if(merge && c!==merge.column) return '';
      const continuing=!!merge && r!==merge.row;
      const cellWidth=merge?widths.slice(c,c+merge.colSpan).reduce((sum,w)=>sum+w,0):width;
      const format = tableCellFormat(table.cellFormats,merge?.row??r,c);
      const rotation = format.textRotation === -90 ? 'btLr' : format.textRotation === 90 ? 'tbRl' : undefined;
      if (format.textRotation === 180 || format.textDirection !== 'auto') partial = true;
      const borderXml=(['top','left','bottom','right'] as const).map(side=>{
        const edge=format.borders?.[side];
        if(!edge) return '';
        // Suppress internal top/bottom borders of vertical merge continuations.
        if(merge && merge.rowSpan>1 && ((side==='top'&&continuing)||(side==='bottom'&&r<merge.row+merge.rowSpan-1))) return '<w:'+side+' w:val="nil"/>';
        if(edge.style==='none') return '<w:'+side+' w:val="nil"/>';
        const val=edge.style==='solid'?'single':edge.style;
        return '<w:'+side+' w:val="'+val+'" w:sz="'+Math.round((edge.widthPt??0.5)*8)+'" w:color="'+(edge.color??'#000000').slice(1)+'"/>';
      }).join('');
      const marginXml=(['top','left','bottom','right'] as const).map(side=>{
        const n=format.paddingPt?.[side];
        return n===undefined?'':'<w:'+side+' w:w="'+Math.round(n*20)+'" w:type="dxa"/>';
      }).join('');
      const properties = '<w:tcW w:w="'+cellWidth+'" w:type="dxa"/>'
        + (merge && merge.colSpan>1?'<w:gridSpan w:val="'+merge.colSpan+'"/>':'')
        + (merge && merge.rowSpan>1?'<w:vMerge w:val="'+(continuing?'continue':'restart')+'"/>':'')
        + (borderXml?'<w:tcBorders>'+borderXml+'</w:tcBorders>':'')
        + (format.backgroundColor?'<w:shd w:val="clear" w:color="auto" w:fill="'+format.backgroundColor.slice(1)+'"/>':'')
        + (marginXml?'<w:tcMar>'+marginXml+'</w:tcMar>':'')
        + (rotation ? '<w:textDirection w:val="'+rotation+'"/>' : '')
        + (format.verticalAlign?'<w:vAlign w:val="'+(format.verticalAlign==='middle'?'center':format.verticalAlign)+'"/>':'');
      const doc=continuing?undefined:tableCellDocument(table,r,c);
      const cellPath = prefix + r + ':' + c + '/';
      let paragraphIndex = 0, nestedIndex = 0;
      const ends = new Map<number, CellBoundary>();
      const nextFields = (): WordIndexFields | undefined => {
        if (continuing || !takeFields) return;
        const index = paragraphIndex++;
        const fields = takeFields(cellPath + index, through => {
          // Confirm both ends before opening a field. In particular a missing
          // final row must never turn the rest of the document into a cache.
          if (!doc?.content || !Number.isSafeInteger(through.paragraphs) || through.paragraphs < 1
              || !doc.content.every(p => p.type === 'paragraph')) return false;
          const last = index + through.paragraphs;
          const target = doc.content[last];
          if (!target || ends.has(last)) return false;
          const result = (target.content ?? []).flatMap(n => renderJsonNode(n, resolveNote))
            .map(run => 'kind' in run ? '\uFFFC' : run.text).join('');
          const offset = through.offset;
          if (result !== through.text || !Number.isSafeInteger(offset) || offset < 0 || offset > result.length
              || /[\uD800-\uDBFF]/.test(result.charAt(offset - 1))) return false;
          ends.set(last, { offset, closing: true, xml: '<w:r><w:fldChar w:fldCharType="end"/></w:r>' });
          return true;
        });
        const end = ends.get(index);
        if (!end) return fields;
        return { ...(fields ?? { entries: [], indexTypes: new Map<string, string>(), warnings }),
          cell: (text: string) => [...(fields?.cell?.(text) ?? []), end] };
      };
      const rich=doc?.content?.map(p=>{
        const nested=cellNestedTable(p);
        if(nested) return wordTable(nested,warnings,numbering,sourceStyles,resolveNote,Math.max(1,cellWidth),links,takeFields,cellPath + nestedIndex++ + '/');
        if(p.type==='orderedList'||p.type==='bulletList') return renderWordLists(JSON.stringify({type:'doc',content:[cellDocumentWithDefaults(p,format.horizontalAlign)]}),numbering,resolveNote,undefined,sourceStyles,undefined,links,nextFields)??'';
        const runs=renderParagraphRuns((p.content??[]).flatMap(n=>renderJsonNode(n,resolveNote)),
          run=>'kind' in run?wordNoteReference(run.kind,run.id,run.customMark):wordRun(run,undefined,{},links), nextFields());
        const properties=paragraphFormattingWordXml(effectiveCellParagraphAttrs(p.attrs,format.horizontalAlign));
        return '<w:p>'+(properties?'<w:pPr>'+properties+'</w:pPr>':'')+runs+'</w:p>';
      }).join('');
      const content = rich ?? (row[c] ?? '').split(/\r\n?|\n/).map(line=>{
        const runs = renderParagraphRuns([{text:line,semantics:[]}],
          run => 'kind' in run ? '' : run.text.split('\t').map(part=>wordStyledText(part)).join('<w:r><w:tab/></w:r>'), nextFields());
        const pPr=format.horizontalAlign?'<w:pPr><w:jc w:val="'+(format.horizontalAlign==='justify'?'both':format.horizontalAlign)+'"/></w:pPr>':'';
        return '<w:p>'+pPr+runs+'</w:p>';
      }).join('');
      return '<w:tc><w:tcPr>'+properties+'</w:tcPr>'+content+(content.endsWith('</w:tbl>')?'<w:p/>':'')+'</w:tc>';
    }).join('');
    const split=tableRowSplitPolicy(table,r);
    const height=tableRowHeight(table,r);
    const heightXml=height.mode==='auto'?'':'<w:trHeight w:val="'+Math.round(height.heightPt*20)+'" w:hRule="'+(height.mode==='exact'?'exact':'atLeast')+'"/>';
    const properties=(split==='keep'?'<w:cantSplit/>':'<w:cantSplit w:val="0"/>')+heightXml+(r<headerRows?'<w:tblHeader/>':'');
    return '<w:tr><w:trPr>'+properties+'</w:trPr>'+cells+'</w:tr>';
  }).join('');
  if (table.cells.some((_,r)=>tableRowHeight(table,r).mode==='exact')) warnings.push('Exact row heights in Word can clip overflowing text; review the target document.');
  if (partial) warnings.push('Some cell rotation or writing direction has no exact DOCX table mapping.');
  if (table.fontSizeReduction !== 0) warnings.push('DOCX table font reduction is not preserved.');
  const total = widths.reduce((sum,width)=>sum+width,0);
  return '<w:tbl><w:tblPr><w:tblW w:w="'+total+'" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>'+widths.map(width=>'<w:gridCol w:w="'+width+'"/>').join('')+'</w:tblGrid>'+rows+'</w:tbl>';
}

function paragraph(value: string, styleId?: string, suffix = ''): string {
  const pPr = styleId ? `<w:pPr><w:pStyle w:val="${xml(styleId)}"/></w:pPr>` : '';
  return `<w:p>${pPr}<w:r><w:t xml:space="preserve">${xml(value)}</w:t></w:r>${suffix}</w:p>`;
}

function authorParagraph(
  contributors: readonly OmiRenderedContributor[],
): string {
  const runs: string[] = [];
  contributors.forEach((contributor, contributorIndex) => {
    contributorNameParts(contributor).forEach((part, partIndex) => {
      if (partIndex > 0) runs.push(wordStyledText(' '));
      const styleId =
        part.kind === 'given'
          ? 'OMIAuthorGivenName'
          : part.kind === 'family'
            ? 'OMIAuthorFamilyName'
            : undefined;
      runs.push(wordStyledText(part.text, styleId));
    });
    if (contributorIndex < contributors.length - 1) {
      runs.push(wordStyledText(', '));
    }
  });
  return `<w:p><w:pPr><w:pStyle w:val="Author"/></w:pPr>${runs.join('')}</w:p>`;
}

function wordStyledText(value: string, styleId?: string): string {
  const rPr = styleId ? `<w:rPr><w:rStyle w:val="${xml(styleId)}"/></w:rPr>` : '';
  return `<w:r>${rPr}<w:t xml:space="preserve">${xml(value)}</w:t></w:r>`;
}

function richParagraph(runs: readonly WordInlinePart[], fields: WordIndexFields, content = '', sourceStyles?: SourceWordStyleRegistry,links?:WordHyperlinkRegistry,ranges: readonly WordBoundary[] = [], heading?: { level: number; number?: string }): string {
  let properties = '';
  let sourceParagraph: unknown;
  try {
    const root = JSON.parse(content) as NoteJsonNode;
    const paragraph = root.type === 'paragraph' ? root : root.content?.[0];
    if (paragraph?.type === 'paragraph') {
      sourceParagraph = paragraph.attrs?.omiWordParagraphStyle;
      const id = sourceStyles?.register(sourceParagraph);
      properties = (id ? `<w:pStyle w:val="${id}"/>` : '') + paragraphFormattingWordXml(paragraph.attrs);
    }
  } catch { /* Plain-text fallback has no local paragraph overrides. */ }
  const render=(run:WordInlinePart)=>'kind' in run ? wordNoteReference(run.kind,run.id,run.customMark) : wordRun(run,sourceStyles,sourceParagraph,links);
  const prefix = heading?.number ? wordStyledText(heading.number + ' ') : '';
  if (heading) properties = '<w:pStyle w:val="Heading' + heading.level + '"/>';
  const rendered = prefix + renderParagraphRuns(runs, render, fields, ranges);
  return `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ''}${rendered}</w:p>`;
}

interface WordIndexFields {
  cell?: (text: string) => CellBoundary[];
  sequences?: OmiBlock['wordSequences'];
  entries: readonly OmiIndexEntry[];
  indexTypes: ReadonlyMap<string, string>;
  warnings: string[];
}

/** Share one boundary pass so fields and bookmark ranges can coexist inside
 * a formatted run. Never split a note reference, a native field or a surrogate pair. */
function renderParagraphRuns(
  runs: readonly WordInlinePart[],
  render: (run: WordInlinePart) => string,
  fields?: WordIndexFields,
  ranges: readonly WordBoundary[] = [],
): string {
  if (!fields?.cell && !ranges.length && !fields?.entries.length && !fields?.sequences?.length) return runs.map(render).join('');
  const events = [...ranges];
  if (fields?.cell) events.push(...fields.cell(runs.map(run => 'kind' in run ? '\uFFFC' : run.text).join('')));
  let suffix = '';
  if (fields && (fields.entries.length || fields.sequences?.length)) {
    const text = runs.map(run => 'kind' in run ? '\uFFFC' : run.text).join('');
    for (const entry of fields.entries) {
      const field = renderWordIndexEntryFields([entry], fields.indexTypes);
      const marker = entry.source?.wordMarker;
      const offset = marker && resolveWordIndexMarker(text, marker);
      if (typeof offset === 'number' && !/[\uD800-\uDBFF]/.test(text.charAt(offset - 1))) {
        events.push({ offset, closing: false, xml: field });
      } else {
        if (marker) fields.warnings.push('A Word XE position no longer matches the text. Its field was retained at paragraph end.');
        suffix += field;
      }
    }
    if (fields.sequences?.length) {
      for (const { start, end, instruction } of resolveSequenceRanges(fields.sequences, text, fields.warnings)) {
        // Preserve the cached result and all source run formatting. Do not
        // cross another field or cut a bookmark / index marker in half.
        let pos = 0;
        const overlaps = runs.some(run => {
          const from = pos;
          pos += 'kind' in run ? 1 : run.text.length;
          return from < end && pos > start && ('kind' in run || !!run.wordField || !!run.link);
        });
        if (overlaps || events.some(e => e.offset > start && e.offset < end)) {
          fields.warnings.push('A Word SEQ field overlaps another field. The visible caption was retained.');
          continue;
        }
        const tag = '<w:fldSimple w:instr=" ' + xml(instruction) + ' " w:dirty="true"';
        events.push({ offset: start, closing: false, xml: tag + (start === end ? '/>' : '>') });
        if (end > start) events.unshift({ offset: end, closing: true, xml: '</w:fldSimple>' });
      }
    }
  }
  events.sort((a, b) => a.offset - b.offset || Number(b.closing) - Number(a.closing));
  let offset = 0, index = 0, output = '', skipUntil = 0, formatting = '';
  for (const run of runs) {
    const end = offset + ('kind' in run ? 1 : run.text.length);
    let cursor = Math.max(offset, skipUntil);
    const emitTo = (position: number) => {
      if (position <= cursor) return;
      if ('kind' in run || run.wordField) {
        if (position < end) fields?.warnings.push('An XE field inside a native reference was placed after that reference.');
        output += render(run);
        cursor = end;
      } else {
        let fragment = render({ ...run, text: run.text.slice(cursor - offset, position - offset) });
        if (formatting) fragment = fragment.includes('</w:rPr>') ? fragment.replace('</w:rPr>', formatting + '</w:rPr>')
          : fragment.replace('<w:r>', '<w:r><w:rPr>' + formatting + '</w:rPr>');
        output += fragment;
        cursor = position;
      }
    };
    while (index < events.length && events[index]!.offset <= end) {
      const event = events[index++]!;
      emitTo(event.offset);
      output += event.xml;
      if (event.formatting !== undefined) formatting = event.formatting;
      if (event.replaceTo !== undefined) {
        skipUntil = Math.max(skipUntil, event.replaceTo);
        cursor = Math.max(cursor, skipUntil);
      }
    }
    emitTo(end);
    offset = end;
  }
  return output + events.slice(index).map(event => event.xml).join('') + suffix;
}

type WordNoteKind = 'footnote' | 'endnote';
type WordNoteBody = {
  id: number;
  body: NoteJsonNode;
  bookmarks?: Array<WordRangeEntry & { paragraphIndex: number }>;
  customMark?: '*';
  funding?: boolean;
  indexEntries?: OmiIndexEntry[];
};
type NativeWordNoteReference={kind:WordNoteKind;id:number;customMark?:'*'};
type NativeWordField=WordCrossReferenceField&{name:string};
type ResolveWordCrossReference=(id:string)=>NativeWordField|undefined;
type WordTextRun = OmiInlineRun & { wordField?: NativeWordField; pageBreak?: boolean; paragraphEnd?: boolean };
type WordInlinePart = WordTextRun | NativeWordNoteReference;
type WordNoteReference = NativeWordNoteReference | OmiInlineRun;

function wordNoteReference(kind: WordNoteKind, id: number, customMark?:'*'): string {
  const element = kind === 'footnote' ? 'footnoteReference' : 'endnoteReference';
  const styleId = kind === 'footnote' ? 'FootnoteReference' : 'EndnoteReference';
  return `<w:r><w:rPr><w:rStyle w:val="${styleId}"/></w:rPr><w:${element} w:id="${id}"${customMark?' w:customMarkFollows="1"':''}/>${customMark?'<w:t>*</w:t>':''}</w:r>`;
}

function renderWordContent(
  content: string,
  resolveNote: (noteId: string) => WordNoteReference | undefined,
  resolveCrossReference?:ResolveWordCrossReference,
): WordInlinePart[] {
  try {
    const runs = renderJsonNode(JSON.parse(content) as NoteJsonNode, resolveNote,resolveCrossReference);
    const last = runs.at(-1);
    if (last && !('kind' in last) && last.paragraphEnd) runs.pop();
    return runs;
  } catch {
    return extractOmiInlineRuns(content);
  }
}

function renderJsonContent(document: NoteJsonNode, links: WordHyperlinkRegistry, fields: WordIndexFields,
  bookmarks: WordRangeEntry[] = []): string {
  const runs = renderJsonNode(document);
  const last = runs.at(-1);
  if (last && !('kind' in last) && last.paragraphEnd) runs.pop();
  const text = bookmarks.length ? runs.map(run => 'kind' in run ? '\uFFFC' : run.text).join('') : '';
  const ranges = bookmarks.filter(item => item.range.text === text);
  if (ranges.length !== bookmarks.length) fields.warnings.push('A Word note bookmark no longer matches its text. Its range was omitted.');
  const events = ranges.flatMap(item => [
    { offset: item.range.start, closing: false, xml: bookmarkTag(item, false) },
    { offset: item.range.end, closing: true, xml: bookmarkTag(item, true) },
  ]);
  return renderParagraphRuns(runs, run => 'kind' in run ? '' : wordRun(run, undefined, undefined, links), fields, events);
}

function renderJsonNode(
  node: NoteJsonNode,
  resolveNote?: (noteId: string) => WordNoteReference | undefined,
  resolveCrossReference?:ResolveWordCrossReference,
): WordInlinePart[] {
  if (typeof node.text === 'string') {
    return [{
      text: node.text,
      semantics: semanticKindsFromMarks(node.marks),
      language: inlineLanguageFromMarks(node.marks),
      link:inlineLinkFromMarks(node.marks),
      linkTitle:inlineLinkTitleFromMarks(node.marks),
      sourceFontFamily: inlineSourceFontFamilyFromMarks(node.marks),
      sourceWordStyle: inlineSourceWordStyle(node.marks),
      directFormatting: directFormattingFromMarks(node.marks),
    }];
  }
  if (node.type === 'hardBreak') return [{ text: '\n', semantics: [], pageBreak: node.attrs?.omiBreakType === 'page' }];
  if (node.type === 'omiTab') return [{ text: '\t', semantics: [] }];
  if (node.type === 'omiNote') {
    const id = node.attrs?.noteId;
    const reference = typeof id === 'string' ? resolveNote?.(id) : undefined;
    if (reference) return [reference];
    const label = node.attrs?.label;
    return typeof label === 'string' ? [{ text: label, semantics: [] }] : [];
  }
  if (node.type === 'omiCitation' || node.type === 'omiCrossReference') {
    const id=node.attrs?.crossReferenceId;
    const field=node.type==='omiCrossReference'&&typeof id==='string'?resolveCrossReference?.(id):undefined;
    if(field)return [{text:field.cachedLabel,semantics:[],wordField:field}];
    const label = node.attrs?.label;
    return typeof label === 'string' ? [{ text: label, semantics: [] }] : [];
  }
  const children = (node.content ?? []).flatMap((child) => renderJsonNode(child, resolveNote,resolveCrossReference));
  if ((node.type === 'paragraph' || node.type === 'blockquote' || node.type === 'codeBlock') && children.length) {
    const last = children.at(-1)!;
    if ('kind' in last || !last.paragraphEnd) children.push({ text: '\n', semantics: [], paragraphEnd: true });
  }
  return children;
}

function renderWordNotes(
  kind: WordNoteKind, notes: readonly WordNoteBody[], allowContinuation: boolean,
  links: WordHyperlinkRegistry, indexTypes: ReadonlyMap<string, string>, warnings: string[],
): string {
  const root = kind === 'footnote' ? 'footnotes' : 'endnotes';
  const item = kind === 'footnote' ? 'footnote' : 'endnote';
  const reference = kind === 'footnote' ? 'footnoteRef' : 'endnoteRef';
  const separator = kind === 'footnote' ? 'footnote' : 'endnote';
  const notesXml = notes.map(note=>{
    const paragraphs:NoteJsonNode[]=[];
    // Keep actual paragraph boundaries, including blank paragraphs. Other
    // structures retain the existing text projection rather than losing text.
    const collect=(node:NoteJsonNode)=>{
      if(node.type==='doc'||node.type==='blockquote'){for(const child of node.content??[])collect(child);}
      else paragraphs.push(node);
    };
    collect(note.body);
    if(!paragraphs.length)paragraphs.push({type:'paragraph'});
    // Retain original spacing for indexed Word notes across repeated exports.
    const indexedFirst = note.indexEntries?.some(e => e.noteTarget?.paragraphIndex === 0 && e.source?.wordMarker);
    const bookmarks = new Map<number, WordRangeEntry[]>();
    for (const item of note.bookmarks ?? []) {
      if (item.paragraphIndex >= paragraphs.length) {
        warnings.push('A Word note bookmark paragraph is missing. Its range was omitted.');
        continue;
      }
      const ranges = bookmarks.get(item.paragraphIndex) ?? [];
      ranges.push(item);
      bookmarks.set(item.paragraphIndex, ranges);
    }
    const prefixSpace = indexedFirst || bookmarks.has(0) || /^\s/.test(paragraphs[0]?.content?.[0]?.text ?? '') ? '' : '<w:r><w:t xml:space="preserve"> </w:t></w:r>';
    const marker=`<w:r><w:rPr><w:rStyle w:val="${kind==='footnote'?'FootnoteReference':'EndnoteReference'}"/></w:rPr>${note.customMark?'<w:t>*</w:t>':`<w:${reference}/>`}</w:r>${prefixSpace}`;
    const fields = new Map<number, OmiIndexEntry[]>();
    for (const entry of note.indexEntries ?? []) {
      let position = entry.noteTarget!.paragraphIndex;
      let field = entry;
      if (!Number.isInteger(position) || position < 0 || position >= paragraphs.length) {
        warnings.push('An indexed note paragraph is missing. Its XE field was retained at the end of the same note.');
        position = paragraphs.length - 1;
        field = entry.source ? { ...entry, source: { ...entry.source, wordMarker: undefined } } : entry;
      }
      const bucket = fields.get(position) ?? [];
      bucket.push(field);
      fields.set(position, bucket);
    }
    const content=paragraphs.map((p,index)=>{
      const attrs={...p.attrs};
      if(kind==='footnote'){
        if(attrs.omiKeepLines===undefined)attrs.omiKeepLines=!allowContinuation;
        if(!allowContinuation&&index<paragraphs.length-1&&attrs.omiKeepNext===undefined)attrs.omiKeepNext=true;
      }
      return `<w:p><w:pPr><w:pStyle w:val="${note.funding?'FundingNote':kind==='footnote'?'FootnoteText':'EndnoteText'}"/>${paragraphFormattingWordXml(attrs)}</w:pPr>${index===0?marker:''}${renderJsonContent(p, links, { entries: fields.get(index) ?? [], indexTypes, warnings }, bookmarks.get(index))}</w:p>`;
    }).join('');
    return `<w:${item} w:id="${note.id}">${content}</w:${item}>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:${root} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14"><w:${separator} w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:${separator}><w:${separator} w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:${separator}>${notesXml}</w:${root}>`;
}

function noteParagraphStyle(id: string, name: string): string {
  return `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:qFormat/></w:style>`;
}

function wordRun(run: WordTextRun, sourceStyles?: SourceWordStyleRegistry, sourceParagraph?: unknown,links?:WordHyperlinkRegistry): string {
  if (run.pageBreak) return '<w:r><w:br w:type="page"/></w:r>';
  if(run.wordField){
    const field=normalizeWordCrossReferenceField({kind:run.wordField.kind,cachedLabel:run.wordField.cachedLabel,...(run.wordField.hyperlink!==undefined?{hyperlink:run.wordField.hyperlink}:{})});
    const name=run.wordField.name;
    if(field?.kind==='HYPERLINK'&&/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(name))return '<w:hyperlink w:anchor="'+name+'"><w:r><w:t xml:space="preserve">'+xml(field.cachedLabel)+'</w:t></w:r></w:hyperlink>';
    if(field&&/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(name))return '<w:fldSimple w:instr=" '+field.kind+' '+name+(field.hyperlink?' \\h':'')+' "><w:r><w:t xml:space="preserve">'+xml(field.cachedLabel)+'</w:t></w:r></w:fldSimple>';
  }
  const imported = sourceStyles?.register(run.sourceWordStyle);
  const styleId = imported ?? (sourceParagraph ? undefined : wordCharacterStyleId(run.semantics));
  const paragraphStyle = resolveSourceStyle(sourceParagraph);
  const characterStyle = resolveSourceStyle(run.sourceWordStyle);
  const inheritedBold = Boolean(paragraphStyle.bold) !== Boolean(characterStyle.bold);
  const inheritedItalic = Boolean(paragraphStyle.italic) !== Boolean(characterStyle.italic);
  const lang = run.language
    ? `<w:lang w:val="${xml(run.language)}"/>`
    : '';
  // A named character style represents only one semantic (or strong+emphasis).
  // Write the remaining semantics as direct Word properties rather than losing them.
  const styleSemantics = styleId === 'OMIStrongEmphasis'
    ? ['strong', 'emphasis']
    : run.semantics.filter((kind) => WORD_STYLE_IDS[kind] === styleId);
  const extras = run.semantics.filter((kind) => !styleSemantics.includes(kind));
  const properties: Partial<Record<OmiInlineSemanticKind, string>> = {
    strong: '<w:b/>',
    emphasis: '<w:i/>',
    strike: '<w:strike/>',
    underline: '<w:u w:val="single"/>',
    'small-caps': '<w:smallCaps/>',
    superscript: '<w:vertAlign w:val="superscript"/>',
    subscript: '<w:vertAlign w:val="subscript"/>',
  };
  const family = run.sourceFontFamily || (extras.includes('code') ? 'Courier New' : undefined);
  const font = family ? `<w:rFonts w:ascii="${xml(family)}" w:hAnsi="${xml(family)}"/>` : '';
  const direct = extras.filter(kind => kind !== 'underline' || !run.directFormatting?.underlineStyle).map((kind) => properties[kind] ?? '').join('')
    + (inheritedBold && !run.semantics.includes('strong') ? '<w:b w:val="0"/>' : '')
    + (inheritedItalic && !run.semantics.includes('emphasis') ? '<w:i w:val="0"/>' : '')
    + directFormattingWordXml(run.directFormatting ?? {})
    + ((paragraphStyle.color || characterStyle.color) && !run.directFormatting?.omiTextColor ? '<w:color w:val="auto"/>' : '');
  const rPr = styleId || lang || font || direct
    ? `<w:rPr>${styleId ? `<w:rStyle w:val="${styleId}"/>` : ''}${font}${direct}${lang}</w:rPr>`
    : '';

  const content=run.text
    .split(/([\n\t])/)
    .filter((part) => part.length > 0)
    .map((part) => {
      if (part === '\n') return `<w:r>${rPr}<w:br/></w:r>`;
      if (part === '\t') return `<w:r>${rPr}<w:tab/></w:r>`;
      return `<w:r>${rPr}<w:t xml:space="preserve">${xml(part)}</w:t></w:r>`;
    })
    .join('');
  return links?.wrap(run.link,run.linkTitle,content)??content;
}

function groupIndexEntries(entries: readonly OmiIndexEntry[]) {
  const byBlock = new Map<string, OmiIndexEntry[]>();
  const byNote = new Map<string, OmiIndexEntry[]>();
  for (const entry of entries) {
    if (entry.relation && entry.relation !== 'location') continue;
    // A note's main-text reference is for navigation only. Never fall back to
    // publishing its fields in the body if the note is absent or private.
    const target = entry.noteTarget ? entry.noteTarget.noteId : entry.targetBlockId;
    if (!target) continue;
    const group = entry.noteTarget ? byNote : byBlock;
    const bucket = group.get(target) ?? [];
    bucket.push(entry);
    group.set(target, bucket);
  }
  return { byBlock, byNote };
}

/** Word has one-character index type selectors; reserve I for the default. */
function wordIndexTypes(manuscript:OmiManuscript,warnings:string[]):Map<string,string>{
  const result=new Map<string,string>(),used=new Set(['I']);
  const keys=new Set([...(manuscript.indexDefinitions??[]).map(d=>d.id),...(manuscript.indexEntries??[]).map(e=>e.indexId),...(manuscript.generatedIndexes??[]).map(e=>e.indexId)].filter((id):id is string=>Boolean(id&&id!==DEFAULT_INDEX_ID)));
  for(const key of keys){
    const original=manuscript.indexDefinitions?.find(d=>d.id===key)?.wordType?.toUpperCase();
    if(original&&/^[A-Z]$/.test(original)&&!used.has(original)){result.set(key,original);used.add(original);}
  }
  for(const key of keys){
    if(result.has(key))continue;
    const type=[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find(letter=>!used.has(letter));
    if(!type){warnings.push('Word index type capacity exceeded; extra index fields omitted.');continue;}
    result.set(key,type);used.add(type);
  }
  return result;
}

export function renderWordIndexEntryFields(entries: readonly OmiIndexEntry[],types?:ReadonlyMap<string,string>): string {
  return entries.map((entry) => {
    const term=entry.terms.map(item=>item.trim()).filter(Boolean).map(item=>escapeWordFieldTerm(item, true)).join(':');
    if(!term)return '';
    const type=types?.get(entry.indexId??DEFAULT_INDEX_ID);
    if(types&&entry.indexId&&entry.indexId!==DEFAULT_INDEX_ID&&!type)return '';
    const instruction=' XE "'+term+'"'+(type?' \\f "'+type+'"':'')+(entry.sortKey?' \\y "'+escapeWordFieldTerm(entry.sortKey)+'"':'')+' ';
    if(entry.source?.fieldForm==='simple')return '<w:fldSimple w:instr="'+xml(instruction)+'"/>';
    return `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${xml(instruction)}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  }).join('');
}

export function renderWordGeneratedIndexField(locale = 'en',index?:OmiGeneratedIndex,type?:string): string {
  const columns=index?.wordColumns;
  const instruction=' INDEX'+(type&&/^[A-Z]$/.test(type)?' \\f "'+type+'"':'')+(typeof columns==='number'&&Number.isInteger(columns)&&columns>=1&&columns<=4?' \\c "'+columns+'"':'')+' ';
  if(index?.source?.fieldForm==='simple')return '<w:p><w:fldSimple w:instr="'+xml(instruction)+'" w:dirty="true"><w:r><w:t/></w:r></w:fldSimple></w:p>';
  const placeholder = locale.toLowerCase().startsWith('hu')
    ? 'A névmutató oldalszámai a dokumentum megnyitásakor frissülnek.'
    : locale.toLowerCase().startsWith('de')
      ? 'Die Seitenzahlen des Registers werden beim Öffnen aktualisiert.'
      : 'Index page numbers update when the document is opened.';
  return `<w:p><w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve">${xml(instruction)}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t xml:space="preserve">${xml(placeholder)}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
}

function escapeWordFieldTerm(value: string, escapeHierarchySeparator = false): string {
  // Escape original characters in one pass so inserted backslashes are never
  // escaped again. Only literal colons within XE terms need escaping.
  return value.replace(escapeHierarchySeparator ? /[\\":]/g : /[\\"]/g, character => '\\' + character);
}

function wordCharacterStyleId(semantics: readonly OmiInlineSemanticKind[]): string | undefined {
  if (semantics.includes('strong') && semantics.includes('emphasis')) return 'OMIStrongEmphasis';
  const priority: OmiInlineSemanticKind[] = [
    'emphasis', 'strong', 'small-caps', 'superscript', 'subscript', 'underline', 'strike', 'code',
  ];
  const selected = priority.find((kind) => semantics.includes(kind));
  return selected ? WORD_STYLE_IDS[selected] : undefined;
}

const WORD_STYLE_IDS: Record<OmiInlineSemanticKind, string> = {
  emphasis: 'OMIEmphasis',
  strong: 'OMIStrong',
  strike: 'OMIStrike',
  underline: 'OMIUnderline',
  'small-caps': 'OMISmallCaps',
  superscript: 'OMISuperscript',
  subscript: 'OMISubscript',
  code: 'OMICode',
};

function characterStylesXml(): string {
  return [
    characterStyle('OMIEmphasis', 'OMI Emphasis', '<w:i/>'),
    characterStyle('OMIStrong', 'OMI Strong', '<w:b/>'),
    characterStyle('OMIStrongEmphasis', 'OMI Strong Emphasis', '<w:b/><w:i/>'),
    characterStyle('OMIStrike', 'OMI Strike', '<w:strike/>'),
    characterStyle('OMIUnderline', 'OMI Underline', '<w:u w:val="single"/>'),
    characterStyle('OMISmallCaps', 'OMI Small Caps', '<w:smallCaps/>'),
    characterStyle('OMISuperscript', 'OMI Superscript', '<w:vertAlign w:val="superscript"/>'),
    characterStyle('OMISubscript', 'OMI Subscript', '<w:vertAlign w:val="subscript"/>'),
    characterStyle('OMICode', 'OMI Code', '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/>'),
    characterStyle('OMIAuthorGivenName', 'OMI Author Given Name', ''),
    characterStyle('OMIAuthorFamilyName', 'OMI Author Family Name', ''),
  ].join('');
}

function characterStyle(id: string, name: string, properties: string): string {
  return `<w:style w:type="character" w:customStyle="1" w:styleId="${id}"><w:name w:val="${xml(name)}"/><w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="10"/><w:qFormat/><w:rPr>${properties}</w:rPr></w:style>`;
}

function style(id: string, name: string, size: number, bold: boolean): string {
  return `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:qFormat/><w:rPr>${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/></w:rPr></w:style>`;
}

function headingStyle(level: number): string {
  const size = Math.max(22, 32 - (level - 1) * 2);
  return `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:outlineLvl w:val="${level - 1}"/><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
}

function blockPlainText(block: OmiBlock): string {
  if (block.visual) {
    const caption = 'caption' in block.visual ? block.visual.caption : undefined;
    const label = block.visual.kind.charAt(0).toUpperCase() + block.visual.kind.slice(1);
    return [caption?.trim() ? `[${label}: ${caption.trim()}]` : `[${label}]`, visualTextBoxText(block.visual)].filter(Boolean).join('\n');
  }
  const runs = extractOmiInlineRuns(block.content);
  if (runs.length) return runs.map((run) => run.text).join('').replace(/\s+/g, ' ').trim();
  // The importer can leave an empty paragraph after the last heading when
  // a generated field was its only child. Do not emit the editor JSON as text.
  if (/^\s*\{/.test(block.content)) {
    try { if (JSON.parse(block.content)?.type === 'doc') return ''; }
    catch { /* Retain legacy plain text beginning with a brace. */ }
  }
  return block.content.trim();
}

function localizedLabel(locale: string, key: 'abstract' | 'keywords' | 'notes' | 'unanchoredNotes'): string {
  const language = locale.toLowerCase().split(/[-_]/)[0];
  const labels = language === 'hu'
    ? { abstract: 'Absztrakt', keywords: 'Kulcsszavak', notes: 'Jegyzetek', unanchoredNotes: 'Horgony nélküli jegyzetek' }
    : language === 'de'
      ? { abstract: 'Zusammenfassung', keywords: 'Schlüsselwörter', notes: 'Anmerkungen', unanchoredNotes: 'Nicht verankerte Anmerkungen' }
      : { abstract: 'Abstract', keywords: 'Keywords', notes: 'Notes', unanchoredNotes: 'Unanchored notes' };
  return labels[key];
}

function localizedIndexLabel(locale: string): string {
  const language = locale.toLowerCase().split(/[-_]/)[0];
  return language === 'hu' ? 'Névmutató' : language === 'de' ? 'Personenregister' : 'Name index';
}

function xml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function fileStem(manuscript: Pick<OmiManuscript, 'title' | 'id'>): string {
  return manuscript.title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 72) || manuscript.id || 'manuscript';
}
