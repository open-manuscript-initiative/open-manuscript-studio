import type { EditorState } from '@tiptap/pm/state';
import type { WorkspaceDocumentIdentity } from '../workspace/documentSession';
import { volumeGroupHistoryTransitionIsValid, createVolumeHistorySession, type VolumeHistoryGroupCommit, type VolumeHistoryOwner } from './volumeHistorySession';
import { projectVolumeFormattingSections, type VolumeCanonicalProjectionOptions } from './volumeCanonicalFormatting';
import { prepareVolumeWorkingPublication, reduceVolumeWorkingPublication, type VolumeWorkingStoreSnapshot } from './volumeWorkingFormatting';
import { planVolumeFormatting, type VolumeFormattingCommand } from './volumeSelectionFormatting';
import type { VolumeSelection } from './volumeSelection';

interface DetachedStudy {
  readonly rootSectionId: string;
  readonly state: EditorState;
}

/** End-to-end reference implementation: one authoritative immutable snapshot
 * contains editor states AND canonical working state. Only exclusively owned
 * detached states with side-effect-free plugins are supported. No live views,
 * collaboration, Zustand subscribers or persistence are attached. */
export function createDetachedVolumeExecution(identity: WorkspaceDocumentIdentity, initial: VolumeWorkingStoreSnapshot,
  studies: readonly DetachedStudy[], options: VolumeCanonicalProjectionOptions = {}) {
  const scope = Object.freeze({ ...identity });
  const session = createVolumeHistorySession();
  let snapshot = { working: initial, states: studies.map(study => study.state) };
  let checkpoints = 0;
  let busy = false;
  const owners: VolumeHistoryOwner[] = studies.map((_study, index) => ({
    identity: {},
    readState: () => snapshot.states[index]!,
    usable: () => snapshot.working.hasOpenDocument,
    dispatch() { throw new Error('Detached group execution must not dispatch individually'); },
  }));
  const registered = owners.every(owner => session.register(owner));
  const readOwners = () => studies.map((study, index) => ({
    rootSectionId: study.rootSectionId, identity: owners[index]!.identity!, state: snapshot.states[index]!,
    doc: snapshot.states[index]!.doc, editable: snapshot.working.hasOpenDocument,
  }));
  const commit: VolumeHistoryGroupCommit = (members, validate, kind) => {
    const before = snapshot;
    if (!validate()) return 'blocked';
    const states = [...before.states];
    const observations = [];
    for (const member of members) {
      const index = owners.indexOf(member.owner);
      if (index < 0 || states[index] !== member.before) return 'blocked';
      const applied = member.before.applyTransaction(member.transaction);
      if (applied.transactions.length !== 1 || applied.transactions[0] !== member.transaction
        || !applied.state.doc.eq(member.transaction.doc)
        || !volumeGroupHistoryTransitionIsValid(kind, member.before, applied.state)) return 'blocked';
      states[index] = applied.state;
      observations.push({ member, applied, index });
    }
    const manuscript = before.working.manuscript;
    const sections = projectVolumeFormattingSections(manuscript.sections, observations.map(({ member, applied, index }) => ({
      rootSectionId: studies[index]!.rootSectionId, before: member.before.doc, after: applied.state.doc,
    })), options);
    if (!sections) return 'blocked';
    const publication = prepareVolumeWorkingPublication(manuscript, before.working.pendingChangeSet, {
      manuscriptId: manuscript.id, baseRevisionId: manuscript.headRevisionId, beforeSections: manuscript.sections, sections,
    });
    const patch = publication && reduceVolumeWorkingPublication(before.working, publication);
    if (!patch || !publication.events.length || snapshot !== before || !validate()) return 'blocked';
    // Single publication point, with no external listeners or side effects.
    snapshot = { states, working: { ...before.working, ...patch } };
    for (const { member, applied } of observations)
      session.observe(member.owner, member.before, applied.state, applied.transactions);
    return 'applied';
  };
  function run(action: () => 'applied' | 'blocked' | 'uncertain') {
    if (busy || !registered || !session.valid || scope.manuscriptId !== snapshot.working.manuscript.id) return 'blocked';
    busy = true;
    try {
      const result = action();
      if (result === 'applied') checkpoints++;
      return result;
    } finally { busy = false; }
  }
  return {
    readOwners,
    readWorking: () => snapshot.working,
    format(selection: VolumeSelection, command: VolumeFormattingCommand) {
      return run(() => {
        const plan = planVolumeFormatting(selection, scope, readOwners(), command);
        if (!plan || plan.steps.length < 2) return 'blocked';
        const members = plan.steps.map(step => ({
          owner: owners.find(owner => owner.identity === step.identity)!,
          before: step.before, transaction: step.transaction,
        }));
        return session.executeGroupEdit(members, commit);
      });
    },
    history(kind: 'undo' | 'redo') { return run(() => session.executeGroupHistory(kind, commit)); },
    get confirmedCheckpointRequests() { return checkpoints; },
    get valid() { return registered && session.valid; },
  };
}
