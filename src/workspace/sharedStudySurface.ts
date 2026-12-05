import type { Editor } from '@tiptap/core';
import { selectSharedPublicationOwners } from './sharedPublicationOwners';
import type { OmiManuscriptState } from '../types/omi';
import { createVolumeHistorySession } from '../editor/volumeHistorySession';
import { createStore } from 'zustand/vanilla';
import type { OmiPublicationCorrection } from '../types/omi';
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
  return {
    store,
    historyObservation,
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
      registrations.set(owner, registration);
      owner.home.appendChild(owner.host);
      store.setState(state => ({ owners: new Map(state.owners).set(owner.blockId, owner), owner: scope.kind === 'document' ? owner : state.owner }));
      return () => {
        if (registrations.get(owner) !== registration) return;
        registration.releaseProjection?.();
        session.release(lease);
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
      destination.appendChild(owner.host);
      const release = () => {
        if (registration.releaseProjection !== release) return;
        // Restore synchronously before the destination is removed from the DOM.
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
