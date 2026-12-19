import { useEffect, useMemo, useState } from 'react';
import { stageAddBibliographicRecords, stageUpdateBibliographicRecord } from '../app/citationActions';
import { useStudioStore } from '../app/useStudioStore';
import { getCurrentUser, useAuthStore } from '../store/authStore';
import { readCubeCopy, readCubeEnterpriseCopy } from '../i18n/readCube';
import { formatBibliographyEntry } from '../model/citations';
import {
  deleteIntegrationConnection, readCubeConnection, readCubeServerOrigin, syncReadCube, type ReadCubeConnection,
} from '../services/integrationApi';
import { previewReadCubeSync, readCubeRecords, type ReadCubeChange } from '../services/readCubeSync';
import type { OmiBibliographicRecord } from '../types/omi';

const pageSize = 50;
const eligible = (change: ReadCubeChange) => change.kind === 'new' || change.kind === 'update';

function citation(record: OmiBibliographicRecord) {
  return [formatBibliographyEntry(record), record.type, record.language,
    ...record.contributors.filter(c => c.role !== 'author')
      .map(c => [c.role, c.literalName, c.familyName, c.givenName].filter(Boolean).join(' ')),
    ...record.identifiers.filter(id => id.scheme !== 'readcube' && id.scheme !== 'doi')
      .map(id => id.scheme + ' ' + id.value)].filter(Boolean).join(' · ');
}

export function ReadCubeEnterprise({ locale }: { locale: string }) {
  const [open, setOpen] = useState(false);
  const account = useAuthStore(state => getCurrentUser(state)?.id);
  return (
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{readCubeEnterpriseCopy(locale).title}</summary>
      {open && <SyncPanel key={account} locale={locale} />}
    </details>
  );
}

