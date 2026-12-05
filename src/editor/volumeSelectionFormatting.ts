import { closeHistory } from '@tiptap/pm/history';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { WorkspaceDocumentIdentity } from '../workspace/documentSession';
import { volumeSelectionIsCurrent, type VolumeSelection, type VolumeSelectionOwner } from './volumeSelection';

export interface VolumeFormattingOwner extends VolumeSelectionOwner {
  readonly state: EditorState;
  readonly editable: boolean;
}
export type VolumeFormattingCommand = { readonly kind: 'mark'; readonly name: 'bold' | 'italic' | 'underline' | 'strike'; readonly enabled: boolean };
export interface VolumeFormattingStep {
  readonly rootSectionId: string;
  readonly identity: object;
  readonly before: EditorState;
  readonly transaction: Transaction;
}
export interface VolumeFormattingPlan {
  readonly selection: VolumeSelection;
  readonly steps: readonly VolumeFormattingStep[];
}

/** Prepare all native transactions before any dispatch. Explicit set/unset
 * avoids toggling independently in mixed-format selections. This is a plan,
 * not an atomic multi-editor commit or a permission grant. */
export function planVolumeFormatting(selection: VolumeSelection, identity: WorkspaceDocumentIdentity,
  owners: readonly VolumeFormattingOwner[], command: VolumeFormattingCommand): VolumeFormattingPlan | null {
  if (!volumeSelectionIsCurrent(selection, identity, owners)) return null;
  const steps: VolumeFormattingStep[] = [];
  try {
    for (const range of selection.ranges) {
      const owner = owners.find(candidate => candidate.rootSectionId === range.rootSectionId);
      if (!owner || !owner.editable || owner.state.doc !== range.doc) return null;
      const mark = owner.state.schema.marks[command.name];
      if (!mark) return null;
      if (range.from === range.to) continue;
      let eligibleText = false;
      let unsupportedText = false;
      owner.state.doc.nodesBetween(range.from, range.to, (node, _pos, parent) => {
        if (node.isText) {
          if (parent?.type.allowsMarkType(mark)) eligibleText = true;
          else unsupportedText = true;
        }
      });
      if (unsupportedText) return null;
      if (!eligibleText) continue;
      const tr = owner.state.tr;
      if (command.enabled) tr.addMark(range.from, range.to, mark.create());
      else tr.removeMark(range.from, range.to, mark);
      if (tr.docChanged) steps.push(Object.freeze({ rootSectionId: range.rootSectionId, identity: owner.identity,
        before: owner.state, transaction: closeHistory(tr) }));
    }
    return Object.freeze({ selection, steps: Object.freeze(steps) });
  } catch { return null; }
}

/** Recheck exact states and permissions immediately before any future commit.
 * A caller must still establish multi-owner atomicity/history semantics. */
export function volumeFormattingPlanIsCurrent(plan: VolumeFormattingPlan, identity: WorkspaceDocumentIdentity,
  owners: readonly VolumeFormattingOwner[]): boolean {
  return volumeSelectionIsCurrent(plan.selection, identity, owners)
    && plan.selection.ranges.every(range => {
      const owner = owners.find(candidate => candidate.rootSectionId === range.rootSectionId);
      return Boolean(owner?.editable && owner.state.doc === range.doc);
    })
    && plan.steps.every(step => owners.some(owner => owner.rootSectionId === step.rootSectionId
      && owner.identity === step.identity && owner.state === step.before && step.transaction.before === owner.state.doc));
}
