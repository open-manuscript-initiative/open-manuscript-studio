import { visualWriter } from './latexVisualLinks';
import { crossIndex, crossReferenceSource, type CrossIndex, type LatexDestination } from '../model/latexCrossReferences';
import { noteMath } from '../model/latexNoteContent';
import { bodyCitationSource } from '../model/latexCitations';
import { noteBibliography } from '../model/latexNoteBibliography';
import { publicationSemanticLossDiagnostics, semanticLossWarnings, type PublicationSemanticLoss } from '../model/publicationSemanticLoss';
import { writeFootnote } from './latexFootnotes';
import { collectNoteAnchors } from '../model/notes';
import { publicPublicationManuscript } from '../model/publicationAnnotations';
import {
  extractOmiInlineRuns,
  type OmiInlineRun,
  type OmiInlineSemanticKind,
} from '../model/inlineSemantics';
import { buildPublicationRenderingContext, type OmiRenderedSection } from '../model/publicationRendering';
import { resolvePublicationProfile } from '../model/publicationProfile';
import type { OmiManuscript } from '../types/omi';
import { blockPlainText, exportFileStem, localizedPublicationLabel } from './exportTextUtils';
import { escapeLatexText, escapeLatexUrl, latexCitationPreview, latexStrikeSupport } from './latexEscaping';

export interface LatexExportResult {
  text: string;
  blob: Blob;
  fileName: string;
  semanticLosses: PublicationSemanticLoss[];
  warnings: string[];
}

