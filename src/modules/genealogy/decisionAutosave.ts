// Device-only recovery for graph-review-checkpoint 0.1.0. No project data or file handles.
interface Row {
  revision: string;
  time: number;
  data: string;
}
export interface AutosaveStatus<T> {
  committed?: T;
  kind: 'checking' | 'ready' | 'pending' | 'saving' | 'saved' | 'failed' | 'changed';
  time?: number;
  otherMode?: boolean;
}

const retention = 7 * 86400000;
const storeName = 'decisions';

function connect(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('omi-graph-decision-autosaves', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName).createIndex('time', 'time');
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(new Error('blocked'));
    };
    request.onsuccess = () => resolve(request.result);
  });
}

class Changed extends Error {}

// Check and write in the same transaction. An older window cannot replace
// a newer decision or resurrect a copy deleted in another window.
async function access(key: string, expected?: Row, operation: 'open' | 'read' | 'write' | 'remove' = 'open', data?: string) {
  const revision = operation === 'write' ? crypto.getRandomValues(new Uint32Array(4)).join('-') : '';
  const db = await connect();
  try {
    return await new Promise<{ row?: Row; otherMode: boolean }>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite', { durability: 'strict' });
      const store = tx.objectStore(storeName);
      let row: Row | undefined;
      let otherMode = false;
      let changed = false;
      tx.oncomplete = () => resolve({ row, otherMode });
      tx.onabort = () => reject(changed ? new Changed() : tx.error);
      if (operation === 'open') {
        const expired = store.index('time').openKeyCursor(IDBKeyRange.upperBound(Date.now() - retention));
        expired.onsuccess = () => {
          const cursor = expired.result;
          if (cursor) {
            store.delete(cursor.primaryKey);
            cursor.continue();
          }
        };
        const other = store.get(key.slice(0, -1) + (key.endsWith('1') ? '0' : '1'));
        other.onsuccess = () => { otherMode = other.result?.time > Date.now() - retention; };
      }
      const read = store.get(key);
      read.onsuccess = () => {
        row = read.result;
        if (row && row.time <= Date.now() - retention) row = undefined;
        if (operation === 'open') return;
        if (row?.revision !== expected?.revision || row?.data !== expected?.data) {
          changed = true;
          tx.abort();
        } else if (operation === 'remove') {
          store.delete(key);
          row = undefined;
        } else if (operation === 'write' && data !== undefined) {
          row = { revision, time: Date.now(), data };
          store.put(row, key);
        }
      };
    });
  } finally { db.close(); }
}

interface Target<T> {
  scope: string;
  lines: boolean;
  encode: (state: T) => string | Promise<string>;
}

// Start looking up the review on mount. Retain the newest edit during
// initialization or a slow commit, even if the view is subsequently closed.
export function watchDecisions<T>(target: Promise<Target<T>>, notify: (status: AutosaveStatus<T>) => void) {
  let key: string;
  let encode: Target<T>['encode'];
  let row: Row | undefined;
  let otherMode = false;
  let latest: T | undefined;
  let kind: AutosaveStatus<T>['kind'] = 'checking';
  function report(next: AutosaveStatus<T>['kind'], committed?: T) {
    kind = next;
    notify({ kind, time: row?.time, otherMode, committed });
  }
  function failed(error: unknown) {
    latest = undefined;
    report(error instanceof Changed ? 'changed' : 'failed');
  }
  async function flush() {
    if (latest === undefined || kind !== 'ready' && kind !== 'saved') return;
    report('saving');
    try {
      let committed: T | undefined;
      while (latest !== undefined) {
        const state = latest;
        latest = undefined;
        const data = await encode(state);
        if (data.length > 512 * 1024) throw new Error('limit');
        row = (await access(key, row, 'write', data)).row;
        committed = state;
      }
      report('saved', committed);
    } catch (error) { failed(error); }
  }
  report('checking');
  void target.then(async config => {
    key = config.scope + ':' + Number(config.lines);
    encode = config.encode;
    ({ row, otherMode } = await access(key));
    if (row) latest = undefined;
    report(row ? 'pending' : 'ready');
    await flush();
  }).catch(failed);

  return {
    save(state: T) {
      if (kind === 'pending' || kind === 'failed' || kind === 'changed') return;
      latest = state;
      void flush();
    },
    async inspect() {
      if (kind !== 'pending' || !row) throw new Error('stale');
      try {
        await access(key, row, 'read');
        if (typeof row.data !== 'string' || row.data.length > 512 * 1024) return new Uint8Array();
        return new TextEncoder().encode(row.data);
      } catch (error) { failed(error); throw error; }
    },
    resume() {
      if (kind === 'pending') report('saved');
    },
    async discard() {
      if (kind !== 'pending' && kind !== 'saved') return;
      report('saving');
      try {
        await access(key, row, 'remove');
        row = undefined;
        report('ready');
        await flush();
      } catch (error) { failed(error); }
    },
  };
}
