let databaseName: string | null = 'open-manuscript-studio-assets';
const DATABASE_VERSION = 1;
const STORE_NAME = 'payloads';

type AssetStorage = 'stored' | 'memory-only';
interface AssetPayload {
  bytes: Uint8Array;
  storage: AssetStorage;
}

let memoryStore = new Map<string, AssetPayload>();

export function setAssetDatabase(name: string | null): void {
  databaseName = name;
  memoryStore = new Map();
}

function assetKey(manuscriptId: string, assetId: string): string {
  return `${manuscriptId}:${assetId}`;
}

export async function putAssetPayload(
  manuscriptId: string,
  assetId: string,
  bytes: Uint8Array,
): Promise<AssetStorage> {
  if (!databaseName) throw new Error('NO_DOCUMENT_ACCOUNT');
  const cache = memoryStore;
  const key = assetKey(manuscriptId, assetId);
  const snapshot = new Uint8Array(bytes);
  if (typeof indexedDB === 'undefined') {
    cache.set(key, { bytes: snapshot, storage: 'memory-only' });
    return 'memory-only';
  }

  await runTransaction('readwrite', store => store.put(snapshot, key));
  // Only a committed transaction can replace the last known good copy.
  if (cache !== memoryStore) throw new Error('DOCUMENT_ACCOUNT_CHANGED');
  cache.set(key, { bytes: snapshot, storage: 'stored' });
  return 'stored';
}

/** Restore only the exact repository value observed by the recovery check.
 * Compare and write in the same IndexedDB transaction so another window's
 * newer committed bytes cannot be replaced by an older recovery operation. */
export async function restoreAssetPayloadIfUnchanged(
  manuscriptId: string,
  assetId: string,
  observed: Uint8Array | undefined,
  bytes: Uint8Array,
): Promise<boolean> {
  if (!databaseName) throw new Error('NO_DOCUMENT_ACCOUNT');
  const cache = memoryStore;
  const key = assetKey(manuscriptId, assetId);
  const expected = observed?.slice();
  const snapshot = bytes.slice();
  const same = (value: Uint8Array | undefined) => expected === undefined
    ? value === undefined
    : value !== undefined && expected.length === value.length && expected.every((byte, i) => byte === value[i]);
  if (typeof indexedDB === 'undefined') {
    if (!same(cache.get(key)?.bytes)) return false;
    cache.set(key, { bytes: snapshot, storage: 'memory-only' });
    return true;
  }
  let replaced = false;
  await runTransaction('readwrite', store => {
    const request = store.get(key);
    request.onsuccess = () => {
      if (cache !== memoryStore) { store.transaction.abort(); return; }
      const current = normalizeStoredBytes(request.result);
      // An unsupported record is unreadable, not absent.
      if ((request.result !== undefined && current === undefined) || !same(current)) return;
      try {
        store.put(snapshot, key);
        replaced = true;
      } catch {
        store.transaction.abort();
      }
    };
    return request;
  });
  if (cache !== memoryStore) throw new Error('DOCUMENT_ACCOUNT_CHANGED');
  if (replaced) cache.set(key, { bytes: snapshot, storage: 'stored' });
  else cache.delete(key); // the cache may predate the other window's commit
  return replaced;
}

export async function getAssetPayload(
  manuscriptId: string,
  assetId: string,
): Promise<Uint8Array | undefined> {
  const cached = memoryStore.get(assetKey(manuscriptId, assetId));
  if (cached) return new Uint8Array(cached.bytes);
  return (await inspectAssetPayload(manuscriptId, assetId))?.bytes;
}

/** Integrity checks must observe the repository even if a preview was cached
 * before another window removed or replaced the stored payload. */
export async function inspectAssetPayload(
  manuscriptId: string,
  assetId: string,
): Promise<AssetPayload | undefined> {
  if (!databaseName) return undefined;
  const cache = memoryStore;
  const key = assetKey(manuscriptId, assetId);
  const previous = cache.get(key);
  if (typeof indexedDB === 'undefined') {
    return previous && { bytes: new Uint8Array(previous.bytes), storage: 'memory-only' };
  }

  const result = await runTransaction('readonly', store => store.get(key));
  if (cache !== memoryStore) return undefined;
  const bytes = normalizeStoredBytes(result);
  if (!bytes) {
    if (previous?.storage === 'memory-only') return { ...previous, bytes: new Uint8Array(previous.bytes) };
    cache.delete(key);
    return undefined;
  }
  cache.set(key, { bytes, storage: 'stored' });
  return { bytes: new Uint8Array(bytes), storage: 'stored' };
}

/** A volatile copy is usable for a portable export, but cannot survive reload. */
export async function hasAssetPayload(
  manuscriptId: string,
  assetId: string,
): Promise<boolean> {
  return (await inspectAssetPayload(manuscriptId, assetId))?.storage === 'stored';
}

export async function deleteAssetPayload(
  manuscriptId: string,
  assetId: string,
): Promise<void> {
  if (!databaseName) throw new Error('NO_DOCUMENT_ACCOUNT');
  const cache = memoryStore;
  const key = assetKey(manuscriptId, assetId);
  if (typeof indexedDB !== 'undefined') {
    await runTransaction('readwrite', store => store.delete(key));
  }
  if (cache !== memoryStore) throw new Error('DOCUMENT_ACCOUNT_CHANGED');
  cache.delete(key);
}

export function clearMemoryAssetCache(): void {
  memoryStore.clear();
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!databaseName) throw new Error('NO_DOCUMENT_ACCOUNT');
    const request = indexedDB.open(databaseName, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open the OMI asset repository.'));
  });
}

async function runTransaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const cache = memoryStore;
  const database = await openDatabase();
  try {
    if (cache !== memoryStore) throw new Error('DOCUMENT_ACCOUNT_CHANGED');
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode);
      const request = operation(transaction.objectStore(STORE_NAME));
      // A successful request can still be rolled back, for example on quota
      // exhaustion at commit time. Only completion publishes its result.
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? new Error('OMI asset transaction aborted.'));
      request.onerror = () => reject(request.error ?? new Error('OMI asset repository operation failed.'));
    });
  } finally {
    database.close();
  }
}

function normalizeStoredBytes(value: unknown): Uint8Array | undefined {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  }
  return undefined;
}
