import { Text } from '@codemirror/state';
import { codeFileName, linkedSource, sourceLanguage } from '../../../editor/codeDocument';
import type { checkCopy } from '../../../i18n/codeChecks';
import type { CheckFocus, CodeTarget } from '../useCodeEditor';
import { combineReports, severity, supportsSyntax, type Issue } from './protocol';
import { fileLimit, isTyped, projectLimit, scripts, type ProjectFile, type ProjectInput, type ProjectReport } from './project';
import type { CheckSession } from './workerSession';

export interface Review {
  workspace?: NonNullable<CodeTarget>['workspace'];
  sourceId?: string;
  name?: string;
  draft: boolean;
  busy: boolean;
  focus?: CheckFocus;
  navigate: (id: string, focus: CheckFocus) => void;
}

type Unit = ProjectFile & { id: string };

// The edited file is always index zero. IDs are used only for navigation,
// never as compiler paths or substitutes for an ambiguous file name.
export function siblings(workspace: Review['workspace'], sourceId?: string) {
  const sources: Unit[] = [];
  let size = 0;
  if (!workspace) return;
  const { doc } = workspace;
  doc.forEach((node, pos) => {
    const { omiBlockId: id, omiSourceName } = node.attrs;
    if (node.type.name !== 'codeBlock' || id === sourceId || linkedSource(doc, id)?.pos !== pos) return;
    size += node.content.size;
    if (size > projectLimit || sources.length >= fileLimit) return;
    const language = sourceLanguage(node.attrs.language);
    const name = codeFileName(typeof omiSourceName === 'string' ? omiSourceName : 'source', language);
    sources.push({ id, name, language, source: node.textContent });
  });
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
  return copy.rules[item.rule] + (item.code ? ' TS' + item.code + ' · ' + item.detail : '');
}

export function ProjectReview({ files, reports, copy, review, settings, jump }: {
  files: Unit[]; reports: ProjectReport; copy: ReturnType<typeof checkCopy>; review: Review;
  settings: Pick<CheckFocus, 'auto' | 'typed' | 'js'>; jump: (pos: { from: number; to: number }) => void;
}) {
  const go = (i: number, pos = { from: 0, to: 0 }) => {
    if (i === 0) jump(pos);
    else if (!review.draft && !review.busy) review.navigate(files[i]!.id, { ...settings, from: pos.from, to: pos.to });
  };
  const names = (indexes: number[]) => indexes.map(i => <button type="button" key={i}
    disabled={i !== 0 && (review.draft || review.busy)} onClick={() => go(i)}>{files[i]!.name}</button>);
  return <div className="code-project-review">
    <strong>{copy.files} ({files.length})</strong>
    {review.draft && files.length > 1 && <span>{copy.draft}</span>}
    {reports.map((report, i) => {
      const file = files[i]!;
      const text = report.issues.length ? Text.of(file.source.split('\n')) : undefined;
      const usedBy = reports.flatMap((other, k) => other.links.includes(i) ? [k] : []);
      return <div key={file.id} className="code-file-report">
        <div>{i === 0 ? <strong>{file.name}</strong> : names([i])}
          {!supportsSyntax(file.language) && <span title={copy.basicHint}>{copy.basic}</span>}
          {report.status && <span className="code-check-warning">{copy[report.status]}</span>}
          {report.truncated && <span>{copy.truncated}</span>}
        </div>
        {!!report.links.length && <div>{copy.links} {names(report.links)}</div>}
        {!!usedBy.length && <div>{copy.usedBy} {names(usedBy)}</div>}
        {text && <ol>{report.issues.map((item, index) => {
          const line = text.lineAt(item.from);
          const error = severity(item.rule) === 'error';
          return <li key={index}><button type="button" onClick={() => go(i, item)}
            disabled={i !== 0 && (review.draft || review.busy)}>
            <b className={error ? 'code-check-error' : 'code-check-warning'}>{error ? copy.error : copy.warning}</b>
            <code>{line.number}:{item.from - line.from + 1}</code>
            {message(copy, item)}
          </button></li>;
        })}</ol>}
      </div>;
    })}
  </div>;
}
