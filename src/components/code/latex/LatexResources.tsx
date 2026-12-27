import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { latexReviewCopy } from '../../../i18n/latexReview';
import { latexCopy } from '../../../i18n/latex';
import { codeTools } from '../../../i18n/codeTools';
import { codeEditorCopy } from '../../../i18n/codeEditor';
import { connectTools, measureLatex, type Pairing } from '../runtime/toolchain';
import { latexSites, suggestedMacros, type Measured } from '../../../editor/latexObservation';
import { assetBudget, assetBytes, latexAsset, type LatexAsset } from '../../../editor/latexAssets';
import type { LatexFile } from '../../../editor/latexFiles';
import { saveExportBlob } from '../../../services/exportFileDelivery';

function FontSample({ asset, lang }: { asset: LatexAsset; lang: string }) {
  const [family, setFont] = useState('');
  const [error, fail] = useState(false);
  const loaded = useRef<FontFace | null>(null);
  useLayoutEffect(() => () => {
    if (loaded.current) document.fonts.delete(loaded.current);
    loaded.current = null;
  }, []);
  const copy = latexCopy(lang);
  async function show() {
    try {
      const face = new FontFace('omi' + crypto.randomUUID().replaceAll('-', ''), assetBytes(asset));
      loaded.current = face;
      await face.load();
      if (loaded.current !== face) return;
      document.fonts.add(face);
      setFont(face.family);
    } catch { fail(true); }
  }
  if (error) return <span role="alert">{copy.fontError}</span>;
  return family ? <span style={{ fontFamily: family, fontSize: '1.35rem' }}>Árvíztűrő tükörfúrógép · AaBb 0123456789</span> :
    <button type="button" onClick={() => void show()}>{copy.fontPreview}</button>;
}

type PageChoice = { id: string; page: number };
type PageLink = { id: string; name: string; ordinal: number; info: { count: number; page: number } };
function PdfChoice({ link, lang, apply }: { link: PageLink; lang: string; apply: (choice: PageChoice) => void }) {
  const copy = latexCopy(lang);
  const [page, select] = useState(String(link.info.page));
  return <span>
    <label>{copy.pdfPage} · #{link.ordinal} <input type="number" min={1} max={link.info.count} value={page}
      onChange={e => select(e.target.value)} /> / {link.info.count}</label>
    <button type="button" disabled={!Number.isInteger(+page) || +page < 1 || +page > link.info.count}
      onClick={() => { if (window.confirm(copy.pageWarning)) apply({ id: link.id, page: +page }); }}>{copy.usePage}</button>
  </span>;
}

export function AttachmentEditor({ assets, lang, disabled, replace, links }: {
  assets: LatexAsset[]; lang: string; disabled: boolean; replace: (value: LatexAsset, choice?: PageChoice) => void; links?: PageLink[];
}) {
  const copy = latexCopy(lang);
  const [name, select] = useState('');
  const selected = assets.find(a => a.name === name);
  const [error, fail] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  async function change(file: File) {
    fail(false); setBusy(true);
    try {
      if (file.size > assetBudget || (name && name.split('.').pop()?.toLowerCase() !== file.name.split('.').pop()?.toLowerCase()) ||
          (!name && assets.some(a => a.name === file.name))) throw Error();
      const asset = latexAsset(name || file.name, new Uint8Array(await file.arrayBuffer()));
      if (active.current && (!name || window.confirm(copy.replaceConfirm + ' ' + name))) replace(asset);
    } catch { fail(true); }
    finally { setBusy(false); }
  }
  return <fieldset disabled={disabled || busy} className="tex-assets">
    <legend>{copy.assets} · {assets.length}</legend>
    <select aria-label={copy.assets} value={name} onChange={e => { select(e.target.value); fail(false); }}>
      <option value="">{copy.addFile}</option>
      {assets.map(asset => <option key={asset.name} value={asset.name}>{asset.name}</option>)}
    </select>
    <label>{name ? copy.replaceFile : copy.addFile}
      <input type="file" onChange={e => {
        const file = e.target.files?.[0]; e.target.value = ''; if (file) void change(file);
      }} />
    </label>
    {selected && links?.filter(link => link.name === selected.name).map(link =>
      <PdfChoice key={link.id} link={link} lang={lang} apply={choice => replace(selected, choice)} />)}
    {selected && /\.(?:ttf|otf|woff2?)$/i.test(selected.name) &&
      <FontSample key={selected.name + selected.digest} asset={selected} lang={lang} />}
    {error && <span role="alert">{copy.projectError}</span>}
  </fieldset>;
}

