import { translateCatalog } from '../i18n/translate';
import { Component, useLayoutEffect, useMemo, type ReactNode } from 'react';
import { useTranslation } from '../i18n';
import { getCurrentUser, useAuthStore } from '../store/authStore';
import { publicationPreferenceStorage } from '../workspace/publicationPreferenceStorage';
import { registerPublicationEditor } from '../editor/publicationEditorActivity';
import '../styles/integrated-publication-workspace.css';

// Already loaded by the compatibility menu. Keep the editor outside a lazy
// Suspense reveal, which can reconnect effects after Tiptap has destroyed a view.
import { PublicationWorkspaceEntry } from './PublicationWorkspaceEntry';

class PublicationWorkspaceBoundary extends Component<{ children: ReactNode; onExit: () => void; message: string; close: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert"><p>{this.props.message}</p><button type="button" onClick={this.props.onExit}>{this.props.close}</button></div>;
  }
}

/** Reuse the production DTP entry inside the persistent app shell. Reserve
 * authoring suspension for the entire DTP lifetime, including lazy load,
 * matter editing and presentation; the canvas's existing owner is nested.
 * Releasing this owner resumes the original authoring editor. */
export function IntegratedPublicationWorkspace({ onExit }: { onExit: () => void }) {
  const { t, locale } = useTranslation();
  const userId = useAuthStore(state => getCurrentUser(state)?.id);
  const workspaceStorage = useMemo(() => userId ? publicationPreferenceStorage(userId) : undefined, [userId]);
  useLayoutEffect(() => registerPublicationEditor(), []);
  const message = translateCatalog(locale, "/interface/uiLabels/integratedPublicationWorkspace.publication-workspace-could-not-be-loade-ccc6d2b");
  return <section className="omi-integrated-publication-workspace" data-integrated-publication-workspace="true">
    <PublicationWorkspaceBoundary onExit={onExit} message={message} close={t('common.close')}>
      <PublicationWorkspaceEntry key={userId} workspaceStorage={workspaceStorage} />
    </PublicationWorkspaceBoundary>
  </section>;
}
