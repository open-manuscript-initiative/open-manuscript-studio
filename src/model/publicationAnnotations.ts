import { privateLatexSource } from '../../scripts/code-tools/privateArchive.mjs';
import { tableCellDocument, tableCellPlainText, parseTableCellContent, cellNestedTable } from './tableLayout';
import type { OmiAnnotation, OmiManuscript, OmiTableBlockData } from '../types/omi';
import { publicManuscriptExtensions } from './manuscriptImportOrigin';
import { normalizeDirectValue } from './directFormatting';
import { noteBodyPlainText, type NoteJsonNode } from './noteRichText';
import { mapManuscriptBlocks } from './manuscriptTreeTraversal';

/** Workflow visibility and hidden provenance are never public publication notes. */
export function isPublicPublicationNote(annotation: OmiAnnotation): boolean {
  return annotation.type === 'note' && annotation.renderingHint !== 'hidden' && !annotation.visibility;
}

/**
 * Non-mutating publication projection. Portable save/history must use the original
 * manuscript: this view deliberately omits private annotation bodies and anchors.
 * Unresolved anchors remain for the renderer's existing diagnostics.
 */
export function publicPublicationManuscript(manuscript: OmiManuscript, options: { preserveHiddenText?: boolean; preserveWordCells?: boolean } = {}): OmiManuscript {
  if (manuscript.proofing?.pendingComments?.length) {
    const { pendingComments: _pending, ...proofing } = manuscript.proofing;
    manuscript = { ...manuscript, proofing };
  }
  const extensions = publicManuscriptExtensions(manuscript.extensions);
  const privateIds = new Set(manuscript.annotations
    .filter((annotation) => !isPublicPublicationNote(annotation))
    .map((annotation) => annotation.id));

  function contentView(content: string, wholeBlock = false): string {
    if (!content) return content;
    if (privateLatexSource('', content)) return wholeBlock ? '' : '{"type":"doc","content":[]}';
    type Node = { type?: string; attrs?: { noteId?: unknown; table?: unknown; omiSourceName?: unknown; omiHideFromPublication?: unknown; omiLatexRecords?: unknown; omiLatexMap?: unknown; omiLatexAssets?: unknown }; text?: string; marks?: {type?:string;attrs?:Record<string,unknown>}[]; content?: Node[] };
    let changed = false;
    let removedSource = false;
    function visit(node: Node): Node | undefined {
      // The editable DOCX option preserves ordinary hidden characters, but
      // excluded source code must never be embedded as recoverable text.
      if (node.type === 'codeBlock' && (node.attrs?.omiHideFromPublication === true ||
          privateLatexSource(String(node.attrs?.omiSourceName ?? ''), (node.content ?? []).map(child => child.text ?? '').join('')))) {
        changed = true;
        removedSource = true;
        return undefined;
      }
      if (node.attrs) {
        // Metadata and original/replacement binary payloads are private even
        // if the author intentionally makes the plain source text visible.
        for (const key of ['omiLatexMap', 'omiLatexRecords', 'omiLatexAssets', 'omiSourceName'] as const) {
          if (node.attrs[key] !== undefined) { changed = true; delete node.attrs[key]; }
        }
      }
      if (!options.preserveHiddenText && node.marks?.some(mark=>mark.type==='omiHiddenText' && normalizeDirectValue('omiHiddenText',mark.attrs?.value)===true)) { changed=true; return undefined; }
      if (node.type === 'omiNote' && typeof node.attrs?.noteId === 'string'
        && privateIds.has(node.attrs.noteId)) { changed=true; return undefined; }
      if (node.type === 'omiCellTable' && (!options.preserveHiddenText || privateIds.size || /omiLatexMap|omiLatexRecords|omiLatexAssets|OMI-ARCHIVE|OMI-PACKAGE/.test(content))) {
        const table=cellNestedTable(node);
        if(table){changed=true;return {...node,attrs:{table:projectTable(table)}};}
      }
      return node.content ? { ...node, content: node.content.flatMap((child) => {
        const projected = visit(child);
        return projected ? [projected] : [];
      }) } : node;
    }
    try {
      const parsed = JSON.parse(content) as Node;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return content;
      const projected = visit(parsed);
      if (wholeBlock && removedSource && (!projected || (projected.type === 'doc' && !projected.content?.length))) return '';
      return changed ? JSON.stringify(projected ?? { type: 'doc', content: [] }) : content;
    } catch {
      // Legacy plain text has no structured annotation anchor to remove.
      return content;
    }
  }

  const annotations = manuscript.annotations.filter(isPublicPublicationNote).map(note=>{
    if (!note.bodyContent) return note;
    const bodyContent=contentView(note.bodyContent);
    if(bodyContent===note.bodyContent) return note;
    return {...note,bodyContent,body:noteBodyPlainText(JSON.parse(bodyContent) as NoteJsonNode)};
  });
  function projectTable(table:OmiTableBlockData):OmiTableBlockData{
    if(!table.cellContent) return table;
    const cells=table.cells.map(row=>[...row]);
    const cellContent:Record<string,string>={};
    for(let r=0;r<cells.length;r++) for(let c=0;c<cells[r]!.length;c++){
      const doc=tableCellDocument(table,r,c);
      if(!doc) continue;
      const projected=contentView(JSON.stringify(doc));
      const parsed=parseTableCellContent(projected);
      if(parsed){cells[r]![c]=tableCellPlainText(parsed);cellContent[r+':'+c]=JSON.stringify(parsed);}
    }
    return {...table,cells,cellContent};
  }
  const sections=mapManuscriptBlocks(manuscript.sections,block=>{
    const content = contentView(block.content, true);
    if (!block.visual && block.content && !content) return null;
    let table = block.visual;
    if ((table?.kind === 'table' || table?.kind === 'chart') && (table.sourceCodeBlockId !== undefined || table.sourceCodeDigest !== undefined || table.sourceCodeInputs !== undefined || table.sourceCodeRun !== undefined || table.resultHistory !== undefined)) {
      table = { ...table };
      delete table.sourceCodeBlockId;
      delete table.sourceCodeDigest;
      delete table.sourceCodeInputs;
      delete table.sourceCodeRun;
      delete table.resultHistory;
    }
    // Cell snapshots can include previous text. Only the Word renderer
    // needs them to match ranges against the current editable projection.
    if (table?.kind === 'table' && table.wordCells && !options.preserveWordCells) {
      table = { ...table };
      delete table.wordCells;
    }
    if(table?.kind==='table'&&table.cellContent&&(!options.preserveHiddenText||privateIds.size||Object.values(table.cellContent).some(value => /omiLatexMap|omiLatexRecords|omiLatexAssets|OMI-ARCHIVE|OMI-PACKAGE/.test(value)))) return {...block,content,visual:projectTable(table)};
    if(table?.kind==='image'&&table.imageEditing) {
      const visual={...table};
      // Editing provenance and the uncropped original belong to the authoring
      // file. Publication renderers receive only the committed derivative.
      delete visual.imageEditing;
      return {...block,content,visual};
    }
    if (table !== block.visual) return { ...block, content, visual: table };
    return content===block.content ? block : {...block,content};
  });
  const indexEntries = privateIds.size && manuscript.indexEntries?.some(entry => entry.noteTarget && privateIds.has(entry.noteTarget.noteId))
    ? manuscript.indexEntries.filter(entry => !entry.noteTarget || !privateIds.has(entry.noteTarget.noteId))
    : manuscript.indexEntries;
  if (extensions===manuscript.extensions && annotations.length===manuscript.annotations.length && annotations.every((note,i)=>note===manuscript.annotations[i]) && sections.every((section,i)=>section===manuscript.sections[i])) return manuscript;
  return {...manuscript,extensions,annotations,sections,...(indexEntries ? { indexEntries } : {})};
}
