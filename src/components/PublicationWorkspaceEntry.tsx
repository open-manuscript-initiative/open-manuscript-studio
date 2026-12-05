import { useStudioStore } from '../app/useStudioStore';
import { useMobilePublicationPresentation } from '../mobile/platform/publicationPresentation';
import { MobilePublicationPresentation } from './MobilePublicationPresentation';
import { PublicationStyleEditor } from './PublicationStyleEditor';

/** Preserve the established desktop module-loading path. Mobile selects
 * the isolated reader before mounting any editable publication workspace. */
export function PublicationWorkspaceEntry({ workspaceStorage }: { workspaceStorage?: Pick<Storage, 'getItem' | 'setItem'> } = {}) {
  const id = useStudioStore(state => state.manuscript.id);
  const mobile = useMobilePublicationPresentation();
  if (mobile) return <MobilePublicationPresentation key={id} />;
  return <PublicationStyleEditor workspaceStorage={workspaceStorage} />;
}
