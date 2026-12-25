import { literalRepair } from './literalRepair';
import { useMemo, useState } from 'react';
import { repairOptions, type Repair } from './referenceEdit';
import { dependencyImpact } from './dependencyImpact';
import { ImpactPanel, ReferencePath } from './ImpactPanel';
import { cyclePath } from './cyclePath';
import { Text } from '@codemirror/state';
import { projectFiles } from '../../../editor/codeDocument';
import type { checkCopy } from '../../../i18n/codeChecks';
import type { CheckFocus, CodeTarget } from '../useCodeEditor';
import { combineReports, severity, supportsSyntax, type Issue } from './protocol';
import { missingSourceName, fileLimit, isTyped, projectLimit, scripts, type ProjectFile, type ProjectInput, type ProjectReport } from './project';
import type { CheckSession } from './workerSession';

export interface Review {
  openFiles?: Unit[];
  workspace?: NonNullable<CodeTarget>['workspace'];
  sourceId?: string;
  name?: string;
  targets?: NonNullable<CodeTarget>['targets'];
  entryId: string;
  selectEntry?: (id: string) => void;
  draft: boolean;
  busy: boolean;
  focus?: CheckFocus;
  navigate: (id: string, focus: CheckFocus) => void;
  create: (name: string, entryId: string, focus: CheckFocus) => void;
}

type Unit = ProjectFile & { id: string };

// The edited file is always index zero. IDs are used only for navigation,
// never as compiler paths or substitutes for an ambiguous file name.
export function siblings(workspace: Review['workspace'], sourceId?: string, openFiles?: Unit[]) {
  if (!workspace) return;
  const sources = (openFiles ?? projectFiles(workspace.doc)).filter(file => file.id !== sourceId);
  const size = sources.reduce((sum, file) => sum + file.source.length, 0);
  return size > projectLimit || sources.length >= fileLimit ? 'projectLimit' : sources;
}

export async function inspectProject(input: ProjectInput, syntax: CheckSession, semantic: CheckSession,
  signal: AbortSignal, pending: (reports: ProjectReport) => void) {
  const results = await syntax.project(input, signal);
  if (!results || signal.aborted) return;
  const needsCompiler = input.files.map((file, i) => {
    const report = results[i]!;
    if (report.status || !scripts.includes(file.language)) return false;
    if (report.issues.some(issue => severity(issue.rule) === 'error' &&
      !['missing', 'ambiguous', 'duplicateFile'].includes(issue.rule))) {
      if (isTyped(file, input)) report.status = 'typeSkipped';
      return false;
    }
    return isTyped(file, input) || report.links.length > 0;
  });
  if (!needsCompiler.some(Boolean)) return results;
  pending(results);
  const types = await semantic.project(input, signal);
  return results.map((result, i) => {
    if (!needsCompiler[i]) return result;
    if (!types) return { ...result, status: 'typeFailed' as const };
    return { ...result, ...combineReports(result, types[i]!) };
  });
}

export function message(copy: ReturnType<typeof checkCopy>, item: Issue) {
  return copy.rules[item.rule] + (item.code ? ' TS' + item.code + ' · ' + item.detail : item.detail ? ' · ' + item.detail : '');
}

type ApplyRepair = (item: Issue, choice: Repair) => void;

function RepairPicker({ choices, item, busy, copy, apply }: {
  choices: Repair[]; item: Issue; busy: boolean; copy: ReturnType<typeof checkCopy>; apply: ApplyRepair;
}) {
  const [name, select] = useState('');
  const choice = choices.find(option => option.name === name);
  return <div className="code-repair">
    <select aria-label={copy.useSource + ' · ' + choices[0]!.before} disabled={busy}
      value={choice?.name ?? ''} onChange={event => select(event.target.value)}>
      <option value="">{copy.useSource}</option>
      {choices.map(option => <option key={option.name} value={option.name}>{option.name}</option>)}
    </select>
    {choice && <>
      <span role="status"><code>{choice.before}</code> → <code>{choice.after}</code></span>
      <button type="button" disabled={busy} onClick={() => apply(item, choice)}>{copy.fixDraft}</button>
    </>}
  </div>;
}

