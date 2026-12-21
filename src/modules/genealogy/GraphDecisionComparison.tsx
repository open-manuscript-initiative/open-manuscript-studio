import { useMemo, useState } from 'react';
import { checkpointLimits, compareDecisions, currentChoices, takeDecisions, type Comparison, type Decisions } from './graphMergeCheckpoint';
import { heading, display } from './graphMergeLabels';
import { reviewGraphMerge, type Side } from './mergeResearchGraph';
import type { GraphCopy } from './copy';

interface Props {
  decisions: Decisions;
  incoming: Decisions;
  context: Comparison;
  t: GraphCopy;
  onBack: () => void;
  onCancel: () => void;
  onTake: (next: Decisions) => void;
}

const perPage = 20;
export function GraphDecisionComparison({ decisions, incoming, context, t, onBack, onCancel, onTake }: Props) {
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(new Set<number>());
  const { available, disputed, agreed, retained, local, values } = useMemo(
    () => compareDecisions(decisions, incoming), [decisions, incoming]);
  const rows = [...disputed, ...available];
  const pages = Math.ceil(rows.length / perPage);
  const tooMany = selected.size > checkpointLimits.actions;
  const plan = useMemo(() => {
    if (!selected.size || tooMany) return;
    const state = takeDecisions(decisions, incoming, selected);
    const choices = currentChoices(state);
    const result = reviewGraphMerge(context.base, context.local, context.remote, choices, context.sourceLines);
    const pending = choices.filter(v => !v).length;
    return { state, pending, valid: !result.problem, blocked: result.problem === 'incompatible' || (!pending && !result.complete) };
  }, [selected, tooMany, decisions, incoming, context]);

  function toggle(index: number) {
    const next = new Set(selected);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    setSelected(next);
  }
  return <section className="graph-decision-comparison">
    <h4>{t.decisionCompare}</h4>
    <p>{t.decisionDisputed} · {disputed.length} · {t.decisionAvailable} · {available.length}</p>
    <p>{t.decisionAgreed} · {agreed} · {t.decisionRetained} · {retained}</p>
    {rows.length ? <>
      <div className="genealogy-toolbar">
        <button type="button" disabled={!available.length} onClick={() => setSelected(new Set(available))}>{t.decisionFill}</button>
        <button type="button" disabled={!selected.size} onClick={() => setSelected(new Set())}>{t.decisionUnpick}</button>
      </div>
      <div className="graph-decision-rows" key={page}>
        {rows.slice(page * perPage, (page + 1) * perPage).map(i => {
          const item = context.conflicts[i];
          const value = (side: Side | null) => side
            ? (side === 'local' ? t.mergeLocal : t.mergeRemote) + ' · ' + display(item[side], t)
            : t.decisionOpen;
          return <label key={i}>
            <input type="checkbox" checked={selected.has(i)} onChange={() => toggle(i)} />
            <strong>{i + 1}. {item.label} · {heading(item, t)}</strong>
            <span>{t.decisionCurrent} · {value(local[i])}</span>
            <span>{t.decisionFile} · {value(values[i])}</span>
          </label>;
        })}
      </div>
      {pages > 1 && <div className="genealogy-toolbar">
        <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>{t.decisionPrevious}</button>
        <span>{page + 1} / {pages}</span>
        <button type="button" disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>{t.decisionNext}</button>
      </div>}
      <p role="status">{t.decisionSelected} · {selected.size}
        {tooMany && ' · ' + t.decisionBatch}
        {plan && <> · {t.decisionOpen} · {plan.pending}
          {!plan.valid ? ' · ' + t.mergeInvalid : !plan.pending && ' · ' + t.decisionCompleteInfo}</>}
      </p>
      <small>{t.decisionBranch}</small>
    </> : <p>{t.decisionSame}</p>}
    <div className="genealogy-toolbar">
      <button type="button" onClick={onCancel}>{t.cancel}</button>
      <button type="button" onClick={onBack}>{t.decisionBack}</button>
      <button type="button" disabled={!plan || plan.blocked} onClick={() => plan && onTake(plan.state)}>{t.decisionTake}</button>
    </div>
  </section>;
}
