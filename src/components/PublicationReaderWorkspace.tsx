import { useLayoutEffect } from 'react';
import { registerPublicationReader } from '../editor/publicationEditorActivity';
import { MobilePublicationPresentation } from './MobilePublicationPresentation';
import '../styles/publication-reader-workspace.css';

/** No editable publication canvas or desktop pagination owner. Suspend the
 * retained authoring surface's input while its canonical synchronization remains live. */
export function PublicationReaderWorkspace({ onEditLayout }: { onEditLayout?: () => void }) {
  useLayoutEffect(() => registerPublicationReader(), []);
  return <section className="omi-publication-reader-workspace" data-publication-reader-workspace="true">
    <MobilePublicationPresentation onEditLayout={onEditLayout} />
  </section>;
}
