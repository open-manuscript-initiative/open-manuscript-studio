import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';

import {
  classifyProofingTextChange,
  createProofingTextDiff,
  storedContentText,
} from '../../model/proofing';
import type {
  OmiAnnotation,
  OmiProofingChange,
  OmiPublicationCorrection,
} from '../../types/omi';

export const PROOFING_MARKS_META = 'omiProofingMarks:set';

export interface OmiPublicationFlowBreak {
  targetBlockId: string;
  textOffset: number;
  height: number;
  /** Screen-only continuation offset relative to the block's first sheet. */
  shiftX?: number;
  shiftY?: number;
}

export interface OmiProofingMarksPayload {
  changes: readonly OmiProofingChange[];
  comments: readonly OmiAnnotation[];
  corrections: readonly OmiPublicationCorrection[];
  pageFlowBreaks: readonly OmiPublicationFlowBreak[];
}

const emptyPayload = (): OmiProofingMarksPayload => ({
  changes: [],
  comments: [],
  corrections: [],
  pageFlowBreaks: [],
});

const key = new PluginKey<OmiProofingMarksPayload>('omiProofingMarks');

/** Layout and checkpoint projections can recreate equal arrays. Do not emit a
 * transaction for unchanged decorations: transaction listeners also update
 * React history/formatting controls during the effect that publishes them. */
export function updateProofingMarks(
  view: Pick<EditorView, 'state' | 'dispatch'>,
  payload: OmiProofingMarksPayload,
): boolean {
  const previous = key.getState(view.state);
  if (!previous || (
    equalItems(previous.changes, payload.changes)
    && equalItems(previous.comments, payload.comments)
    && equalItems(previous.corrections, payload.corrections)
    && equalItems(previous.pageFlowBreaks, payload.pageFlowBreaks)
  )) return false;
  view.dispatch(view.state.tr.setMeta(PROOFING_MARKS_META, payload));
  return true;
}

function equalItems<T>(previous: readonly T[], next: readonly T[]): boolean {
  return previous === next || (previous.length === next.length
    && (previous.length === 0 || JSON.stringify(previous) === JSON.stringify(next)));
}

