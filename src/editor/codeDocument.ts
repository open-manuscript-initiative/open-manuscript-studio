import { type EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import { OMI_VISUAL_NODE } from './continuousManuscriptDocument';
import { refreshVisualData, type DataVisual } from '../model/refreshVisualData';

export const languages = {
  text: ['txt'], python: ['py', 'pyw'], r: ['r'], julia: ['jl'], javascript: ['js', 'mjs', 'cjs'],
  typescript: ['ts', 'mts', 'cts'], jsx: ['jsx'], tsx: ['tsx'], php: ['php'], html: ['html', 'htm'],
  css: ['css'], xml: ['xml', 'jats', 'tei', 'xsl', 'xsd', 'svg'], json: ['json'], yaml: ['yaml', 'yml'],
  markdown: ['md', 'markdown'], latex: ['tex', 'sty', 'cls'], sql: ['sql'], shell: ['sh', 'bash'],
  powershell: ['ps1'], c: ['c', 'h'], cpp: ['cpp', 'cc', 'hpp'], csharp: ['cs'], java: ['java'],
  rust: ['rs'], go: ['go'], ruby: ['rb'], lua: ['lua'],
} as const;
export type CodeLanguage = keyof typeof languages;
export const codeLanguages = Object.keys(languages) as CodeLanguage[];
export const codeLimit = 2 * 1024 * 1024;

export function languageForFile(name: string): CodeLanguage {
  const extension = name.split('.').pop()?.toLowerCase();
  return codeLanguages.find(language => languages[language].some(value => value === extension)) ?? 'text';
}

export function codeFileName(name: string, language: CodeLanguage) {
  const base = name.replace(/[\\/:*?"<>|]/g, '_').trim().replace(/[. ]+$/, '') || 'source';
  return base.includes('.') && !base.endsWith('.') ? base : base + '.' + languages[language][0];
}

export function readCodeFile(bytes: ArrayBuffer) {
  if (bytes.byteLength > codeLimit) throw new Error('size');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  if (text.includes('\0')) throw new Error('binary');
  return {
    text: text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'),
    bom: text.startsWith('\uFEFF'),
    eol: text.includes('\r\n') ? '\r\n' : text.includes('\r') ? '\r' : '\n',
  };
}

export function codeAtSelection(state: EditorState) {
  const { $from, $to } = state.selection;
  return $from.sameParent($to) && $from.parent.type.name === 'codeBlock' ? $from.parent : null;
}

// A literal, non-executable listing preserves columns and indentation in the
// existing OMI model. Replace characters that cannot be represented in XML.
export function manuscriptOutput(value: string) {
  return value.replace(/\r\n?/g, '\n').replace(/[^\t\n\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '\uFFFD');
}

export type CodeOutput = string | DataVisual;

export interface RefreshTarget {
  id: string;
  pos: number;
  data: DataVisual;
  linked: boolean;
}

// Only top-level manuscript blocks have persistent IDs. Never infer a
// relationship from adjacency, file names, code text or guest output.
export function selectedSourceId(state: EditorState): string | undefined {
  const block = codeAtSelection(state);
  const id = block?.attrs.omiBlockId;
  if (state.selection.$from.depth !== 1 || block?.attrs.language === 'output'
      || typeof id !== 'string' || !id.trim()) return;
  let count = 0;
  state.doc.forEach(node => { if (node.attrs.omiBlockId === id) count++; });
  return count === 1 ? id : undefined;
}

export function refreshTargets(state: EditorState) {
  const sourceId = selectedSourceId(state);
  const targets: RefreshTarget[] = [];
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  state.doc.forEach((node, pos) => {
    const { omiBlockId: id, omiVisual: data } = node.attrs;
    if (typeof id !== 'string' || !id) return;
    if (seen.has(id)) ambiguous.add(id);
    seen.add(id);
    if (node.type.name === OMI_VISUAL_NODE && (data?.kind === 'table' || data?.kind === 'chart')) {
      targets.push({ id, pos, data, linked: !!sourceId && sourceId === data.sourceCodeBlockId });
    }
  });
  return targets.filter(target => !ambiguous.has(target.id));
}

export function selectedVisual(state: EditorState) {
  return state.selection instanceof NodeSelection && state.selection.node.type.name === OMI_VISUAL_NODE
    ? state.selection.node : null;
}

export type CodeInsertion =
  | { kind: 'visibility'; hidden: boolean }
  | { kind: 'link'; targetId: string; enabled: boolean }
  | { kind: 'source'; text: string; language: CodeLanguage; hideFromPublication?: boolean }
  | { kind: 'output'; output: CodeOutput; refreshId?: string; linkSource?: boolean }
  | { kind: 'both'; text: string; language: CodeLanguage; hideFromPublication?: boolean; output: CodeOutput; refreshId?: string; linkSource?: boolean };

// A single transaction keeps the manuscript's native undo and collaboration owners.
// Never interpret source as HTML, and never replace a selection containing notes or citations.
export function codeTransaction(state: EditorState, insertion: CodeInsertion) {
  const { $from, $to } = state.selection;
  const type = state.schema.nodes.codeBlock;
  const selected = selectedVisual(state);
  if (!type || (!selected && (!$from.depth || !$to.depth))) return null;
  if (insertion.kind === 'visibility') {
    const source = codeAtSelection(state);
    if (!source || source.attrs.language === 'output' || (source.attrs.omiHideFromPublication === true) === insertion.hidden) return null;
    return closeHistory(state.tr).setNodeAttribute($from.before(), 'omiHideFromPublication', insertion.hidden ? true : null);
  }
  if (insertion.kind === 'link') {
    const sourceId = selectedSourceId(state);
    const target = refreshTargets(state).find(item => item.id === insertion.targetId);
    if (!sourceId || !target || target.linked === insertion.enabled) return null;
    const data = { ...target.data };
    if (insertion.enabled) data.sourceCodeBlockId = sourceId;
    else delete data.sourceCodeBlockId;
    return closeHistory(state.tr).setNodeAttribute(target.pos, 'omiVisual', data);
  }
  const previous = insertion.kind === 'output' ? null : codeAtSelection(state);
  const refreshId = insertion.kind === 'source' ? undefined : insertion.refreshId;
  if (refreshId !== undefined && insertion.kind === 'both' && !previous) return null;
  const empty = $from.depth === 1 && $from.sameParent($to) && $from.parent.type.name === 'paragraph' && !$from.parent.content.size;
  const attrs = previous || empty ? $from.parent.attrs : {};
  const link = insertion.kind !== 'source' && insertion.linkSource && typeof insertion.output !== 'string';
  let sourceId = link ? selectedSourceId(state) : undefined;
  if (link && !sourceId) {
    if (insertion.kind !== 'both' || previous) return null;
    sourceId = (empty && attrs.omiBlockId) || crypto.randomUUID();
  }
  const tr = closeHistory(state.tr);
  let start = previous || empty ? $from.before() : selected ? $to.pos : $to.after(1);

  if (insertion.kind !== 'output') {
    const { text } = insertion;
    if (!text.length || text.includes('\0')) return null;
    const language = previous?.attrs.language === 'output' && insertion.language === 'text' ? 'output' : insertion.language;
    const hidden = insertion.hideFromPublication ?? previous?.attrs.omiHideFromPublication;
    const code = type.createChecked({
      ...attrs, ...(sourceId ? { omiBlockId: sourceId } : {}), language,
      omiHideFromPublication: language !== 'output' && hidden === true ? true : null,
    }, state.schema.text(text));
    if (previous || empty) tr.replaceWith(start, $from.after(), code);
    else tr.insert(start, code);
    tr.setSelection(TextSelection.create(tr.doc, start + 1 + text.length));
    start = tr.selection.$to.after(1);
  }

  if (insertion.kind !== 'source') {
    const { output } = insertion;
    if (refreshId !== undefined) {
      const target = refreshTargets(state).find(item => item.id === refreshId);
      if (!target || typeof output === 'string') return null;
      const data = refreshVisualData(target.data, output);
      if (!data) return null;
      // The edited source may have shifted the result in either direction.
      const pos = tr.mapping.map(target.pos);
      const node = tr.doc.nodeAt(pos);
      if (node?.attrs.omiBlockId !== target.id) return null;
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, omiVisual: data });
      tr.setSelection(NodeSelection.create(tr.doc, pos));
      return tr.scrollIntoView();
    }
    const replaceEmpty = empty && insertion.kind === 'output';
    const end = replaceEmpty ? $from.after() : start;
    if (typeof output === 'string') {
      const text = manuscriptOutput(output);
      if (!text.trim()) return null;
      const result = type.createChecked({ ...(replaceEmpty ? attrs : {}), language: 'output' }, state.schema.text(text));
      tr.replaceWith(start, end, result);
      tr.setSelection(TextSelection.create(tr.doc, start + 1 + text.length));
    } else {
      const visual = state.schema.nodes[OMI_VISUAL_NODE];
      if (!visual || (output.kind !== 'table' && output.kind !== 'chart')) return null;
      const id = (replaceEmpty && attrs.omiBlockId) || crypto.randomUUID();
      const data = { ...output };
      if (sourceId) data.sourceCodeBlockId = sourceId;
      else delete data.sourceCodeBlockId;
      const node = visual.createChecked({
        omiBlockId: id, omiAnchorId: id, omiBlockType: output.kind,
        omiSectionId: (selected ?? $to.node(1)).attrs.omiSectionId, omiVisual: data,
      });
      tr.replaceWith(start, end, node);
      tr.setSelection(NodeSelection.create(tr.doc, start));
    }
  }
  return tr.docChanged ? tr.scrollIntoView() : null;
}