type Sources = { main: string; files: LatexFile[]; assets: LatexAsset[]; used: string[] };
export function LatexRuntime({ input, pairing, pair, lang, disabled, accept, compileOnly }: {
  input: Sources; pairing?: Pairing; pair: (value?: Pairing) => void; lang: string; disabled: boolean;
  accept?: (values: Measured[]) => void; compileOnly?: (pdf?: Blob) => void;
}) {
  const copy = latexCopy(lang);
  const local = codeTools(lang);
  const key = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [pending, busy] = useState(false);
  const [error, fail] = useState('');
  const [engine, choose] = useState('pdflatex');
  const [pdf, preview] = useState<Blob>();
  const [selected, select] = useState(new Set<string>());
  const sources = useMemo(() => input.files.filter(f => input.used.includes(f.name))
    .sort((a, b) => Number(b.name === input.main) - Number(a.name === input.main)), [input]);
  const [names, setNames] = useState(() => {
    try { return suggestedMacros(sources).join(', '); } catch { return ''; }
  });
  const sites = useMemo(() => {
    try { return latexSites(sources, names.split(/[\s,]+/).filter(Boolean).map(s => s.replace(/^\\/, ''))); }
    catch { return []; }
  }, [sources, names]);
  const optional = [...input.files.filter(f => !input.used.includes(f.name)),
    ...input.assets.filter(a => /\.(?:png|jpe?g|pdf|ttf|otf|csv|tsv|txt|dat)$/i.test(a.name))];
  useLayoutEffect(() => {
    preview(undefined); compileOnly?.();
    return () => { controller.current?.abort(); controller.current = null; };
  }, [input, engine, disabled, names, selected, pairing, compileOnly]);

  async function run(connect: boolean, measure = true) {
    if (pending || disabled || (!connect && !window.confirm(copy.measureWarning))) return;
    const work = new AbortController();
    controller.current = work;
    busy(true); fail(''); preview(undefined); compileOnly?.();
    try {
      if (connect) {
        const token = key.current!.value.trim();
        key.current!.value = '';
        const value = await connectTools(token, work.signal);
        if (!work.signal.aborted) pair(value);
      } else {
        const extra = input.files.filter(f => !input.used.includes(f.name) && selected.has(f.name));
        const result = await measureLatex(pairing!, engine, [...sources, ...extra], input.assets.filter(a => selected.has(a.name)), measure ? sites : [], work.signal);
        if (work.signal.aborted) return;
        if (!result.pdf) return fail(result.output || copy.failed);
        preview(result.pdf);
        if (!measure) { compileOnly?.(result.pdf); return; }
        accept?.(result.observations);
        if (!result.observations.length) fail(copy.noValues);
      }
    } catch { if (!work.signal.aborted) fail(connect ? local.error : copy.failed); }
    finally { if (controller.current === work) controller.current = null; busy(false); }
  }
  return <details className="tex-runtime">
    <summary>{compileOnly ? latexReviewCopy(lang).source : copy.runtime}</summary>
    <p>{copy.measureWarning}</p>
    <fieldset disabled={disabled || pending}>
      {!compileOnly && <><label>{copy.macros} <input value={names} maxLength={1024} onChange={e => setNames(e.target.value)} /></label>
      <p>{copy.sites} · {sites.length}</p></>}
      <pre>{sources.map(f => f.name).join('\n')}</pre>
      {!!optional.length && <fieldset><legend>{copy.include}</legend>
        {optional.map(f => <label key={f.name}><input type="checkbox" checked={selected.has(f.name)} onChange={e => {
          const next = new Set(selected);
          if (e.target.checked) next.add(f.name); else next.delete(f.name);
          select(next);
        }} />{f.name}</label>)}
      </fieldset>}
      {!pairing ? <><p>{local.setup}</p><label>{local.key} <input type="password" autoComplete="off" ref={key} /></label>
        <button type="button" onClick={() => void run(true)}>{local.connect}</button></> :
        <><button type="button" onClick={() => pair()}>{local.disconnect}</button>
          {!pairing.latexMeasurements ? <p role="alert">{local.error}</p> : <>
            <label>{copy.engine} <select value={engine} onChange={e => choose(e.target.value)}>
              {pairing.latex?.map(id => <option key={id}>{id}</option>)}
            </select></label>
            <button type="button" onClick={() => void run(false, false)}>{copy.build}</button>
            {!compileOnly && <button type="button" disabled={!sites.length} onClick={() => void run(false)}>{copy.measure}</button>}
          </>}
        </>}
    </fieldset>
    {pending && <button type="button" onClick={() => controller.current?.abort()}>{codeEditorCopy(lang).stop}</button>}
    {error && <pre role="alert">{error}</pre>}
    {pdf && <button type="button" onClick={() => void saveExportBlob(pdf, 'measurement.pdf').catch(() => fail(copy.error))}>{copy.save}</button>}
  </details>;
}
