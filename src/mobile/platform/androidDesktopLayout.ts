import { createContext, useSyncExternalStore } from 'react';
import { getStudioPlatform } from './platform';

// Match the wide DTP workspace, including secondary mice on touch-first devices.
const desktopWindow = '(min-width: 1151px) and (min-height: 600px) and (any-pointer: fine)';
// A selected layout session survives resizing so unapplied style and PDF
// settings stay owned by the same editor until the user leaves the workspace.
export const AndroidLayoutEditingContext = createContext<'wide' | 'compact' | null>(null);

function subscribe(listener: () => void) {
  const media = window.matchMedia(desktopWindow);
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}

export function useAndroidDesktopWindow(): boolean {
  return useSyncExternalStore(subscribe,
    () => getStudioPlatform() === 'android' && window.matchMedia(desktopWindow).matches,
    () => false);
}
