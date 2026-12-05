import { Component, lazy, Suspense, useLayoutEffect, useMemo, type ReactNode } from 'react';
import { useTranslation } from '../i18n';
import { getCurrentUser, useAuthStore } from '../store/authStore';
import { publicationPreferenceStorage } from '../workspace/publicationPreferenceStorage';
import { registerPublicationEditor } from '../editor/publicationEditorActivity';
import '../styles/integrated-publication-workspace.css';

const PublicationEntry = lazy(() => import('./PublicationWorkspaceEntry').then(module => ({ default: module.PublicationWorkspaceEntry })));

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
  const message = locale === 'hu' ? 'A kiadványszerkesztő nem tölthető be.'
    : locale === 'de' ? 'Das Publikationslayout konnte nicht geladen werden.' : 'Publication workspace could not be loaded.';
  return <section className="omi-integrated-publication-workspace" data-integrated-publication-workspace="true">
    <PublicationWorkspaceBoundary onExit={onExit} message={message} close={t('common.close')}>
      <Suspense fallback={<p role="status">{t('common.loading')}</p>}>
        <PublicationEntry key={userId} workspaceStorage={workspaceStorage} />
      </Suspense>
    </PublicationWorkspaceBoundary>
  </section>;
}
