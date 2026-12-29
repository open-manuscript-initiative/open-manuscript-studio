import { captureDocumentScope } from './documentScope';
import { DocumentFileLocations } from './documentFileLocations';
import { getStudioPlatform } from '../mobile/platform/platform';
import type { OmiManuscript } from '../types/omi';
import { serializeOmiJson } from './exportOmi';
import { readLocalManuscriptBytes } from './localManuscriptImport';
import { isWordDocxPackage } from './androidOpenedDocumentType';
import { prepareRegisteredOfficeImport } from './exchangeAdapters';
import { persistVerifiedNativeManuscript } from './nativeManuscriptWrite';
import { sha256Hex } from '../model/assets';
import { MAX_OMI_IMPORT_BYTES } from './omiContainerImport';
import { fitsSerializedUtf8Limit } from './nativeSaveUtf8';

const DESKTOP_OMI_FILTERS = [
  {
    name: 'Open Manuscript',
    extensions: ['omi', 'omi.json', 'json'],
  },
];

// A stage is not a trusted recovery journal or an authorized overwrite target.
// The author can explicitly open a valid stage as a new working copy.
const DESKTOP_OMI_OPEN_FILTERS = [
  ...DESKTOP_OMI_FILTERS,
  { name: 'OMI LaTeX', extensions: ['tex'] },
  { name: 'Interrupted save (OMI staging file)', extensions: ['tmp'] },
];

function isRecoveryStagePath(path: string): boolean {
  const name = path.split(/[\\/]/).at(-1) ?? '';
  return /^\.omi-stage-[0-9]+-[0-9]+\.tmp$/.test(name);
}

// Providers often classify downloaded .omi packages as application/octet-stream.
// Content validation, rather than Android MIME metadata, decides what can open.
const ANDROID_OPEN_FILTERS = [{ name: 'Open Manuscript', extensions: ['*/*'] }];
const ANDROID_SAVE_FILTERS = [{ name: 'Open Manuscript', extensions: ['application/json'] }];

const fileLocations = new DocumentFileLocations();

