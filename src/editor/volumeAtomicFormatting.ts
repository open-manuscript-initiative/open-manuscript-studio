import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { WorkspaceDocumentIdentity } from '../workspace/documentSession';
import { planVolumeFormatting, volumeFormattingPlanIsCurrent, type VolumeFormattingCommand, type VolumeFormattingOwner } from './volumeSelectionFormatting';
import type { VolumeSelection } from './volumeSelection';

export interface VolumeAtomicMember {
  readonly rootSectionId: string;
  readonly identity: object;
  readonly before: EditorState;
  readonly transaction: Transaction;
}
export interface VolumeAtomicRequest {
  readonly identity: WorkspaceDocumentIdentity;
  readonly members: readonly VolumeAtomicMember[];
  /** A real adapter must call this inside its exclusive commit boundary,
   * immediately before publishing any document or history changes. */
  readonly validate: () => boolean;
}
export interface VolumeAtomicPort {
  readIdentity(): WorkspaceDocumentIdentity | null;
  readOwners(): readonly VolumeFormattingOwner[];
  /** Must guarantee all-or-none document publication AND one grouped history
   * event, including persistence and notifications. Sequential dispatch into
   * independent live editors is not a valid implementation. */
  commit(request: VolumeAtomicRequest): 'applied' | 'blocked' | 'uncertain';
}
export type VolumeAtomicResult = 'applied' | 'blocked' | 'unchanged' | 'uncertain';

/** Contract for a future atomic adapter. There is deliberately no production
 * implementation yet. Never retry or compensate an uncertain commit. */
export function createVolumeFormattingExecutor(port: VolumeAtomicPort) {
  let executing = false;
  let quarantined = false;
  return {
    execute(selection: VolumeSelection, command: VolumeFormattingCommand): VolumeAtomicResult {
      if (executing || quarantined) return 'blocked';
      executing = true;
      let attempted = false;
      try {
        const identity = port.readIdentity();
        if (!identity) return 'blocked';
        const plan = planVolumeFormatting(selection, identity, port.readOwners(), command);
        if (!plan) return 'blocked';
        if (!plan.steps.length) return 'unchanged';
        const validate = () => {
          const current = port.readIdentity();
          return Boolean(current && volumeFormattingPlanIsCurrent(plan, current, port.readOwners()));
        };
        if (!validate()) return 'blocked';
        attempted = true;
        const result = port.commit({ identity: Object.freeze({ ...identity }), members: plan.steps, validate });
        if (result === 'uncertain') quarantined = true;
        return result;
      } catch {
        if (attempted) { quarantined = true; return 'uncertain'; }
        return 'blocked';
      } finally { executing = false; }
    },
    get quarantined() { return quarantined; },
  };
}
