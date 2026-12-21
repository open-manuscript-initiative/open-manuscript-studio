import { useEffect, useRef, useState } from 'react';
import { saveExportBlob } from '../../services/exportFileDelivery';
import type { GraphCopy } from './copy';
import {
  autosaveTarget, checkpointLimits, currentChoices, emptyDecisions, loadDecisions, loadDecisionGroup, saveDecisions, type Choice, type Comparison, type Decisions,
} from './graphMergeCheckpoint';
import { watchDecisions, type AutosaveStatus } from './decisionAutosave';
import { comparisonCopy, recoverDecisions } from './refreshGraphReview';
import { GraphDecisionComparison } from './GraphDecisionComparison';
import { reviewGraphMerge } from './mergeResearchGraph';
import { checkDecisionTarget, guardDecisionExport, type ProjectCloudSyncSnapshot } from './projectCloudSync';

type Candidate = (
  { previous: Decisions } | { state: Decisions; count: number; status: string } | { vectors: Choice[][]; names: string[] }
) & { automatic?: boolean; recovered?: { eligible: number; excluded: number } };

interface Props {
  mode: 'tree' | 'network';
  storageKey: string;
  snapshot: ProjectCloudSyncSnapshot;
  context: Comparison;
  decisions: Decisions;
  previous?: Decisions;
  onRestore: (state: Decisions) => void;
  onBusy: (busy: boolean) => void;
  t: GraphCopy;
}

