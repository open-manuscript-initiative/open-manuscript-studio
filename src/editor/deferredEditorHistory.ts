import { Fragment, type Node } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { OMI_VISUAL_NODE } from './continuousManuscriptDocument';
import { remapDeferredEditorSelection } from './deferredEditorSelection';

interface Block { node: Node; position: number; key: string | null }
function blocks(doc: Node): Block[] {
  const result: Block[] = [];
  doc.forEach((node, position) => {
    const id = node.attrs.omiBlockId;
    result.push({ node, position, key: typeof id === 'string' && id ? id : null });
  });
  return result;
}

/** Unique stable block IDs let untouched blocks remain outside replacement
 * steps, even when several distant blocks changed while the view was hidden. */
function anchors(before: Block[], after: Block[]): { before: number; after: number }[] | null {
  const valid = (items: Block[]) => items.every(item => item.key !== null)
    && new Set(items.map(item => item.key)).size === items.length;
  if (!valid(before) || !valid(after)) return null;
  const positions = new Map(before.map((item, index) => [item.key, index]));
  const candidates = after.flatMap((item, index) => {
    const previous = positions.get(item.key);
    return previous === undefined ? [] : [{ before: previous, after: index }];
  });
  // Longest increasing subsequence, O(n log n); no quadratic volume diff.
  const tails: number[] = [], previous: number[] = [];
  candidates.forEach((candidate, index) => {
    let low = 0, high = tails.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (candidates[tails[middle]!]!.before < candidate.before) low = middle + 1;
      else high = middle;
    }
    previous[index] = low ? tails[low - 1]! : -1;
    tails[low] = index;
  });
  const result = [];
  for (let index = tails.at(-1) ?? -1; index !== -1; index = previous[index]!) result.push(candidates[index]!);
  return result.reverse();
}

/** Map formatting-only changes without replacing text positions. Native
 * history can then preserve earlier text edits inside the formatted span. */
function reconcileInlineMarks(tr: Transaction, before: Node, after: Node, contentStart: number): boolean {
  if (!before.isTextblock || !after.isTextblock || before.content.size !== after.content.size) return false;
  const oldRuns: { node: Node; offset: number }[] = [], newRuns: { node: Node; offset: number }[] = [];
  before.forEach((node, offset) => oldRuns.push({ node, offset }));
  after.forEach((node, offset) => newRuns.push({ node, offset }));
  // Avoid treating atoms, note anchors or other structural edits as marks.
  if (oldRuns.some(run => !run.node.isText) || newRuns.some(run => !run.node.isText)
    || before.textContent !== after.textContent) return false;
  let i = 0, j = 0, offset = 0;
  while (i < oldRuns.length && j < newRuns.length) {
    const a = oldRuns[i]!, b = newRuns[j]!;
    const end = Math.min(a.offset + a.node.nodeSize, b.offset + b.node.nodeSize);
    const from = contentStart + offset, to = contentStart + end;
    for (const mark of a.node.marks) if (!mark.isInSet(b.node.marks)) tr.removeMark(from, to, mark);
    for (const mark of b.node.marks) if (!mark.isInSet(a.node.marks)) tr.addMark(from, to, mark);
    offset = end;
    if (end === a.offset + a.node.nodeSize) i++;
    if (end === b.offset + b.node.nodeSize) j++;
  }
  return true;
}

function replaceContentDifference(tr: Transaction, before: Node, after: Node, contentStart: number): void {
  if (reconcileInlineMarks(tr, before, after, contentStart)) return;
  const start = before.content.findDiffStart(after.content);
  const end = start === null ? null : before.content.findDiffEnd(after.content);
  if (start === null || !end) return;
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  tr.replace(contentStart + start, contentStart + end.a + overlap, after.slice(start, end.b + overlap));
}

/** Reconcile canonical content into a suspended local editor. This is external
 * synchronization, not a local undo event or a transfer of DTP's history.
 * ProseMirror maps the existing history through these real replacement steps.
 * Edits to removed/moved/overlapping content may invalidate earlier events. */
export function reconcileDeferredEditorHistory(state: EditorState, incoming: Node): Transaction | null {
  if (state.doc.eq(incoming)) return null;
  const before = blocks(state.doc), after = blocks(incoming);
  const matching = anchors(before, after);
  const tr = state.tr;
  if (matching === null) {
    // Legacy/unidentified/duplicate nodes cannot safely establish an anchor.
    replaceContentDifference(tr, state.doc, incoming, 0);
  } else {
    const boundaries = [{ before: -1, after: -1 }, ...matching, { before: before.length, after: after.length }];
    // Work backwards: original positions remain valid for earlier blocks.
    for (let i = boundaries.length - 1; i > 0; i--) {
      const left = boundaries[i - 1]!, right = boundaries[i]!;
      const old = before[left.before];
      const start = old ? old.position + old.node.nodeSize : 0;
      const end = before[right.before]?.position ?? state.doc.content.size;
      const replacement = Fragment.fromArray(after.slice(left.after + 1, right.after).map(item => item.node));
      if (start !== end || replacement.size) tr.replaceWith(start, end, replacement);
      if (!old) continue;
      const next = after[left.after]!.node;
      if (old.node.eq(next)) continue;
      if (next.type.validContent(old.node.content)) {
        // Keep interior positions when publication adds style attributes or
        // changes paragraph type; a whole-node replacement loses text history.
        if (!old.node.sameMarkup(next)) tr.setNodeMarkup(old.position, next.type, next.attrs, next.marks);
        replaceContentDifference(tr, old.node, next, old.position + 1);
      } else tr.replaceWith(old.position, old.position + old.node.nodeSize, next);
    }
  }
  return closeHistory(tr.setSelection(remapDeferredEditorSelection(state.doc, state.selection, tr.doc)))
    .setMeta('addToHistory', false)
    // Same update suppression as Tiptap setContent({ emitUpdate: false }).
    .setMeta('preventUpdate', true);
}

function containsVisualBlock(node: Node): boolean {
  // Visuals are block nodes. Skip all inline text, marks and note anchors.
  return node.type.name === OMI_VISUAL_NODE
    || (!node.isTextblock && node.content.content.some(containsVisualBlock));
}

/** Tiptap mounts React node views synchronously. An external update that
 * can create one must run after the React commit that supplied the content.
 * React calls the returned cleanup on replacement, suspension or unmount. */
export function synchronizeExternalEditorDocument(
  view: Pick<EditorView, 'state' | 'dispatch' | 'isDestroyed'>,
  incoming: Node,
): (() => void) | undefined {
  const apply = () => {
    const transaction = reconcileDeferredEditorHistory(view.state, incoming);
    if (transaction) view.dispatch(transaction);
  };
  if (!containsVisualBlock(incoming)) {
    apply();
    return;
  }
  const original = view.state.doc;
  let cancelled = false;
  queueMicrotask(() => {
    // A newer edit wins. Selection and decoration changes keep the same
    // document, so build the transaction against the latest state.
    if (!cancelled && !view.isDestroyed && view.state.doc === original) apply();
  });
  return () => { cancelled = true; };
}
