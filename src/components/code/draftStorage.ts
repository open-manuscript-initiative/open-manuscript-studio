import { codeLimit, languages } from '../../model/codeFiles';
import { sha256HexSync } from '../../model/stateDigest';
import type { SourceUnit } from '../../editor/codeDocument';

export type Backup = { time: number; drafts: (SourceUnit & { base: string })[] };
const prefix = 'omi.code.recovery.v1.';
const lifetime = 7 * 86400000;
const digest = (value: unknown) => sha256HexSync(new TextEncoder().encode(JSON.stringify(value)));
const hashes = new WeakMap<SourceUnit, string>();
export function baseOf(file: SourceUnit) {
  let hash = hashes.get(file);
  if (!hash) {
    hash = digest([file.language, file.name, file.source]);
    hashes.set(file, hash);
  }
  return hash;
}

export function readBackup(raw: string, now: number): Backup | undefined {
  try {
    const data = JSON.parse(raw) as Backup;
    if (!Number.isSafeInteger(data.time) || data.time > now || now - data.time >= lifetime ||
        !Array.isArray(data.drafts) || !data.drafts.length || data.drafts.length > 256) return;
    const ids = new Set<string>();
    for (const row of data.drafts) {
      if (!row || typeof row.id !== 'string' || row.id.length > 512 || ids.has(row.id) ||
          typeof row.name !== 'string' || row.name.length > 512 || typeof row.language !== 'string' ||
          !Object.hasOwn(languages, row.language) || typeof row.base !== 'string' || !/^[a-f0-9]{64}$/.test(row.base) ||
          typeof row.source !== 'string' || row.source.includes('\0') || row.source.length > codeLimit ||
          new TextEncoder().encode(row.source).length > codeLimit) return;
      ids.add(row.id);
    }
    return data;
  } catch { return; }
}

export function matchesBase(backup: Backup, originals: SourceUnit[]) {
  const sources = new Map(originals.map(unit => [unit.id, unit]));
  return backup.drafts.every(row => {
    const original = sources.get(row.id);
    return original && baseOf(original) === row.base;
  });
}

// Never share a write key across windows. A crash leaves a recoverable record,
// whereas an explicit discard only removes the current session's own record.
export function recoveryStore(user: string, document: string, kind: string) {
  const scope = prefix + digest([user, document, kind]) + '.';
  const key = scope + crypto.randomUUID();
  const preference = 'omi.code.autosave.' + digest(user);
  let closed = false;
  return {
    snippetKey(language: string) { return 'omi.code.snippets.v1.' + digest([user, language]); },
    localKey(tool: string, file: string) { return "omi.code." + tool + ".v1." + digest([scope, file]); },
    enabled() {
      try { return localStorage.getItem(preference) !== 'off'; } catch { return false; }
    },
    toggle(enabled: boolean) {
      localStorage.setItem(preference, enabled ? 'on' : 'off');
      if (!enabled) localStorage.removeItem(key);
    },
    read() {
      const records: { key: string; backup: Backup }[] = [];
      const now = Date.now();
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const name = localStorage.key(i);
        if (!name?.startsWith(prefix) || name === key) continue;
        const raw = localStorage.getItem(name);
        if (!raw) continue;
        if (!name.startsWith(scope)) {
          const time = /^\{"time":(\d+),/.exec(raw)?.[1];
          if (time && now - Number(time) >= lifetime) localStorage.removeItem(name);
          continue;
        }
        const backup = readBackup(raw, now);
        if (backup) records.push({ key: name, backup });
        else localStorage.removeItem(name);
      }
      return records.sort((a, b) => b.backup.time - a.backup.time);
    },
    save(drafts: Backup['drafts']) {
      if (closed || !this.enabled() || !drafts.length) return localStorage.removeItem(key);
      const time = Date.now();
      const raw = JSON.stringify({ time, drafts });
      if (!readBackup(raw, time)) throw new RangeError();
      localStorage.setItem(key, raw);
    },
    remove(record: { key: string; backup: Backup }) {
      if (record.key.startsWith(scope) && localStorage.getItem(record.key) === JSON.stringify(record.backup)) {
        localStorage.removeItem(record.key);
      }
    },
    close() {
      closed = true;
      try { localStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
    },
  };
}
