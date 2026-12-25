import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { latexCopy } from '../../../i18n/latex';
import { codeEditorCopy } from '../../../i18n/codeEditor';
import { codeTools } from '../../../i18n/codeTools';
import { saveExportBlob } from '../../../services/exportFileDelivery';
import { buildLatex, validFigures, type Toolchain, type LatexResult } from '../runtime/toolchain';
import type { ProjectFile } from '../checks/project';

const LatexPdf = lazy(() => import('./LatexPdf'));

export function LatexBuild({ lang, tools, disabled, cursor, go, attachments, live = false }: {
  attachments?: File[]; live?: boolean; lang: string; tools: Toolchain; disabled: boolean; cursor: () => number;
  go: (file: ProjectFile, offset: number) => void;
}) {
  const copy = latexCopy(lang);
  const [engine, setEngine] = useState('pdflatex');
  const [request, setRequest] = useState<{ tools: Toolchain; engine: string; result?: LatexResult; failed?: boolean }>();
  const [selected, setImages] = useState<File[]>([]);
  const [attach, attachImages] = useState(false);
  const images = attach && attachments ? attachments : selected;
  const [automatic, setAutomatic] = useState(false);
  const [page, select] = useState(1);
  const [saveError, showError] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (disabled) setRequest(undefined);
    return () => { controller.current?.abort(); controller.current = null; };
  }, [tools, engine, disabled]);
  const active = request?.tools === tools && request.engine === engine && !disabled ? request : undefined;
  const result = active?.result;
  const pending = active && !active.failed && !result;
  const files = tools.files;
  const entry = files[0]!;
  const reverse = result?.locations.find(point => point[2] === page);
  function jump(index: number, line: number) {
    const file = files[index]!;
    const offset = file.source.split('\n').slice(0, line - 1).reduce((sum, row) => sum + row.length + 1, 0);
    go(file, Math.min(offset, file.source.length));
  }
  function forward() {
    const line = entry.source.slice(0, cursor()).split('\n').length;
    const points = result?.locations.filter(([index]) => index === 0);
    const closest = points?.sort((a, b) => Math.abs(a[1] - line) - Math.abs(b[1] - line))[0];
    if (closest) select(closest[2]);
  }
  const compile = useCallback(async () => {
    const work = new AbortController();
    controller.current = work;
    setRequest({ tools, engine }); select(1); showError(false);
    try {
      const result = await buildLatex(tools, engine, work.signal, images);
      if (!work.signal.aborted) setRequest({ tools, engine, result, failed: !result.pdf });
    } catch { if (!work.signal.aborted) setRequest({ tools, engine, failed: true }); }
    finally { if (controller.current === work) controller.current = null; }
  }, [tools, engine, images]);
  // Only the manually edited, single-document view supports opting in.
  // Never run incoming project files or remote manuscript changes.
  useEffect(() => {
    if (!live || !automatic || disabled) return;
    const timer = setTimeout(() => { if (!controller.current) void compile(); }, 1400);
    return () => clearTimeout(timer);
  }, [live, automatic, disabled, compile]);
  const engines = ['pdflatex', 'xelatex', 'lualatex'].filter(name => tools.pairing.latex?.includes(name));
  if (!engines.length) return <p role="alert">{codeTools(lang).rebuild}</p>;
  return <section aria-label="LaTeX PDF">
    <p>{copy.buildHint}</p>
    <pre>{files.map(file => file.name).join('\n')}</pre>
    {!!attachments?.length && <label>
      <input type="checkbox" checked={attach} disabled={disabled || pending} onChange={event => {
        setRequest(undefined); attachImages(event.target.checked);
      }} />{copy.attach} ({attachments.length})</label>}
    {!live && <label>{copy.figures}
      <input type="file" accept=".png,.jpg,.jpeg,.pdf" multiple disabled={disabled || pending} onChange={event => {
        setRequest(undefined); setImages(Array.from(event.target.files ?? []));
      }} />
    </label>}
    {images.length > 0 && <pre>{images.map(file => file.name).join('\n')}</pre>}
    {!validFigures(images) && <p role="alert">{copy.error}</p>}
    <label>{copy.engine} <select value={engine} disabled={pending} onChange={event => {
      setRequest(undefined); setEngine(event.target.value);
    }}>{engines.map(id => <option key={id}>{id}</option>)}</select></label>
    {live && <label><input type="checkbox" disabled={disabled} checked={automatic}
      onChange={event => setAutomatic(event.target.checked)} />{copy.auto}</label>}
    {pending ? <button type="button" onClick={() => { controller.current?.abort(); setAutomatic(false); setRequest(undefined); }}>
      {codeEditorCopy(lang).stop}</button> :
      <button type="button" disabled={automatic || disabled || !validFigures(images) || !/\.tex$/i.test(entry.name)} onClick={() => void compile()}>{copy.build}</button>}
    {active?.failed && <p role="alert">{copy.failed}</p>}
    {result?.output && <pre>{result.output.split('\n').map((line, i) => {
      const hit = /^(?:\.\/)?([^:]+):(\d+):/.exec(line);
      const index = hit ? files.findIndex(file => file.name === hit[1]) : -1;
      return hit && index >= 0 ? <button key={i} type="button" onClick={() => jump(index, Number(hit[2]))}>{line}</button> : line + '\n';
    })}</pre>}
    {result?.pdf && <>
      <button type="button" onClick={() => void saveExportBlob(result.pdf!, entry.name.replace(/\.tex$/i, '.pdf').split('/').pop()!)
        .catch(() => showError(true))}>{copy.save}</button>
      {saveError && <p role="alert">{copy.error}</p>}
      <button type="button" disabled={!result.locations.some(p => !p[0])} onClick={forward}>{copy.jump}</button>
      {reverse && <button type="button" onClick={() => jump(reverse[0], reverse[1])}>{copy.back} · {files[reverse[0]]!.name}:{reverse[1]}</button>}
      <Suspense fallback="…"><LatexPdf pdf={result.pdf} page={page} select={select} error={copy.previewError} /></Suspense>
    </>}
  </section>;
}
