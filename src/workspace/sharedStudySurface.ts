import type { Editor } from '@tiptap/core';
import { selectSharedPublicationOwners } from './sharedPublicationOwners';
import { createVolumeSelection, volumeSelectionIsCurrent, type VolumeSelection, type VolumeSelectionPoint } from '../editor/volumeSelection';
import { resolveVolumeMarkCommand, readVolumeFormattingState, planVolumeFormatting, volumeFormattingPlanIsCurrent, type VolumeFormattingCommand, type VolumeFormattingOwner } from '../editor/volumeSelectionFormatting';
import { projectVolumeFormattingSections, type VolumeCanonicalProjectionOptions } from '../editor/volumeCanonicalFormatting';
import { buildSectionNumberMap } from '../model/sectionNumbering';
import { createVolumeHistorySession } from '../editor/volumeHistorySession';
import { createStore } from 'zustand/vanilla';
import type { OmiManuscriptState, OmiPublicationCorrection } from '../types/omi';
import type { OmiPublicationFlowBreak } from '../editor/extensions/OmiProofingMarksExtension';
import type { ProofingSelection } from '../model/proofing';
import { createWorkspaceDocumentSession, type WorkspaceDocumentIdentity, type WorkspaceEditorScope, type WorkspaceSessionLease } from './documentSession';

export interface SharedStudyOwner {
  scope?: WorkspaceEditorScope;
  blockId: string;
  editor: Editor;
  host: HTMLElement;
  home: HTMLElement;
}
export interface SharedStudyConfiguration {
  proofingMode?: 'editor' | 'publication';
  onProofingSelection?: (selection: ProofingSelection | null) => void;
  editable: boolean;
  corrections: readonly OmiPublicationCorrection[];
  flowBreaks: readonly OmiPublicationFlowBreak[];
  textFlowBreaks: readonly OmiPublicationFlowBreak[];
  nextStyles: ReadonlyMap<string, string>;
  defaultStyle: string;
}

/** Local document or independent study owners, scoped to account/tab/manuscript.
 * Transport stable portal hosts; every owner retains its own view and history. */
