import { KeyComparisonPanel } from './KeyComparisonPanel';
import { DifferenceSummary } from './DifferenceSummary';
import { rowBatch } from './rowSelection';
import { ProjectionPreview } from './ProjectionPreview';
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { saveExportBlob } from '../../services/exportFileDelivery';
import { publicationCopy, type PublicationCopy } from './copy';
import {
  approvePublication, privateEvidenceText, bindPublicationSource, privateReviewSource, privateSourceFingerprint, inspectSourceFingerprint,
  inspectPublication, type VerificationReport, emptySelection, metadataFields, previewPublication, publicationLimits, toggleGraphNode,
  type GraphChoice, type GraphSelection, type PublicationSelection, type PublicationSource,
  type PublicProjection, type Review, type TableSelection,
} from './review';
import './publication.css';

type OpenReview = { source: PublicationSource; selection?: PublicationSelection };

type Props = {
  locale: string;
  revision: object;
  disabled?: boolean;
  createSource: (recorded?: string) => PublicationSource;
  createMetadataSource?: () => PublicationSource;
  isCurrent: (revision: object) => boolean;
  guardDestination?: (destination?: string) => void;
};
export function ResearchPublicationPanel({ locale, revision, disabled, createSource, createMetadataSource, isCurrent, guardDestination }: Props) {
  const t = publicationCopy(locale);
  const [opened, setOpened] = useState<OpenReview & { revision: object }>();
  const [error, setError] = useState<'unavailable' | 'recheckFailed'>();
  const [verification, setVerification] = useState<{ revision: object }>();
  const current = opened?.revision === revision && !disabled;
  const checking = verification?.revision === revision && !disabled;
  const active = current || checking;
  function close() { setOpened(undefined); setVerification(undefined); setError(undefined); }
  function open(factory: () => OpenReview, failure: 'unavailable' | 'recheckFailed' = 'unavailable') {
    close();
    try {
      if (disabled || !isCurrent(revision)) throw Error();
      const next = factory();
      if (!isCurrent(revision)) throw Error();
      setOpened({ revision, ...next });
      setError(undefined);
    } catch { setOpened(undefined); setError(failure); }
  }
  return <section className="research-publication">
    <div className="research-publication-actions">
      <button type="button" disabled={disabled || active} onClick={() => open(() => ({ source: createSource() }))}>{t.open}</button>
      {createMetadataSource && <button type="button" disabled={disabled || active}
        onClick={() => open(() => ({ source: createMetadataSource() }))}>{t.openMetadata}</button>}
      <button type="button" disabled={disabled || active} onClick={() => { close(); setVerification({ revision }); }}>{t.verify}</button>
      {(opened || verification) && <button type="button" onClick={close}>{t.close}</button>}
    </div>
    {!checking && <p className="research-publication-hint">{t.hint}</p>}
    {verification && checking && <SavedExportCheck t={t} createSource={createSource} createMetadataSource={createMetadataSource}
      open={open} isCurrent={() => isCurrent(verification.revision)} />}
    {error && <p role="alert">{t[error]}</p>}
    {(opened || verification) && !active && <p role="alert">{t.stale}</p>}
    {opened && current && <ReviewEditor source={opened.source} initial={opened.selection} t={t}
      rebuild={() => bindPublicationSource(opened.source)(createSource, createMetadataSource)}
      isCurrent={() => isCurrent(opened.revision)} guardDestination={guardDestination} />}
  </section>;
}
type ChoiceItem = { id: string; label: string };
function distinguish(items: ChoiceItem[]): ChoiceItem[] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.label, (counts.get(item.label) ?? 0) + 1);
  // Identical displayed names must not make different private records ambiguous.
  return items.map(item => (counts.get(item.label) ?? 0) > 1 ? { ...item, label: item.label + ' · ' + item.id } : item);
}
function Choices({ title, items, count, t, actions, children }: {
  title: string; items: ChoiceItem[]; count: number; t: PublicationCopy;
  actions?: (matches: ChoiceItem[]) => ReactNode;
  children: (item: ChoiceItem) => ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const needle = query.trim().normalize('NFC').toLowerCase();
  const filtered = items.filter(item => item.label.normalize('NFC').toLowerCase().includes(needle));
  const last = Math.max(0, Math.ceil(filtered.length / 40) - 1);
  const current = Math.min(page, last);
  return <fieldset className="research-publication-choices">
    <legend>{title} · {t.selected}: {count}/{items.length}</legend>
    {(items.length > 40 || actions) && <label>{t.search}
      <input type="search" autoComplete="off" spellCheck={false} value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} />
    </label>}
    {actions?.(filtered)}
    <ul>{filtered.slice(current * 40, (current + 1) * 40).map(item =>
      <li key={item.id}>{children(item)}</li>)}</ul>
    {last > 0 && <div className="research-publication-actions">
      <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)}>{t.prev}</button>
      <span>{current + 1}/{last + 1}</span>
      <button type="button" disabled={current === last} onClick={() => setPage(current + 1)}>{t.next}</button>
    </div>}
  </fieldset>;
}
function optionLabel(value: GraphChoice | undefined, t: PublicationCopy, change: (checked: boolean) => void, label: string) {
  return value && <label className="research-publication-check">
    <input type="checkbox" checked={value.includeLabel} aria-label={t.label + ': ' + label}
      onChange={event => change(event.target.checked)} />{t.label}
  </label>;
}
function GraphChoices({ source, selection, change, t }: {
  source: Extract<PublicationSource, { kind: 'graph' }>; selection: GraphSelection;
  change: (selection: GraphSelection) => void; t: PublicationCopy;
}) {
  const graph = source.graph;
  const nodes = distinguish(graph.nodes.map(node => ({ id: node.id, label: node.label || node.id })));
  const names = new Map(nodes.map(node => [node.id, node.label]));
  const chosenNodes = new Map(selection.nodes.map(item => [item.id, item]));
  const chosenEdges = new Map(selection.edges.map(item => [item.id, item]));
  const edges = distinguish(graph.edges.filter(edge => chosenNodes.has(edge.from) && chosenNodes.has(edge.to))
    .map(edge => ({ id: edge.id, label: (names.get(edge.from) ?? '') + ' → ' + (names.get(edge.to) ?? '') + ' · ' + edge.kind +
      (edge.label ? ' · ' + edge.label : '') })));
  return <>
    <p>{t.graphHint}</p>
    <Choices title={t.nodes} items={nodes} count={chosenNodes.size} t={t}>{item => <>
      <label className="research-publication-check">
        <input type="checkbox" checked={chosenNodes.has(item.id)} disabled={!chosenNodes.has(item.id) && chosenNodes.size >= publicationLimits.nodes}
          onChange={event => change(toggleGraphNode(selection, graph, item.id, event.target.checked))} />{item.label}
      </label>
      {optionLabel(chosenNodes.get(item.id), t, includeLabel => change({ ...selection, nodes: selection.nodes.map(node =>
        node.id === item.id ? { ...node, includeLabel } : node) }), item.label)}
    </>}</Choices>
    <Choices title={t.edges} items={edges} count={chosenEdges.size} t={t}>{item => <>
      <label className="research-publication-check">
        <input type="checkbox" checked={chosenEdges.has(item.id)} disabled={!chosenEdges.has(item.id) && chosenEdges.size >= publicationLimits.edges}
          onChange={event => change({ ...selection, edges: event.target.checked
            ? [...selection.edges, { id: item.id, includeLabel: false }] : selection.edges.filter(edge => edge.id !== item.id) })} />{item.label}
      </label>
      {optionLabel(chosenEdges.get(item.id), t, includeLabel => change({ ...selection, edges: selection.edges.map(edge =>
        edge.id === item.id ? { ...edge, includeLabel } : edge) }), item.label)}
    </>}</Choices>
  </>;
}
function TableChoices({ source, selection, change, batch, t }: {
  source: Extract<PublicationSource, { kind: 'result-table' }>; selection: TableSelection;
  change: (selection: TableSelection) => void; batch: (rows: string[]) => void; t: PublicationCopy;
}) {
  const table = source.table;
  const columns = table.columns.map(column => ({ id: column.id, label: column.label + (column.unit ? ' [' + column.unit + ']' : '') }));
  const rows = table.rows.map((row, i) => ({ id: row.id, label: (i + 1) + ' · ' +
    table.columns.slice(0, 5).map(column => String(row.values[column.id] ?? '—')).join(' · ') }));
  const chosenColumns = new Set(selection.columns), chosenRows = new Set(selection.rows);
  return <>
    <p>{table.chartType ? t.chartHint : t.tableHint}</p>
    <Choices title={t.columns} items={distinguish(columns)} count={chosenColumns.size} t={t}>{item =>
      <label className="research-publication-check">
        <input type="checkbox" checked={chosenColumns.has(item.id)} disabled={!chosenColumns.has(item.id) && chosenColumns.size >= publicationLimits.columns}
          onChange={event => change({ ...selection, columns: event.target.checked
            ? table.chartType ? columns.filter(column => chosenColumns.has(column.id) || column.id === item.id).map(column => column.id)
              : [...selection.columns, item.id] : selection.columns.filter(id => id !== item.id) })} />{item.label}
      </label>}</Choices>
    <Choices title={t.rows} items={rows} count={chosenRows.size} t={t} actions={matches => {
      const { added, removed, exceedsLimit } = rowBatch(rows, selection.rows, matches, !!table.chartType);
      return <>
        <div className="research-publication-actions">
          <span role="status">{t.matches} · {matches.length}</span>
          <button type="button" disabled={!added} onClick={() => added && batch(added)}>{t.addRows}</button>
          <button type="button" disabled={!removed} onClick={() => removed && batch(removed)}>{t.removeRows}</button>
        </div>
        <p className="research-publication-hint">{t.batchHint}</p>
        {exceedsLimit && <p role="status">{t.rowLimit.replace('{limit}', String(publicationLimits.rows))}</p>}
      </>;
    }}>{item =>
      <label className="research-publication-check">
        <input type="checkbox" checked={chosenRows.has(item.id)} disabled={!chosenRows.has(item.id) && chosenRows.size >= publicationLimits.rows}
          onChange={event => change({ ...selection, rows: event.target.checked
            ? table.chartType ? rows.filter(row => chosenRows.has(row.id) || row.id === item.id).map(row => row.id)
              : [...selection.rows, item.id] : selection.rows.filter(id => id !== item.id) })} />{item.label}
      </label>}</Choices>
  </>;
}
function ArtifactPreview({ review, t, keep }: {
  review: Review; t: PublicationCopy; keep?: (positions: number[]) => void;
}) {
  const artifact = JSON.parse(review.outputText) as { projection?: PublicProjection };
  const projection = artifact.projection;
  return <div className="research-publication-preview">
    <h3>{t.previewHeading}</h3>
    {projection && <ProjectionPreview key={review.outputSha256} projection={projection} t={t} keep={keep} />}
    <details open><summary>{t.exact} · {review.sizeBytes} B</summary><pre tabIndex={0}>{review.outputText}</pre></details>
    <p>SHA-256 · <code>{review.outputSha256}</code></p>
  </div>;
}
function ReviewEditor({ source, initial, rebuild, isCurrent, t, guardDestination }: {
  rebuild: () => PublicationSource;
  initial?: PublicationSelection;
  source: PublicationSource; isCurrent: () => boolean; t: PublicationCopy;
  guardDestination?: (destination?: string) => void;
}) {
  const [selection, setSelection] = useState<PublicationSelection>(() => initial ?? emptySelection(source));
  const [previous, setPrevious] = useState<TableSelection>();
  const [review, setReview] = useState<Review>();
  const [approved, setApproved] = useState(false);
  const [fingerprint, setFingerprint] = useState<File>();
  const [operation, setOperation] = useState<'preview' | 'save' | 'check'>();
  const busy = operation !== undefined;
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const generation = useRef(0), mounted = useRef(false);
  // Invalidate the latest pending operation, not just the operation at mount.
  const invalidatePending = useCallback(() => { generation.current++; }, []);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; invalidatePending(); };
  }, [invalidatePending]);
  function current(token: number) {
    return mounted.current && token === generation.current && isCurrent();
  }
  function change(next: PublicationSelection, undo?: TableSelection) {
    invalidatePending();
    setPrevious(undo);
    setSelection(next); setReview(undefined); setApproved(false); setError(''); setMessage(''); setOperation(undefined);
  }
  function batch(rows: string[]) {
    if (selection.kind !== 'result-table') return;
    change({ ...selection, rows }, selection);
  }
  const chart = source.kind === 'result-table' && source.table.chartType;
  const chartReady = !chart || (selection.kind === 'result-table' && selection.columns[0] === 'column-1'
    && (chart === 'scatter' ? selection.columns.length === 3 : selection.columns.length >= 2));
  const canPreview = selection.kind === 'graph' ? selection.nodes.length > 0 :
    selection.kind === 'result-table' ? selection.rows.length > 0 && selection.columns.length > 0 : selection.fields.length > 0;
  async function prepare() {
    const token = ++generation.current;
    setReview(undefined); setApproved(false); setOperation('preview'); setError(''); setMessage('');
    try {
      if (!current(token)) throw Error();
      const next = await previewPublication(source, selection);
      if (current(token)) setReview(next);
      else if (mounted.current && token === generation.current) setError(t.stale);
    } catch { if (mounted.current && token === generation.current) setError(t.failed); }
    finally { if (mounted.current && token === generation.current) setOperation(undefined); }
  }
  async function checkFingerprint() {
    if (!fingerprint || busy) return;
    const token = ++generation.current;
    setOperation('check'); setError(''); setMessage('');
    try {
      const result = await inspectSourceFingerprint(fingerprint, rebuild);
      if (!mounted.current || token !== generation.current) return;
      if (!current(token) || result.status === 'recheckFailed') {
        setReview(undefined); setApproved(false); setError(t.recheckFailed);
      } else if (result.status === 'fingerprintMatch') setMessage(t.fingerprintMatch);
      else setError(result.status === 'fingerprintMismatch' ? t.fingerprintReasons[result.reason] : t[result.status]);
    } finally { if (mounted.current && token === generation.current) setOperation(undefined); }
  }
  async function save(target: 'public' | 'evidence' | 'fingerprint' | 'source') {
    if (busy) return;
    if (target === 'source' || target === 'fingerprint') {
      if (!window.confirm(target === 'source' ? t.sourceWarning : t.fingerprintWarning)) return;
    } else if (target === 'evidence' && !window.confirm(t.privateWarning)) return;
    const token = ++generation.current;
    setOperation('save'); setError(''); setMessage('');
    const assertCurrent = (destination?: string) => {
      if (!current(token)) throw Error('stale');
      guardDestination?.(destination);
    };
    try {
      assertCurrent();
      if (target === 'source' || target === 'fingerprint') {
        const full = target === 'source';
        const data = full ? privateReviewSource(rebuild()) : await privateSourceFingerprint(rebuild());
        assertCurrent();
        if (!full) rebuild();
        const saved = await saveExportBlob(new Blob([data], { type: 'application/json;charset=utf-8' }),
          full ? 'PRIVATE-current-source.json' : 'PRIVATE-source-fingerprint.json', destination => {
            assertCurrent(destination);
            // A native destination dialog may have been open for some time.
            if (destination !== undefined) rebuild();
          });
        if (current(token) && saved.saved) setMessage(full ? t.sourceSaved : t.fingerprintSaved);
        return;
      }
      if (!review || !approved) return;
      const artifact = approvePublication(review, source, selection, approved);
      const data = target === 'evidence' ? privateEvidenceText(source.sourceText, artifact.decisionText) : artifact.outputText;
      const saved = await saveExportBlob(new Blob([data], { type: 'application/json;charset=utf-8' }),
        target === 'evidence' ? 'PRIVATE-research-review.json' : source.kind === 'metadata' ? 'research-metadata.json' : 'research-publication.json', assertCurrent);
      if (current(token) && saved.saved) setMessage(target === 'evidence' ? t.privateSaved : t.saved);
    } catch {
      if (mounted.current && token === generation.current) {
        setError(current(token) ? (target === 'source' ? t.sourceFailed : target === 'fingerprint' ? t.fingerprintFailed : t.failed) : t.stale);
        setApproved(false);
      }
    } finally { if (mounted.current && token === generation.current) setOperation(undefined); }
  }
  return <div className="research-publication-editor">
    {selection === initial && !review && <p role="status" className="research-publication-hint">
      {selection.kind === 'graph' ? t.reusedGraph : selection.kind === 'metadata' ? t.reusedMetadata : t.reused}
    </p>}
    {source.kind === 'graph' && selection.kind === 'graph' && <GraphChoices source={source} selection={selection} change={change} t={t} />}
    {source.kind === 'result-table' && selection.kind === 'result-table' && <TableChoices source={source} selection={selection} change={change} batch={batch} t={t} />}
    {source.kind === 'metadata' && selection.kind === 'metadata' && <fieldset className="research-publication-choices">
      <legend>{t.metadata}</legend>
      {metadataFields.filter(field => Object.hasOwn(source.metadata, field)).map(field => <label key={field} className="research-publication-check">
        <input type="checkbox" checked={selection.fields.includes(field)} onChange={event => change({
          kind: 'metadata', fields: event.target.checked ? [...selection.fields, field] : selection.fields.filter(item => item !== field),
        })} />{t[field]} · {String(JSON.stringify(source.metadata[field])).slice(0, 200)}
      </label>)}
    </fieldset>}
    <div className="research-publication-actions">
      {previous && <button type="button" onClick={() => change(previous)}>{t.undoRows}</button>}
      <button type="button" onClick={() => change(emptySelection(source))}>{t.clear}</button>
      <button type="button" disabled={!canPreview || !chartReady || busy} onClick={() => void prepare()}>{operation === 'preview' ? t.preparing : t.preview}</button>
    </div>
    {previous && !review && !busy && <p role="status">{t.batchChanged}</p>}
    {review && <>
      <ArtifactPreview review={review} t={t} keep={!busy && selection.kind === 'result-table'
        ? positions => batch(positions.map(index => selection.rows[index])) : undefined} />
      <p className="research-publication-hint">{t.sourceLimit}</p>
      <label className="research-publication-check">
        <input type="checkbox" disabled={busy} checked={approved} onChange={event => {
          generation.current++; setApproved(event.target.checked); setMessage(''); setError('');
        }} />{t.approve}
      </label>
      <div className="research-publication-actions">
        <button type="button" disabled={!approved || busy} onClick={() => void save('public')}>{t.export}</button>
        <button type="button" disabled={!approved || busy} onClick={() => void save('evidence')}>{t.savePrivate}</button>
      </div>
    </>}
    <details>
      <summary>{t.fingerprintHeading}</summary>
      <p className="research-publication-hint">{t.sourceHint}</p>
      <button type="button" disabled={busy} onClick={() => void save('source')}>{t.saveSource}</button>
      <p className="research-publication-hint">{t.fingerprintHint}</p>
      <button type="button" disabled={busy} onClick={() => void save('fingerprint')}>{t.saveFingerprint}</button>
      <label className="research-publication-file">{t.fingerprintFile}
        <input type="file" accept=".json,application/json" disabled={busy}
          onChange={event => { setFingerprint(event.target.files?.[0]); setMessage(''); setError(''); }} />
      </label>
      <button type="button" disabled={busy || !fingerprint} onClick={() => void checkFingerprint()}>
        {operation === 'check' ? t.checking : t.checkFingerprint}
      </button>
    </details>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
  </div>;
}

