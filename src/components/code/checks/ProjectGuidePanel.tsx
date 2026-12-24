import { useEffect, useMemo, useState } from 'react';
import { codeEditorCopy } from '../../../i18n/codeEditor';
import { checkCopy } from '../../../i18n/codeChecks';
import { development } from '../../../i18n/development';
import { saveExportText } from '../../../services/exportFileDelivery';
import type { Outline } from '../navigation';
import { dependencyImpact } from './dependencyImpact';
import { neighbourhood, projectGuide } from './projectGuide';
import type { LinkRange, ProjectFile, ProjectReport } from './project';
import { CheckSession } from './workerSession';

type Props = {
  files: ProjectFile[]; reports: ProjectReport; lang: string; busy: boolean;
  go: (file: number, pos: LinkRange) => void;
};

function Graph({ files, reports, lang, busy, go }: Props) {
  const copy = development(lang);
  const [focus, choose] = useState(0);
  const graph = useMemo(() => neighbourhood(reports, focus), [reports, focus]);
  const partial = useMemo(() => dependencyImpact(reports).incomplete, [reports]);
  function neighbours(direction: 'incoming' | 'outgoing') {
    return <div>
      <strong>{copy[direction]} ({graph[direction].length})</strong>
      {graph[direction].map(({ index, location, source, cycle }) =>
        <div key={index} className="code-graph-node">
          <button type="button" onClick={() => choose(index)}>{files[index]!.name}</button>
          {cycle && <small className="code-check-warning">↻ {copy.cycle}</small>}
          <button type="button" disabled={busy} onClick={() => go(source, location)}>{copy.openLink}</button>
        </div>)}
    </div>;
  }
  return <>
    <label>{copy.focus}
      <select value={focus} onChange={event => choose(Number(event.target.value))}>
        {files.map((file, i) => <option key={i} value={i}>{file.name}</option>)}
      </select>
    </label>
    {partial && <p className="code-check-warning">{checkCopy(lang).impactPartial}</p>}
    <div className="code-graph">
      {neighbours('incoming')}
      <div className={'code-graph-node' + (graph.incoming.length ? ' has-incoming' : '') +
        (graph.outgoing.length ? ' has-outgoing' : '')}>
        <strong>{files[focus]!.name}</strong>
        <button type="button" disabled={busy} onClick={() => go(focus, { from: 0, to: 0 })}>{copy.openFile}</button>
      </div>
      {neighbours('outgoing')}
    </div>
  </>;
}

function Guide({ files, reports, lang, busy }: Props) {
  const copy = development(lang);
  const [result, set] = useState<{ files: ProjectFile[]; outline?: Outline }>();
  const [saving, save] = useState(false);
  const [failed, fail] = useState(false);
  useEffect(() => {
    const session = new CheckSession(false);
    const controller = new AbortController();
    session.outline(files, controller.signal).then(outline => {
      if (!controller.signal.aborted) set({ files, outline });
      session.dispose();
    });
    return () => { controller.abort(); session.dispose(); };
  }, [files]);
  const text = useMemo(() => result?.files === files && result.outline
    ? projectGuide(files, reports, result.outline, lang) : undefined, [files, reports, result, lang]);
  if (!text) return <p>{result?.files === files ? checkCopy(lang).unavailable : checkCopy(lang).checking}</p>;
  return <>
    <button type="button" disabled={busy || saving} onClick={async () => {
      save(true); fail(false);
      try { await saveExportText(text, 'PROJECT.md', 'text/markdown;charset=utf-8'); }
      catch { fail(true); }
      finally { save(false); }
    }}>{copy.saveDocs}</button>
    {failed && <p role="alert">{codeEditorCopy(lang).saveFailed}</p>}
    <pre>{text}</pre>
  </>;
}

export function ProjectGuidePanel(props: Props) {
  const copy = development(props.lang);
  const [graph, showGraph] = useState(false);
  const [guide, showGuide] = useState(false);
  return <>
    <details className="code-trial code-dependencies" onToggle={event => showGraph(event.currentTarget.open)}>
      <summary>{copy.graph}</summary>
      {graph && <Graph {...props} />}
    </details>
    <details className="code-trial code-guide" onToggle={event => showGuide(event.currentTarget.open)}>
      <summary>{copy.docs}</summary>
      {guide && <Guide {...props} />}
    </details>
  </>;
}
