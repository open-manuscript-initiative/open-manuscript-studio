import { memo, useMemo, useRef, useState } from 'react';
import { syncCopy } from '../../i18n/terminalSync';
import type { Diverged, Incoming, Outgoing } from './runtime/terminalChanges';
import { terminalDiff, type DiffPart } from './terminalLineDiff';

type Copy = ReturnType<typeof syncCopy>;
type Diff = NonNullable<ReturnType<typeof terminalDiff>>;

function Line({ line, number, mark, t }: { line: string; number: number; mark: string; t: Copy }) {
  const lf = line.endsWith('\n');
  return <div className="terminal-diff-line" data-mark={mark}>
    <span>{number} {mark || ' '}</span>
    <code>{lf ? line.slice(0, -1) : line}{!lf && <small> ⏎ {t.noNewline}</small>}</code>
  </div>;
}

const pageSize = 100;

function DiffSection({ part, diff, t, current }: { part: DiffPart; diff: Diff; t: Copy; current: boolean }) {
  const [shown, show] = useState(0);
  const fold = part.kind === 'fold', changed = part.kind === 'change';
  const size = Math.max(part.leftCount, part.rightCount);
  const count = fold ? Math.min(shown, size) : size;
  return <div className="terminal-diff-section" aria-current={current || undefined} data-change={part.index}>
    {fold && <button type="button" className="terminal-diff-fold" aria-expanded={shown > 0}
      onClick={() => show(shown ? 0 : pageSize)}>
      {shown ? '▾ ' + t.collapse : '▸ ' + t.expand} · {t.unchangedLines} · {size}
    </button>}
    {Array.from({ length: count }, (_, i) => <div key={i} className="terminal-diff-row" dir="ltr">
      {i < part.leftCount ? <Line line={diff.left[part.left + i]} number={part.left + i + 1}
        mark={changed ? '−' : ''} t={t} /> : <div />}
      {i < part.rightCount ? <Line line={diff.right[part.right + i]} number={part.right + i + 1}
        mark={changed ? '+' : ''} t={t} /> : <div />}
    </div>)}
    {shown > 0 && count < size && <button type="button" className="terminal-diff-fold"
      onClick={() => show(shown + pageSize)}>{t.moreLines} · {size - count}</button>}
  </div>;
}

export const TerminalDiff = memo(function TerminalDiff({ row, lang, merged }: {
  row: Incoming | Outgoing | Diverged; lang: string; merged?: string;
}) {
  const t = syncCopy(lang);
  const outgoing = row.kind === 'outgoing';
  const [before, after] = outgoing ? [row.text, row.draft.source] : [row.draft.source, merged ?? row.text];
  const [left, right] = outgoing ? [t.terminal, t.project] : [t.project, merged === undefined ? t.terminal : t.preview];
  const diff = useMemo(() => terminalDiff(before, after), [before, after]);
  const [position, select] = useState(0);
  // A typed resolution can reduce the number of changes.
  const current = diff && position < diff.changes ? position : 0;
  const view = useRef<HTMLDivElement>(null);
  if (diff?.changes === 0) return <p>{merged === undefined ? t.same : t.keepDraft}</p>;
  if (!diff) return <>
    <p>{t.fullDiff}</p>
    <div className="terminal-versions" dir="ltr">
      <div>{left}<pre>{before || <em>{t.empty}</em>}</pre></div>
      <div>{right}<pre>{after || <em>{t.empty}</em>}</pre></div>
    </div>
  </>;

  function jump(step: number) {
    if (!diff?.changes) return;
    const index = (current + step + diff.changes) % diff.changes;
    select(index);
    view.current?.querySelector(`[data-change="${index}"]`)?.scrollIntoView({ block: 'start', inline: 'nearest' });
  }
  return <div ref={view} className="terminal-diff" role="group" aria-label={row.name} dir="ltr" tabIndex={0}
    onKeyDown={event => {
      if (event.key !== 'F7' || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      jump(event.shiftKey ? -1 : 1);
    }}>
    <div className="terminal-diff-bar code-tools">
      <strong title={row.name}>{row.name}</strong>
      <button type="button" aria-label={t.previousChange} aria-keyshortcuts="Shift+F7"
        title={t.previousChange + ' (Shift+F7)'} onClick={() => jump(-1)}>↑</button>
      <span role="status">{current + 1} / {diff.changes}</span>
      <button type="button" aria-label={t.nextChange} aria-keyshortcuts="F7"
        title={t.nextChange + ' (F7)'} onClick={() => jump(1)}>↓</button>
      <div className="terminal-diff-row">
        <b>{left} −{diff.removed}{!before && ' · ' + t.empty}</b>
        <b>{right} +{diff.added}{!after && ' · ' + t.empty}</b>
      </div>
    </div>
    {diff.parts.map(part => <DiffSection key={part.left + ':' + part.right}
      part={part} diff={diff} t={t} current={part.index === current} />)}
  </div>;
});
