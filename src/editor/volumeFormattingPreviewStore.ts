import { create } from 'zustand';
import type { SharedStudySurface } from '../workspace/sharedStudySurface';
import type { readVolumeFormattingState } from './volumeSelectionFormatting';

type FormattingState = NonNullable<ReturnType<typeof readVolumeFormattingState>>;
export const useVolumeFormattingPreview = create<{ preview: { surface: SharedStudySurface; state: FormattingState; count: number } | null }>(() => ({ preview: null }));
export function clearVolumeFormattingPreview(surface: SharedStudySurface) {
  if (useVolumeFormattingPreview.getState().preview?.surface === surface)
    useVolumeFormattingPreview.setState({ preview: null });
}
