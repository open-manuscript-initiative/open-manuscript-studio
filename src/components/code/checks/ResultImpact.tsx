import { useMemo, useState } from 'react';
import { previewResultStatus, projectFiles, type ResultStatus, type SourceUnit } from '../../../editor/codeDocument';
import { fileIndex } from '../../../model/codeFiles';
import { checkCopy } from '../../../i18n/codeChecks';
import { codeEditorCopy } from '../../../i18n/codeEditor';
import { publicationResultsCopy } from '../../../i18n/publicationResults';
import { getVisualElementsCopy } from '../../../i18n/visualElements';
import { description } from '../ResultLinks';
import { canRun } from '../runtime/protocol';
import type { Review } from './projectReview';

export function ResultImpact({ files, review, lang }: {
  files?: SourceUnit[]; review: Review; lang: string;
}) {
  const { workspace, targets } = review;
  const [expanded, expand] = useState(false);
  const [onlyChanges, filter] = useState(false);
  const count = useMemo(() => targets?.filter(t => t.data.sourceCodeBlockId).length, [targets]);
  // Keep the user's view preference across checks, but never render a stale snapshot.
  const snapshot = useMemo(() => {
    if (!expanded || !files || !workspace || !targets || !count) return;
    const rows = previewResultStatus(projectFiles(workspace.doc), files, targets);
    const entries = new Map(files.map(file => [file.id, file]));
    const names = fileIndex(files);
    return { rows, entries, names };
  }, [expanded, files, workspace, targets, count]);
  if (!files || !count) return null;
  const copy = checkCopy(lang);
  const code = codeEditorCopy(lang);
  const visual = getVisualElementsCopy(lang);
  const status = (value: ResultStatus) => value === 'current' ? publicationResultsCopy(lang).current : code[value];
  const changed = snapshot?.rows.filter(row => row.before !== row.after) ?? [];
  const newlyOutdated = changed.filter(row => row.after === 'outdated').length;
  return <section className="code-result-impact" aria-label={copy.resultImpact}>
    <button type="button" className="code-impact-toggle" aria-expanded={expanded}
      onClick={() => expand(!expanded)}>{copy.resultImpact} ({count})</button>
    {snapshot && <>
      <p>{copy.resultHint}</p>
      <strong role="status">{copy.newlyOutdated} ({newlyOutdated}) · {copy.alreadyOutdated} ({snapshot.rows.filter(
        row => row.before === 'outdated' && row.after === 'outdated').length})</strong>
      <label><input type="checkbox" checked={onlyChanges} onChange={event => filter(event.target.checked)} />
        {copy.onlyChanges} ({changed.length})</label>
      {onlyChanges && !changed.length && <p>{copy.noChanges}</p>}
      <ol>{(onlyChanges ? changed : snapshot.rows).map(({ id, data, before, after }) => {
        const source = snapshot.entries.get(data.sourceCodeBlockId!);
        const selected = source && source.id === (review.entryId || files[0]!.id);
        const runnable = source && canRun(source.language) && source.source.trim() &&
          snapshot.names.lookup(source.name).length === 1;
        return <li key={id} data-status={after}>
          <div>{visual[data.kind]} · {description(data)}</div>
          <div>{copy.savedStatus} · {status(before)} → <b>{copy.draftStatus} · {status(after)}</b></div>
          {source && (runnable ? <button className="code-impact-entry" type="button"
            disabled={selected || review.busy || !review.selectEntry} onClick={() => review.selectEntry?.(source.id)}>
            {selected ? copy.entryChosen : copy.chooseEntry} · {source.name}
          </button> : <code>{source.name}</code>)}
        </li>;
      })}</ol>
    </>}
  </section>;
}
