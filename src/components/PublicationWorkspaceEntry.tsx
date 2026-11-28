import { lazy, Suspense } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { useMobilePublicationPresentation } from '../mobile/platform/publicationPresentation';
import { MobilePublicationPresentation } from './MobilePublicationPresentation';

const DesktopPublicationEditor = lazy(() => import('./PublicationStyleEditor').then(module => ({ default: module.PublicationStyleEditor })));

/** Mobile never mounts or requests the desktop editor chunk through this entry. */
export function PublicationWorkspaceEntry() {
  const id = useStudioStore(state => state.manuscript.id);
  const mobile = useMobilePublicationPresentation();
  if (mobile) return <MobilePublicationPresentation key={id} />;
  return <Suspense fallback={<progress />}><DesktopPublicationEditor /></Suspense>;
}