function SavedExportCheck({ t, isCurrent, createSource, createMetadataSource, open }: {
  open: (factory: () => OpenReview, failure: 'recheckFailed') => void;
  t: PublicationCopy; isCurrent: () => boolean;
  createSource: (recorded?: string) => PublicationSource; createMetadataSource?: () => PublicationSource;
}) {
  const [output, setOutput] = useState<File>();
  const [evidence, setEvidence] = useState<File>();
  const [requireFingerprint, setRequireFingerprint] = useState(false);
  const [fingerprint, setFingerprint] = useState<File>();
  const [result, setResult] = useState<VerificationReport | { status: 'stale' }>();
  const reopen = result?.status === 'match' ? result.reopen : undefined;
  const impact = result?.status === 'differentSource' ? result.impact : undefined;
  const [busy, setBusy] = useState(false);
  const ready = output && evidence && (!requireFingerprint || fingerprint);
  async function check() {
    if (!ready || busy) return;
    if (!isCurrent()) { setResult({ status: 'stale' }); return; }
    setResult(undefined);
    setBusy(true);
    try {
      const outcome = await inspectPublication(output, evidence, createSource, createMetadataSource, requireFingerprint ? fingerprint : undefined);
      setResult(isCurrent() ? outcome : { status: 'stale' });
    } finally { setBusy(false); }
  }
  return <div className="research-publication-editor">
    <p className="research-publication-hint">{t.verifyHint}</p>
    <label className="research-publication-file">{t.publicFile}
      <input type="file" accept=".json,application/json" disabled={busy}
        onChange={event => { setOutput(event.target.files?.[0]); setResult(undefined); }} />
    </label>
    <label className="research-publication-file">{t.privateFile}
      <input type="file" accept=".json,application/json" disabled={busy}
        onChange={event => { setEvidence(event.target.files?.[0]); setResult(undefined); }} />
    </label>
    <label className="research-publication-check">
      <input type="checkbox" checked={requireFingerprint} disabled={busy} onChange={event => {
        setRequireFingerprint(event.target.checked); setFingerprint(undefined); setResult(undefined);
      }} />{t.requireFingerprint}
    </label>
    {requireFingerprint && <label className="research-publication-file">{t.fingerprintFile}
      <input type="file" accept=".json,application/json" disabled={busy}
        onChange={event => { setFingerprint(event.target.files?.[0]); setResult(undefined); }} />
    </label>}
    <div className="research-publication-actions">
      <button type="button" disabled={busy || !ready} onClick={() => void check()}>{busy ? t.checking : t.compare}</button>
    </div>
    {result && <div role={result.status === 'match' ? 'status' : 'alert'}>
      {impact ? <>
        {!(impact.kind === 'matrix' && impact.rowOrderOnly) &&
          <p>{impact.kind === 'unchanged' ? t.impactSame : impact.kind === 'unavailable' ? t.impactUnavailable : t.impactChanged}</p>}
        {impact.kind === 'matrix' && !impact.rowOrderOnly && <p>{t.impactMatrix}</p>}
        {(impact.kind === 'graph' || impact.kind === 'metadata' || impact.kind === 'matrix') &&
          <DifferenceSummary t={{ ...t, graphPositions: t.impactPositions }} difference={impact} />}
        <p>{t.impactReview}</p>
      </> : <p>{result.status === 'fingerprintMismatch' ? t.fingerprintReasons[result.reason] : t[result.status]}</p>}
      {result.status === 'match' && requireFingerprint && <p>{t.pairFingerprintMatch}</p>}
      {result.status === 'differentOutput' && result.difference && <DifferenceSummary t={t} difference={result.difference} />}
    </div>}
    {result?.status === 'differentOutput' && result.difference?.kind === 'matrix' && (
      result.difference.byKey ? <KeyComparisonPanel t={t} comparison={result.difference.byKey} />
        : <p className="research-publication-hint">{result.difference.chartIssue ? t.chartKeyUnavailable : t.keyUnavailable}</p>
    )}
    {reopen && <div className="research-publication-actions">
      <button type="button" disabled={busy} onClick={() => open(() => reopen(createSource, createMetadataSource), 'recheckFailed')}>{t.reopen}</button>
    </div>}
  </div>;
}
