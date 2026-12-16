import { useEffect, useRef, useState } from 'react';
import { BookOpenText, Search } from 'lucide-react';
import type { Copy } from './copy';
import { lineCopy } from './lineCopy';
import type { Hit, InkPage } from './matching';
import { draftCopy } from './draftCopy';
import { LineDraftDialog } from './LineDraftDialog';
import { lineRegion } from './lineMatching';
import type { SourceFile } from './specimenImages';
import { confirmedKeys, type PageInfo, type Project, type TranscriptLine } from './model';
import { searchPage, type Scan } from './recognition';
import { Detail } from './ScanBoard';
import { lineReadings } from './transcription';

interface Props {
  project: Project; page: PageInfo; line: TranscriptLine; scan: Scan; ink?: InkPage;
  c: Copy; preferred?: string; sourceFile: SourceFile; cursor(): number; insert(text: string, at?: number): void;
}

export function LineKeys({ project, page, line, scan, ink, c, preferred, sourceFile, cursor, insert }: Props) {
  const t = lineCopy(c.locale);
  const known = lineReadings(project, page, line);
  const keys = confirmedKeys(project, line.hand.trim());
  const [id, setId] = useState(preferred);
  const key = keys.find(k => k.id === id) ?? keys.at(-1);
  const [at, setAt] = useState<number>();
  const [hits, setHits] = useState<Hit[]>();
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => task.current?.abort(), []);
  if (!key) return null;
  async function find() {
    if (!ink || !key || busy) return;
    const controller = new AbortController();
    task.current = controller;
    setBusy(true); setFailed(false); setHits(undefined);
    try {
      const region = lineRegion(ink, page, line);
      const result = await searchPage(region.query(project, key), controller.signal);
      if (!controller.signal.aborted) setHits(region.onPage(result));
    } catch { if (!controller.signal.aborted) setFailed(true); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  return <fieldset className="paleo-line-keys"><legend>{t.key}</legend>
    {known.length > 0 && <><small>{t.savedReadings}</small>
      <div className="paleo-row">{known.map(r => <button key={r.id} type="button" title={t.insert}
        onClick={() => insert(r.literal)}>{r.literal}</button>)}</div></>}
    <select aria-label={t.key} disabled={busy} value={key.id} onChange={e => {
      setId(e.target.value); setHits(undefined); setFailed(false);
    }}>{keys.map(r => <option key={r.id} value={r.id}>{r.literal} · {c[r.kind ?? 'unclassified']} {r.variant}</option>)}</select>
    <button type="button" disabled={!ink || busy} onClick={() => void find()}><Search size={14}/>{busy ? c.busy : t.search}</button>
    <button type="button" disabled={!ink || busy} onClick={() => setAt(cursor())}>
      <BookOpenText size={14}/>{draftCopy(c.locale).title}</button>
    {at !== undefined && ink && <LineDraftDialog c={c} project={project} page={page} scan={scan} sourceFile={sourceFile}
      ink={ink} line={line} preferred={key.id} close={() => setAt(undefined)}
      insert={text => { setAt(undefined); insert(text, at); }}/>}
    {failed && <small role="alert">{c.failed}</small>}
    {hits && <><small role="status">{hits.length ? c.scoreHint : c.empty}</small>
      {hits.map((hit, i) => <button className="paleo-insert-key" type="button" key={i} title={t.insert}
        onClick={() => insert(key.literal)}><Detail scan={scan} box={hit.box} label={c.excerpt}/>
        <b>{key.literal}</b><span>{hit.similarity}/100</span></button>)}</>}
  </fieldset>;
}
