import { sha256Hex } from '../../model/assets';
import { IMAGE_EDIT_MAX_SOURCE_BYTES } from '../../model/imageEditing';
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
export async function localScan(key: string, hash: string, file?: File | null, pdf = false): Promise<File | undefined> {
  // A PDF page id is derived from the document and page number. Keep a
  // separate checksum for the selected PNG in this device's cache only.
  const value = pdf && file ? { page: hash, file, digest: await sha256Hex(new Uint8Array(await file.arrayBuffer())) } : file;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('omi-palaeography', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('scans');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    const record = await new Promise<File | { page: string; file: File; digest: string } | undefined>((resolve, reject) => {
      const tx = db.transaction('scans', file === undefined ? 'readonly' : 'readwrite');
      const scans = tx.objectStore('scans');
      const request = file === undefined ? scans.get([key, hash]) :
        file === null ? scans.delete([key, hash]) : scans.put(value, [key, hash]);
      tx.oncomplete = () => resolve(file === undefined ? request.result : undefined);
      tx.onabort = () => reject(tx.error);
    });
    if (!pdf) return record instanceof File ? record : undefined;
    if (!record || record instanceof File || record.page !== hash || !(record.file instanceof File) ||
      record.file.type !== 'image/png' || record.file.size > IMAGE_EDIT_MAX_SOURCE_BYTES) return;
    if (await sha256Hex(new Uint8Array(await record.file.arrayBuffer())) !== record.digest) return;
    return record.file;
  } finally { db.close(); }
}
