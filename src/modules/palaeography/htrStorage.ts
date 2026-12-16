import { profileOf, validateModel, type HtrCheck, type HtrModel, type HtrProfile, checkSchema } from './htrModel';

export interface Entry {
  model: HtrModel;
  prior?: HtrModel;
  check?: HtrCheck;
  result?: { exact: number; used: number; skipped: number };
}
export type Choice = HtrProfile | 'own';
export interface HandModels {
  selected: Choice;
  slots: Map<Choice, Entry>;
}
export type Models = Map<string, HandModels>;
export const handKey = (hand: string, rtl: boolean) => JSON.stringify([hand, rtl]);

// Only keep checkpoints, aggregate counts and the test page ID. Never persist images,
// transcriptions, page labels or the transient worker request with the model.
export function snapshot(entries: Models) {
  const rows = [];
  for (const { selected, slots } of entries.values()) {
    for (const [choice, { model, prior, check }] of slots)
      rows.push({ hand: model.hand, rtl: model.rtl, choice, selected: selected === choice, model, prior, check });
  }
  return rows;
}

export function restoreModels(raw: unknown) {
  const entries: Models = new Map();
  if (!Array.isArray(raw)) throw new Error('Invalid HTR workspace');
  for (const row of raw) {
    const { hand, rtl, choice, selected } = row;
    const model = validateModel(row.model, hand, rtl);
    const prior = row.prior === undefined ? undefined : validateModel(row.prior, hand, rtl);
    const check = row.check === undefined ? undefined : checkSchema.parse(row.check);
    if ((profileOf(model) ?? 'own') !== choice || typeof selected !== 'boolean' ||
        (prior && (profileOf(prior) !== profileOf(model) || prior.rounds + 1 !== model.rounds)) ||
        (check && (check.before !== undefined) !== !!prior)) throw new Error('Mismatched HTR checkpoint');
    const key = handKey(hand, rtl);
    const state = entries.get(key) ?? { selected: choice, slots: new Map<Choice, Entry>() };
    if (state.slots.has(choice)) throw new Error('Duplicate HTR checkpoint');
    if (selected) state.selected = choice;
    state.slots.set(choice, { model, prior, check });
    entries.set(key, state);
  }
  return entries;
}

type Stored = { version: 1; revision: string; rows: ReturnType<typeof snapshot> };
type Write = { expected?: string; next?: Stored };

// A separate database keeps the existing scan cache and its schema intact.
// One compare-and-swap transaction covers the preference, weights and undo copies.
async function transact(key: string, write?: Write) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('omi-palaeography-htr', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspaces');
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(new Error('HTR database blocked'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise<Stored | undefined>((resolve, reject) => {
      const tx = db.transaction('workspaces', write ? 'readwrite' : 'readonly');
      const store = tx.objectStore('workspaces');
      const read = store.get(key);
      read.onsuccess = () => {
        if (!write) return;
        const old = read.result;
        if ((old !== undefined && (old?.version !== 1 || typeof old.revision !== 'string')) ||
            old?.revision !== write.expected) { tx.abort(); return; }
        if (write.next) store.put(write.next, key);
        else store.delete(key);
      };
      tx.oncomplete = () => resolve(write ? write.next : read.result);
      tx.onabort = () => reject(tx.error ?? new Error('HTR workspace changed'));
    });
  } finally { db.close(); }
}

export async function loadModels(key: string) {
  const value = await transact(key);
  if (value === undefined) return;
  if (value.version !== 1 || !value.revision || typeof value.revision !== 'string')
    throw new Error('Unknown HTR storage version');
  return { revision: value.revision, entries: restoreModels(value.rows) };
}

export async function storeModels(key: string, expected: string | undefined, entries?: Models) {
  const next = entries ? { version: 1 as const, revision: crypto.getRandomValues(new Uint32Array(4)).join('-'), rows: snapshot(entries) } : undefined;
  return (await transact(key, { expected, next }))?.revision;
}