/** Visualizes portable review metadata without inserting it into editor text. */
export const OmiProofingMarksExtension = Extension.create({
  name: 'omiProofingMarks',

  addProseMirrorPlugins() {
    let cached: { doc: ProseMirrorNode; payload: OmiProofingMarksPayload; decorations: DecorationSet } | undefined;
    return [
      new Plugin<OmiProofingMarksPayload>({
        key,
        state: {
          init: emptyPayload,
          apply(transaction, previous) {
            const next = transaction.getMeta(PROOFING_MARKS_META) as
              | OmiProofingMarksPayload
              | undefined;
            return next ?? previous;
          },
        },
        props: {
          decorations(state) {
            const payload = key.getState(state) ?? emptyPayload();
            if (cached?.doc === state.doc && cached.payload === payload) return cached.decorations;
            const changesByBlock = groupByBlock(
              payload.changes.filter((change) => change.status === 'pending'),
            );
            const commentsByBlock = groupByBlock(
              payload.comments.filter((comment) => (
                comment.type === 'comment' && comment.status !== 'resolved'
              )),
            );
            const correctionsByBlock = groupByBlock(payload.corrections);
            const pageFlowBreaksByBlock = groupByBlock(payload.pageFlowBreaks);
            if (!changesByBlock.size && !commentsByBlock.size && !correctionsByBlock.size && !pageFlowBreaksByBlock.size) {
              cached = { doc: state.doc, payload, decorations: DecorationSet.empty };
              return cached.decorations;
            }
            const decorations: Decoration[] = [];

            state.doc.forEach((node, offset) => {
              const blockId = stringAttribute(node.attrs.omiBlockId);
              if (!blockId) return;
              const changes = changesByBlock.get(blockId) ?? [];
              const comments = commentsByBlock.get(blockId) ?? [];
              const pendingCorrections = correctionsByBlock.get(blockId) ?? [];
              const pageFlowBreaks = pageFlowBreaksByBlock.get(blockId) ?? [];
              if (!changes.length && !comments.length && !pendingCorrections.length && !pageFlowBreaks.length) return;
              const nodeText = changes.length || pendingCorrections.length
                ? node.textBetween(0, node.content.size, '\n', '\n') : '';
              const corrections = pendingCorrections.filter(
                (correction) => correctionSourceMatches(nodeText, correction),
              );
              const primaryChange = changes[0];
              const changeKind = primaryChange
                ? classifyProofingTextChange(primaryChange.before, primaryChange.after)
                : undefined;

              const nodeClasses = [
                changes.length ? 'omi-proofing-change-block' : '',
                changeKind ? `omi-proofing-change-block--${changeKind}` : '',
                comments.length ? 'omi-proofing-comment-block' : '',
                corrections.some((item) => item.kind === 'page-break-before')
                  ? 'omi-publication-correction-page-break'
                  : '',
                corrections.some((item) => item.kind === 'keep-together')
                  ? 'omi-publication-correction-keep-together'
                  : '',
                corrections.some((item) => item.kind === 'keep-with-next')
                  ? 'omi-publication-correction-keep-next'
                  : '',
              ].filter(Boolean).join(' ');

              if (nodeClasses) {
                decorations.push(Decoration.node(offset, offset + node.nodeSize, {
                  class: nodeClasses,
                  ...(primaryChange
                    ? {
                        'data-proofing-change-id': primaryChange.id,
                        'data-proofing-kind': changeKind,
                      }
                    : {}),
                }));
              }

              if (primaryChange) {
                addTrackedChangeDecoration(
                  decorations,
                  node,
                  offset,
                  nodeText,
                  primaryChange,
                );
              }

              for (const comment of comments) {
                const range = comment.targetRange;
                if (!range || range.to <= range.from) continue;
                const positions = textRangeInNode(node, offset, range.from, range.to);
                if (!positions) continue;
                decorations.push(Decoration.inline(positions.from, positions.to, {
                  class: 'omi-proofing-comment-range',
                  'data-proofing-comment-id': comment.id,
                }));
              }

              for (const correction of corrections) {
                addCorrectionDecoration(decorations, node, offset, correction);
              }
              for (const pageFlowBreak of pageFlowBreaks) {
                addPageFlowBreakDecoration(
                  decorations,
                  node,
                  offset,
                  pageFlowBreak,
                );
              }
              const continuations = pageFlowBreaks.filter((item) => item.shiftX !== undefined || item.shiftY !== undefined)
                .sort((a, b) => a.textOffset - b.textOffset);
              for (const [index, item] of continuations.entries()) {
                const from = textPositionInNode(node, offset, item.textOffset);
                const to = continuations[index + 1]
                  ? textPositionInNode(node, offset, continuations[index + 1]!.textOffset)
                  : offset + node.nodeSize - 1;
                if (from === null || to === null || from >= to) continue;
                decorations.push(Decoration.inline(from, to, {
                  class: 'omi-publication-spread-continuation',
                  style: `position:relative;left:calc(var(--omi-spread-projection, 1) * ${item.shiftX ?? 0}px);top:calc(var(--omi-spread-projection, 1) * ${item.shiftY ?? 0}px)`,
                }));
              }
            });

            cached = { doc: state.doc, payload, decorations: DecorationSet.create(state.doc, decorations) };
            return cached.decorations;
          },
        },
      }),
    ];
  },
});

function addTrackedChangeDecoration(
  decorations: Decoration[],
  node: ProseMirrorNode,
  offset: number,
  nodeText: string,
  change: OmiProofingChange,
): void {
  const beforeText = storedContentText(change.before);
  const afterText = storedContentText(change.after);
  if (nodeText !== afterText) return;

  const diff = createProofingTextDiff(beforeText, afterText);
  if (!diff.inserted) return;
  const range = textRangeInNode(
    node,
    offset,
    diff.prefix.length,
    diff.prefix.length + diff.inserted.length,
  );
  if (!range) return;

  decorations.push(Decoration.inline(range.from, range.to, {
    class: 'omi-proofing-insertion-range',
    'data-proofing-change-id': change.id,
    'data-proofing-kind': 'insertion',
  }));
}