export function buildLatexExport(manuscript: OmiManuscript): LatexExportResult {
  manuscript = publicPublicationManuscript(manuscript);
  const context = buildPublicationRenderingContext(manuscript, resolvePublicationProfile(manuscript));
  const bibliography = noteBibliography(manuscript.bibliographicRecords, manuscript.citationStyle, manuscript.locale, manuscript.citations);
  const body: string[] = [];
  const destinations: LatexDestination[] = [];
  function scan(sections: OmiRenderedSection[]) {
    for (const section of sections) {
      destinations.push({ id: section.id, kind: 'section' });
      for (const { id, visual } of section.blocks) {
        if (visual?.kind === 'image') destinations.push({ id, kind: 'figure' });
        if (visual?.kind === 'table' && visual.cells.length && visual.cells[0]?.length &&
            visual.cells.every(row => row.length === visual.cells[0]!.length)) destinations.push({ id, kind: 'table' });
        if (visual?.kind === 'equation' && visual.notation === 'latex' && visual.source.length <= 16384 &&
            noteMath(visual.source, true)) destinations.push({ id, kind: 'equation' });
      }
      scan(section.children);
    }
  }
  if (manuscript.crossReferences?.length || manuscript.namedAnchors?.length) scan(context.sections);
  const links = crossIndex(manuscript, destinations);
  const footnotes = publicationFootnotes(manuscript, context.sections, links);
  const semanticLosses = publicationSemanticLossDiagnostics(manuscript, 'LaTeX')
    .filter(loss => loss.code !== 'note-role-projected-as-text' || !footnotes.has(loss.targetId));
  const label = (id: string) => links.keys.has(id) ? '\\label{' + links.keys.get(id) + '}' : '';

  if (context.abstract) {
    body.push('\\begin{abstract}', escapeLatexText(context.abstract), '\\end{abstract}', '');
  }
  if (context.keywords.length) {
    body.push(`\\noindent\\textbf{${escapeLatexText(localizedPublicationLabel(context.locale, 'keywords'))}:} ${context.keywords.map(escapeLatexText).join('; ')}`, '');
  }

  const renderSections = (sections: typeof context.sections) => {
    for (const section of sections) {
      const command = sectionCommand(section.depth);
      if (section.title.trim() || label(section.id)) body.push(`\\${command}{${escapeLatexText(section.title)}}` + label(section.id));
      for (const block of section.blocks) {
        // A continuous manuscript stores its title as the first heading
        // block too. Do not typeset that same heading a second time.
        if (block === section.blocks[0] && block.type === 'heading' && blockPlainText(block) === section.title.trim()) continue;
        const tag = label(block.id);
        const visual = block.visual;
        if (tag && visual?.kind === 'equation') {
          body.push('\\begin{equation}', visual.source, tag, '\\end{equation}', '');
          continue;
        }
        if (visual?.kind === 'table' && (tag || visual.latexLinks?.length)) {
          const writer = visualWriter(visual.latexLinks, block.id, links);
          body.push('\\begin{table}[htbp]', '\\begin{tabular}{' + 'l'.repeat(visual.cells[0]!.length) + '}',
            ...visual.cells.map((row, i) => row.map((value, j) => writer.write(value, i + ':' + j)).join(' & ') + ' \\\\'),
            '\\end{tabular}', '\\caption{' + writer.write(visual.caption ?? '', 'caption') + '}' + tag, '\\end{table}', '');
          continue;
        }
        if (visual?.kind === 'image' && (tag || visual.latexLinks?.length)) {
          const writer = visualWriter(visual.latexLinks, block.id, links);
          // A single .tex download has no binary attachments. The project
          // ZIP exporter supplies the real file at this same destination.
          body.push('\\begin{figure}[htbp]', '\\centering\\fbox{' + escapeLatexText(visual.alt) + '}',
            '\\caption{' + writer.write(visual.caption ?? '', 'caption') + '}' + tag, '\\end{figure}', '');
          continue;
        }
        const runs = block.visual ? [] : extractOmiInlineRuns(block.content, true);
        if (runs.length) body.push(renderLatexRuns(runs, footnotes, block.id, bibliography, links), '');
        else {
          const text = blockPlainText(block);
          if (text) body.push(escapeLatexText(text), '');
        }
      }
      renderSections(section.children);
    }
  };
  renderSections(context.sections);

  if (manuscript.annotations.length && !footnotes.size) {
    body.push(`\\section*{${escapeLatexText(localizedPublicationLabel(context.locale, 'notes'))}}`);
    body.push('\\begin{enumerate}');
    manuscript.annotations.forEach((note) => body.push(`\\item ${escapeLatexText(note.body)}`));
    body.push('\\end{enumerate}', '');
  }

  const authors = context.contributors.map((item) => escapeLatexText(item.displayName)).join(' \\and ');
  const title = context.subtitle ? `${escapeLatexText(context.title)}\\\\{\\large ${escapeLatexText(context.subtitle)}}` : escapeLatexText(context.title);
  const language = context.locale.toLowerCase().split(/[-_]/)[0];
  const babel = language === 'hu' ? 'magyar' : language === 'de' ? 'ngerman' : 'english';

  const text = [
    '% Generated by Open Manuscript Studio',
    '\\documentclass[11pt,a4paper]{article}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage[T1]{fontenc}',
    '\\IfFileExists{lmodern.sty}{\\usepackage{lmodern}}{}',
    `\\usepackage[${babel}]{babel}`,
    '\\usepackage{microtype}',
    '\\usepackage{hyperref}',
    '\\usepackage{graphicx}',
    '\\usepackage{amsmath}',
    ...(body.some(line => /\\[cC]ref\{/.test(line)) ? ['\\usepackage{cleveref}'] : []),
    latexStrikeSupport,
    latexCitationPreview,
    '\\providecommand{\\uline}[1]{\\underline{#1}}',
    '\\usepackage{relsize}',
    `\\title{${title}}`,
    authors ? `\\author{${authors}}` : '\\author{}',
    '\\date{}',
    '\\begin{document}',
    '\\maketitle',
    '',
    ...body,
    '\\end{document}',
    '',
  ].join('\n');

  return {
    semanticLosses,
    warnings: semanticLossWarnings(semanticLosses),
    text,
    blob: new Blob([text], { type: 'application/x-tex;charset=utf-8' }),
    fileName: `${exportFileStem(manuscript)}.tex`,
  };
}

// A mixed or incomplete note series still uses the disclosed list fallback.
// Switching only some anchors to TeX counters would corrupt the other labels.
function publicationFootnotes(manuscript: OmiManuscript, sections: OmiRenderedSection[], links: CrossIndex) {
  const result = new Map<string, string>();
  if (!manuscript.annotations.length) return result;
  const notes = new Map(manuscript.annotations.map(note => [note.id, note]));
  const anchors = collectNoteAnchors(manuscript);
  if (anchors.length !== notes.size || notes.size !== manuscript.annotations.length) return result;
  // Some table cells, child blocks and legacy anchors have no inline run
  // in this adapter. Never suppress the list unless every body will appear.
  const rendered = new Set<string>();
  function visit(items: OmiRenderedSection[]) {
    for (const section of items) {
      for (const block of section.blocks) {
        if (block.visual || !block.content.includes('omiNote')) continue;
        for (const run of extractOmiInlineRuns(block.content)) {
          if (run.noteId && notes.get(run.noteId)?.targetBlockId === block.id) rendered.add(run.noteId);
        }
      }
      visit(section.children);
    }
  }
  visit(sections);
  if (rendered.size !== notes.size) return result;
  const bibliography = noteBibliography(manuscript.bibliographicRecords);
  for (const anchor of anchors) {
    const note = notes.get(anchor.noteId);
    if (!note || result.has(note.id) || note.anchorId !== anchor.anchorId || anchor.kind !== 'footnote' ||
        note.targetBlockId !== anchor.blockId) return new Map<string, string>();
    const value = writeFootnote(note, bibliography, links);
    if (!value) return new Map<string, string>();
    result.set(note.id, value.linked);
  }
  return result;
}

function renderLatexRuns(runs: readonly OmiInlineRun[], footnotes: ReadonlyMap<string, string>, block: string,
  bibliography: ReturnType<typeof noteBibliography>, links: CrossIndex): string {
  return runs.map((run, i) => {
    if (run.crossReference) {
      const source = crossReferenceSource(run.crossReference, block, links);
      if (source) return source;
    }
    if (run.citation) {
      const citation = bodyCitationSource(run.citation, block, bibliography);
      if (citation) return citation;
    }
    if (run.noteId && footnotes.has(run.noteId)) return footnotes.get(run.noteId);
    if (run.text === '\n') return '\\\\ ';
    // A final paragraph separator can coalesce with the last text run.
    // The block writer has already supplied the inter-paragraph blank line.
    let value = escapeLatexText(i === runs.length - 1 ? run.text.replace(/\n$/, '') : run.text);
    for (const semantic of run.semantics) {
      value = wrapSemantic(value, semantic);
    }
    if (run.link) value = `\\href{${escapeLatexUrl(run.link)}}{${value}}`;
    return value;
  }).join('');
}

function wrapSemantic(value: string, semantic: OmiInlineSemanticKind): string {
  switch (semantic) {
    case 'strong': return `\\textbf{${value}}`;
    case 'emphasis': return `\\emph{${value}}`;
    case 'strike': return `\\sout{${value}}`;
    case 'underline': return `\\uline{${value}}`;
    case 'small-caps': return `\\textsc{${value}}`;
    case 'superscript': return `\\textsuperscript{${value}}`;
    case 'subscript': return `\\textsubscript{${value}}`;
    case 'code': return `\\texttt{${value}}`;
  }
}

function sectionCommand(depth: number): string {
  if (depth <= 0) return 'section';
  if (depth === 1) return 'subsection';
  if (depth === 2) return 'subsubsection';
  return 'paragraph';
}