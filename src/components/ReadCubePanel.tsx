import { ReadCubeEnterprise } from './ReadCubeEnterprise';
import { useMemo, useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { stageAddBibliographicRecords } from '../app/citationActions';
import { useStudioStore } from '../app/useStudioStore';
import { readCubeCopy } from '../i18n/readCube';
import { formatBibliographyEntry, getBibliographyRecords, getBibliographicIdentifier, normalizeDoi } from '../model/citations';
import { saveExportText } from '../services/exportFileDelivery';
import {
  exportReadCubeRis, parseReadCubeLibrary, READCUBE_MAX_BYTES, searchReadCube, type ReadCubeLibrary,
} from '../services/readCube';
import type { OmiBibliographicRecord } from '../types/omi';
import './ReadCubePanel.css';

const PAGE_SIZE = 50;
const doiKey = (record: OmiBibliographicRecord) =>
  normalizeDoi(getBibliographicIdentifier(record, 'doi') ?? '').toLowerCase();

export function ReadCubePanel({ locale }: { locale: string }) {
  const manuscriptId = useStudioStore(state => state.manuscript.id);
  return <LibraryView key={manuscriptId} locale={locale} />;
}

function LibraryView({ locale }: { locale: string }) {
  const copy = readCubeCopy(locale);
  const manuscript = useStudioStore(state => state.manuscript);
  const records = manuscript.bibliographicRecords ?? [];
  const input = useRef<HTMLInputElement>(null);
  const [library, setLibrary] = useState<(ReadCubeLibrary & { name: string }) | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(new Set<string>());
  const knownIds = useMemo(() => new Set(manuscript.bibliographicRecords?.map(record => record.id)), [manuscript.bibliographicRecords]);
  const [onlyBibliography, setOnlyBibliography] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const matches = useMemo(() => searchReadCube(library?.items ?? [], query), [library, query]);
  const visible = matches.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const known = useMemo(() => new Set(manuscript.bibliographicRecords?.map(doiKey).filter(Boolean)), [manuscript.bibliographicRecords]);
  const existing = (record: OmiBibliographicRecord) => known.has(doiKey(record)) || knownIds.has(record.id);
  const outgoing = onlyBibliography ? getBibliographyRecords(manuscript) : records;

  function clear() {
    setLibrary(null);
    setQuery('');
    setPage(0);
    setSelected(new Set());
    setNotice('');
    setError('');
  }

  async function load(file: File) {
    clear();
    if (file.size > READCUBE_MAX_BYTES) return setError(copy.limit);
    setBusy(true);
    try {
      const parsed = parseReadCubeLibrary(await file.text(), file.name);
      if (!parsed.items.length) setError(copy.invalid);
      else setLibrary({ ...parsed, name: file.name });
    } catch {
      setError(copy.invalid);
    } finally {
      setBusy(false);
    }
  }

  function add() {
    if (!library || useStudioStore.getState().manuscript.id !== manuscript.id) return;
    const incoming = library.items.filter(item => selected.has(item.record.id)).map(item => item.record);
    const result = stageAddBibliographicRecords(incoming);
    setNotice(`${copy.added} ${result.added} · ${copy.omitted} ${result.skipped}`);
    if (result.added) setSelected(new Set());
  }

  async function save() {
    setError('');
    setBusy(true);
    try {
      await saveExportText(exportReadCubeRis(outgoing), 'OMI-ReadCube.ris', 'application/x-research-info-systems;charset=utf-8');
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="omi-readcube" aria-label={copy.title}>
      <ReadCubeEnterprise locale={locale} />
      <p>{copy.help}</p>
      <input hidden ref={input} type="file" accept=".ris,.bib,.bibtex,.csv,text/csv,application/x-research-info-systems,application/x-bibtex"
        aria-label={copy.choose} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void load(file);
        }} />
      <div className="omi-readcube-actions">
        <button type="button" className="studio-menu-secondary-action" onClick={() => input.current?.click()} disabled={busy}>
          <Upload size={16} aria-hidden="true" />{copy.choose}
        </button>
        {library && <button type="button" className="studio-menu-secondary-action" onClick={clear}>{copy.clear}</button>}
      </div>
      {library && <>
        <strong>{library.name} · {library.items.length}</strong>
        {library.skipped > 0 && <small>{copy.skipped} {library.skipped}</small>}
        <input type="search" aria-label={copy.search} placeholder={copy.search} value={query}
          onChange={event => { setQuery(event.target.value); setPage(0); }} />
        <div className="omi-readcube-actions">
          <span>{copy.matches} {matches.length} · {copy.selected} {selected.size}</span>
          <button type="button" className="studio-menu-secondary-action" disabled={!visible.some(item => !existing(item.record))}
            onClick={() => setSelected(new Set([...selected, ...visible.filter(item => !existing(item.record)).map(item => item.record.id)]))}>{copy.select}</button>
          <button type="button" className="studio-menu-secondary-action" disabled={!selected.size} onClick={() => setSelected(new Set())}>{copy.reset}</button>
        </div>
        <ul key={`${page}:${query}`} className="omi-readcube-list">
          {visible.map(({ record, libraryUrl }) => (
            <li key={record.id}>
              <label>
                <input type="checkbox" checked={selected.has(record.id)} disabled={existing(record)}
                  onChange={event => {
                    const next = new Set(selected);
                    if (event.target.checked) next.add(record.id);
                    else next.delete(record.id);
                    setSelected(next);
                  }} />
                <span>{formatBibliographyEntry(record)} {existing(record) && <small>({copy.existing})</small>}</span>
              </label>
              {libraryUrl && <a href={libraryUrl} rel="noreferrer noopener" target="_blank">{copy.link}</a>}
            </li>
          ))}
        </ul>
        <div className="omi-readcube-actions">
          {matches.length > PAGE_SIZE && <>
            <button type="button" className="studio-menu-secondary-action" disabled={!page} onClick={() => setPage(page - 1)}>{copy.prev}</button>
            <span>{page + 1} / {Math.ceil(matches.length / PAGE_SIZE)}</span>
            <button type="button" className="studio-menu-secondary-action" disabled={(page + 1) * PAGE_SIZE >= matches.length} onClick={() => setPage(page + 1)}>{copy.next}</button>
          </>}
          <button type="button" className="studio-menu-primary-action" disabled={!selected.size} onClick={add}>{copy.add} ({selected.size})</button>
        </div>
      </>}
      {notice && <small role="status">{notice}</small>}
      <div className="omi-readcube-actions">
        <select aria-label={copy.scope} value={onlyBibliography ? 'bibliography' : 'all'}
          onChange={event => setOnlyBibliography(event.target.value === 'bibliography')}>
          <option value="all">{copy.all}</option>
          <option value="bibliography">{copy.bibliography}</option>
        </select>
        <button type="button" className="studio-menu-secondary-action" disabled={busy || !outgoing.length} onClick={() => void save()}>
          <Download size={16} aria-hidden="true" />{copy.save} ({outgoing.length})
        </button>
      </div>
      {error && <small className="omi-integration-error" role="alert">{error}</small>}
    </section>
  );
}
