import { useLayoutEffect, useMemo, useState } from 'react';
import { baseOf, matchesBase, type Backup, recoveryStore } from './draftStorage';
import type { SourceUnit } from '../../editor/codeDocument';
import { useAuthStore } from '../../store/authStore';
import { useStudioStore } from '../../app/useStudioStore';

const en = {
  auto: 'Local autosave', hint: 'Keep temporary drafts on this device for up to seven days. Shared device? Turn off local autosave.',
  restore: 'Restore drafts', remove: 'Delete backup', failed: 'Local draft storage is unavailable or full.',
  changed: 'The original changed. Copy the text below to recover it manually.', found: 'Local drafts', saved: 'Saved locally',
};
const hu = {
  auto: 'Helyi automatikus mentés', hint: 'Ideiglenes piszkozatok ezen az eszközön hét napig. Közös eszközön kapcsold ki a helyi mentést.',
  restore: 'Piszkozatok helyreállítása', remove: 'Másolat törlése', failed: 'A helyi tárhely nem érhető el vagy megtelt.',
  changed: 'Az eredeti forrás megváltozott. A szöveget alább kimásolhatod.', found: 'Helyi piszkozatok', saved: 'Helyben mentve',
};
const de = {
  auto: 'Lokal automatisch speichern', hint: 'Entwürfe sieben Tage auf diesem Gerät speichern. Auf gemeinsam genutzten Geräten deaktivieren.',
  restore: 'Entwürfe wiederherstellen', remove: 'Kopie löschen', failed: 'Lokaler Speicher ist voll oder nicht verfügbar.',
  changed: 'Die Quelle hat sich geändert. Der Text kann unten kopiert werden.', found: 'Lokale Entwürfe', saved: 'Lokal gespeichert',
};

export function useRecoveryStore(kind: string) {
  const [owner] = useState(() => useAuthStore.getState().session?.userId);
  const [document] = useState(() => kind === 'standalone' ? '' : useStudioStore.getState().manuscript.id);
  const [store] = useState(() => recoveryStore(owner ?? 'guest', document, kind));
  const user = useAuthStore(state => state.session?.userId);
  const current = useStudioStore(state => state.manuscript.id);
  return user === owner && (!document || document === current) ? store : undefined;
}

export function Recovery({ store, lang, originals, drafts, restore, busy }: {
  store: ReturnType<typeof recoveryStore>; lang: string; originals: SourceUnit[]; drafts: SourceUnit[];
  restore: (backup: Backup) => boolean; busy: boolean;
}) {
  const copy = lang === 'hu' ? hu : lang === 'de' ? de : en;
  const [enabled, enable] = useState(() => store.enabled());
  const [failed, fail] = useState(false);
  const [saved, mark] = useState<SourceUnit[]>();
  const [records, refresh] = useState<ReturnType<typeof store.read>>([]);
  const bases = useMemo(() => new Map(originals.map(file => [file.id, file])), [originals]);
  const record = records[0];
  const compatible = useMemo(() => record && matchesBase(record.backup, originals), [record, originals]);
  useLayoutEffect(() => {
    try { refresh(store.read()); } catch { fail(true); }
  }, [store]);
  useLayoutEffect(() => {
    if (!enabled) return;
    function write() {
      try {
        store.save(drafts.map(unit => ({ ...unit, base: baseOf(bases.get(unit.id)!) })));
        mark(drafts);
        fail(false);
      } catch { fail(true); }
    }
    const timer = setTimeout(write, drafts.length ? 650 : 0);
    const hide = () => { if (document.visibilityState === 'hidden') write(); };
    window.addEventListener('pagehide', write);
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', write);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [bases, drafts, enabled, store]);

  function remove() {
    try { store.remove(record!); refresh(store.read()); } catch { fail(true); }
  }
  return <>
    <label className="code-pref" title={copy.hint}><input type="checkbox" checked={enabled} onChange={event => {
      try { store.toggle(event.target.checked); enable(event.target.checked); fail(false); }
      catch { fail(true); }
    }} />{copy.auto}</label>
    {failed ? <span role="alert">{copy.failed}</span> : enabled && !!drafts.length && saved === drafts &&
      <span className="code-local-saved">{copy.saved}</span>}
    {record && <div className="code-recovery">
      <details><summary>{copy.found} ({record.backup.drafts.length}) · {new Date(record.backup.time).toLocaleString(lang)}</summary>
        {!compatible && <p>{copy.changed}</p>}
        {record.backup.drafts.map(file => <label key={file.id}>{file.name}<textarea readOnly value={file.source} /></label>)}
      </details>
      <button type="button" disabled={busy || !compatible || !!drafts.length}
        onClick={() => { if (!restore(record.backup)) return;
          try {
            if (enabled) { store.save(record.backup.drafts); remove(); }
          } catch { fail(true); } }}>{copy.restore}</button>
      <button type="button" disabled={busy} onClick={remove}>{copy.remove}</button>
    </div>}
  </>;
}
