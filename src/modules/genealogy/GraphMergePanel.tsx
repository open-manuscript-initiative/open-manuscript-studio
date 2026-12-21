import { useMemo, useState } from 'react';
import type { GraphCopy } from './copy';
import { reviewGraphMerge, type GraphChange, type Side } from './mergeResearchGraph';
import type { MergeDecision, ProjectCloudSyncSnapshot } from './projectCloudSync';

interface Props {
  snapshot: ProjectCloudSyncSnapshot;
  t: GraphCopy;
  busy: boolean;
  onApply: (decision: MergeDecision) => void;
}

function heading(change: GraphChange, t: GraphCopy) {
  const [field, ...path] = change.path;
  const labels = new Map(Object.entries({
    label: change.group === 'edges' ? t.relationLabel : t.name, givenName: t.given, familyName: t.family,
    birthDate: t.birth, birthPlace: t.birthPlace, deathDate: t.death, deathPlace: t.deathPlace,
    alternateNames: t.alternateNames, notes: t.notes, source: t.source, certainty: t.certainty,
    sex: t.sex, kind: t.relation, from: t.from, to: t.to, startDate: t.start, endDate: t.end,
    pedigree: t.pedigree, directed: t.directed, gephi: 'Gephi',
  }));
  if (!field) return t.mergeRecord;
  if (field === 'from' && path.length) return t.relationships;
  const parts = field === 'source' || field === 'alternateNames' ? path.map(k => Number(k) + 1) : path;
  return [labels.get(field) ?? field, ...parts].join(' · ');
}

function display(value: unknown, t: GraphCopy) {
  if (value === undefined) return '∅ ' + t.mergeAbsent;
  if (value === '') return '“” ' + t.mergeEmpty;
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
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

type Action = { index: number; before: (Side | null)[]; after: (Side | null)[] };
export function GraphMergePanel({ snapshot, t, busy, onApply }: Props) {
  const [lines, setLines] = useState(false);
  const [index, setIndex] = useState(0);
  const [choices, setChoices] = useState<(Side | null)[]>([]);
  const [past, setPast] = useState<Action[]>([]);
  const [future, setFuture] = useState<Action[]>([]);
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
    if (!reset && (choices[index] ?? null) === choice) return;
    const after = reset ? [] : conflicts.map((_, i) => i === index ? choice : choices[i] ?? null);
    setPast([...past.slice(-99), { index, before: choices, after }]);
    setChoices(after);
    setFuture([]);
  }
  function travel(undo: boolean) {
    const action = (undo ? past : future).at(-1);
    if (!action) return;
    setPast(undo ? past.slice(0, -1) : [...past, action]);
    setFuture(undo ? [...future, action] : future.slice(0, -1));
    setChoices(undo ? action.before : action.after);
    setIndex(action.index);
  }
  return <fieldset className="graph-review" disabled={busy} onKeyDown={event => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || busy) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    event.stopPropagation();
    travel(key === 'z' && !event.shiftKey);
  }}>
    <legend>{t.mergeTitle}</legend>
    <label className="genealogy-checkbox"><input type="checkbox" checked={lines} onChange={event => {
      if ((past.length || future.length) && !window.confirm(t.mergeMode)) return;
      setLines(event.target.checked);
      setChoices([]); setPast([]); setFuture([]); setIndex(0);
    }} />{t.mergeLines}</label>
    {current && <>
      <div className="genealogy-toolbar">
        <label>{t.mergeConflict} · {count} / {conflicts.length}
          <select value={index} onChange={event => setIndex(Number(event.target.value))}>
            {conflicts.map((item, i) => <option key={i} value={i}>
              {choices[i] ? '✓ ' : ''}{i + 1}. {item.label} · {heading(item, t)}
            </option>)}
          </select>
        </label>
        <button type="button" disabled={pending < 0 || pending === index} onClick={() => setIndex(pending)}>{t.mergeNext}</button>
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
        <button type="button" disabled={!past.length} onClick={() => travel(true)}>{t.mergeUndo}</button>
        <button type="button" disabled={!future.length} onClick={() => travel(false)}>{t.mergeRedo}</button>
        <button type="button" disabled={!choices[index]} onClick={() => edit(null)}>{t.mergeClear}</button>
        <button type="button" disabled={!count} onClick={() => edit(null, true)}>{t.mergeReset}</button>
      </div>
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
