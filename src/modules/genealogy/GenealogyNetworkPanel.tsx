import { ProjectReceiptCheck } from './ProjectReceiptCheck';
import { ResearchPublicationPanel } from '../researchPublication/ResearchPublicationPanel';
import { graphMetadataPublicationSource, graphPublicationSource } from '../researchPublication/review';
import { graphStore } from './workspaceStore';
import { getStudioPlatform } from '../../mobile/platform/platform';
import { saveExportBlob } from '../../services/exportFileDelivery';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { stageInsertBlocks, stageUpdateVisualBlock } from '../../app/visualBlockActions';
import { useStudioStore } from '../../app/useStudioStore';
import { buildGraphDiagramContribution, diagramSourceSuggestion, diagramDataUrl } from './manuscriptContribution';
import { newWorkspaceId, safeWorkspaceFileName } from '../disciplineWorkspace';
import { graphCopy, nodeLabels, relationLabels, type GraphCopy } from './copy';
import { decodeGedcom, parseGedcom } from './gedcom';
import NetworkImportWorker from './networkImport.worker?worker&inline';
import { exportNetwork } from './networkExport';
import type { OmiImageBlockData } from '../../types/omi';
import { GraphMergePanel } from './GraphMergePanel';
import { GraphCanvas } from './GraphCanvas';
import { graphLayout, graphSvg } from './layout';
import {
  CERTAINTIES,
  createGraphWorkspace,
  GraphError,
  isGraphWorkspace,
  MAX_GRAPH_NODES,
  MAX_IMPORT_BYTES,
  mergeGraphs,
  newGraphEdge,
  newGraphNode,
  NODE_KINDS,
  PEDIGREES,
  putEdge,
  RELATION_KINDS,
  relationshipCsv,
  removeNode,
  type GephiMetadata,
  type GraphEdge,
  type GraphMode,
  type GraphNode,
  type GraphWorkspace,
  type NodeKind,
} from './model';
import {
  createResearchProjectFile,
  parseResearchProjectFile,
  researchProjectGraph,
  type ResearchProjectFile,
} from './projectFile';
import { useGraphWorkspace } from './useGraphWorkspace';
import {
  type MergeDecision,
  connectSyncedProjectFile,
  createSyncedProjectFile,
  disconnectProjectCloudSync,
  getProjectCloudSyncSnapshot,
  guardProjectPublicationDestination,
  holdProjectDraft,
  prepareReceiptExport,
  reauthorizeProjectCloudFile,
  resolveProjectCloudConflict,
  startProjectCloudSync,
  subscribeProjectCloudSync,
} from './projectCloudSync';
import './genealogy.css';

function errorMessage(error: unknown, t: GraphCopy): string {
  const keys: Record<string, keyof GraphCopy> = {
    invalid: 'errorInvalid',
    limit: 'errorLimit',
    cycle: 'errorCycle',
    duplicate: 'errorDuplicate',
    self: 'errorSelf',
    reference: 'errorReference',
    encoding: 'errorEncoding',
    gedcom: 'errorGedcom',
    version: 'errorVersion',
  };
  return error instanceof GraphError
    ? `${t[keys[error.code] ?? 'errorInvalid']}${error.line ? ` (${t.line} ${error.line})` : ''}`
    : t.errorRead;
}
function NetworkAttributes({ metadata, title, onChange }: {
  metadata?: GephiMetadata; title: string; onChange: (metadata: GephiMetadata) => void;
}) {
  const values = Object.entries(metadata?.attributes ?? {}).filter(([key]) => key !== 'label');
  if (!metadata || !values.length) return null;
  return <fieldset><legend>{title}</legend>{values.map(([key, value]) => <label key={key}>
    {key}{metadata.attributeTypes?.[key] && ' (' + metadata.attributeTypes[key] + ')'}
    <input value={value} maxLength={10000} onChange={event => onChange({
      ...metadata, attributes: { ...metadata.attributes, [key]: event.target.value },
    })} />
  </label>)}</fieldset>;
}

type PanelProps = { locale?: string; storageKey: string; mode: GraphMode };
export function GenealogyNetworkPanel(props: PanelProps) {
  const manuscript = useStudioStore(state => state.manuscript);
  const [selection, setSelection] = useState({ manuscriptId: '', blockId: '' });
  const t = graphCopy(props.locale ?? 'en');
  const networks = useMemo(() => manuscript.sections.flatMap(section => section.blocks.flatMap(block => {
    const visual = block.visual;
    return visual?.kind === 'image' && isGraphWorkspace(visual.researchNetwork)
      ? [{ id: block.id, section: section.title, visual, graph: visual.researchNetwork }] : [];
  })), [manuscript.sections]);
  const active = props.mode === 'network' && selection.manuscriptId === manuscript.id
    ? networks.find(item => item.id === selection.blockId) : undefined;
  return <>
    {props.mode === 'network' && networks.length > 0 && <label>{t.editNetwork}
      <select aria-label={t.editNetwork} value={active?.id ?? ''} onChange={event => setSelection({ manuscriptId: manuscript.id, blockId: event.target.value })}>
        <option value="">{t.localNetwork}</option>
        {networks.map(item => <option key={item.id} value={item.id}>{item.section} · {item.graph.title || t.manuscriptNetwork}</option>)}
      </select>
    </label>}
    <NetworkEditor key={JSON.stringify([props.storageKey, manuscript.id, active?.id])} {...props} active={active} />
  </>;
}

