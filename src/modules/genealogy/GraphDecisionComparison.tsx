import { useMemo, useState } from 'react';
import { checkpointLimits, compareDecisions, currentChoices, groupDecisions, takeDecisions, takeGroup, type Choice, type Comparison, type Decisions } from './graphMergeCheckpoint';
import { heading, display } from './graphMergeLabels';
import { reviewGraphMerge, type Side } from './mergeResearchGraph';
import type { GraphCopy } from './copy';

interface Props {
  decisions: Decisions;
  previous: boolean;
  incoming: Decisions | { vectors: Choice[][]; names: string[] };
  context: Comparison;
  t: GraphCopy;
  onBack: () => void;
  onCancel: () => void;
  onTake: (next: Decisions) => void;
}

const perPage = 20;
export function GraphDecisionComparison({ decisions, incoming, previous, context, t, onBack, onCancel, onTake }: Props) {
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(new Map<number, Side>());
  const group = 'vectors' in incoming ? incoming : undefined;
  const diff = useMemo(() => {
    if ('vectors' in incoming) return { ...groupDecisions(decisions, incoming.vectors), single: undefined };
    const single = compareDecisions(decisions, incoming);
    return { single, local: single.local, manual: single.disputed,
      unanimous: new Map(single.available.map(i => [i, single.values[i]!])) };
  }, [decisions, incoming]);
  const { local, manual, unanimous } = diff;
  const rows = [...manual, ...unanimous.keys()];
  const pages = Math.ceil(rows.length / perPage);
  const tooMany = selected.size > checkpointLimits.actions;
  const plan = useMemo(() => {
    if (!selected.size || tooMany) return;
    const state = 'vectors' in incoming ? takeGroup(decisions, incoming.vectors, selected)
      : takeDecisions(decisions, incoming, new Set(selected.keys()));
    const choices = currentChoices(state);
    const result = reviewGraphMerge(context.base, context.local, context.remote, choices, context.sourceLines);
    const pending = choices.filter(v => !v).length;
    return { state, pending, valid: !result.problem, blocked: result.problem === 'incompatible' || (!pending && !result.complete) };
  }, [selected, tooMany, decisions, incoming, context]);

  function toggle(index: number, side: Side) {
    const next = new Map(selected);
    if (next.get(index) === side) next.delete(index);
    else next.set(index, side);
    setSelected(next);
  }
  return <section className="graph-decision-comparison">
    <h4>{previous ? t.refreshCompare : t.decisionCompare}</h4>
    {diff.single ? <>
      <p>{t.decisionDisputed} · {manual.length} · {t.decisionAvailable} · {unanimous.size}</p>
      <p>{t.decisionAgreed} · {diff.single.agreed} · {t.decisionRetained} · {diff.single.retained}</p>
    </> : <>
      <p>{t.decisionManual} · {manual.length} · {t.decisionUnanimous} · {unanimous.size}</p>
      <small>{t.decisionGroupHint}</small>
      <ol className="graph-file-names">{group?.names.map((name, i) => <li key={i}><bdi>{name}</bdi></li>)}</ol>
    </>}
    {rows.length ? <>
      <div className="genealogy-toolbar">
        <button type="button" disabled={!unanimous.size} onClick={() => setSelected(new Map(unanimous))}>
          {group ? t.decisionConsensus : t.decisionFill}</button>
        <button type="button" disabled={!selected.size} onClick={() => setSelected(new Map())}>{t.decisionUnpick}</button>
      </div>
      <div className="graph-decision-rows" key={page}>
        {rows.slice(page * perPage, (page + 1) * perPage).map(i => {
          const item = context.conflicts[i];
          const value = (side: Side | null) => side
            ? (side === 'local' ? t.mergeLocal : t.mergeRemote) + ' · ' + display(item[side], t)
            : t.decisionOpen;
          const title = <strong>{i + 1}. {item.label} · {heading(item, t)}</strong>;
          const single = diff.single;
          if (single) return <label key={i}>
            <input type="checkbox" checked={selected.has(i)} onChange={() => toggle(i, single.values[i]!)} />
            {title}
            <span>{t.decisionCurrent} · {value(local[i])}</span>
            <span>{previous ? t.refreshPrior : t.decisionFile} · {value(single.values[i])}</span>
          </label>;
          return <fieldset key={i} className="graph-file-options">
            <legend>{title}</legend>
            <p>{t.decisionCurrent} · {value(local[i])}</p>
            {(['local', 'remote', null] as const).map(side => {
              const ids = group?.vectors.flatMap((v, n) => v[i] === side ? [n + 1] : []);
              if (!ids?.length) return null;
              const answer = <>{t.decisionFile} {ids.join(', ')} · {value(side)}</>;
              return side && side !== local[i]
                ? <button type="button" key={side} aria-pressed={selected.get(i) === side}
                  onClick={() => toggle(i, side)}>{selected.get(i) === side && '✓ '}{answer}</button>
                : <small key={side ?? 'open'}>{answer}</small>;
            })}
          </fieldset>;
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
    </> : <p>{group || previous ? t.decisionNoChanges : t.decisionSame}</p>}
    <div className="genealogy-toolbar">
      <button type="button" onClick={onCancel}>{t.cancel}</button>
      {!group && !previous && <button type="button" onClick={onBack}>{t.decisionBack}</button>}
      <button type="button" disabled={!plan || plan.blocked} onClick={() => plan && onTake(plan.state)}>{t.decisionTake}</button>
    </div>
  </section>;
}
