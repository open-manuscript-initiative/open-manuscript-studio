import { recordResult } from '../model/resultHistory';
import type { Node } from '@tiptap/pm/model';
import { sha256HexSync } from '../model/stateDigest';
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
  status?: ResultStatus;
}

export function sourceLanguage(hint: unknown): CodeLanguage {
  return typeof hint === 'string' && codeLanguages.includes(hint as CodeLanguage)
    ? hint as CodeLanguage : languageForFile('source.' + hint);
}

export function sourceDigest(language: CodeLanguage, text: string) {
  return sha256HexSync(new TextEncoder().encode(JSON.stringify([language, text.replace(/\r\n?/g, '\n')])));
}

// ProseMirror nodes are immutable. Share the index across mounted result views
// and reuse digests when typing elsewhere in a long manuscript.
const sources = new WeakMap<Node, Map<string, { node: Node; pos: number }>>();
const digests = new WeakMap<Node, string>();
export function linkedSource(doc: Node, sourceId: string) {
  let index = sources.get(doc);
  if (!index) {
    const entries = new Map<string, { node: Node; pos: number }>();
    const seen = new Set<string>();
    doc.forEach((node, pos) => {
      const id = node.attrs.omiBlockId;
      if (typeof id !== 'string' || !id.trim()) return;
      if (seen.has(id)) entries.delete(id);
      else if (node.type.name === 'codeBlock' && node.attrs.language !== 'output') entries.set(id, { node, pos });
      seen.add(id);
    });
    sources.set(doc, entries);
    index = entries;
  }
  return index.get(sourceId);
}

function blockDigest(node: Node) {
  let digest = digests.get(node);
  if (!digest) {
    digest = sourceDigest(sourceLanguage(node.attrs.language), node.textContent);
    digests.set(node, digest);
  }
  return digest;
}

export type ResultStatus = 'current' | 'outdated' | 'unverified' | 'missingSource';
export function compareResult(data: DataVisual, digest: string): ResultStatus {
  const saved = data.sourceCodeDigest;
  if (!saved || saved === 'linked:' + digest) return 'unverified';
  return saved === digest ? 'current' : 'outdated';
}

export function resultStatus(doc: Node, data: DataVisual): ResultStatus | undefined {
  if (!data.sourceCodeBlockId) return;
  const source = linkedSource(doc, data.sourceCodeBlockId);
  return source ? compareResult(data, blockDigest(source.node)) : 'missingSource';
}

// Only top-level manuscript blocks have persistent IDs. Never infer a
// relationship from adjacency, file names, code text or guest output.
export function selectedSourceId(state: EditorState): string | undefined {
  const block = codeAtSelection(state);
  const id = block?.attrs.omiBlockId;
  if (state.selection.$from.depth === 1 && block && linkedSource(state.doc, id)?.node === block) return id;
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
  | { kind: 'output'; output: CodeOutput; runDigest?: string; refreshId?: string; linkSource?: boolean }
  | { kind: 'both'; text: string; language: CodeLanguage; hideFromPublication?: boolean; output: CodeOutput; refreshId?: string; linkSource?: boolean };

// A single transaction keeps the manuscript's native undo and collaboration owners.
// Never interpret source as HTML, and never replace a selection containing notes or citations.
export function codeTransaction(state: EditorState, insertion: CodeInsertion, actor?: string) {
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
    delete data.resultHistory;
    if (insertion.enabled) {
      data.sourceCodeBlockId = sourceId;
      data.sourceCodeDigest = 'linked:' + blockDigest($from.parent);
    } else {
      delete data.sourceCodeBlockId;
      delete data.sourceCodeDigest;
    }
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
    // Output-only updates may come from an unsaved draft in the code editor.
    const appliedDigest = () => insertion.kind === 'both'
      ? sourceDigest(insertion.language, insertion.text)
      : insertion.runDigest ?? blockDigest($from.parent);
    if (refreshId !== undefined) {
      const target = refreshTargets(state).find(item => item.id === refreshId);
      if (!target || typeof output === 'string') return null;
      const data = refreshVisualData(target.data, output);
      if (!data) return null;
      if (target.linked) data.sourceCodeDigest = appliedDigest();
      else delete data.sourceCodeDigest;
      // The edited source may have shifted the result in either direction.
      const pos = tr.mapping.map(target.pos);
      const node = tr.doc.nodeAt(pos);
      if (node?.attrs.omiBlockId !== target.id) return null;
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, omiVisual: recordResult(target.data, data, actor) });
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
      if (sourceId) {
        data.sourceCodeBlockId = sourceId;
        data.sourceCodeDigest = appliedDigest();
      } else {
        delete data.sourceCodeBlockId;
        delete data.sourceCodeDigest;
      }
      const node = visual.createChecked({
        omiBlockId: id, omiAnchorId: id, omiBlockType: output.kind,
        omiSectionId: (selected ?? $to.node(1)).attrs.omiSectionId, omiVisual: recordResult(undefined, data, actor, 'created'),
      });
      tr.replaceWith(start, end, node);
      tr.setSelection(NodeSelection.create(tr.doc, start));
    }
  }
  return tr.docChanged ? tr.scrollIntoView() : null;
}
