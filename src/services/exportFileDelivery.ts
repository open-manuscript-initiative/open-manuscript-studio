import { getStudioPlatform } from '../mobile/platform/platform';
import { downloadBlobInBrowser } from './browserBlobDownload';
import { isNativeStudio } from './nativeManuscriptFile';

export interface ExportDeliveryResult {
  saved: boolean;
  path?: string;
}

export interface ExportWithSidecarDeliveryResult extends ExportDeliveryResult {
  sidecarSaved: boolean;
  sidecarPath?: string;
}

/**
 * Delivers an exported file using the platform-native save dialog in Tauri
 * builds and a normal browser download on the web. Export generation stays
 * independent from the delivery mechanism, so the same exporters work in the
 * hosted Studio and in desktop/mobile application builds.
 */
export async function saveExportBlob(
  blob: Blob,
  fileName: string,
  assertCurrent?: (destination?: string) => void,
): Promise<ExportDeliveryResult> {
  assertCurrent?.();
  if (!isNativeStudio()) {
    downloadBlobInBrowser(blob, fileName);
    return { saved: true };
  }

  const { save } = await import('@tauri-apps/plugin-dialog');
  const { writeFile, readFile } = await import('@tauri-apps/plugin-fs');
  const platform = getStudioPlatform();
  assertCurrent?.();
  const selected = await save({
    defaultPath: fileName,
    filters: [dialogFilter(fileName, platform)],
  });

  if (!selected) return { saved: false };

  const bytes = new Uint8Array(await blob.arrayBuffer());
  assertCurrent?.(selected);
  await writeFile(selected, bytes);
  if (platform === 'android') await verifySavedBytes(selected, bytes, readFile);

  // Android content:// and iOS file:// document-provider URLs are transport
  // details. Mobile users work with the system Files/Documents surface rather
  // than filesystem paths, so do not expose those URIs in success messages.
  if (platform === 'android' || platform === 'ios') {
    return { saved: true };
  }

  return { saved: true, path: selected };
}


/**
 * Saves an exported artifact together with its provenance sidecar.
 *
 * Web builds trigger two downloads. Desktop Tauri builds ask for the artifact
 * path once and write the sidecar next to it using the final selected filename.
 * Mobile document providers do not expose a sibling filesystem path, so they
 * receive a second save dialog for the sidecar.
 *
 * Callers may invalidate a pending export until its first artifact write.
 * Once that write starts, finish saving its matching sidecar: a later change
 * must not deliberately strand an artifact without its provenance. This is
 * not an atomic two-file save; IO errors and cancellation still apply.
 */
export async function saveExportBlobWithSidecar(
  blob: Blob,
  fileName: string,
  sidecarText: string,
  sidecarFileName: string,
  assertCurrent?: () => void,
): Promise<ExportWithSidecarDeliveryResult> {
  assertCurrent?.();
  const sidecarBlob = new Blob([sidecarText], {
    type: 'application/json;charset=utf-8',
  });

  if (!isNativeStudio()) {
    downloadBlobInBrowser(blob, fileName);
    downloadBlobInBrowser(sidecarBlob, sidecarFileName);
    return { saved: true, sidecarSaved: true };
  }

  const { save } = await import('@tauri-apps/plugin-dialog');
  const { writeFile, readFile } = await import('@tauri-apps/plugin-fs');
  const platform = getStudioPlatform();
  assertCurrent?.();
  const selected = await save({
    defaultPath: fileName,
    filters: [dialogFilter(fileName, platform)],
  });

  if (!selected) return { saved: false, sidecarSaved: false };

  assertCurrent?.();
  const artifactBytes = new Uint8Array(await blob.arrayBuffer());
  assertCurrent?.();
  await writeFile(selected, artifactBytes);
  if (platform === 'android') await verifySavedBytes(selected, artifactBytes, readFile);

  if (platform === 'android' || platform === 'ios') {
    const sidecarSelected = await save({
      defaultPath: sidecarFileName,
      filters: [dialogFilter(sidecarFileName, platform)],
    });
    if (!sidecarSelected) {
      return { saved: true, sidecarSaved: false };
    }
    const sidecarBytes = new Uint8Array(await sidecarBlob.arrayBuffer());
    await writeFile(sidecarSelected, sidecarBytes);
    if (platform === 'android') await verifySavedBytes(sidecarSelected, sidecarBytes, readFile);
    return { saved: true, sidecarSaved: true };
  }

  const sidecarPath = `${selected}.omi-build.json`;
  await writeFile(
    sidecarPath,
    new Uint8Array(await sidecarBlob.arrayBuffer()),
  );
  return {
    saved: true,
    path: selected,
    sidecarSaved: true,
    sidecarPath,
  };
}

export async function saveExportText(
  value: string,
  fileName: string,
  mediaType: string,
): Promise<ExportDeliveryResult> {
  return saveExportBlob(new Blob([value], { type: mediaType }), fileName);
}

function dialogFilter(
  fileName: string,
  platform: ReturnType<typeof getStudioPlatform>,
): { name: string; extensions: string[] } {
  return {
    name: 'Open Manuscript export',
    // Android's Storage Access Framework primarily filters by MIME type.
    // iOS/iPadOS Files/UIDocumentPicker supports filename extensions, like
    // desktop platforms, so keep extension filters there.
    extensions: platform === 'android'
      ? [mimeTypeForFileName(fileName)]
      : [extensionForFileName(fileName)],
  };
}

function mimeTypeForFileName(fileName: string): string {
  const normalized = fileName.trim().toLowerCase();
  if (normalized.endsWith('.omi')) return 'application/vnd.openmanuscript.omi+zip';
  if (normalized.endsWith('.omi.zip') || normalized.endsWith('.html.zip')) return 'application/zip';
  if (normalized.endsWith('.omi.json') || normalized.endsWith('.json')) return 'application/json';
  if (normalized.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (normalized.endsWith('.odt')) return 'application/vnd.oasis.opendocument.text';
  if (normalized.endsWith('.epub')) return 'application/epub+zip';
  if (normalized.endsWith('.pdf')) return 'application/pdf';
  if (normalized.endsWith('.xml')) return 'application/xml';
  if (normalized.endsWith('.ris')) return 'application/x-research-info-systems';
  if (normalized.endsWith('.tex')) return 'text/plain';
  return 'application/octet-stream';
}

function extensionForFileName(fileName: string): string {
  const normalized = fileName.trim().toLowerCase();
  if (normalized.endsWith('.omi.zip') || normalized.endsWith('.html.zip')) return 'zip';
  if (normalized.endsWith('.omi.json')) return 'json';

  const lastDot = normalized.lastIndexOf('.');
  if (lastDot >= 0 && lastDot < normalized.length - 1) {
    return normalized.slice(lastDot + 1);
  }
  return '*';
}


/** Fail closed if Android's document provider accepted a write but persisted no bytes. */
async function verifySavedBytes(
  uri: string,
  expected: Uint8Array,
  readFile: (path: string) => Promise<Uint8Array>,
): Promise<void> {
  const actual = await readFile(uri).catch(() => {
    throw new Error('Android save could not be verified by reading the selected document back.');
  });
  if (actual.byteLength !== expected.byteLength || actual.some((value, index) => value !== expected[index])) {
    throw new Error(`Android document save failed verification: expected ${expected.byteLength} bytes, found ${actual.byteLength}.`);
  }
}
