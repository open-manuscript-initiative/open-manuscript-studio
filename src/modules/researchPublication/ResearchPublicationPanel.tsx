import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { saveExportBlob } from '../../services/exportFileDelivery';
import { publicationCopy, type PublicationCopy } from './copy';
import {
  approvePublication, emptySelection, metadataFields, previewPublication, publicationLimits, toggleGraphNode,
  type GraphChoice, type GraphSelection, type PublicationSelection, type PublicationSource,
  type PublicProjection, type Review, type TableSelection,
} from './review';
import './publication.css';

type Props = {
  locale: string;
  revision: object;
  disabled?: boolean;
  createSource: () => PublicationSource;
  createMetadataSource: () => PublicationSource;
  isCurrent: (revision: object) => boolean;
  guardDestination?: (destination?: string) => void;
};
export function ResearchPublicationPanel({ locale, revision, disabled, createSource, createMetadataSource, isCurrent, guardDestination }: Props) {
  const t = publicationCopy(locale);
  const [opened, setOpened] = useState<{ revision: object; source: PublicationSource }>();
  const [error, setError] = useState(false);
  const current = opened?.revision === revision && !disabled;
  function open(factory: () => PublicationSource) {
    try {
      if (disabled || !isCurrent(revision)) throw Error();
      const source = factory();
      if (!isCurrent(revision)) throw Error();
      setOpened({ revision, source });
      setError(false);
    } catch { setOpened(undefined); setError(true); }
  }
  return <section className="research-publication">
    <div className="research-publication-actions">
      <button type="button" disabled={disabled || current} onClick={() => open(createSource)}>{t.open}</button>
      <button type="button" disabled={disabled || current} onClick={() => open(createMetadataSource)}>{t.openMetadata}</button>
      {opened && <button type="button" onClick={() => setOpened(undefined)}>{t.close}</button>}
    </div>
    <p className="research-publication-hint">{t.hint}</p>
    {error && <p role="alert">{t.unavailable}</p>}
    {opened && !current && <p role="alert">{t.stale}</p>}
    {opened && current && <ReviewEditor source={opened.source} t={t}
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
function Choices({ title, items, count, t, children }: {
  title: string; items: ChoiceItem[]; count: number; t: PublicationCopy;
  children: (item: ChoiceItem) => ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const filtered = items.filter(item => item.label.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const last = Math.max(0, Math.ceil(filtered.length / 40) - 1);
  const current = Math.min(page, last);
  return <fieldset className="research-publication-choices">
    <legend>{title} · {t.selected}: {count}/{items.length}</legend>
    {items.length > 40 && <label>{t.search}
      <input type="search" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} />
    </label>}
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
function TableChoices({ source, selection, change, t }: {
  source: Extract<PublicationSource, { kind: 'result-table' }>; selection: TableSelection;
  change: (selection: TableSelection) => void; t: PublicationCopy;
}) {
  const table = source.table;
  const columns = table.columns.map(column => ({ id: column.id, label: column.label + (column.unit ? ' [' + column.unit + ']' : '') }));
  const rows = table.rows.map((row, i) => ({ id: row.id, label: (i + 1) + ' · ' +
    table.columns.slice(0, 5).map(column => String(row.values[column.id] ?? '—')).join(' · ') }));
  const chosenColumns = new Set(selection.columns), chosenRows = new Set(selection.rows);
  return <>
    <p>{t.tableHint}</p>
    <Choices title={t.columns} items={columns} count={chosenColumns.size} t={t}>{item =>
      <label className="research-publication-check">
        <input type="checkbox" checked={chosenColumns.has(item.id)} disabled={!chosenColumns.has(item.id) && chosenColumns.size >= publicationLimits.columns}
          onChange={event => change({ ...selection, columns: event.target.checked
            ? [...selection.columns, item.id] : selection.columns.filter(id => id !== item.id) })} />{item.label}
      </label>}</Choices>
    <Choices title={t.rows} items={rows} count={chosenRows.size} t={t}>{item =>
      <label className="research-publication-check">
        <input type="checkbox" checked={chosenRows.has(item.id)} disabled={!chosenRows.has(item.id) && chosenRows.size >= publicationLimits.rows}
          onChange={event => change({ ...selection, rows: event.target.checked
            ? [...selection.rows, item.id] : selection.rows.filter(id => id !== item.id) })} />{item.label}
      </label>}</Choices>
  </>;
}
function ArtifactPreview({ review, t }: { review: Review; t: PublicationCopy }) {
  const artifact = JSON.parse(review.outputText) as { projection?: PublicProjection };
  const projection = artifact.projection;
  return <div className="research-publication-preview">
    <h3>{t.previewHeading}</h3>
    {projection?.kind === 'graph' ? <>
      <p>{t.nodes}: {projection.nodes.length} · {t.edges}: {projection.edges.length}</p>
      <ul className="research-publication-summary">{projection.nodes.slice(0, 20).map(node =>
        <li key={node.id}>{node.id} · {node.kind} · {node.label ?? t.omitted}</li>)}</ul>
      <ul className="research-publication-summary">{projection.edges.slice(0, 20).map(edge =>
        <li key={edge.id}>{edge.from}{edge.directed ? ' → ' : ' — '}{edge.to} · {edge.kind} · {edge.pedigree} · {edge.certainty} · {edge.label ?? t.omitted}</li>)}</ul>
    </> : projection?.kind === 'result-table' ? <>
      <p>{t.rows}: {projection.rows.length} · {t.columns}: {projection.columns.length}</p>
      <div className="research-publication-table"><table>
        <thead><tr>{projection.columns.map((column, i) => <th key={i} scope="col">
          {column.label}{column.unit && ' [' + column.unit + ']'}</th>)}</tr></thead>
        <tbody>{projection.rows.slice(0, 40).map((row, i) => <tr key={i}>{row.map((cell, j) =>
          <td key={j}>{cell === null ? 'null' : String(cell)}</td>)}</tr>)}</tbody>
      </table></div>
    </> : null}
    <details open><summary>{t.exact} · {review.sizeBytes} B</summary><pre tabIndex={0}>{review.outputText}</pre></details>
    <p>SHA-256 · <code>{review.outputSha256}</code></p>
  </div>;
}
function ReviewEditor({ source, isCurrent, t, guardDestination }: {
  source: PublicationSource; isCurrent: () => boolean; t: PublicationCopy;
  guardDestination?: (destination?: string) => void;
}) {
  const [selection, setSelection] = useState<PublicationSelection>(() => emptySelection(source));
  const [review, setReview] = useState<Review>();
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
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
  function change(next: PublicationSelection) {
    invalidatePending();
    setSelection(next); setReview(undefined); setApproved(false); setError(''); setMessage(''); setBusy(false);
  }
  const canPreview = selection.kind === 'graph' ? selection.nodes.length > 0 :
    selection.kind === 'result-table' ? selection.rows.length > 0 && selection.columns.length > 0 : selection.fields.length > 0;
  async function prepare() {
    const token = ++generation.current;
    setReview(undefined); setApproved(false); setBusy(true); setError(''); setMessage('');
    try {
      if (!current(token)) throw Error();
      const next = await previewPublication(source, selection);
      if (current(token)) setReview(next);
      else if (mounted.current && token === generation.current) setError(t.stale);
    } catch { if (mounted.current && token === generation.current) setError(t.failed); }
    finally { if (mounted.current && token === generation.current) setBusy(false); }
  }
  async function save(privateEvidence: boolean) {
    if (!review || !approved || busy || (privateEvidence && !window.confirm(t.privateWarning))) return;
    const token = ++generation.current;
    setBusy(true); setError(''); setMessage('');
    const assertCurrent = (destination?: string) => {
      if (!current(token)) throw Error('stale');
      guardDestination?.(destination);
    };
    try {
      assertCurrent();
      const artifact = approvePublication(review, source, selection, approved);
      const data = privateEvidence ? JSON.stringify({
        format: 'omi-private-publication-review', version: '0.1.0', sourceText: source.sourceText,
        decisionText: artifact.decisionText,
      }, null, 2) : artifact.outputText;
      const saved = await saveExportBlob(new Blob([data], { type: 'application/json;charset=utf-8' }),
        privateEvidence ? 'PRIVATE-research-review.json' : source.kind === 'metadata' ? 'research-metadata.json' : 'research-publication.json', assertCurrent);
      if (current(token) && saved.saved) setMessage(privateEvidence ? t.privateSaved : t.saved);
    } catch {
      if (mounted.current && token === generation.current) {
        setError(current(token) ? t.failed : t.stale);
        setApproved(false);
      }
    } finally { if (mounted.current && token === generation.current) setBusy(false); }
  }
  return <div className="research-publication-editor">
    {source.kind === 'graph' && selection.kind === 'graph' && <GraphChoices source={source} selection={selection} change={change} t={t} />}
    {source.kind === 'result-table' && selection.kind === 'result-table' && <TableChoices source={source} selection={selection} change={change} t={t} />}
    {source.kind === 'metadata' && selection.kind === 'metadata' && <fieldset className="research-publication-choices">
      <legend>{t.metadata}</legend>
      {metadataFields.filter(field => Object.hasOwn(source.metadata, field)).map(field => <label key={field} className="research-publication-check">
        <input type="checkbox" checked={selection.fields.includes(field)} onChange={event => change({
          kind: 'metadata', fields: event.target.checked ? [...selection.fields, field] : selection.fields.filter(item => item !== field),
        })} />{t[field]} · {String(JSON.stringify(source.metadata[field])).slice(0, 200)}
      </label>)}
    </fieldset>}
    <div className="research-publication-actions">
      <button type="button" onClick={() => change(emptySelection(source))}>{t.clear}</button>
      <button type="button" disabled={!canPreview || busy} onClick={() => void prepare()}>{busy && !review ? t.preparing : t.preview}</button>
    </div>
    {review && <>
      <ArtifactPreview review={review} t={t} />
      <p className="research-publication-hint">{t.sourceLimit}</p>
      <label className="research-publication-check">
        <input type="checkbox" disabled={busy} checked={approved} onChange={event => {
          generation.current++; setApproved(event.target.checked); setMessage(''); setError('');
        }} />{t.approve}
      </label>
      <div className="research-publication-actions">
        <button type="button" disabled={!approved || busy} onClick={() => void save(false)}>{t.export}</button>
        <button type="button" disabled={!approved || busy} onClick={() => void save(true)}>{t.savePrivate}</button>
      </div>
    </>}
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
  </div>;
}