export function GraphMergeCheckpointControls({
  mode, storageKey, snapshot, context, decisions, previous, onRestore, onBusy, t,
}: Props) {
  // The parent keys these controls by review and source mode. Choice edits
  // rebuild the preview, but do not change the identity of the comparison.
  const [initial] = useState(context);
  const local = useRef<ReturnType<typeof watchDecisions<Decisions>> | null>(null);
  const [saveStatus, setSaveStatus] = useState<AutosaveStatus<Decisions>>({ kind: 'checking' });
  useEffect(() => {
    if (initial.conflicts.length > checkpointLimits.slots) return;
    let active = true;
    local.current = watchDecisions(autosaveTarget(initial, storageKey, mode), status => {
      if (active) setSaveStatus(status);
    });
    return () => { active = false; };
  }, [initial, storageKey, mode]);
  useEffect(() => {
    if (decisions.actions.length || decisions.initial.length) local.current?.save(decisions);
  }, [decisions]);
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [candidate, setCandidate] = useState<Candidate>();
  const [recovering, setRecovering] = useState(false);
  const oldCopy = useRef<HTMLInputElement>(null);
  const oldFiles = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [comparing, setComparing] = useState(false);
  const [restored, setRestored] = useState<{ state: Decisions; message: string }>();
  useEffect(() => {
    if (candidate || recovering) dialog.current?.showModal();
    else dialog.current?.close();
  }, [candidate, recovering]);

  if (context.conflicts.length > checkpointLimits.slots) return <small>{t.decisionLimit}</small>;

  async function run(task: () => Promise<void>, fallback: string) {
    onBusy(true);
    setError('');
    setRestored(undefined);
    try {
      await task();
    } catch (e) {
      setCandidate(undefined);
      setRecovering(false);
      const messages = new Map([
        ['copyLimit', t.recoverySize], ['mode', t.decisionMode], ['mismatch', t.decisionMismatch], ['damaged', t.decisionDamaged],
        ['files', t.decisionFiles], ['limit', t.decisionLimit], ['project', t.decisionProject], ['stale', t.mergeStale],
      ]);
      setError((e instanceof Error && messages.get(e.message)) || fallback);
    } finally {
      onBusy(false);
    }
  }

  async function save() {
    const data = await saveDecisions(context, decisions);
    await saveExportBlob(new Blob([data], { type: 'application/json' }), 'OMI-dontesek.json',
      destination => guardDecisionExport(storageKey, snapshot, destination));
  }

  async function saveCopy() {
    const data = comparisonCopy(context.remote);
    await saveExportBlob(new Blob([data], { type: 'application/json' }), 'OMI-remote.json',
      destination => guardDecisionExport(storageKey, snapshot, destination));
  }

  async function recover(copy: File, files: File[]) {
    const { vectors, eligible, excluded } = await recoverDecisions(context, copy, files);
    if (!dialog.current?.open) return;
    await checkDecisionTarget(storageKey, snapshot);
    if (!dialog.current?.open) return;
    const recovered = { eligible, excluded };
    setRecovering(false);
    setCandidate(files.length === 1
      ? { recovered, previous: { ...emptyDecisions(), initial: vectors[0] } }
      : { recovered, vectors, names: files.map(f => f.name) });
  }

  async function inspect(files: File[]) {
    if (files.length > 1) {
      const vectors = await loadDecisionGroup(context, files);
      await checkDecisionTarget(storageKey, snapshot);
      setCandidate({ vectors, names: files.map(f => f.name) });
      return;
    }
    const [file] = files;
    if (file.size > checkpointLimits.bytes) throw new Error('limit');
    const state = await loadDecisions(context, new Uint8Array(await file.arrayBuffer()));
    await previewState(state, false);
  }

  async function previewState(state: Decisions, automatic: boolean) {
    const choices = currentChoices(state);
    const preview = reviewGraphMerge(context.base, context.local, context.remote, choices, context.sourceLines);
    if (preview.problem === 'incompatible') throw new Error('mismatch');
    await checkDecisionTarget(storageKey, snapshot);
    setComparing(false);
    setCandidate({ state, automatic, count: choices.filter(Boolean).length,
      status: preview.problem ? t.mergeInvalid : preview.complete ? t.decisionComplete : t.mergePending });
  }

  async function accept(state: Decisions, message: string) {
    if (!candidate) return;
    if (candidate.automatic) await local.current!.inspect();
    await checkDecisionTarget(storageKey, snapshot);
    if (!dialog.current?.open) return;
    if (candidate.automatic) local.current!.resume();
    onRestore(state);
    setRestored({ state, message });
    setCandidate(undefined);
  }

  const { time, otherMode } = saveStatus;
  // A new decision renders before its save effect runs. The previous
  // transaction cannot acknowledge this edit, even for one frame.
  const kind = saveStatus.kind === 'saved' && saveStatus.committed !== decisions ? 'saving' : saveStatus.kind;
  const labels = {
    checking: t.autosaveChecking, ready: t.autosaveReady, pending: t.autosavePending,
    saving: t.autosaveSaving, saved: t.autosaveSaved, failed: t.autosaveFailed, changed: t.autosaveChanged,
  };
  return <div className="graph-checkpoint">
    <div className="genealogy-toolbar graph-autosave">
      <small role="status">{labels[kind]} {time && (kind === 'pending' || kind === 'saved')
        ? new Date(time).toLocaleString() : ''} {otherMode && t.autosaveOther}</small>
      {kind === 'pending' && <button type="button" onClick={() => void run(async () => {
        const bytes = await local.current!.inspect();
        await previewState(await loadDecisions(context, bytes), true);
      }, t.decisionInvalid)}>{t.autosaveReview}</button>}
      {(kind === 'pending' || kind === 'saved') && <button type="button" onClick={() => {
        if (window.confirm(t.autosaveConfirm)) void local.current?.discard();
      }}>{t.autosaveRemove}</button>}
    </div>
    <div className="genealogy-toolbar">
      <button type="button" onClick={() => void run(save, t.exportError)}>{t.decisionSave}</button>
      <button type="button" onClick={() => input.current?.click()}>{t.decisionLoad}</button>
      <button type="button" onClick={() => {
        if (window.confirm(t.recoveryPrivate)) void run(saveCopy, t.exportError);
      }}>{t.recoverySave}</button>
      <button type="button" onClick={() => {
        setError('');
        setRecovering(true);
      }}>{t.recoveryOpen}</button>
      {previous && <button type="button" onClick={() => {
        setError('');
        setCandidate({ previous });
      }}>{t.refreshCompare}</button>}
      <input ref={input} hidden multiple type="file" accept=".json,application/json" aria-label={t.decisionLoad}
        onChange={event => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (files.length) void run(() => inspect(files), t.decisionInvalid);
        }} />
    </div>
    <small>{t.decisionFiles} {t.decisionHint}</small>
    {error && <p role="alert">{error}</p>}
    {restored?.state === decisions && <p role="status">{restored.message}</p>}
    <dialog ref={dialog} aria-label={recovering || candidate?.recovered ? t.recoveryOpen : candidate?.automatic ? t.autosaveReview : t.decisionLoad}
      onCancel={() => { setCandidate(undefined); setRecovering(false); }}>
      {recovering && <div className="graph-recovery-files">
        <h4>{t.recoveryOpen}</h4>
        <p>{t.recoveryHint}</p>
        <label>{t.recoveryCopy}<input type="file" ref={oldCopy} accept=".json,application/json" /></label>
        <label>{t.recoveryFiles}<input type="file" ref={oldFiles} multiple accept=".json,application/json" /></label>
        <div className="genealogy-toolbar">
          <button type="button" onClick={() => setRecovering(false)}>{t.cancel}</button>
          <button type="button" onClick={() => {
            const copy = oldCopy.current?.files?.[0];
            const files = Array.from(oldFiles.current?.files ?? []);
            if (copy && files.length) void run(() => recover(copy, files), t.recoveryError);
            else (copy ? oldFiles : oldCopy).current?.click();
          }}>{t.recoveryCheck}</button>
        </div>
      </div>}
      {candidate?.recovered && <p role="status">{t.refreshAvailable} · {candidate.recovered.eligible}
        {' · '}{t.refreshExcluded} · {candidate.recovered.excluded}</p>}
      {candidate && (!('state' in candidate) || comparing) && <GraphDecisionComparison t={t} context={context}
        decisions={decisions} incoming={'vectors' in candidate ? candidate : 'previous' in candidate ? candidate.previous : candidate.state}
        previous={'previous' in candidate} onBack={() => setComparing(false)}
        onCancel={() => setCandidate(undefined)}
        onTake={state => void run(() => accept(state, t.decisionTaken), t.decisionInvalid)} />}
      {candidate && 'state' in candidate && !comparing && <>
        <h4>{candidate.automatic ? t.autosaveReview : t.decisionLoad}</h4>
        <p>{t.mergeResolved} · {candidate.count} / {context.conflicts.length}</p>
        <p>{t.mergeUndo} · {candidate.state.position} · {t.mergeRedo} · {candidate.state.actions.length - candidate.state.position}</p>
        <p>{candidate.status}</p>
        <button type="button" onClick={() => setComparing(true)}>{t.decisionCompare}</button>
        <p>{t.decisionConfirm}</p>
        <div className="genealogy-toolbar">
          <button type="button" onClick={() => setCandidate(undefined)}>{t.cancel}</button>
          <button type="button" onClick={() => void run(() => accept(candidate.state, t.decisionRestored), t.decisionInvalid)}>{t.decisionResume}</button>
        </div>
      </>}
    </dialog>
  </div>;
}
