import { STUDIO_UI_LOCALES, resolveStudioUiLocale, type StudioUiLocale as Locale } from './platformLocales';
import type { TranslationDictionary } from './types';

export type UiSelection = { locales: Locale[]; active: Locale };
export const UI_SETUP_KEY = 'omi-studio-ui-installation-v1';

export function uiSelection(values: unknown, preferred: unknown): UiSelection | undefined {
  if (!Array.isArray(values)) return;
  const locales = STUDIO_UI_LOCALES.filter(tag => values.includes(tag));
  if (!locales.length) return;
  const active = resolveStudioUiLocale(typeof preferred === 'string' ? preferred : '');
  return { locales, active: active && locales.includes(active) ? active : locales[0] };
}

// The first NSIS installer wrote just a comma-separated list. New installers
// also record the explicit default. An incomplete write must reopen setup.
export function readInstallerSelection(source: string, preferred: Locale): UiSelection | undefined {
  const value = source.trim();
  if (!value || value.length > 1024) return;
  if (/^[A-Za-z,-]+$/.test(value)) return uiSelection(value.split(','), preferred);
  try {
    const input = JSON.parse(value);
    const result = uiSelection(input?.locales, input?.active);
    if (result && result.active === input.active && result.locales.length === input.locales.length) {
      return result;
    }
  } catch {
    // Invalid local preferences never block the in-app chooser.
  }
}

// Only native bootstrap opts into per-device setup. The website continues to use
// its existing locale preferences, including the full list on account forms.
let selection: UiSelection | undefined;

export function startUiInstallation(): UiSelection | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(UI_SETUP_KEY) ?? 'null');
    selection = uiSelection(saved?.locales, saved?.active);
  } catch {
    selection = undefined;
  }
  return selection;
}

export function installedUi(): UiSelection | undefined {
  return selection;
}

export function saveUiSelection(next: UiSelection): void {
  localStorage.setItem(UI_SETUP_KEY, JSON.stringify(next));
  selection = next;
}

type Pack = TranslationDictionary | null;
type Source = (locale: Locale) => Promise<Pack>;
const version = [import.meta.env?.VITE_APP_VERSION, import.meta.env?.VITE_COMMIT_SHA,
  import.meta.env?.VITE_BUILD_NUMBER].join('/');
const storeName = 'packs';

// This is a rebuildable cache of shipped interface data only. It never shares
// a transaction, database or lifetime with manuscripts or session recovery.
function withPacks<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => () => T,
  openTimeout = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('omi-studio-ui-packs', 1);
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new DOMException('UI pack store open timed out', 'TimeoutError'));
    }, openTimeout);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error);
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      if (expired) return db.close();
      let tx: IDBTransaction | undefined;
      try {
        tx = db.transaction(storeName, mode);
        tx.onabort = () => reject(tx?.error ?? new DOMException('UI pack transaction aborted', 'AbortError'));
        const result = work(tx.objectStore(storeName));
        tx.oncomplete = () => resolve(result());
      } catch (error) {
        tx?.abort();
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

// Platform-only locales keep their English base by reference. In particular
// Play translations are queried live, never frozen into a previous build.
export async function installUiPacks(next: UiSelection, source: Source): Promise<void> {
  const previous = selection?.locales ?? [];
  const added = new Map<Locale, Pack>();
  const removed = previous.filter(tag => tag !== 'en' && !next.locales.includes(tag));
  for (const tag of next.locales) {
    if (tag !== 'en' && !previous.includes(tag)) added.set(tag, await source(tag));
  }
  if (added.size || removed.length) {
    // Cold WebView profiles can take longer to create the store than a cache
    // lookup. Keep the short read deadline and retry only a transient failure
    // of this atomic write, using the same already unpacked dictionaries.
    const commit = () => withPacks('readwrite', store => {
      // Retained packs are usable even if an installation source is unavailable.
      if (!previous.length) store.clear();
      for (const tag of removed) store.delete(tag);
      for (const [tag, dictionary] of added) store.put({ version, dictionary }, tag);
      return () => undefined;
    }, 8000);
    try {
      await commit();
    } catch (error) {
      if (!(error instanceof DOMException) || !['AbortError', 'UnknownError', 'TimeoutError'].includes(error.name)) {
        throw error;
      }
      console.warn('UI pack installation retry:', error.name);
      await commit();
    }
  }
  // Publish only after every requested pack has been written successfully.
  saveUiSelection(next);
}

export async function readUiPack(tag: Locale, source: Source): Promise<Pack> {
  if (!selection) return source(tag);
  if (!selection.locales.includes(tag)) throw new Error('Interface language is not installed');
  const saved = await withPacks('readonly', store => {
    const request = store.get(tag);
    return () => request.result;
  }).catch(() => undefined);
  if (saved?.version === version &&
      (saved.dictionary === null || typeof saved.dictionary?.common?.save === 'string')) {
    return saved.dictionary;
  }
  // Rebuild an evicted or outdated entry from the same signed app, offline.
  const dictionary = await source(tag);
  if (selection.locales.includes(tag)) {
    await withPacks('readwrite', store => {
      store.put({ version, dictionary }, tag);
      return () => undefined;
    }).catch(() => undefined);
  }
  return dictionary;
}
