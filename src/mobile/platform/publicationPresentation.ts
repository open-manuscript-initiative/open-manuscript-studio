import { useContext } from 'react';
import { AndroidLayoutEditingContext } from './androidDesktopLayout';
import { getStudioPlatform, type StudioPlatform } from './platform';

/** Device policy, not viewport width: landscape phones and iPad desktop-mode
 * user agents must not initialize the desktop publication workspace. */
export function isPublicationPresentationDevice(
  platform: StudioPlatform, userAgent: string, touchPoints: number, coarsePointer: boolean,
): boolean {
  return platform === 'android' || platform === 'ios' ||
    /Android|iPhone|iPad|iPod/i.test(userAgent) ||
    (/Macintosh|Mac OS X/i.test(userAgent) && touchPoints > 1) ||
    (coarsePointer && touchPoints > 0);
}

export function useMobilePublicationPresentation(): boolean {
  const androidLayout = useContext(AndroidLayoutEditingContext);
  return !androidLayout && isPublicationPresentationDevice(
    getStudioPlatform(), typeof navigator === 'undefined' ? '' : navigator.userAgent,
    typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints,
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
  );
}
