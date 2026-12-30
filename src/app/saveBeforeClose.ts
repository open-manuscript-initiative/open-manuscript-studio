import { getDeviceStorageMode } from '../services/deviceStorageMode';
import { saveExportBlob } from '../services/exportFileDelivery';
import { isNativeStudio, saveLocalManuscript, savePortableManuscriptCopy } from '../services/nativeManuscriptFile';
import { buildOmiContainer, omiContainerFileName } from '../services/omiContainer';
import { getCurrentUser, useAuthStore } from '../store/authStore';
import { documentSessionEpoch, flushNativeSaveRecoveryCheckpoint } from './lastSessionPersistence';
import { useStudioStore } from './useStudioStore';

type FilePicker = (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;

type CloseSaveResult = { status: 'cancelled' } | {
  status: 'saved' | 'download';
  isCurrent: () => boolean;
};

/** Called from a user gesture after selecting the requested tab. An initiated
 * download needs separate user confirmation because the browser cannot tell
 * Studio whether the download actually reached disk. */
export async function saveBeforeClose(manuscriptId: string, options?: { portableCopy?: boolean }): Promise<CloseSaveResult> {
  const user = getCurrentUser(useAuthStore.getState());
  const store = useStudioStore.getState();
  if (!user || !store.hasOpenDocument || store.manuscript.id !== manuscriptId) return { status: 'cancelled' };
  const epoch = documentSessionEpoch();
  store.checkpoint('manual');
  const manuscript = useStudioStore.getState().manuscript;
  const isCurrent = () => documentSessionEpoch() === epoch && useStudioStore.getState().hasOpenDocument
    && useStudioStore.getState().manuscript === manuscript && manuscript.id === manuscriptId;
  const guard = () => { if (!isCurrent()) throw new Error('DOCUMENT_CHANGED'); };
  guard();
  if (isNativeStudio()) {
    const path = !options?.portableCopy && getDeviceStorageMode(user.id) === 'own-device'
      ? await saveLocalManuscript(manuscript, () => flushNativeSaveRecoveryCheckpoint(manuscript))
      : await savePortableManuscriptCopy(manuscript);
    return path ? { status: 'saved', isCurrent } : { status: 'cancelled' };
  }

  const browser = window as Window & { showSaveFilePicker?: FilePicker };
  const handle = await browser.showSaveFilePicker?.({ suggestedName: omiContainerFileName(manuscript) });
  guard();
  const file = await buildOmiContainer(manuscript);
  if (!file.validForExport) throw new Error('INVALID_OMI_CONTAINER');
  guard();
  if (handle) {
    const writer = await handle.createWritable();
    try {
      guard();
      await writer.write(file.blob);
      guard();
      await writer.close();
    } catch (error) {
      await writer.abort().catch(() => {});
      throw error;
    }
    return { status: 'saved', isCurrent };
  }
  await saveExportBlob(file.blob, file.fileName, guard);
  return { status: 'download', isCurrent };
}
