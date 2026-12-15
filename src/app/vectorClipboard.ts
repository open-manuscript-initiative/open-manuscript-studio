import { useAuthStore } from '../store/authStore';
import { useStudioStore } from './useStudioStore';

// Survives switching between image dialogs. Never write SVG to the OS
// clipboard, browser storage, the manuscript or the collaboration provider.
let fragment: string | null = null;
let release: (() => void) | undefined;

export function readVectorClipboard() { return fragment; }

export function writeVectorClipboard(value: string) {
  release?.();
  const { hasOpenDocument, manuscript: { id } } = useStudioStore.getState();
  if (!hasOpenDocument) return;
  fragment = value;
  const unsubscribe = useStudioStore.subscribe(next => {
    if (!next.hasOpenDocument || next.manuscript.id !== id) release?.();
  });
  const unsubscribeUser = useAuthStore.subscribe((next, old) => {
    if (next.session?.userId !== old.session?.userId) release?.();
  });
  release = () => {
    unsubscribe(); unsubscribeUser();
    release = undefined; fragment = null;
  };
}