export function ProjectReview({ files, reports, copy, review, settings, jump, repair }: {
  files: Unit[]; reports: ProjectReport; copy: ReturnType<typeof checkCopy>; review: Review;
  repair: ApplyRepair;
  settings: Pick<CheckFocus, 'auto' | 'typed' | 'js' | 'pythonTypes'>; jump: (pos: { from: number; to: number }) => void;
}) {
  const [trace, setTrace] = useState<{ file: number; from: number; to: number }>();
  const impact = useMemo(() => dependencyImpact(reports), [reports]);
  const path = useMemo(() => trace ? cyclePath(reports, trace.file, trace) : [], [reports, trace]);
  const options = useMemo(() => {
    const issues = reports[0]!.issues;
    if (!issues.some(item => item.rule === 'missing' || item.rule === 'ambiguous' || item.rule === 'cycle')) return [];
    return issues.map(repairOptions(files, reports, impact));
  }, [files, reports, impact]);
  const go = (i: number, pos = { from: 0, to: 0 }) => {
    if (i === 0) jump(pos);
    else if (!review.draft && !review.busy) review.navigate(files[i]!.id, { ...settings, from: pos.from, to: pos.to });
  };
  const names = (indexes: number[], target?: number) => indexes.map(i => {
    const report = reports[i]!;
    const pos = target === undefined ? undefined : report.locations[report.links.indexOf(target)];
    return <button type="button" key={i} disabled={i !== 0 && (review.draft || review.busy)}
      onClick={() => go(i, pos)}>{files[i]!.name}</button>;
  });
  return <div className="code-project-review">
    <strong>{copy.files} ({files.length})</strong>
    {review.draft && files.length > 1 && <span>{copy.draft}</span>}
    {files.length > 1 && <ImpactPanel impact={impact} files={files} copy={copy} go={go} review={review} />}
    {reports.map((report, i) => {
      const file = files[i]!;
      const text = report.issues.length || report.discoveries?.length ? Text.of(file.source.split('\n')) : undefined;
      const usedBy = impact.inbound[i]!;
      return <div key={file.id} className="code-file-report">
        <div>{i === 0 ? <strong>{file.name}</strong> : names([i])}
          {!supportsSyntax(file.language) && <span title={copy.basicHint}>{copy.basic}</span>}
          {report.status && <span className="code-check-warning">{copy[report.status]}</span>}
          {report.truncated && <span>{copy.truncated}</span>}
        </div>
        {!!report.links.length && <div>{copy.links} {names(report.links)}</div>}
        {!!usedBy.length && <div>{copy.usedBy} {names(usedBy, i)}</div>}
        {text && !!report.discoveries?.length && <details>
          <summary>{copy.discoveries} ({report.discoveries.length})</summary>
          {report.discoveries.map((item, k) => <div key={k}>
            <button type="button" disabled={i !== 0 && (review.draft || review.busy)}
              onClick={() => go(i, { from: item.from, to: item.to })}>
              {copy.importState[item.state]} · {text.lineAt(item.from).number} · <code>{file.source.slice(item.from, Math.min(item.to, item.from + 96))}</code>
            </button>
            {names(item.targets.slice(0, 16))}{item.targets.length > 16 && <span>+{item.targets.length - 16}</span>}
          </div>)}
        </details>}
        {text && !!report.issues.length && <ol>{report.issues.map((item, index) => {
          const line = text.lineAt(item.from);
          const error = severity(item.rule) === 'error';
          const fix = !i && literalRepair(file.source, item);
          const expanded = trace?.file === i && trace.from === item.from && trace.to === item.to;
          const name = review.sourceId && files.length < fileLimit && missingSourceName(file, item);
          return <li key={index}><button type="button" onClick={() => go(i, item)}
            disabled={i !== 0 && (review.draft || review.busy)}>
            <b className={error ? 'code-check-error' : 'code-check-warning'}>{error ? copy.error : copy.warning}</b>
            <code>{line.number}:{item.from - line.from + 1}</code>
            {message(copy, item)}
          </button>
          {fix && <button type="button" disabled={review.busy} onClick={() => repair(item, fix)}>{fix.name}</button>}
          {item.rule === 'cycle' && <div className="code-cycle">
            <button type="button" aria-expanded={expanded}
              onClick={() => setTrace(expanded ? undefined : { file: i, from: item.from, to: item.to })}>
              {expanded ? copy.hideCycle : copy.showCycle}
            </button>
            {expanded && <ReferencePath label={copy.showCycle} steps={path} files={files} go={go}
              locked={review.draft || review.busy} />}
          </div>}
          {name && <button className="code-create-source" type="button" disabled={review.draft || review.busy}
            onClick={() => review.create(name, file.id, { ...settings, from: 0, to: 0 })}>
            {copy.createSource} · {name}
          </button>}
          {i === 0 && !!options[index]?.length && <RepairPicker key={item.from + '-' + item.to}
            item={item} choices={options[index]!} copy={copy} busy={review.busy} apply={repair} />}
          </li>;
        })}</ol>}
      </div>;
    })}
  </div>;
}
