import type { Editor } from '@tiptap/core';
import { createStore } from 'zustand/vanilla';
import type { OmiPublicationCorrection } from '../types/omi';
import type { OmiPublicationFlowBreak } from '../editor/extensions/OmiProofingMarksExtension';
import type { ProofingSelection } from '../model/proofing';
import { createWorkspaceDocumentSession, type WorkspaceDocumentIdentity, type WorkspaceSessionLease } from './documentSession';

export interface SharedStudyOwner {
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

/** One local document owner, scoped by the shell to account/tab/manuscript.
 * Transport the stable portal host, never clone a view or transfer plugin state. */
export function createSharedStudySurface(identity: WorkspaceDocumentIdentity) {
  const session = createWorkspaceDocumentSession(() => identity);
  const store = createStore<{
    owner: SharedStudyOwner | null;
    projection: { owner: SharedStudyOwner; configuration: SharedStudyConfiguration } | null;
  }>(() => ({ owner: null, projection: null }));
  let lease: WorkspaceSessionLease | null = null;
  let releaseProjection: (() => void) | null = null;
  return {
    store,
    register(owner: SharedStudyOwner): (() => void) | undefined {
      if (store.getState().owner || owner.editor.isDestroyed || !owner.home.isConnected) return;
      lease = session.attach({ identity, scope: { kind: 'document' }, historyOwner: 'prosemirror',
        readState: () => owner.editor.state, dispatch: tr => owner.editor.view.dispatch(tr) });
      if (!lease) return;
      owner.home.appendChild(owner.host);
      store.setState({ owner });
      return () => {
        if (store.getState().owner !== owner) return;
        releaseProjection?.();
        if (lease) session.release(lease);
        lease = null;
        store.setState({ owner: null, projection: null });
      };
    },
    project(owner: SharedStudyOwner, destination: HTMLElement, configuration: SharedStudyConfiguration) {
      if (store.getState().owner !== owner || releaseProjection || !lease
        || owner.editor.isDestroyed || !owner.host.isConnected || !destination.isConnected
        || session.switchWorkspace(lease, 'publication') === 'stale-session') return null;
      destination.appendChild(owner.host);
      store.setState({ projection: { owner, configuration } });
      const release = () => {
        if (releaseProjection !== release) return;
        // Restore synchronously before the destination is removed from the DOM.
        owner.home.appendChild(owner.host);
        if (lease) session.switchWorkspace(lease, 'manuscript');
        releaseProjection = null;
        store.setState({ projection: null });
      };
      releaseProjection = release;
      return {
        release,
        update(next: SharedStudyConfiguration) {
          if (releaseProjection === release && store.getState().owner === owner)
            store.setState({ projection: { owner, configuration: next } });
        },
      };
    },
  };
}
export type SharedStudySurface = ReturnType<typeof createSharedStudySurface>;
