import { emptyProject, parseProject, type Project } from './model';

export function loadProject(key: string) {
  try {
    const raw = localStorage.getItem(key);
    return { raw, project: raw === null ? emptyProject() : parseProject(raw), failed: false };
  } catch { return { raw: null, project: emptyProject(), failed: true }; }
}

export function storeProject(key: string, previous: string | null, project: Project) {
  const clean = parseProject(JSON.stringify(project));
  const raw = JSON.stringify(clean);
  if (localStorage.getItem(key) !== previous) throw new Error('Project changed on this device');
  localStorage.setItem(key, raw);
  return { raw, project: clean, failed: false };
}

// Keep opt-in scans separate from the manuscript asset repository and from
// portable reading keys. Check transaction completion, including quota errors.
export async function localScan(key: string, hash: string, file?: File | null): Promise<File | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('omi-palaeography', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('scans');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<File | undefined>((resolve, reject) => {
      const tx = db.transaction('scans', file === undefined ? 'readonly' : 'readwrite');
      const scans = tx.objectStore('scans');
      const request = file === undefined ? scans.get([key, hash]) :
        file === null ? scans.delete([key, hash]) : scans.put(file, [key, hash]);
      tx.oncomplete = () => resolve(request.result instanceof File ? request.result : undefined);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