export function isNativeStudio(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

// Supported installed desktop platforms for the separate new-copy action.
export function isDesktopAtomicCopyAvailable(): boolean {
  return getStudioPlatform() === 'desktop'
    && typeof navigator !== 'undefined'
    && /Linux|Windows NT|Macintosh|Mac OS X/i.test(navigator.userAgent);
}

export interface AtomicNewCopyReceipt {
  directorySynced: boolean;
  locationCurrent: boolean;
}

export function isMobileVerifiedCopyAvailable(): boolean {
  const platform = getStudioPlatform();
  return platform === 'android' || platform === 'ios';
}

/** Provider-mediated new copy, not an atomic filesystem transaction.
 * Preflight the serialized document before opening the provider picker.
 * A new path must be empty and not an active working file; the existing
 * path association is never modified, even on failure or cancellation.
 */
export async function saveMobileVerifiedManuscriptCopy(manuscript: OmiManuscript): Promise<boolean> {
  if (!isMobileVerifiedCopyAvailable()) return false;
  const serialized = await serializeNativeManuscript(manuscript);
  const { save } = await import('@tauri-apps/plugin-dialog');
  const { writeTextFile, readFile } = await import('@tauri-apps/plugin-fs');
  const android = getStudioPlatform() === 'android';
  // The iOS plugin creates/exports a placeholder using the requested name.
  // Never reuse a previous placeholder name, including after cancellation.
  const defaultPath = 'manuscript-copy-' + crypto.randomUUID() + '.omi.json';
  let selected: string | null;
  try {
    selected = await save({
      defaultPath,
      filters: android ? ANDROID_SAVE_FILTERS : DESKTOP_OMI_FILTERS,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === 'File picker cancelled') return false;
    throw error;
  }
  if (!selected) return false;
  if (android ? !selected.startsWith('content://') : !selected.startsWith('file://')) {
    throw new Error('The selected destination is not a supported mobile document-provider URI.');
  }
  await persistVerifiedNativeManuscript(selected, serialized, { writeTextFile, readFile }, undefined, {
    isUnbound: () => !fileLocations.hasPath(selected),
  });
  return true;
}

/** One-off new copy; Rust owns the picker and never accepts a destination from JS. */
export async function saveAtomicNewManuscriptCopy(manuscript: OmiManuscript): Promise<AtomicNewCopyReceipt | null> {
  if (!isDesktopAtomicCopyAvailable()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<AtomicNewCopyReceipt | null>('save_atomic_new_copy', {
    serialized: await serializeNativeManuscript(manuscript),
  });
}

/**
 * Compatibility helper retained for existing UI call sites. Android document
 * providers return content:// and iOS/iPadOS Files returns file://. Both are
 * native document-provider transport identifiers and should be hidden from
 * user-facing location labels.
 */
export function isAndroidDocumentUri(value: string | null | undefined): boolean {
  return typeof value === 'string'
    && (value.startsWith('content://') || value.startsWith('file://'));
}



export function getCurrentManuscriptFilePath(manuscriptId: string): string | null {
  return fileLocations.get(manuscriptId);
}

export function clearCurrentManuscriptFilePath(): void {
  fileLocations.clear();
}

export function forgetManuscriptFilePath(manuscriptId: string): void {
  fileLocations.set(manuscriptId, null);
}

export async function openLocalManuscript(): Promise<{
  manuscript: OmiManuscript;
  path: string;
} | null> {
  return openManuscriptWithPicker(true);
}

/**
 * Opens a manuscript from removable/portable storage without making that path
 * the current working file. This is intended for shared or foreign machines:
 * the author can read from a USB drive or mobile Files provider, but Studio
 * does not retain a local working-path association afterwards.
 */
export async function openPortableManuscript(): Promise<{
  manuscript: OmiManuscript;
  path: string;
} | null> {
  return openManuscriptWithPicker(false);
}

async function openManuscriptWithPicker(
  rememberPath: boolean,
): Promise<{
  manuscript: OmiManuscript;
  path: string;
} | null> {
  if (!isNativeStudio()) {
    return null;
  }

  const checkAccount = captureDocumentScope();
  const { open } = await import('@tauri-apps/plugin-dialog');
  const { readFile } = await import('@tauri-apps/plugin-fs');
  const platform = getStudioPlatform();
  const android = platform === 'android';
  const ios = platform === 'ios';
  const mobile = android || ios;

  const selected = await open({
    multiple: false,
    directory: false,
    filters: android ? ANDROID_OPEN_FILTERS : ios ? DESKTOP_OMI_FILTERS : DESKTOP_OMI_OPEN_FILTERS,
    ...(mobile ? { pickerMode: 'document' as const } : {}),
    ...(ios ? { fileAccess: 'scoped' as const } : {}),
  });

  if (!selected || Array.isArray(selected)) {
    return null;
  }

  const stage = platform === 'desktop' && isRecoveryStagePath(selected);
  if (platform === 'desktop' && /\.tmp$/i.test(selected) && !stage) {
    throw new Error('The selected temporary file is not a recognized OMI staging filename.');
  }
  const bytes = await readFile(selected);
  checkAccount();
  if (android && isWordDocxPackage(bytes)) {
    // The native document picker accepts arbitrary provider MIME types. Route
    // Word files to the same explicit source-review flow as Android Open with,
    // rather than feeding a DOCX ZIP to the strict OMI container parser.
    const wordFile = new File([Uint8Array.from(bytes)], 'Android document.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    const receipt = await prepareRegisteredOfficeImport(wordFile, 'docx');
    checkAccount();
    window.dispatchEvent(new CustomEvent('omi-native-docx-import', { detail: receipt }));
    return null;
  }
  const { manuscript, isContainer } = await readLocalManuscriptBytes(bytes);
  // Container archives must never be overwritten by JSON Save operations.
  if (stage && isContainer) {
    throw new Error('A recovered staging file must contain an OMI JSON manuscript.');
  }
  // Never bind an interrupted stage to ordinary Save, even if its manuscript
  // ID matches an existing working file. Save must choose a new destination.
  const digest = rememberPath && !isContainer && !stage ? await sha256Hex(bytes) : null;
  checkAccount();
  fileLocations.set(manuscript.id, digest !== null ? selected : null, digest);

  return { manuscript, path: selected };
}

export async function saveLocalManuscript(
  manuscript: OmiManuscript,
  beforeOverwrite?: () => Promise<void>,
): Promise<string | null> {
  if (!isNativeStudio()) {
    return null;
  }

  const binding = fileLocations.getBinding(manuscript.id);
  if (!binding) {
    return saveLocalManuscriptAs(manuscript);
  }

  // Document providers offer no portable atomic-replacement primitive. Keep
  // the existing URI intact and choose a verified new document instead.
  if (getStudioPlatform() !== 'desktop') {
    await beforeOverwrite?.();
    return saveLocalManuscriptAs(manuscript);
  }
  const { readFile } = await import('@tauri-apps/plugin-fs');
  const serialized = await serializeNativeManuscript(manuscript);
  await persistVerifiedNativeManuscript(binding.path, serialized, {
    readFile,
    writeTextFile: async () => { throw new Error('A working file requires atomic Save.'); },
    replaceTextFile: atomicNativeManuscriptWrite,
  }, {
    binding, isCurrent: () => fileLocations.getBinding(manuscript.id) === binding,
    beforeOverwrite,
  });
  return binding.path;
}

export async function saveLocalManuscriptAs(
  manuscript: OmiManuscript,
): Promise<string | null> {
  return saveManuscriptWithPicker(manuscript, true);
}

/**
 * Saves a one-off manuscript copy through the native picker without retaining
 * the selected path. On a shared computer or mobile device the user can
 * explicitly choose portable/external storage while Studio keeps cloud
 * storage as the normal workflow.
 */
export async function savePortableManuscriptCopy(
  manuscript: OmiManuscript,
): Promise<string | null> {
  return saveManuscriptWithPicker(manuscript, false);
}

async function saveManuscriptWithPicker(
  manuscript: OmiManuscript,
  rememberPath: boolean,
): Promise<string | null> {
  if (!isNativeStudio()) {
    return null;
  }

  const checkAccount = captureDocumentScope();
  const { save } = await import('@tauri-apps/plugin-dialog');
  const { writeTextFile, readFile, exists } = await import('@tauri-apps/plugin-fs');
  const platform = getStudioPlatform();
  const android = platform === 'android';

  // Android invokes the Storage Access Framework/Documents UI and returns a
  // content:// URI. iOS/iPadOS invokes the Files/UIDocumentPicker surface and
  // returns a file:// URI. Only verified new provider copies are written; Studio
  // does not request broad shared-storage access on either mobile platform.
  // Preflight before the mobile picker can create a placeholder or the
  // desktop picker can prompt to replace an existing destination.
  const serialized = await serializeNativeManuscript(manuscript);
  checkAccount();
  const selected = await save({
    defaultPath: platform === 'desktop' ? `${slugify(manuscript.title || 'manuscript')}.omi.json`
      : `manuscript-copy-${crypto.randomUUID()}.omi.json`,
    filters: android ? ANDROID_SAVE_FILTERS : DESKTOP_OMI_FILTERS,
  });

  if (!selected) {
    return null;
  }

  checkAccount();
  const desktop = platform === 'desktop';
  const expectedDigest = desktop && await exists(selected) ? await sha256Hex(await readFile(selected)) : null;
  checkAccount();
  const digest = await persistVerifiedNativeManuscript(selected, serialized, {
    readFile,
    writeTextFile: desktop
      ? async (path, text) => atomicNativeManuscriptWrite(path, text, expectedDigest)
      : writeTextFile,
  }, undefined, desktop ? undefined : { isUnbound: () => !fileLocations.hasPath(selected) });
  checkAccount();
  fileLocations.set(manuscript.id, rememberPath ? selected : null, rememberPath ? digest : null);
  return selected;
}

async function atomicNativeManuscriptWrite(path: string, serialized: string, expectedDigest: string | null): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  // An old native shell must fail closed instead of silently truncating the
  // selected file when it does not yet expose this command.
  const receipt = await invoke<AtomicNewCopyReceipt>('save_manuscript_atomically', { path, serialized, expectedDigest });
  if (!receipt.locationCurrent) throw new Error('The saved manuscript location changed. Keep the editor open and save a separate copy.');
}

async function serializeNativeManuscript(manuscript: OmiManuscript): Promise<string> {
  const { hydrateImageAssets } = await import('./imageAssetPortability');
  const serialized = serializeOmiJson(await hydrateImageAssets(manuscript, {
    preserveOriginal: true, allowMissingUneditedAssets: true,
  }));
  if (!fitsSerializedUtf8Limit(serialized, MAX_OMI_IMPORT_BYTES)) {
    throw new Error('Manuscript exceeds the supported local import size limit.');
  }
  return serialized;
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'manuscript';
}
