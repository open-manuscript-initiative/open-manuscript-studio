import { isTauri } from '@tauri-apps/api/core';

export const NATIVE_SESSION_STORAGE_KEY = 'omi_native_session_token';
const NATIVE_SERVER_STORAGE_KEY = 'omi_native_studio_api_origin';
const selectionListeners = new Set<() => void>();

let selectionRevision = 0;
export function nativeServerRevision() { return selectionRevision; }

function notifySelectionChanged(): void {
  selectionRevision++;
  for (const listener of selectionListeners) {
    // Observers must not change the result of a completed credential/origin write.
    try { listener(); } catch { /* The owning operation checks its identity again. */ }
  }
}

function observeSelectionStorage(event: StorageEvent): void {
  if (event.key === null || event.key === NATIVE_SERVER_STORAGE_KEY || event.key === NATIVE_SESSION_STORAGE_KEY) {
    notifySelectionChanged();
  }
}

/** Includes same-tab changes, which do not dispatch the browser storage event.
 * A generation observer must see A → B → A even if the final origin matches. */
export function subscribeNativeServerSelection(listener: () => void): () => void {
  if (!selectionListeners.size) globalThis.addEventListener?.('storage', observeSelectionStorage);
  selectionListeners.add(listener);
  return () => {
    selectionListeners.delete(listener);
    if (!selectionListeners.size) globalThis.removeEventListener?.('storage', observeSelectionStorage);
  };
}

export interface NativeServerSelectionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function isNativeStudioRuntime(): boolean {
  if (isTauri()) return true;
  const location = globalThis.location;
  return Boolean(location && (
    location.protocol === 'tauri:' ||
    location.hostname === 'tauri.localhost'
  ));
}

export function readNativeServerSelection(): string | null {
  try {
    return globalThis.localStorage?.getItem(NATIVE_SERVER_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

/**
 * Clear the previous server's bearer token before changing the origin.
 * A storage error fails closed and prevents the endpoint change.
 */
export function persistNativeServerSelection(
  origin: string | null,
  storage: NativeServerSelectionStorage | undefined = globalThis.localStorage,
): void {
  if (!storage) throw new Error('Native server selection storage is unavailable.');
  storage.removeItem(NATIVE_SESSION_STORAGE_KEY);
  try {
    if (origin === null) storage.removeItem(NATIVE_SERVER_STORAGE_KEY);
    else storage.setItem(NATIVE_SERVER_STORAGE_KEY, origin);
  } finally { notifySelectionChanged(); }
}

export function clearNativeServerOverride(): void {
  globalThis.localStorage?.removeItem(NATIVE_SERVER_STORAGE_KEY);
  notifySelectionChanged();
}