export function createSharedStudySurface(identity: WorkspaceDocumentIdentity) {
  type Projection = { owner: SharedStudyOwner; configuration: SharedStudyConfiguration };
  const store = createStore<{
    owners: ReadonlyMap<string, SharedStudyOwner>;
    projections: ReadonlyMap<string, Projection>;
    owner: SharedStudyOwner | null;
    projection: Projection | null;
  }>(() => ({ owners: new Map(), projections: new Map(), owner: null, projection: null }));
  const registrations = new Map<SharedStudyOwner, { session: ReturnType<typeof createWorkspaceDocumentSession>;
    lease: WorkspaceSessionLease;
    scope: WorkspaceEditorScope; releaseProjection: (() => void) | null }>();
  const historyObservation = createVolumeHistorySession();
  let volumeSelection: VolumeSelection | null = null;
  type SelectionManuscript = Pick<OmiManuscriptState, 'id' | 'documentStructure' | 'sections'> & Partial<Pick<OmiManuscriptState, 'sectionNumberingStyle'>>;
  function selectionOwners(manuscript: SelectionManuscript, currentIdentity: WorkspaceDocumentIdentity) {
    if (identity.tabId !== currentIdentity.tabId || identity.manuscriptId !== currentIdentity.manuscriptId
      || manuscript.id !== identity.manuscriptId) return null;
    const current = store.getState();
    try {
      const selected = selectSharedPublicationOwners(manuscript, current.owners);
      if (!selected || selected.length < 2 || selected.length !== current.owners.size
        || (current.projections.size !== 0 && current.projections.size !== selected.length)) return null;
      if (!selected.every(owner => owner.scope?.kind === 'study' && owner.editor.view.dom.isConnected
        && !owner.editor.view.dom.closest('[hidden], [inert]')
        && (!current.projections.size || current.projections.get(owner.blockId)?.owner === owner))) return null;
      return selected.flatMap(owner => owner.scope?.kind === 'study'
        ? [{ rootSectionId: owner.scope.rootSectionId, identity: owner.editor, doc: owner.editor.state.doc }] : []);
    } catch { return null; }
  }
  function formattingOwners(manuscript: SelectionManuscript, currentIdentity: WorkspaceDocumentIdentity): VolumeFormattingOwner[] | null {
    const selected = selectionOwners(manuscript, currentIdentity);
    if (!selected) return null;
    const current = store.getState();
    try {
      return selected.map(snapshot => {
        const owner = [...current.owners.values()].find(candidate => candidate.editor === snapshot.identity);
        if (!owner || owner.editor.isDestroyed || owner.editor.state.doc !== snapshot.doc) throw new Error('Stale formatting owner');
        return { ...snapshot, state: owner.editor.state, editable: owner.editor.isEditable
          && (!current.projections.size || current.projections.get(owner.blockId)?.configuration.editable === true) };
      });
    } catch { return null; }
  }
  function prepareFormatting(manuscript: SelectionManuscript, currentIdentity: WorkspaceDocumentIdentity,
    command: VolumeFormattingCommand, options: VolumeCanonicalProjectionOptions = {}) {
    if (!volumeSelection) return null;
    const owners = formattingOwners(manuscript, currentIdentity);
    if (!owners || !volumeSelectionIsCurrent(volumeSelection, identity, owners)) return null;
    const plan = planVolumeFormatting(volumeSelection, identity, owners, command);
    if (!plan) return null;
    const projectionOptions = { ...options, sectionNumbers: options.sectionNumbers
      ?? (manuscript.sectionNumberingStyle ? buildSectionNumberMap(manuscript.sections, manuscript.sectionNumberingStyle) : undefined) };
    const sections = plan.steps.length ? projectVolumeFormattingSections(manuscript.sections,
      plan.steps.map(step => ({ rootSectionId: step.rootSectionId, before: step.before.doc, after: step.transaction.doc })), projectionOptions) : manuscript.sections;
    if (!sections) return null;
    const latest = formattingOwners(manuscript, currentIdentity);
    if (!latest || !volumeFormattingPlanIsCurrent(plan, identity, latest)) return null;
    return { plan, beforeSections: manuscript.sections, sections };
  }
  return {
    store,
    historyObservation,
    readVolumeSelectionOwners: selectionOwners,
    readVolumeFormattingState(manuscript: SelectionManuscript, currentIdentity: WorkspaceDocumentIdentity) {
      const owners = formattingOwners(manuscript, currentIdentity);
      return volumeSelection && owners ? readVolumeFormattingState(volumeSelection, identity, owners) : null;
    },
    /** Read-only bridge to the live owners and canonical document. Never dispatch
     * or apply live plugins during preflight. The result is not a commit token. */
    prepareVolumeFormatting: prepareFormatting,
    /** Explicit toolbar intent, recalculated from the current logical
     * selection rather than a cached UI state or native local caret. */
    prepareVolumeMarkToggle(manuscript: SelectionManuscript, currentIdentity: WorkspaceDocumentIdentity,
      name: Extract<VolumeFormattingCommand, { kind: 'mark' }>['name'], options: VolumeCanonicalProjectionOptions = {}) {
      const owners = formattingOwners(manuscript, currentIdentity);
      if (!volumeSelection || !owners) return null;
      const state = readVolumeFormattingState(volumeSelection, identity, owners);
      const command = state && resolveVolumeMarkCommand(state, name);
      return command ? prepareFormatting(manuscript, currentIdentity, command, options) : null;
    },
    setVolumeSelection(manuscript: SelectionManuscript, currentIdentity: WorkspaceDocumentIdentity,
      anchor: VolumeSelectionPoint, head: VolumeSelectionPoint): VolumeSelection | null {
      const owners = selectionOwners(manuscript, currentIdentity);
      volumeSelection = owners ? createVolumeSelection(identity, owners, anchor, head) : null;
      return volumeSelection;
    },
    readVolumeSelection(manuscript: SelectionManuscript, currentIdentity: WorkspaceDocumentIdentity): VolumeSelection | null {
      if (!volumeSelection) return null;
      const owners = selectionOwners(manuscript, currentIdentity);
      if (!owners || !volumeSelectionIsCurrent(volumeSelection, identity, owners)) volumeSelection = null;
      return volumeSelection;
    },
    clearVolumeSelection(): void { volumeSelection = null; },
    matchesManuscript(manuscriptId: string): boolean { return identity.manuscriptId === manuscriptId; },
    canUseVolumeHistory(manuscript: Pick<OmiManuscriptState, 'documentStructure' | 'sections'>, activeEditor: Editor): boolean {
      const current = store.getState();
      try {
        const selected = selectSharedPublicationOwners(manuscript, current.owners);
        if (!selected || selected.length < 2 || selected.length !== current.owners.size
          || !selected.some(owner => owner.editor === activeEditor)
          || !historyObservation.covers(selected.map(owner => owner.editor))) return false;
        if (current.projections.size !== 0 && current.projections.size !== selected.length) return false;
        return selected.every(owner => {
          const projection = current.projections.get(owner.blockId);
          return (!current.projections.size || (projection?.owner === owner && projection.configuration.editable))
            && owner.editor.isEditable && owner.editor.view.dom.isConnected
            && !owner.editor.view.dom.closest('[hidden], [inert]');
        });
      } catch { return false; }
    },
    register(owner: SharedStudyOwner): (() => void) | undefined {
      const current = store.getState();
      const scope = owner.scope ?? { kind: 'document' };
      if (current.owners.has(owner.blockId) || current.owner || (scope.kind === 'document' && current.owners.size)
        || owner.editor.isDestroyed || !owner.home.isConnected
        || [...registrations.values()].some(entry => entry.scope.kind === 'study' && scope.kind === 'study' && entry.scope.rootSectionId === scope.rootSectionId)) return;
      const session = createWorkspaceDocumentSession(() => identity);
      const lease = session.attach({ identity, scope, historyOwner: 'prosemirror',
        readState: () => owner.editor.state, dispatch: tr => owner.editor.view.dispatch(tr) });
      if (!lease) return;
      const registration = { session, lease, scope, releaseProjection: null as (() => void) | null };
      volumeSelection = null;
      registrations.set(owner, registration);
      owner.home.appendChild(owner.host);
      store.setState(state => ({ owners: new Map(state.owners).set(owner.blockId, owner), owner: scope.kind === 'document' ? owner : state.owner }));
      return () => {
        if (registrations.get(owner) !== registration) return;
        registration.releaseProjection?.();
        session.release(lease);
        volumeSelection = null;
        registrations.delete(owner);
        store.setState(state => {
          const owners = new Map(state.owners); owners.delete(owner.blockId);
          return { owners, owner: state.owner === owner ? null : state.owner };
        });
      };
    },
    project(owner: SharedStudyOwner, destination: HTMLElement, configuration: SharedStudyConfiguration) {
      const registration = registrations.get(owner);
      if (store.getState().owners.get(owner.blockId) !== owner || !registration || registration.releaseProjection
        || owner.editor.isDestroyed || !owner.host.isConnected || !destination.isConnected
        || !['changed', 'unchanged'].includes(registration.session.switchWorkspace(registration.lease, 'publication', registration.scope))) return null;
      volumeSelection = null;
      destination.appendChild(owner.host);
      const release = () => {
        if (registration.releaseProjection !== release) return;
        // Restore synchronously before the destination is removed from the DOM.
        volumeSelection = null;
        owner.home.appendChild(owner.host);
        registration.session.switchWorkspace(registration.lease, 'manuscript');
        registration.releaseProjection = null;
        store.setState(state => {
          const projections = new Map(state.projections); projections.delete(owner.blockId);
          return { projections, projection: state.projection?.owner === owner ? null : state.projection };
        });
      };
      registration.releaseProjection = release;
      const publish = (next: SharedStudyConfiguration) => store.setState(state => {
        const previous = state.projections.get(owner.blockId)?.configuration;
        // Recreated but equivalent layout inputs must not trigger another
        // synchronous external-store render of the publishing canvas.
        if (previous && previous.editable === next.editable && previous.proofingMode === next.proofingMode
          && previous.onProofingSelection === next.onProofingSelection
          && previous.defaultStyle === next.defaultStyle
          && previous.nextStyles.size === next.nextStyles.size
          && [...previous.nextStyles].every(([id, value]) => next.nextStyles.get(id) === value)
          && (previous.corrections === next.corrections || JSON.stringify(previous.corrections) === JSON.stringify(next.corrections))
          && (previous.flowBreaks === next.flowBreaks || JSON.stringify(previous.flowBreaks) === JSON.stringify(next.flowBreaks))
          && (previous.textFlowBreaks === next.textFlowBreaks || JSON.stringify(previous.textFlowBreaks) === JSON.stringify(next.textFlowBreaks))) return state;
        const projection = { owner, configuration: next };
        return { projections: new Map(state.projections).set(owner.blockId, projection),
          projection: registration.scope.kind === 'document' ? projection : state.projection };
      });
      publish(configuration);
      return {
        release,
        update(next: SharedStudyConfiguration) {
          if (registration.releaseProjection === release && registrations.get(owner) === registration) publish(next);
        },
      };
    },
  };
}
export type SharedStudySurface = ReturnType<typeof createSharedStudySurface>;
