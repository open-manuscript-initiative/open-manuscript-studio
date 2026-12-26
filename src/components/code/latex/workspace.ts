import { ChangeSet } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { Node } from '@tiptap/pm/model';
import type { CodeTarget } from '../useCodeEditor';
import type { SourceUnit } from '../../../editor/codeDocument';
import { isLatexSource } from '../../../model/codeFiles';
import { latexText, safeName } from '../../../editor/latexAssets';
import { editLatexText, type LatexInput } from '../../../editor/latexDraft';
import { assembleLatex, type LatexFile } from '../../../editor/latexFiles';
import { readLatexMap } from '../../../model/latexAuthoringProfile';
import type { SourceChange } from '../../../model/projectSearch';
import type { Pairing } from '../runtime/toolchain';
import { privateLatexSource } from '../../../../scripts/code-tools/privateArchive.mjs';

export type LatexPane = {
  expanded: boolean; linked: boolean; lang: string; label: string;
  pairing?: Pairing; pair: (value?: Pairing) => void; lsp: boolean; enable: (value: boolean) => void;
  ready: (view: EditorView | null, select?: (id: string) => void) => void;
  changed: (files: SourceUnit[]) => void;
  save: () => void; open?: () => void;
};

export type CodeImport = {
  input: LatexInput; selected: string;
  sync: (files: LatexFile[]) => boolean;
};

export const normalize = (text: string) => text.replace(/\r\n?/g, '\n');

// Project tabs use LF coordinates. Preserve physical newlines outside the
// changed range, including when a split pane or a restored tab is the writer.
export function updateRaw(original: string, previous: string, next: string) {
  const before = normalize(previous);
  if (next === before) return previous;
  if (next === normalize(original)) return original;
  return editLatexText(previous, ChangeSet.of(textChange(before, next), before.length));
}

// A transcription to a live tab must not turn every keystroke into a
// full-file history entry or move cursors outside the changed range.
export function textChange(before: string, next: string) {
  let start = 0, end = 0;
  while (start < before.length && start < next.length && before[start] === next[start]) start++;
  while (end < before.length - start && end < next.length - start &&
    before[before.length - 1 - end] === next[next.length - 1 - end]) end++;
  return { from: start, to: before.length - end, insert: next.slice(start, next.length - end) };
}

// A draft is scoped to one manuscript dialog. Use the same code project
// adapter for tabs, search, completion and checks. It has no manuscript write
// capability. Only the validated LaTeX transaction can apply the draft.
export function latexWorkspace(parent: Node, initial: LatexInput) {
  const schema = parent.type.schema;
  const nodes = initial.files.map(({ name, source }) => schema.nodes.codeBlock!.create({
    omiBlockId: 'tex/' + name, omiSourceName: name, language: 'latex',
  }, source ? schema.text(normalize(source)) : undefined));
  const doc = parent.type.create(null, nodes);
  function select(id: string): CodeTarget {
    const block = nodes.find(node => node.attrs.omiBlockId === id);
    if (!block) return null;
    return {
      block, project: true, sourceId: id, targets: [], canInsertVisual: false,
      focus() {}, recapture: () => select(id), apply: () => false,
      workspace: { doc, select, current: () => true, canRecover: () => true,
        subscribe: () => () => {}, addDependency: () => null },
    };
  }
  return select;
}

// Only the active TeX family is eligible. A private backup, duplicate path
// or unrelated project file must never become part of a manuscript import.
export function codeInput(units: SourceUnit[]) {
  const active = units[0];
  if (!active || !isLatexSource(active.language, active.name)) return;
  const selected = units.filter(file => latexText.test(file.name));
  if (!selected.includes(active) || selected.some(f => !safeName(f.name) || privateLatexSource(f.name, f.source)) ||
      new Set(selected.map(f => f.name.normalize().toLowerCase())).size !== selected.length) return;
  const tex = selected.filter(f => /\.tex$/i.test(f.name));
  const root = tex.find(f => /(?:^|\/)main\.tex$/i.test(f.name)) ??
    tex.find(f => /\\begin\{document\}/.test(f.source)) ?? tex[0];
  if (!root) return;
  const lookup = (name: string) => {
    const { used, bibliographies } = assembleLatex(selected, name);
    return new Set([...used, ...bibliographies]);
  };
  let main = root.name;
  let files = selected;
  if (selected.length > 1) {
    try {
      let used = lookup(main);
      if (!used.has(active.name)) {
        if (!/\.tex$/i.test(active.name)) return;
        main = active.name;
        used = lookup(main);
      }
      files = selected.filter(file => used.has(file.name));
    } catch { return; }
  }
  const input: LatexInput = { files: files.map(({ name, source }) => ({ name, source })),
    main, single: files.length === 1, assets: [] };
  return { input, selected: active.name, ids: new Map(files.map(f => [f.name, f.id])) };
}

export function codeChanges(previous: LatexFile[], next: LatexFile[], ids: Map<string, string>): SourceChange[] | undefined {
  if (previous.length !== next.length || ids.size !== next.length) return;
  const changes: SourceChange[] = [];
  for (const [i, file] of next.entries()) {
    const prior = previous[i]!;
    const id = ids.get(file.name);
    if (prior.name !== file.name || id === undefined) return;
    if (prior.source !== file.source) changes.push({ id, before: normalize(prior.source), after: normalize(file.source) });
  }
  return changes;
}

// Archived inputs are immutable snapshots. Open them through their linked
// manuscript, and keep them out of unrelated file tabs and project edits.
const archived = new WeakMap<Node, Set<string>>();
export function archivedSources(doc: Node) {
  const prior = archived.get(doc);
  if (prior) return prior;
  const ids = new Set<string>();
  doc.forEach(node => {
    if (node.type.name !== 'codeBlock' || !node.attrs.omiLatexMap) return;
    ids.add(node.attrs.omiBlockId);
    const map = readLatexMap(node.attrs.omiLatexMap);
    if (map?.version === 2 && Array.isArray(map.files)) {
      for (const file of map.files) if (typeof file?.id === 'string') ids.add(file.id);
    }
  });
  archived.set(doc, ids);
  return ids;
}