function NetworkEditor({ locale = 'en', storageKey, mode, active }: PanelProps & {
  active?: { id: string; visual: OmiImageBlockData; graph: GraphWorkspace };
}) {
  const t = graphCopy(locale),
    types = nodeLabels(t),
    relations = relationLabels(t);
  const { workspace: localGraph, project, status, canUndo, update, openProject, undo } =
    useGraphWorkspace(storageKey);
  const workspace = active?.graph ?? localGraph;
  const [embed, setEmbed] = useState(false);
  const [embedApproved, setEmbedApproved] = useState(false);
  const [progress, setProgress] = useState<'reading' | 'parsing'>('reading');
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);
  const cloudSnapshot = useSyncExternalStore(
    (listener) => subscribeProjectCloudSync(storageKey, listener),
    () => getProjectCloudSyncSnapshot(storageKey),
    () => getProjectCloudSyncSnapshot(storageKey),
  );
  const [selectedId, setSelectedId] = useState(''),
    [search, setSearch] = useState(''),
    [nodeKind, setNodeKind] = useState<NodeKind>('person');
  const [draft, setDraft] = useState<GraphNode | null>(null),
    [edgeDraft, setEdgeDraft] = useState<GraphEdge | null>(null);
  const [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [encoding, setEncoding] = useState('auto');
  const [pending, setPending] = useState<{
    workspace: GraphWorkspace;
    project?: ResearchProjectFile;
    summary?: { directed: number; attributes: string[]; incompatible: number };
    fileName: string;
    warnings: Record<string, number>;
  } | null>(null);
  const [focus, setFocus] = useState(false),
    [depth, setDepth] = useState(3);
  const [diagramReview, setDiagramReview] = useState<{ svg: string; fingerprint: string; manuscriptId: string; sectionId: string } | null>(null);
  const diagramSourceId = useId();
  const [diagramSource, setDiagramSource] = useState('');
  const [diagramOwn, setDiagramOwn] = useState(false);
  const [diagramApproved, setDiagramApproved] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const people = workspace.nodes.filter(
    (n) => mode === 'network' || n.kind === 'person',
  );
  const selected = people.find((n) => n.id === selectedId) ?? people[0];
  useEffect(() => {
    setDraft(selected ? { ...selected } : null);
    setEdgeDraft(null);
  }, [selected]);
  const layout = useMemo(
    () => graphLayout(workspace, mode, focus ? selected?.id : '', depth),
    [workspace, mode, focus, selected?.id, depth],
  );
  const manuscript = useStudioStore((s) => s.manuscript),
    sectionId = useStudioStore((s) => s.selectedSectionId);
  const target =
    manuscript.sections.find((s) => s.id === sectionId) ??
    manuscript.sections[0];
  useEffect(() => startProjectCloudSync(storageKey), [storageKey]);
  const filename = safeWorkspaceFileName(workspace.title, 'research-graph');
  const related = workspace.edges.filter(
    (e) =>
      (e.from === selected?.id || e.to === selected?.id) &&
      (mode === 'network' ||
        ['parent', 'partner', 'kinship', 'godparent', 'other'].includes(
          e.kind,
        )),
  );
  const displayed = people
    .filter((n) =>
      `${n.label} ${n.givenName} ${n.familyName} ${n.alternateNames.join(' ')} ${n.id} ${Object.values(n.gephi?.attributes ?? {}).join(' ')}`
        .toLocaleLowerCase(locale)
        .includes(search.toLocaleLowerCase(locale)),
    )
    .slice(0, 200);
  const names = new Map(workspace.nodes.map((n) => [n.id, n.label]));
  const pedigreeLabels = {
    unspecified: t.unspecified,
    birth: t.birthParentage,
    adopted: t.adopted,
    foster: t.foster,
    other: t.otherParentage,
  };
  const certaintyLabels = {
    documented: t.documented,
    probable: t.probable,
    uncertain: t.uncertain,
  };
  function apply(
    change: GraphWorkspace | ((current: GraphWorkspace) => GraphWorkspace),
  ) {
    try {
      if (active) {
        const next = typeof change === 'function' ? change(workspace) : change;
        if (!isGraphWorkspace(next)) throw new GraphError('invalid');
        const svg = graphSvg(graphLayout(next, 'network'), relations, next.title || t.network);
        const changed = stageUpdateVisualBlock(active.id, { ...active.visual, assetId: undefined, src: diagramDataUrl(svg), researchNetwork: next });
        if (!changed) return false;
      } else update(change);
      setError('');
      setMessage('');
      return true;
    } catch (e) {
      setError(errorMessage(e, t));
      return false;
    }
  }
  function add() {
    if (workspace.nodes.length >= MAX_GRAPH_NODES) {
      setError(t.errorLimit);
      return;
    }
    const node = newGraphNode(
      newWorkspaceId(),
      mode === 'tree' ? 'person' : nodeKind,
    );
    node.label = node.kind === 'person' ? t.newPerson : t.newEntity;
    if (apply((current) => ({ ...current, nodes: [...current.nodes, node] })))
      setSelectedId(node.id);
  }
  async function importFiles(files: File[]) {
    const [file] = files;
    if (!file) return;
    setBusy(true);
    setError('');
    setPending(null);
    try {
      if (
        files.length > 2 || files.some(item => item.size >
          (/\.json$/i.test(item.name) ? MAX_IMPORT_BYTES * 8 : MAX_IMPORT_BYTES))
      )
        throw new GraphError('limit');
      if (files.length > 1 && !files.every(item => /\.csv$/i.test(item.name))) throw new GraphError('invalid');
      if (/\.json$/i.test(file.name)) {
        const imported = parseResearchProjectFile(await file.text());
        setPending({
          workspace: researchProjectGraph(imported),
          project: imported,
          fileName: file.name,
          warnings: {},
        });
      } else if (/\.(gexf|graphml|csv)$/i.test(file.name)) {
        const parser = new NetworkImportWorker();
        worker.current = parser;
        setProgress('reading');
        try {
          const buffers = await Promise.all(files.map(async item => ({ name: item.name, bytes: await item.arrayBuffer() })));
          await new Promise<void>((resolve, reject) => {
            parser.onerror = () => reject(new GraphError('invalid'));
            parser.onmessage = ({ data }) => {
              if (data.progress) { setProgress(data.progress); return; }
              if (data.error) {
                const failure = new GraphError(data.error);
                failure.reference = data.reference;
                reject(failure);
                return;
              }
              setPending({ workspace: data.graph, fileName: files.map(item => item.name).join(' + '), warnings: {}, summary: data.summary });
              resolve();
            };
            parser.postMessage(buffers, buffers.map(item => item.bytes));
          });
        } finally { parser.terminate(); worker.current = null; }
      } else {
        if (/\.gephi$/i.test(file.name)) { setError(t.gephiHint); return; }
        const bytes = new Uint8Array(await file.arrayBuffer()),
          raw = decodeGedcom(bytes, encoding),
          result = parseGedcom(raw, file.name);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000)
          binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        result.workspace.imports[0]!.originalBase64 = btoa(binary);
        setPending({
          workspace: result.workspace,
          fileName: file.name,
          warnings: result.warnings,
        });
      }
    } catch (e) {
      setError(e instanceof GraphError && e.code === 'version' && /\.gexf$/i.test(file.name)
        ? t.gephiVersion : errorMessage(e, t) + (e instanceof GraphError && e.reference ? ' ' + e.reference : ''));
    } finally {
      setBusy(false);
    }
  }
  function openImportedProject() {
    if (!pending?.project) return;
    if ((workspace.nodes.length || workspace.imports.length || project.resources.length > 1) && !window.confirm(t.openProjectConfirm)) return;
    try { openProject(pending.project); setPending(null); setSelectedId(''); setSearch(''); setError(''); }
    catch (e) { setError(errorMessage(e, t)); }
  }
  async function connectCloudProject() {
    setBusy(true); setError('');
    try {
      const remote = await connectSyncedProjectFile(storageKey, () => window.confirm(t.cloudReplaceConfirm));
      if (remote) openProject(remote);
    } catch (e) { setError(e instanceof Error && e.message === 'linked-project-invalid' ? t.linkedProjectInvalid : e instanceof Error ? e.message : t.cloudError); }
    finally { setBusy(false); }
  }
  async function createCloudProject() {
    setBusy(true); setError('');
    try { await createSyncedProjectFile(storageKey, project, () => window.confirm(t.cloudOverwriteConfirm)); }
    catch (e) {
      const message = e instanceof Error ? e.message : t.cloudError;
      setError(message === 'linked-project-invalid' ? t.linkedProjectInvalid : message === 'readback' ? t.readbackError : message === 'stale' ? t.mergeStale : message);
    }
    finally { setBusy(false); }
  }
  async function saveReceipt() {
    setBusy(true); setError('');
    try {
      const { receipt, guard } = await prepareReceiptExport(storageKey, cloudSnapshot);
      await saveExportBlob(new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' }),
        'OMI-project-receipt.json', guard);
    } catch (e) {
      setError(e instanceof Error && e.message === 'project' ? t.decisionProject : t.receiptError);
    } finally { setBusy(false); }
  }
  const editing = !active && (!!edgeDraft || (!!draft && draft.id === selected?.id &&
    JSON.stringify(draft) !== JSON.stringify(selected)));
  useEffect(() => editing ? holdProjectDraft(storageKey) : undefined, [editing, storageKey]);
  const unsavedDraft = editing || cloudSnapshot.hasDraft;
  const cannotResolve = busy || status !== 'saved' || !!unsavedDraft;
  async function resolveCloudConflict(resolution: 'remote' | 'local' | MergeDecision) {
    if (cannotResolve || (typeof resolution === 'string' && !window.confirm(t.mergeConfirm))) return;
    setBusy(true); setError('');
    try { await resolveProjectCloudConflict(storageKey, resolution); }
    catch (e) { setError(e instanceof Error ? e.message : t.cloudError); }
    finally { setBusy(false); }
  }
  function acceptImport(replace = false) {
    if (!pending) return;
    if (replace && workspace.nodes.length && !window.confirm(t.replaceConfirm))
      return;
    try {
      const next = replace || (!workspace.nodes.length && !workspace.imports.length)
        ? { ...pending.workspace, projectId: workspace.projectId }
        : mergeGraphs(workspace, pending.workspace, newWorkspaceId);
      if (apply(next)) {
        setPending(null);
        setSelectedId('');
        setSearch('');
      }
    } catch (e) {
      setError(errorMessage(e, t));
    }
  }
  function beginRelation() {
    if (!selected) return;
    const other = workspace.nodes.find(
      (n) =>
        n.id !== selected.id && (mode === 'network' || n.kind === 'person'),
    );
    const edge = newGraphEdge(newWorkspaceId(), selected.id, other?.id ?? selected.id, mode === 'tree' ? 'parent' : 'other');
    if (mode === 'network') edge.gephi = {};
    setEdgeDraft(edge);
  }
  async function downloadFile(
    name: string,
    content: string | Uint8Array<ArrayBuffer>,
    type: string,
  ) {
    setError('');
    try {
      await saveExportBlob(new Blob([content], { type }), name);
    } catch {
      setError(t.exportError);
    }
  }
  function insertDiagram() {
    if (!target) { setError(t.insertError); return; }
    const svg = graphSvg(layout, relations, workspace.title || t[mode === 'tree' ? 'tree' : 'network']);
    setDiagramReview({ svg, fingerprint: JSON.stringify({ storageKey, workspace, layout: layout.workspace }), manuscriptId: manuscript.id, sectionId: target.id });
    setDiagramSource(diagramSourceSuggestion(layout.workspace) || workspace.imports.map(item => item.fileName).join('; ').slice(0,20000));
    setEmbed(false);
    setEmbedApproved(false);
    setDiagramOwn(false);
    setDiagramApproved(false);
    setError('');
  }
  function confirmDiagram() {
    if (embed && !embedApproved) return;
    if (!diagramReview || !target || diagramReview.manuscriptId !== manuscript.id || diagramReview.sectionId !== target.id
      || diagramReview.fingerprint !== JSON.stringify({ storageKey, workspace, layout: layout.workspace })) {
      setDiagramApproved(false); setError(t.diagramChanged); return;
    }
    try {
      const contribution = buildGraphDiagramContribution({ svg: diagramReview.svg, title: workspace.title || t.title,
        width: layout.width, height: layout.height, network: embed ? workspace : undefined, source: diagramSource, selfAuthored: diagramOwn,
        approved: diagramApproved, sourceLabel: t.source, timestamp: new Date().toISOString(), existingRecords: manuscript.bibliographicRecords ?? [] });
      if (stageInsertBlocks(target.id, target.blocks.length, contribution.blocks, 'Insert attributed research diagram',
        contribution.annotations, contribution.sourceAttributions, contribution.bibliographicRecords)) {
        setDiagramReview(null); setDiagramApproved(false); setMessage(t.inserted); setError('');
      } else setError(t.insertError);
    } catch { setError(t.diagramReviewRequired); }
  }

  return (
    <section
      className="genealogy-workspace"
      aria-label={mode === 'tree' ? t.tree : t.network}
    >
      <p>{t.intro}</p>
      <div className="genealogy-toolbar">
        <label>
          {t.project}
          <input
            defaultValue={workspace.title}
            key={workspace.title}
            maxLength={1000}
            disabled={status === 'loading'}
            onBlur={(e) => {
              const title = e.target.value;
              if (title !== workspace.title)
                apply((current) => ({ ...current, title }));
            }}
          />
        </label>
        <button type="button" disabled={!!active || !canUndo} onClick={undo}>
          {t.undo}
        </button>
        <button
          type="button"
          disabled={status === 'loading'}
          onClick={() => {
            if (!workspace.nodes.length || window.confirm(t.clearConfirm)) {
              apply(createGraphWorkspace());
              setSelectedId('');
            }
          }}
        >
          {t.clear}
        </button>
      </div>
      {!active && <>
      <p className="genealogy-hint">{t.local}</p>
      <p role={status === 'error' ? 'alert' : 'status'}>
        {status === 'loading'
          ? t.loading
          : status === 'saving'
            ? t.saving
            : status === 'error'
              ? t.storageError
              : t.saved}
      </p>
      <fieldset className="genealogy-cloud-sync">
        <legend>{t.cloudHeading}</legend>
        <p>{t.cloudInfo}</p>
        <div className="genealogy-toolbar">
          <button type="button" disabled={busy || status === 'loading' || cloudSnapshot.status === 'conflict' || cloudSnapshot.status === 'syncing'} onClick={() => void connectCloudProject()}>{t.cloudConnect}</button>
          <button type="button" disabled={busy || status === 'loading' || cloudSnapshot.status === 'conflict' || cloudSnapshot.status === 'syncing'} onClick={() => void createCloudProject()}>{t.cloudCreate}</button>
          {cloudSnapshot.status !== 'disconnected' && <button type="button" disabled={busy || cloudSnapshot.status === 'syncing' || cloudSnapshot.status === 'conflict'} onClick={() => void disconnectProjectCloudSync(storageKey).catch((e) => setError(e instanceof Error ? e.message : t.cloudError))}>{t.cloudDisconnect}</button>}
          {cloudSnapshot.status === 'permission' && <button type="button" disabled={busy} onClick={() => void reauthorizeProjectCloudFile(storageKey).catch((e) => setError(e instanceof Error ? e.message : t.cloudError))}>{t.cloudReconnect}</button>}
        </div>
        <p role={cloudSnapshot.status === 'error' || cloudSnapshot.status === 'conflict' ? 'alert' : 'status'}>
          {cloudSnapshot.status === 'disconnected' ? t.cloudDisconnected
            : cloudSnapshot.status === 'syncing' ? t.cloudSyncing
              : cloudSnapshot.status === 'synced' ? `${t.cloudSynced}${cloudSnapshot.fileName ? ` · ${cloudSnapshot.fileName}` : ''}`
                : cloudSnapshot.status === 'conflict' ? t.mergeNotice
                  : cloudSnapshot.status === 'permission' ? t.cloudPermission : t.cloudError}
        </p>
        {cloudSnapshot.receipt && <details className="graph-receipt">
          <summary>{t.receiptTitle} · {cloudSnapshot.receipt.sizeBytes} B</summary>
          <p>SHA-256 · <code>{cloudSnapshot.receipt.sha256}</code></p>
          <p>{t.receiptHint}</p>
          <button type="button" disabled={cannotResolve} onClick={() => void saveReceipt()}>{t.receiptSave}</button>
        </details>}
        <ProjectReceiptCheck key={storageKey} storageKey={storageKey} snapshot={cloudSnapshot} t={t} />
        {cloudSnapshot.error && <p role="alert">{cloudSnapshot.error === 'stale' ? t.mergeStale :
          cloudSnapshot.error === 'readback' ? t.readbackError : cloudSnapshot.error === 'linked-project-invalid' ? t.linkedProjectInvalid : cloudSnapshot.error}</p>}
        {cloudSnapshot.status === 'conflict' && <>
          {unsavedDraft && <p role="alert">{t.mergeDraft}</p>}
          <GraphMergePanel mode={mode} storageKey={storageKey} snapshot={cloudSnapshot} t={t}
            busy={cannotResolve} onApply={decision => void resolveCloudConflict(decision)} />
          <details>
            <summary>{t.mergeWhole}</summary>
            <div className="genealogy-toolbar">
              <button type="button" disabled={cannotResolve} onClick={() => void resolveCloudConflict('remote')}>{t.cloudUseRemote}</button>
              <button type="button" disabled={cannotResolve} onClick={() => void resolveCloudConflict('local')}>{t.cloudKeepLocal}</button>
            </div>
          </details>
        </>}
      </fieldset>
      </>}
      <fieldset
        disabled={status === 'loading' || busy}
        className="genealogy-import"
      >
        <legend>{t.import}</legend>
        <p>{t.importHint}</p>
        <p>{t.gephiHint}</p>
        {busy && worker.current && <p role="status"><progress /> {t[progress]}</p>}
        <div className="genealogy-toolbar">
          <label>
            {t.encoding}
            <select
              value={encoding}
              onChange={(e) => setEncoding(e.target.value)}
            >
              <option value="auto">{t.auto}</option>
              {[
                'utf-8',
                'utf-16le',
                'utf-16be',
                'windows-1250',
                'windows-1252',
              ].map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </label>
          <input
            ref={input}
            type="file"
            multiple
            accept={getStudioPlatform() === 'android' ? '*/*' : '.ged,.gedcom,.json,.gexf,.graphml,.csv'}
            aria-label={t.import}
            onChange={(e) => {
              void importFiles(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() =>
              downloadFile(
                `${filename}.omiproject.json`,
                JSON.stringify(active ? createResearchProjectFile(workspace) : project, null, 2),
                'application/json;charset=utf-8',
              )
            }
          >
            {t.saveProject}
          </button>
          <button
            type="button"
            onClick={() =>
              downloadFile(
                `${filename}.json`,
                JSON.stringify(workspace, null, 2),
                'application/json;charset=utf-8',
              )
            }
          >
            {t.exportJson}
          </button>
          <button
            type="button"
            disabled={!layout.workspace.nodes.length}
            onClick={() =>
              downloadFile(
                `${filename}-${mode}.svg`,
                graphSvg(layout, relations, workspace.title || t.title),
                'image/svg+xml;charset=utf-8',
              )
            }
          >
            {t.exportSvg}
          </button>
          <button
            type="button"
            disabled={!workspace.edges.length}
            onClick={() =>
              downloadFile(
                `${filename}-relationships.csv`,
                relationshipCsv(workspace),
                'text/csv;charset=utf-8',
              )
            }
          >
            {t.exportCsv}
          </button>
        </div>
        {(['gexf', 'graphml'] as const).map(format => <button key={format} type="button" disabled={!workspace.nodes.length} onClick={() => {
          try { void downloadFile(filename + '.' + format, exportNetwork(workspace, format), 'application/xml;charset=utf-8'); }
          catch (e) { setError(errorMessage(e, t)); }
        }}>{format === 'gexf' ? 'GEXF ↓' : 'GraphML ↓'}</button>)}
        {pending && (
          <div className="genealogy-import-preview">
            <h5>
              {t.preview}: {pending.fileName}
            </h5>
            <p>
              {t.counts}: {pending.workspace.nodes.length} /{' '}
              {pending.workspace.edges.length}
            </p>
            <p>
              {pending.workspace.nodes
                .slice(0, 5)
                .map((n) => n.label)
                .join(' · ')}
            </p>
            <ul>
              {Object.entries(pending.warnings).map(([key, count]) => (
                <li key={key}>
                  {t[key as keyof GraphCopy] ?? key}
                  {count > 1 ? ` (${count})` : ''}
                </li>
              ))}
            </ul>
            {pending.summary && <><p>{t.direction}: {pending.summary.directed} / {pending.workspace.edges.length - pending.summary.directed}</p>
              <p>{t.attributes}: {pending.summary.attributes.join(', ') || '—'}</p>
              {pending.summary.incompatible > 0 && <p>{t.incompatible}: {pending.summary.incompatible}</p>}</>}
            {pending.workspace.imports.some(source => source.dynamic) && <p>{t.temporal}</p>}
            <p>{t.mergeHint}</p>
            <div className="genealogy-toolbar">
              <button type="button" onClick={() => acceptImport()}>
                {t.merge}
              </button>
              {pending.project && !active ? <button type="button" onClick={openImportedProject}>{t.openProject}</button> :
                <button type="button" onClick={() => acceptImport(true)}>{t.replace}</button>}
              {pending.project && <p>{t.projectImportHint}</p>}
              <button type="button" onClick={() => setPending(null)}>
                {t.cancel}
              </button>
            </div>
          </div>
        )}
      </fieldset>
      {!active && <ResearchPublicationPanel locale={locale} revision={project}
        disabled={cannotResolve || !['disconnected', 'synced'].includes(cloudSnapshot.status)}
        createSource={() => graphPublicationSource(project)}
        createMetadataSource={() => graphMetadataPublicationSource(project)}
        guardDestination={destination => guardProjectPublicationDestination(storageKey, destination)}
        isCurrent={revision => {
          const latest = graphStore.snapshot(storageKey);
          const cloud = getProjectCloudSyncSnapshot(storageKey);
          return latest.project === revision && latest.status === 'saved' && !cloud.hasDraft &&
            (cloud.status === 'disconnected' || cloud.status === 'synced');
        }} />}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <fieldset disabled={status === 'loading'} className="genealogy-controls">
        <legend>{t.people}</legend>
        <div className="genealogy-toolbar">
          <label>
            {t.search}
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          {mode === 'network' && (
            <label>
              {t.addNode}
              <select
                value={nodeKind}
                onChange={(e) => setNodeKind(e.target.value as NodeKind)}
              >
                {NODE_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {types[kind]}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="button" onClick={add}>
            {mode === 'tree' ? t.addPerson : t.addNode}
          </button>
        </div>
        <label>
          {t.people} ({people.length})
          <select
            size={Math.min(6, Math.max(2, displayed.length))}
            value={selected?.id ?? ''}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {selected && !displayed.some((n) => n.id === selected.id) && (
              <option value={selected.id}>{selected.label}</option>
            )}
            {displayed.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label} {n.birthDate ? `(${n.birthDate})` : ''}
              </option>
            ))}
          </select>
        </label>
      </fieldset>
      {!workspace.nodes.length ? (
        <p>{t.noNodes}</p>
      ) : (
        <>
          <div className="genealogy-toolbar">
            <label className="genealogy-checkbox">
              <input
                type="checkbox"
                checked={focus}
                onChange={(e) => setFocus(e.target.checked)}
              />
              {t.focus}
            </label>
            <label>
              {t.depth}
              <select
                value={depth}
                onChange={(e) => setDepth(Number(e.target.value))}
              >
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() =>
                apply((current) => ({
                  ...current,
                  nodes: current.nodes.map((n) => ({
                    ...n,
                    [mode === 'tree' ? 'treePosition' : 'networkPosition']:
                      undefined,
                  })),
                }))
              }
            >
              {t.layout}
            </button>
            <button
              type="button"
              disabled={!!active || !target || !layout.workspace.nodes.length}
              onClick={insertDiagram}
            >
              {t.insert}
            </button>
          </div>
          <GraphCanvas
            layout={layout}
            selected={selected?.id ?? ''}
            onSelect={setSelectedId}
            onMove={(id, position) =>
              apply((current) => ({
                ...current,
                nodes: current.nodes.map((n) =>
                  n.id === id
                    ? {
                        ...n,
                        [mode === 'tree' ? 'treePosition' : 'networkPosition']:
                          position,
                      }
                    : n,
                ),
              }))
            }
            t={t}
          />
        </>
      )}
      {diagramReview && <section className="genealogy-diagram-review" aria-label={t.diagramReview}>
        <h3>{t.diagramReview}</h3>
        <img alt={t.diagramReview} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(diagramReview.svg)}`} style={{ maxWidth: '100%' }} />
        <p>{embed ? t.embedNetwork : t.diagramSnapshot}</p>
        {mode === 'network' && <label><input type="checkbox" checked={embed} onChange={event => { setEmbed(event.target.checked); setEmbedApproved(false); setDiagramApproved(false); }} />{t.embedNetwork}</label>}
        {embed && <label><input type="checkbox" checked={embedApproved} onChange={event => setEmbedApproved(event.target.checked)} />{t.embedNetworkSharingConfirmation}</label>}
        <label htmlFor={diagramSourceId}>{t.source}</label>
        <textarea id={diagramSourceId} maxLength={20000} value={diagramSource} onChange={e => { setDiagramSource(e.target.value); setDiagramApproved(false); }} />
        <label><input type="checkbox" checked={diagramOwn} onChange={e => { setDiagramOwn(e.target.checked); setDiagramApproved(false); }} />{t.diagramOwn}</label>
        <label><input type="checkbox" checked={diagramApproved} onChange={e => setDiagramApproved(e.target.checked)} />{t.diagramApprove}</label>
        <button type="button" disabled={!diagramApproved || (embed && !embedApproved) || (!diagramOwn && !diagramSource.trim())} onClick={confirmDiagram}>{t.diagramConfirm}</button>
        <button type="button" onClick={() => { setDiagramReview(null); setDiagramApproved(false); }}>{t.cancel}</button>
      </section>}
      {draft && (
        <form
          className="genealogy-entity-form"
          onSubmit={(e) => {
            e.preventDefault();
            const node = {
              ...draft,
              label:
                draft.label.trim() ||
                [draft.givenName, draft.familyName].filter(Boolean).join(' ') ||
                t.newPerson,
            };
            apply((current) => ({
              ...current,
              nodes: current.nodes.map((n) => (n.id === node.id ? node : n)),
            }));
          }}
        >
          <fieldset>
            <legend>
              {types[draft.kind]}: {selected?.label}
            </legend>
            <div className="genealogy-form-grid">
              {(
                [
                  ['label', t.name],
                  ...(draft.kind === 'person'
                    ? [
                        ['givenName', t.given],
                        ['familyName', t.family],
                        ['birthDate', t.birth],
                        ['birthPlace', t.birthPlace],
                        ['deathDate', t.death],
                        ['deathPlace', t.deathPlace],
                      ]
                    : []),
                  ['source', t.source],
                ] as [keyof GraphNode, string][]
              ).map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    value={String(draft[key] ?? '')}
                    maxLength={key === 'source' ? 100000 : 1000}
                    onChange={(e) =>
                      setDraft({ ...draft, [key]: e.target.value })
                    }
                  />
                </label>
              ))}
              {draft.kind === 'person' && (
                <label>
                  {t.sex}
                  <select
                    value={draft.sex}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        sex: e.target.value as GraphNode['sex'],
                      })
                    }
                  >
                    <option value="U">{t.unknown}</option>
                    <option value="M">{t.male}</option>
                    <option value="F">{t.female}</option>
                    <option value="X">{t.otherSex}</option>
                  </select>
                </label>
              )}
              <label className="genealogy-full">
                {t.notes}
                <textarea
                  rows={3}
                  value={draft.notes}
                  maxLength={100000}
                  onChange={(e) =>
                    setDraft({ ...draft, notes: e.target.value })
                  }
                />
              </label>
              {draft.kind === 'person' && (
                <label className="genealogy-full">
                  {t.alternateNames}
                  <textarea
                    rows={2}
                    value={draft.alternateNames.join('\n')}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        alternateNames: e.target.value
                          .split(/\r?\n/)
                          .filter(Boolean),
                      })
                    }
                  />
                </label>
              )}
            </div>
            <NetworkAttributes metadata={draft.gephi} title={t.attributes} onChange={gephi => setDraft({ ...draft, gephi })} />
            <p className="genealogy-hint">{t.datesHint}</p>
            <div className="genealogy-toolbar">
              <button type="submit">{t.save}</button>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(t.deleteNodeConfirm)) {
                    apply((current) => removeNode(current, draft.id));
                    setSelectedId('');
                  }
                }}
              >
                {t.deleteNode}
              </button>
            </div>
          </fieldset>
        </form>
      )}
      <fieldset>
        <legend>{t.relationships}</legend>
        <button
          type="button"
          disabled={!selected || (mode === 'tree' && workspace.nodes.length < 2)}
          onClick={beginRelation}
        >
          {t.addRelation}
        </button>
        {related.length ? (
          <ul className="genealogy-relation-list">
            {related.slice(0, 200).map((edge) => (
              <li key={edge.id}>
                <button type="button" onClick={() => setEdgeDraft({ ...edge })}>
                  {names.get(edge.from)} {edge.directed ? '→' : '—'}{' '}
                  {names.get(edge.to)} · {edge.label || relations[edge.kind]}{' '}
                  {edge.kind === 'parent'
                    ? `· ${pedigreeLabels[edge.pedigree]}`
                    : ''}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>{t.noRelations}</p>
        )}
        {edgeDraft && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (apply((current) => putEdge(current, edgeDraft)))
                setEdgeDraft(null);
            }}
          >
            <h5>
              {workspace.edges.some((e) => e.id === edgeDraft.id)
                ? t.editRelation
                : t.addRelation}
            </h5>
            <div className="genealogy-form-grid">
              {(['from', 'to'] as const).map((key) => (
                <label key={key}>
                  {t[key]}
                  <select
                    value={edgeDraft[key]}
                    required
                    onChange={(e) =>
                      setEdgeDraft({ ...edgeDraft, [key]: e.target.value })
                    }
                  >
                    <option value="">—</option>
                    {workspace.nodes
                      .filter(
                        (n) =>
                          !['parent', 'partner'].includes(edgeDraft.kind) ||
                          n.kind === 'person',
                      )
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.label}
                        </option>
                      ))}
                  </select>
                </label>
              ))}
              <label>
                {t.relation}
                <select
                  value={edgeDraft.kind}
                  onChange={(e) => {
                    const kind = e.target.value as GraphEdge['kind'];
                    setEdgeDraft({
                      ...edgeDraft,
                      kind,
                      directed: !['partner', 'kinship'].includes(kind),
                    });
                  }}
                >
                  {RELATION_KINDS.filter(
                    (kind) =>
                      mode === 'network' ||
                      [
                        'parent',
                        'partner',
                        'kinship',
                        'godparent',
                        'other',
                      ].includes(kind),
                  ).map((kind) => (
                    <option key={kind} value={kind}>
                      {relations[kind]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t.relationLabel}
                <input
                  value={edgeDraft.label}
                  maxLength={1000}
                  onChange={(e) =>
                    setEdgeDraft({ ...edgeDraft, label: e.target.value })
                  }
                />
              </label>
              <NetworkAttributes metadata={edgeDraft.gephi} title={t.attributes} onChange={gephi => setEdgeDraft({ ...edgeDraft, gephi })} />
              {edgeDraft.kind === 'parent' && (
                <label>
                  {t.pedigree}
                  <select
                    value={edgeDraft.pedigree}
                    onChange={(e) =>
                      setEdgeDraft({
                        ...edgeDraft,
                        pedigree: e.target.value as GraphEdge['pedigree'],
                      })
                    }
                  >
                    {PEDIGREES.map((kind) => (
                      <option key={kind} value={kind}>
                        {pedigreeLabels[kind]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                {t.certainty}
                <select
                  value={edgeDraft.certainty}
                  onChange={(e) =>
                    setEdgeDraft({
                      ...edgeDraft,
                      certainty: e.target.value as GraphEdge['certainty'],
                    })
                  }
                >
                  {CERTAINTIES.map((kind) => (
                    <option key={kind} value={kind}>
                      {certaintyLabels[kind]}
                    </option>
                  ))}
                </select>
              </label>
              {(['startDate', 'endDate', 'place', 'source'] as const).map(
                (key) => (
                  <label key={key}>
                    {key === 'startDate'
                      ? t.start
                      : key === 'endDate'
                        ? t.end
                        : key === 'place'
                          ? t.place
                          : t.source}
                    <input
                      value={edgeDraft[key]}
                      maxLength={key === 'source' ? 100000 : 1000}
                      onChange={(e) =>
                        setEdgeDraft({ ...edgeDraft, [key]: e.target.value })
                      }
                    />
                  </label>
                ),
              )}
              <label className="genealogy-full">
                {t.notes}
                <textarea
                  rows={2}
                  value={edgeDraft.notes}
                  maxLength={100000}
                  onChange={(e) =>
                    setEdgeDraft({ ...edgeDraft, notes: e.target.value })
                  }
                />
              </label>
              <label className="genealogy-checkbox">
                <input
                  type="checkbox"
                  checked={edgeDraft.directed}
                  disabled={edgeDraft.kind === 'parent'}
                  onChange={(e) =>
                    setEdgeDraft({ ...edgeDraft, directed: e.target.checked })
                  }
                />
                {t.directed}
              </label>
            </div>
            <div className="genealogy-toolbar">
              <button type="submit">{t.save}</button>
              <button type="button" onClick={() => setEdgeDraft(null)}>
                {t.cancel}
              </button>
              {workspace.edges.some((e) => e.id === edgeDraft.id) && (
                <button
                  type="button"
                  onClick={() => {
                    apply((current) => ({
                      ...current,
                      edges: current.edges.filter((e) => e.id !== edgeDraft.id),
                    }));
                    setEdgeDraft(null);
                  }}
                >
                  {t.remove}
                </button>
              )}
            </div>
          </form>
        )}
      </fieldset>
      {workspace.imports.some(source => source.dynamic) && <p>{t.temporal}</p>}
      {!!workspace.imports.length && (
        <details>
          <summary>{t.original}</summary>
          <ul>
            {workspace.imports.map((source) => (
              <li key={source.id}>
                <button
                  type="button"
                  onClick={() =>
                    downloadFile(
                      source.fileName,
                      source.originalBase64
                        ? Uint8Array.from(atob(source.originalBase64), (c) =>
                            c.charCodeAt(0),
                          )
                        : source.originalText,
                      'application/octet-stream',
                    )
                  }
                >
                  {source.fileName} · {source.format} {source.version} {source.importedAt}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
