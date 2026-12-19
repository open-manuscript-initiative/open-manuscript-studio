import { useMemo, useState } from 'react';
import { fileIndex } from '../../../model/codeFiles';
import type { checkCopy } from '../../../i18n/codeChecks';
import { canRun } from '../runtime/protocol';
import type { DependencyStep } from './cyclePath';
import type { dependencyImpact } from './dependencyImpact';
import type { LinkRange, ProjectFile } from './project';
import type { Review } from './projectReview';

type Navigation = {
  files: (ProjectFile & { id: string })[];
  go: (file: number, pos: LinkRange) => void;
};

export function ReferencePath({ label, steps, files, go, locked }: Navigation & {
  label: string; steps: DependencyStep[]; locked: boolean;
}) {
  const path = useMemo(() => steps.map(step => {
    const prefix = files[step.source]!.source.slice(0, step.from);
    const line = 1 + (prefix.match(/\n/g)?.length ?? 0);
    const column = step.from - prefix.lastIndexOf('\n');
    return { ...step, line, column };
  }), [files, steps]);
  return <ol className="code-reference-path" aria-label={label}>
    {path.map(step => <li key={step.source}>
      <button type="button" disabled={step.source !== 0 && locked} onClick={() => go(step.source, step)}>
        <code>{files[step.source]!.name}:{step.line}:{step.column}</code>
        <span>→ {files[step.target]!.name}</span>
      </button>
    </li>)}
  </ol>;
}

export function ImpactPanel({ impact, files, copy, go, review }: Navigation & {
  impact: ReturnType<typeof dependencyImpact>; copy: ReturnType<typeof checkCopy>; review: Review;
}) {
  const [selected, select] = useState('');
  const names = useMemo(() => fileIndex(files), [files]);
  const index = selected ? files.findIndex(file => file.id === selected) : -1;
  const steps = useMemo(() => impact.path(index), [impact, index]);
  const source = steps.length ? files[index] : undefined;
  const entry = source?.id === review.entryId;
  const duplicate = source && names.lookup(source.name).length > 1;
  const { direct, indirect } = impact;
  const total = direct.length + indirect.length;
  const group = (label: string, indexes: number[]) => !!indexes.length &&
    <optgroup label={label}>{indexes.map(i => {
      const file = files[i]!;
      return <option key={file.id} value={file.id}>{file.name}{names.lookup(file.name).length > 1 && ' (#' + (i + 1) + ')'}</option>;
    })}</optgroup>;
  const linked = source && review.targets?.filter(target => target.data.sourceCodeBlockId === source.id);
  return <details className="code-impact">
    <summary>{copy.impact} ({total}) · {files[0]!.name}</summary>
    <p>{copy.impactHint}</p>
    {impact.incomplete && <strong className="code-check-warning">{copy.impactPartial}</strong>}
    {total > 0 && <>
      <label>{copy.direct} ({direct.length}) · {copy.indirect} ({indirect.length})
        <select aria-label={copy.impact} value={source?.id ?? ''} onChange={event => select(event.target.value)}>
          <option value="">{copy.chooseAffected}</option>
          {group(copy.direct, direct)}
          {group(copy.indirect, indirect)}
        </select>
      </label>
      {source && <>
        <ReferencePath label={copy.path} steps={steps} files={files} go={go} locked={review.draft || review.busy} />
        {linked && <p>{copy.linkedTables} ({linked.filter(t => t.data.kind === 'table').length}) · {copy.linkedCharts} ({linked.filter(t => t.data.kind === 'chart').length})</p>}
        {duplicate && <p>{copy.rules.duplicateFile}</p>}
        {!duplicate && canRun(source.language) && <button type="button" className="code-impact-entry"
          disabled={entry || review.busy || !review.selectEntry || !source.source.length}
          onClick={() => review.selectEntry?.(source.id)}>{entry ? copy.entryChosen : copy.chooseEntry} · {source.name}</button>}
      </>}
    </>}
  </details>;
}
