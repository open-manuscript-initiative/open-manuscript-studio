import { useMemo, useState } from 'react';
import { currentChoices, decide, emptyDecisions, travel } from './graphMergeCheckpoint';
import { GraphMergeCheckpointControls } from './GraphMergeCheckpointControls';
import type { GraphCopy } from './copy';
import { heading, display } from './graphMergeLabels';
import { reviewGraphMerge, type Side } from './mergeResearchGraph';
import { previousAnswers, type PreviousAnswers } from './refreshGraphReview';
import { refreshDecisionTarget, type MergeDecision, type ProjectCloudSyncSnapshot } from './projectCloudSync';

interface Props {
  mode: 'tree' | 'network';
  storageKey: string;
  snapshot: ProjectCloudSyncSnapshot;
  t: GraphCopy;
  busy: boolean;
  onApply: (decision: MergeDecision) => void;
}

function Difference({ before, after }: { before: string; after: string }) {
  if (before === after) return <>{after}</>;
  if (before.length + after.length > 50000) return <mark>{after}</mark>;
  const a = Array.from(before), b = Array.from(after);
  let start = 0, end = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const changed = b.slice(start, b.length - end).join('');
  return <>{b.slice(0, start).join('')}{changed ? <mark>{changed}</mark> :
    <del>{a.slice(start, a.length - end).join('')}</del>}{b.slice(b.length - end).join('')}</>;
}

interface Session {
  snapshot: ProjectCloudSyncSnapshot;
  lines: boolean;
  decisions: ReturnType<typeof emptyDecisions>;
  previous?: PreviousAnswers;
}

// Each view owns its decisions. Only an update to the remote copy may
// propose answers, and even then the new review starts with no choices.
function nextSession(old: Session, snapshot: ProjectCloudSyncSnapshot): Session {
  const { review, remote } = snapshot;
  const before = old.snapshot;
  if (!review?.base || !remote || !before.remote || review.base !== before.review?.base ||
      review.local !== before.review.local) return { snapshot, lines: false, decisions: emptyDecisions() };
  if (remote === before.remote) return { ...old, snapshot };
  const choices = currentChoices(old.decisions);
  const previous = choices.some(Boolean)
    ? previousAnswers(review.base, review.local, before.remote, remote, choices, old.lines) : undefined;
  return { snapshot, lines: old.lines, decisions: emptyDecisions(), previous };
}

export function GraphMergePanel(props: Props) {
  const [session, setSession] = useState<Session>(() => ({
    snapshot: props.snapshot, lines: false, decisions: emptyDecisions(),
  }));
  if (session.snapshot.review !== props.snapshot.review) {
    setSession(nextSession(session, props.snapshot));
    return null;
  }
  return <Review key={props.snapshot.review?.id} {...props} session={session} update={setSession} />;
}