function SyncPanel({ locale }: { locale: string }) {
  const copy = readCubeEnterpriseCopy(locale);
  const common = readCubeCopy(locale);
  const [origin, setOrigin] = useState('');
  const [connection, setConnection] = useState<ReadCubeConnection>();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<{ baseline: string; changes: ReadCubeChange[] }>();
  const [selected, setSelected] = useState(new Set<string>());
  const [changesOnly, setChangesOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const matches = useMemo(() => (preview?.changes ?? []).filter(change =>
    (!changesOnly || eligible(change)) && (!query.trim() ||
      citation(change.record).toLowerCase().includes(query.trim().toLowerCase()))), [preview, changesOnly, query]);
  const visible = matches.slice(page * pageSize, (page + 1) * pageSize);

  useEffect(() => {
    let cancelled = false;
    const selectedOrigin = readCubeServerOrigin();
    void readCubeConnection().then(result => {
      if (!cancelled) { setOrigin(selectedOrigin); setConnection(result); }
    }).catch(() => {
      if (!cancelled) setError(copy.inactive);
    }).finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [copy.inactive]);

  function clear() {
    setPreview(undefined);
    setSelected(new Set());
    setQuery('');
    setChangesOnly(false);
    setPage(0);
    setNotice('');
    setError('');
  }

  async function run(disconnect = false) {
    if (!connection || busy) return;
    if (origin !== readCubeServerOrigin()) { setError(copy.denied); return; }
    clear();
    setBusy(true);
    setKey('');
    try {
      if (disconnect && connection.connectionId) {
        await deleteIntegrationConnection(connection.connectionId);
        setConnection({ ...connection, connected: false, connectionId: null, checkedAt: null });
        return;
      }
      if (!connection.binding) throw new Error('unavailable');
      const result = await syncReadCube(connection.binding, key.trim() || undefined, origin);
      const local = useStudioStore.getState().manuscript.bibliographicRecords ?? [];
      const changes = previewReadCubeSync(local, readCubeRecords(result.items));
      setConnection({ ...connection, connected: true, connectionId: result.connectionId, checkedAt: result.checkedAt });
      setPreview({ baseline: JSON.stringify(local), changes });
    } catch (reason) {
      if (reason instanceof Error && reason.message === 'reconnect') {
        setConnection({ ...connection, connected: false });
        setError(copy.denied);
      } else setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  function apply() {
    const local = useStudioStore.getState().manuscript.bibliographicRecords ?? [];
    if (!preview || JSON.stringify(local) !== preview.baseline) {
      clear();
      setError(copy.stale);
      return;
    }
    const chosen = preview.changes.filter(change => eligible(change) && selected.has(change.record.id));
    const incoming = chosen.filter(change => change.kind === 'new').map(change => change.record);
    let count = incoming.length ? stageAddBibliographicRecords(incoming).added : 0;
    for (const change of chosen) {
      if (change.kind === 'update' && stageUpdateBibliographicRecord(change.record.id, change.record)) count++;
    }
    clear();
    setNotice(`${copy.applied} ${count} / ${chosen.length}`);
  }

  return (
    <section className="omi-readcube" aria-label={copy.title}>
      <small>{copy.preview}</small>
      {!busy && connection && !connection.host && <p>{copy.inactive}</p>}
      {connection?.host && <>
        <p>{copy.help}</p>
        <strong>{connection.host}</strong>
        {!connection.connected && <>
          <label>{copy.key}
            <input type="password" autoComplete="off" disabled={busy} maxLength={8192}
              value={key} onChange={event => setKey(event.target.value)} />
          </label>
          <small>{copy.saved}</small>
        </>}
        {connection.checkedAt && <small>{copy.checked} {new Date(connection.checkedAt).toLocaleString(locale)}</small>}
        <div className="omi-readcube-actions">
          <button type="button" className="studio-menu-primary-action" disabled={busy || (!connection.connected && !key.trim())}
            onClick={() => void run()}>{connection.connected ? copy.sync : copy.connect}</button>
        </div>
      </>}
      {connection?.connectionId && <div className="omi-readcube-actions">
        <button type="button" className="studio-menu-secondary-action" disabled={busy} onClick={() => void run(true)}>{copy.disconnect}</button>
      </div>}
      {busy && <small role="status">{copy.loading}</small>}
      {error && <small role="alert">{error}</small>}
      {notice && <small role="status">{notice}</small>}
      {preview && !preview.changes.length && <small role="status">{copy.empty}</small>}
      {preview && preview.changes.length > 0 && <>
        <div className="omi-readcube-actions">
          {(['new', 'update', 'unchanged', 'conflict'] as const).map(kind =>
            <small key={kind}>{copy[kind]} {preview.changes.filter(change => change.kind === kind).length}</small>)}
        </div>
        <input type="search" aria-label={common.search} placeholder={common.search} value={query}
          onChange={event => { setQuery(event.target.value); setPage(0); }} />
        <label><input type="checkbox" checked={changesOnly}
          onChange={event => { setChangesOnly(event.target.checked); setPage(0); }} /> {copy.changed}</label>
        <div className="omi-readcube-actions">
          <button type="button" className="studio-menu-secondary-action" disabled={!visible.some(eligible)}
            onClick={() => setSelected(new Set([...selected, ...visible.filter(eligible).map(change => change.record.id)]))}>{common.select}</button>
          <button type="button" className="studio-menu-secondary-action" disabled={!selected.size} onClick={() => setSelected(new Set())}>{common.reset}</button>
        </div>
        <ul className="omi-readcube-list" key={`${page}:${query}`}>
          {visible.map(change => (
            <li key={change.record.id}>
              <label>
                <input type="checkbox" disabled={!eligible(change)} checked={selected.has(change.record.id)}
                  onChange={event => {
                    const next = new Set(selected);
                    if (event.target.checked) next.add(change.record.id);
                    else next.delete(change.record.id);
                    setSelected(next);
                  }} />
                <span><strong>{copy[change.kind]}</strong>
                  {change.kind === 'update' && change.before && <>
                    <br />{copy.previous} · {citation(change.before)}
                    <br />{copy.proposed} ·
                  </>} {citation(change.record)}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="omi-readcube-actions">
          {matches.length > pageSize && <>
            <button type="button" className="studio-menu-secondary-action" disabled={!page} onClick={() => setPage(page - 1)}>{common.prev}</button>
            <span>{page + 1} / {Math.ceil(matches.length / pageSize)}</span>
            <button type="button" className="studio-menu-secondary-action" disabled={(page + 1) * pageSize >= matches.length} onClick={() => setPage(page + 1)}>{common.next}</button>
          </>}
          <button type="button" className="studio-menu-primary-action" disabled={!selected.size}
            onClick={apply}>{copy.apply} ({selected.size})</button>
          <button type="button" className="studio-menu-secondary-action" onClick={clear}>{copy.close}</button>
        </div>
      </>}
    </section>
  );
}