function addPageFlowBreakDecoration(
  decorations: Decoration[],
  node: ProseMirrorNode,
  offset: number,
  pageFlowBreak: OmiPublicationFlowBreak,
): void {
  const position = textPositionInNode(node, offset, pageFlowBreak.textOffset);
  if (position === null || pageFlowBreak.height <= 0) return;
  decorations.push(Decoration.widget(position, () => {
    const spacer = document.createElement('span');
    spacer.className = 'omi-publication-flow-break';
    spacer.dataset.publicationFlowBreak = 'true';
    spacer.style.setProperty(
      '--omi-publication-flow-break-height',
      `${Math.round(pageFlowBreak.height * 100) / 100}px`,
    );
    spacer.contentEditable = 'false';
    spacer.setAttribute('aria-hidden', 'true');
    return spacer;
  }, {
    key: `page-flow:${pageFlowBreak.targetBlockId}:${pageFlowBreak.textOffset}:${Math.round(pageFlowBreak.height * 100)}`,
    side: -1,
    ignoreSelection: true,
  }));
}

function addCorrectionDecoration(
  decorations: Decoration[],
  node: ProseMirrorNode,
  offset: number,
  correction: OmiPublicationCorrection,
): void {
  if (correction.kind === 'nonbreaking') {
    const range = textRangeInNode(
      node,
      offset,
      correction.from ?? 0,
      correction.to ?? correction.from ?? 0,
    );
    if (!range) return;
    decorations.push(Decoration.inline(range.from, range.to, {
      class: 'omi-publication-correction omi-publication-correction--nonbreaking',
      'data-publication-correction-id': correction.id,
    }));
    return;
  }

  if (
    correction.kind !== 'discretionary-hyphen'
    && correction.kind !== 'forced-line-break'
  ) return;

  const position = textPositionInNode(node, offset, correction.from ?? 0);
  if (position === null) return;
  decorations.push(Decoration.widget(position, () => {
    if (correction.kind === 'forced-line-break') {
      const marker = document.createElement('span');
      marker.className = 'omi-publication-correction omi-publication-correction--line-break';
      marker.dataset.publicationCorrectionId = correction.id;
      marker.setAttribute('aria-label', 'Forced line break');
      marker.append(document.createElement('br'));
      return marker;
    }

    const marker = document.createElement('span');
    marker.className = 'omi-publication-correction omi-publication-correction--hyphen';
    marker.dataset.publicationCorrectionId = correction.id;
    marker.setAttribute('aria-label', 'Optional hyphen');
    marker.textContent = '\u00ad';
    return marker;
  }, {
    key: correction.id,
    side: 1,
  }));
}

function textRangeInNode(
  node: ProseMirrorNode,
  nodeOffset: number,
  from: number,
  to: number,
): { from: number; to: number } | null {
  const start = textPositionInNode(node, nodeOffset, from);
  const end = textPositionInNode(node, nodeOffset, to);
  return start !== null && end !== null && end > start
    ? { from: start, to: end }
    : null;
}

function textPositionInNode(
  node: ProseMirrorNode,
  nodeOffset: number,
  target: number,
): number | null {
  let textOffset = 0;
  let resolved: number | null = null;

  node.descendants((child, relativePosition) => {
    if (resolved !== null) return false;
    if (child.isText && child.text) {
      const end = textOffset + child.text.length;
      if (target >= textOffset && target <= end) {
        resolved = nodeOffset + 1 + relativePosition + (target - textOffset);
        return false;
      }
      textOffset = end;
      return false;
    }
    if (child.type.name === 'hardBreak') {
      if (target === textOffset) {
        resolved = nodeOffset + 1 + relativePosition;
        return false;
      }
      textOffset += 1;
      return false;
    }
    return true;
  });

  if (resolved === null && target === textOffset) {
    return nodeOffset + node.nodeSize - 1;
  }
  return resolved;
}

function groupByBlock<T extends { targetBlockId: string }>(
  values: readonly T[],
): Map<string, T[]> {
  const result = new Map<string, T[]>();
  for (const value of values) {
    const group = result.get(value.targetBlockId) ?? [];
    group.push(value);
    result.set(value.targetBlockId, group);
  }
  return result;
}

function stringAttribute(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function correctionSourceMatches(
  text: string,
  correction: OmiPublicationCorrection,
): boolean {
  if (!correction.sourceText) return true;
  const from = Math.max(0, Math.min(text.length, correction.from ?? 0));
  const to = Math.max(from, Math.min(text.length, correction.to ?? from));
  return text.slice(from, to) === correction.sourceText;
}
