import { createContext, useContext, useSyncExternalStore } from 'react';
import { AndroidLayoutEditingContext } from '../mobile/platform/androidDesktopLayout';
import { isMobileStudio } from '../mobile/platform/platform';

export const PublicationPreviewContext = createContext(false);

const query = '(max-width: 720px)';
function subscribe(listener: () => void): () => void {
  const media = window.matchMedia(query);
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}

export function usePublicationPreview(): boolean {
  const androidLayout = useContext(AndroidLayoutEditingContext);
  const preview = useSyncExternalStore(subscribe, () => isMobileStudio() || window.matchMedia(query).matches, () => false);
  return androidLayout ? androidLayout === 'compact' : preview;
}
