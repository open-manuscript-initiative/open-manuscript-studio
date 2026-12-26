import { privateLatexSource } from '../../scripts/code-tools/privateArchive.mjs';
import { runtimeMatches, validRun } from '../model/runRecord';
import type { OmiCodeRun } from '../types/omi';
import { hitLimit, type SourceChange } from '../model/projectSearch';
import { readRename, validRename, type RenameEdit } from '../model/codeRename';
import { recordResult } from '../model/resultHistory';
import type { Node } from '@tiptap/pm/model';
import { sha256HexSync } from '../model/stateDigest';
import { type EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import { OMI_VISUAL_NODE } from './continuousManuscriptDocument';
import { refreshVisualData, type DataVisual } from '../model/refreshVisualData';

import { fileIndex, validProjectPath, validInputs, projectFileName, codeLimit, codeLanguages, languageForFile, type CodeLanguage } from '../model/codeFiles';
export { codeLimit, codeLanguages, codeFileName, projectFileName, languages, languageForFile, type CodeLanguage } from '../model/codeFiles';

export function readCodeFile(bytes: ArrayBuffer) {
  if (bytes.byteLength > codeLimit) throw new Error('size');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  if (text.includes('\0') || privateLatexSource('', text)) throw new Error('binary');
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

export type SourceUnit = { id: string; language: CodeLanguage; name: string; source: string };
const projectCache = new WeakMap<Node, SourceUnit[]>();
const unitCache = new WeakMap<Node, SourceUnit>();

export function projectFiles(doc: Node) {
  const cached = projectCache.get(doc);
  if (cached) return cached;
  const files: SourceUnit[] = [];
  doc.forEach((node, pos) => {
    const { omiBlockId: id, omiSourceName } = node.attrs;
    if (node.type.name !== 'codeBlock' || linkedSource(doc, id)?.pos !== pos) return;
    let unit = unitCache.get(node);
    if (!unit) {
      const language = sourceLanguage(node.attrs.language);
      const name = projectFileName(typeof omiSourceName === 'string' ? omiSourceName : 'source', language);
      unit = { id, language, name, source: node.textContent };
      unitCache.set(node, unit);
    }
    files.push(unit);
  });
  projectCache.set(doc, files);
  return files;
}

// Re-resolve the keys recorded by a successful run. Only reachable inputs
// affect the result. A new shadowing file or an ambiguous rename also counts.
export function runDigest(base: string, inputs?: string[], files?: readonly SourceUnit[]) {
  if (!inputs || !inputs.length) return base;
  if (!validInputs(inputs) || !files?.length) return '';
  return projectDigests(files, new Map())(files[0]!, base, inputs);
}

function projectDigests(files: readonly SourceUnit[], hashes: Map<SourceUnit, string>) {
  const index = fileIndex(files);
  return (entry: SourceUnit, base: string, inputs: string[]) => {
    const script = ['javascript', 'typescript'].includes(entry.language);
    const dependencies = inputs.map(key => {
      const matches = script ? index.script(key) : entry.language === 'python' ? index.python(key) : index.lookup(key);
      if (matches.length !== 1) return [key, matches.length];
      const file = files[matches[0]!]!;
      if (!hashes.has(file)) hashes.set(file, sourceDigest(file.language, file.source));
      return [key, file.name, hashes.get(file)];
    });
    return sourceDigest(entry.language, JSON.stringify([base, entry.name, index.lookup(entry.name).length, dependencies]));
  };
}

export function entryFirst(files: SourceUnit[], id: string) {
  const entry = files.find(file => file.id === id);
  return entry ? [entry, ...files.filter(file => file !== entry)] : undefined;
}

// A preview is reusable only for the same entry and the exact same sources.
// The draft was first in the editor, so the order of the other files may differ.
export function matchesRunSources(expected: readonly SourceUnit[], actual: readonly SourceUnit[]) {
  if (!expected.length || expected.length !== actual.length || expected[0]!.id !== actual[0]!.id) return false;
  const byId = new Map(actual.map(file => [file.id, file]));
  if (byId.size !== actual.length) return false;
  return expected.every(({ id, name, language, source }) => {
    const file = byId.get(id);
    if (!id || !file) return false;
    byId.delete(id);
    return file.name === name && file.language === language && file.source === source;
  });
}

export type ResultStatus = 'current' | 'outdated' | 'unverified' | 'missingSource';
export function compareResult(data: DataVisual, digest: string): ResultStatus {
  const saved = data.sourceCodeDigest;
  if (!saved || saved === 'linked:' + digest) return 'unverified';
  if (data.sourceCodeRun && (!validRun(data.sourceCodeRun) ||
      !runtimeMatches(data.sourceCodeRun.language, data.sourceCodeRun.runtime))) return 'outdated';
  return saved === digest ? 'current' : 'outdated';
}

// Compare the input keys of each accepted run against both namespaces.
// The current static graph alone would miss a removed or shadowed import.
function snapshotResults(files: readonly SourceUnit[], hashes: Map<SourceUnit, string>) {
  const byId = new Map<string, SourceUnit | undefined>();
  for (const file of files) byId.set(file.id, byId.has(file.id) ? undefined : file);
  const digest = projectDigests(files, hashes);
  const runs = new Map<string, string>();
  return (data: DataVisual): ResultStatus => {
    const entry = data.sourceCodeBlockId && byId.get(data.sourceCodeBlockId);
    if (!entry) return 'missingSource';
    const inputs = data.sourceCodeInputs;
    if (inputs && !validInputs(inputs)) return 'unverified';
    if (!hashes.has(entry)) hashes.set(entry, sourceDigest(entry.language, entry.source));
    const base = hashes.get(entry)!;
    if (!inputs?.length) return compareResult(data, base);
    const key = JSON.stringify([entry.id, inputs]);
    if (!runs.has(key)) runs.set(key, digest(entry, base, inputs));
    return compareResult(data, runs.get(key)!);
  };
}

export function previewResultStatus(saved: readonly SourceUnit[], draft: readonly SourceUnit[],
  targets: readonly RefreshTarget[]) {
  const hashes = new Map<SourceUnit, string>();
  const before = snapshotResults(saved, hashes);
  const after = snapshotResults(draft, hashes);
  return targets.flatMap(({ id, data }) => data.sourceCodeBlockId ?
    [{ id, data, before: before(data), after: after(data) }] : []);
}

export function resultStatus(doc: Node, data: DataVisual): ResultStatus | undefined {
  if (!data.sourceCodeBlockId) return;
  const source = linkedSource(doc, data.sourceCodeBlockId);
  if (!source) return 'missingSource';
  const files = data.sourceCodeInputs ? entryFirst(projectFiles(doc), data.sourceCodeBlockId) : undefined;
  return compareResult(data, runDigest(blockDigest(source.node), data.sourceCodeInputs, files));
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
  | { kind: 'tabs'; files: SourceUnit[] }
  | { kind: 'replaceSources'; changes: SourceChange[] }
  | { kind: 'rename'; id: string; previous: string; name: string; text: string; edits: RenameEdit[] }
  | { kind: 'visibility'; hidden: boolean }
  | { kind: 'link'; targetId: string; enabled: boolean }
  | { kind: 'source'; appendId?: string; text: string; language: CodeLanguage; sourceName?: string; hideFromPublication?: boolean }
  | { kind: 'output'; output: CodeOutput; runDigest?: string; inputs?: string[]; runRecord?: OmiCodeRun; refreshId?: string; linkSource?: boolean }
  | { kind: 'both'; runDigest?: string; inputs?: string[]; runRecord?: OmiCodeRun; text: string; language: CodeLanguage; sourceName?: string; hideFromPublication?: boolean; output: CodeOutput; refreshId?: string; linkSource?: boolean };

// A single transaction keeps the manuscript's native undo and collaboration owners.
// Never interpret source as HTML, and never replace a selection containing notes or citations.
export function codeTransaction(state: EditorState, insertion: CodeInsertion, actor?: string, append = false) {
  const { $from, $to } = state.selection;
  const type = state.schema.nodes.codeBlock;
  const selected = selectedVisual(state);
  if (append && (insertion.kind === 'visibility' || insertion.kind === 'link' ||
      ('refreshId' in insertion && insertion.refreshId !== undefined))) return null;
  if (!type || (!append && !selected && (!$from.depth || !$to.depth))) return null;
  if (insertion.kind === 'tabs') {
    if (append || !selectedSourceId(state) || !insertion.files.length) return null;
    const edits = new Map(insertion.files.map(file => [file.id, file]));
    const all = projectFiles(state.doc);
    const index = fileIndex(all.map(file => edits.get(file.id) ?? file));
    if (edits.size !== insertion.files.length) return null;
    const tr = closeHistory(state.tr);
    for (const { id, source, name, language } of insertion.files) {
      const file = linkedSource(state.doc, id);
      if (!file || !validProjectPath(name) || !codeLanguages.includes(language) || index.lookup(name).length !== 1 ||
          source.includes('\0') || new TextEncoder().encode(source).length > codeLimit) return null;
      const pos = tr.mapping.map(file.pos);
      if (file.node.attrs.language !== language) tr.setNodeAttribute(pos, 'language', language);
      if (file.node.attrs.omiSourceName !== name) tr.setNodeAttribute(pos, 'omiSourceName', name);
      if (source !== file.node.textContent) tr.insertText(source, pos + 1, pos + 1 + file.node.content.size);
    }
    return tr.docChanged ? tr : null;
  }
  if (insertion.kind === 'replaceSources') {
    const { changes } = insertion;
    if (append || !selectedSourceId(state) || !changes.length || changes.length > hitLimit) return null;
    const seen = new Set<string>();
    const tr = closeHistory(state.tr);
    for (const { id, before, after } of changes) {
      const file = linkedSource(state.doc, id);
      if (!file || seen.has(id) || file.node.textContent !== before || before === after ||
          after.includes('\0') || new TextEncoder().encode(after).length > codeLimit) return null;
      seen.add(id);
      const start = tr.mapping.map(file.pos) + 1;
      tr.insertText(after, start, start + file.node.content.size);
    }
    return tr;
  }
  if (insertion.kind === 'rename') {
    const { id, previous, name, text, edits } = insertion;
    if (append || !id || selectedSourceId(state) !== id || !text || text.includes('\0') || !validRename(previous, name)) return null;
    const files = entryFirst(projectFiles(state.doc), id);
    if (!files || files[0]!.name !== previous || fileIndex(files).lookup(previous).length !== 1) return null;
    const draft = { ...files[0]!, name, source: text };
    files[0] = draft;
    if (fileIndex(files).lookup(name).length !== 1 || !Array.isArray(readRename(edits, files))) return null;

    // Apply edits backwards within each block. Map the original position through
    // earlier steps so that importers can be on either side of the current file.
    const tr = closeHistory(state.tr);
    const target = linkedSource(state.doc, id)!;
    tr.setNodeAttribute(target.pos, 'omiSourceName', name);
    if (text !== target.node.textContent) tr.insertText(text, target.pos + 1, target.pos + 1 + target.node.content.size);
    for (let n = edits.length - 1; n >= 0; n--) {
      const edit = edits[n]!;
      const owner = linkedSource(state.doc, files[edit.index]!.id);
      if (!owner) return null;
      const pos = tr.mapping.map(owner.pos) + 1;
      if (tr.doc.textBetween(pos + edit.from, pos + edit.to) !== edit.before) return null;
      tr.insertText(edit.after, pos + edit.from, pos + edit.to);
    }
    tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(target.pos) + 1));
    return tr.scrollIntoView();
  }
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
    delete data.sourceCodeRun;
    delete data.sourceCodeInputs;
    if (insertion.enabled) {
      data.sourceCodeBlockId = sourceId;
      data.sourceCodeDigest = 'linked:' + blockDigest($from.parent);
    } else {
      delete data.sourceCodeBlockId;
      delete data.sourceCodeDigest;
    }
    return closeHistory(state.tr).setNodeAttribute(target.pos, 'omiVisual', data);
  }
  const previous = append || insertion.kind === 'output' ? null : codeAtSelection(state);
  const refreshId = insertion.kind === 'source' ? undefined : insertion.refreshId;
  if (refreshId !== undefined && insertion.kind === 'both' && !previous) return null;
  const empty = !append && $from.depth === 1 && $from.sameParent($to) && $from.parent.type.name === 'paragraph' && !$from.parent.content.size;
  const attrs = previous || empty ? $from.parent.attrs : {};
  const link = insertion.kind !== 'source' && insertion.linkSource && typeof insertion.output !== 'string';
  let sourceId = link && !append ? selectedSourceId(state) : undefined;
  if (insertion.kind === 'source' && insertion.appendId !== undefined) {
    if (!append || !insertion.appendId.trim()) return null;
    const id = insertion.appendId;
    if (state.doc.children.some(node => node.attrs.omiBlockId === id)) return null;
    sourceId = id;
  }
  if (link && !sourceId) {
    if (insertion.kind !== 'both' || previous) return null;
    sourceId = (empty && attrs.omiBlockId) || crypto.randomUUID();
  }
  const tr = closeHistory(state.tr);
  let start = append ? state.doc.content.size : previous || empty ? $from.before() : selected ? $to.pos : $to.after(1);

  if (insertion.kind !== 'output') {
    const { text } = insertion;
    if (!text.length || text.includes('\0')) return null;
    const language = previous?.attrs.language === 'output' && insertion.language === 'text' ? 'output' : insertion.language;
    const hidden = insertion.hideFromPublication ?? previous?.attrs.omiHideFromPublication;
    const code = type.createChecked({
      ...attrs, ...(sourceId ? { omiBlockId: sourceId } : {}), language,
      ...(insertion.sourceName && language !== 'output' ? { omiSourceName: insertion.sourceName } : {}),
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
    const setRun = (data: DataVisual, linked: boolean) => {
      delete data.sourceCodeInputs;
      delete data.sourceCodeDigest;
      delete data.sourceCodeRun;
      if (!linked) return;
      if (validRun(insertion.runRecord)) data.sourceCodeRun = insertion.runRecord;
      data.sourceCodeDigest = insertion.runDigest ?? (insertion.kind === 'both'
        ? sourceDigest(insertion.language, insertion.text) : blockDigest($from.parent));
      if (insertion.inputs?.length && validInputs(insertion.inputs)) data.sourceCodeInputs = insertion.inputs;
    };
    if (refreshId !== undefined) {
      const target = refreshTargets(state).find(item => item.id === refreshId);
      if (!target || typeof output === 'string') return null;
      const data = refreshVisualData(target.data, output);
      if (!data) return null;
      setRun(data, target.linked);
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
      if (sourceId) data.sourceCodeBlockId = sourceId;
      else delete data.sourceCodeBlockId;
      setRun(data, !!sourceId);
      const node = visual.createChecked({
        omiBlockId: id, omiAnchorId: id, omiBlockType: output.kind,
        omiSectionId: (append ? state.doc.lastChild : selected ?? $to.node(1))?.attrs.omiSectionId, omiVisual: recordResult(undefined, data, actor, 'created'),
      });
      tr.replaceWith(start, end, node);
      tr.setSelection(NodeSelection.create(tr.doc, start));
    }
  }
  return tr.docChanged ? tr.scrollIntoView() : null;
}
