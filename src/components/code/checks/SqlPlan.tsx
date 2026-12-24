import { useLayoutEffect, useRef, useState } from 'react';
import { development } from '../../../i18n/development';
import { codeEditorCopy } from '../../../i18n/codeEditor';
import { runLocalJob, type LocalOutcome } from '../runtime/localRun';
import type { ProjectFile } from './project';

export function SqlPlan({ files, busy, lang }: { files: ProjectFile[]; busy: boolean; lang: string }) {
  const copy = development(lang);
  const code = codeEditorCopy(lang);
  const active = useRef<AbortController | null>(null);
  const [result, setResult] = useState<{ files: ProjectFile[]; outcome?: LocalOutcome }>();
  useLayoutEffect(() => () => { active.current?.abort(); active.current = null; }, [files]);
  const current = result?.files === files ? result : undefined;
  async function explain() {
    if (active.current || busy) return;
    const controller = new AbortController();
    active.current = controller;
    setResult({ files });
    const outcome = await runLocalJob({ language: 'sql', source: files[0]!.source, project: files, explain: true },
      controller.signal, { current: null }).catch(() => ({ status: 'unavailable' as const }));
    if (active.current !== controller) return;
    active.current = null;
    setResult({ files, outcome });
  }
  return <details className="code-trial code-sql-plan">
    <summary>{copy.sqlPlan}</summary>
    <p>{copy.planHint}</p>
    {current && !current.outcome ? <button type="button" onClick={() => {
      active.current?.abort(); active.current = null; setResult(undefined);
    }}>{code.stop}</button> :
      <button type="button" disabled={busy || !files[0]?.source.trim()} onClick={explain}>{copy.explain}</button>}
    {current && <pre role="status">{current.outcome ? code[current.outcome.status] +
      ('output' in current.outcome ? '\n' + current.outcome.output : '') : code.running}</pre>}
  </details>;
}