function Review({ mode, storageKey, snapshot, t, busy, onApply, session, update }: Props & {
  session: Session; update: (next: Session) => void;
}) {
  const { lines, decisions, previous } = session;
  const setDecisions = (next: Session['decisions']) => update({ ...session, decisions: next });
  const [pendingFile, setPendingFile] = useState(false);
  const [notice, setNotice] = useState('');
  async function refresh() {
    if (!window.confirm(t.refreshConfirm)) return;
    setPendingFile(true);
    setNotice('');
    try {
      if (!await refreshDecisionTarget(storageKey, snapshot, lines)) setNotice(t.refreshSame);
    } catch (error) {
      setNotice(error instanceof Error && error.message === 'incompatible' ? t.mergeUnsupported : t.refreshError);
    } finally { setPendingFile(false); }
  }
  const { cursor: index, position, actions } = decisions;
  const choices = useMemo(() => currentChoices(decisions), [decisions]);
  const [limit, setLimit] = useState(30);
  const { review, remote } = snapshot;
  const result = useMemo(() => review?.base && remote
    ? reviewGraphMerge(review.base, review.local, remote, choices, lines)
    : undefined, [review, remote, choices, lines]);
  if (!result) return <p>{t.mergeMissing}</p>;
  if (result.problem === 'incompatible') return <p>{t.mergeUnsupported}</p>;
  const { conflicts, changes, complete } = result;
  const current = conflicts[index];
  const count = choices.filter(Boolean).length;
  const next = conflicts.findIndex((_, i) => i > index && !choices[i]);
  const pending = next < 0 ? conflicts.findIndex((_, i) => !choices[i]) : next;
  function edit(choice: Side | null, reset = false) {
    if (reset ? !count : (choices[index] ?? null) === choice) return;
    setDecisions(decide(decisions, conflicts.length, reset ? 'reset' : choice));
  }
  function move(undo: boolean) {
    setDecisions(travel(decisions, undo));
  }
  return <fieldset className="graph-review" disabled={busy || pendingFile} onKeyDown={event => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || busy || pendingFile ||
        event.currentTarget.querySelector('dialog[open]')) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    event.stopPropagation();
    move(key === 'z' && !event.shiftKey);
  }}>
    <legend>{t.mergeTitle}</legend>
    <label className="genealogy-checkbox"><input type="checkbox" checked={lines} onChange={event => {
      if ((actions.length || count) && !window.confirm(t.mergeMode)) return;
      update({ snapshot, lines: event.target.checked, decisions: emptyDecisions() });
    }} />{t.mergeLines}</label>
    <div className="genealogy-toolbar">
      <button type="button" onClick={() => void refresh()}>{t.refreshReview}</button>
      {notice && <small role="status">{notice}</small>}
    </div>
    {previous && <p role="status">{t.refreshAvailable} · {previous.eligible} · {t.refreshExcluded} · {previous.excluded}</p>}
    {current && <>
      <div className="genealogy-toolbar">
        <label>{t.mergeConflict} · {count} / {conflicts.length}
          <select value={index} onChange={event => setDecisions({ ...decisions, cursor: Number(event.target.value) })}>
            {conflicts.map((item, i) => <option key={i} value={i}>
              {choices[i] ? '✓ ' : ''}{i + 1}. {item.label} · {heading(item, t)}
            </option>)}
          </select>
        </label>
        <button type="button" disabled={pending < 0 || pending === index} onClick={() => setDecisions({ ...decisions, cursor: pending })}>{t.mergeNext}</button>
      </div>
      <p><strong>{heading(current, t)}</strong> · {current.label} ({current.id})</p>
      <div className="graph-review-values">
        {(['base', 'local', 'remote'] as const).map(side => {
          const caption = side === 'base' ? t.mergeBase : side === 'local' ? t.mergeLocal : t.mergeRemote;
          const selected = choices[index] === side;
          return <div key={side} data-selected={selected}>
            <strong>{caption}</strong>
            <pre><Difference before={display(current.base, t)} after={display(current[side], t)} /></pre>
            {side !== 'base' && <button type="button" aria-pressed={selected} onClick={() => edit(side)}>
              {selected ? '✓ ' : ''}{current[side] === undefined ? t.remove + ' · ' : ''}{caption}
            </button>}
          </div>;
        })}
      </div>
      <div className="genealogy-toolbar">
        <button type="button" disabled={!position} onClick={() => move(true)}>{t.mergeUndo}</button>
        <button type="button" disabled={position === actions.length} onClick={() => move(false)}>{t.mergeRedo}</button>
        <button type="button" disabled={!choices[index]} onClick={() => edit(null)}>{t.mergeClear}</button>
        <button type="button" disabled={!count} onClick={() => edit(null, true)}>{t.mergeReset}</button>
      </div>
      {review?.base && remote && <GraphMergeCheckpointControls key={String(lines)} mode={mode}
        storageKey={storageKey} snapshot={snapshot} t={t} decisions={decisions}
        context={{ base: review.base, local: review.local, remote, conflicts, sourceLines: lines }}
        previous={previous?.eligible ? previous.state : undefined} onRestore={setDecisions} onBusy={setPendingFile} />}
    </>}
    <h4>{t.mergePreview} · {changes.length}</h4>
    <p role={result.problem ? 'alert' : 'status'}>{result.problem ? t.mergeInvalid : complete ? t.mergeReady : t.mergePending}</p>
    {result.preview && <>
      <div className="graph-review-changes">
        {changes.slice(0, limit).map((change, i) => {
          const pendingChoice = change.affected?.some(slot => !choices[slot]);
          return <div key={i}>
            <div><strong>{change.label}</strong> · {heading(change, t)}
              <small>{!change.affected ? t.mergeAutomatic : pendingChoice ? t.mergeProvisional : t.mergeResolved}</small>
            </div>
            <div><small>{t.mergeBase}</small><pre>{display(change.base, t)}</pre></div>
            <div><small>{t.mergePreview}</small><pre>{display(change.result, t)}</pre></div>
          </div>;
        })}
        {changes.length > limit && <button type="button" onClick={() => setLimit(limit + 30)}>{t.mergeMore}</button>}
      </div>
    </>}
    <button className="graph-review-apply" type="button" disabled={!complete}
      onClick={() => onApply({ snapshot, choices, sourceLines: lines })}>{t.mergeApply}</button>
  </fieldset>;
}
