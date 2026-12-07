import { workspaceUnavailableLabel } from '../i18n/workspaceSwitcher';
import { useContext, useMemo } from 'react';
import { AuthoringWorkspaceContext } from '../workspace/authoringWorkspaceContext';
import { useTranslation } from '../i18n';
import { getCurrentUser, useAuthStore } from '../store/authStore';
import { publicationPreferenceStorage } from '../workspace/publicationPreferenceStorage';
import { useStudioStore } from '../app/useStudioStore';
import { useMobilePublicationPresentation } from '../mobile/platform/publicationPresentation';
import { MobilePublicationPresentation } from './MobilePublicationPresentation';
import { PublicationStyleEditor } from './PublicationStyleEditor';

/** Preserve the established desktop module-loading path. Mobile selects
 * the isolated reader before mounting any editable publication workspace. */
export function PublicationWorkspaceEntry({ workspaceStorage }: { workspaceStorage?: Pick<Storage, 'getItem' | 'setItem'> } = {}) {
  const id = useStudioStore(state => state.manuscript.id);
  const workspace = useContext(AuthoringWorkspaceContext);
  const { locale } = useTranslation();
  const mobile = useMobilePublicationPresentation();
  const userId = useAuthStore(state => getCurrentUser(state)?.id);
  const scopedStorage = useMemo(() => workspaceStorage ?? (userId ? publicationPreferenceStorage(userId) : undefined), [workspaceStorage, userId]);
  if (mobile) return <MobilePublicationPresentation key={id} />;
  if (workspace && !workspace.localPublicationAvailable) return <p role="status">{workspaceUnavailableLabel(locale)}</p>;
  return <PublicationStyleEditor key={userId} workspaceStorage={scopedStorage} />;
}
