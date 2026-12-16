import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { Copy } from './copy';
import { lineCopy } from './lineCopy';
import type { Hit, InkPage } from './matching';
import { confirmedKeys, exclusions, mapBox, searchExamples, type PageInfo, type Project, type TranscriptLine } from './model';
import { searchPage, type Scan } from './recognition';
import { Detail } from './ScanBoard';
import { lineReadings } from './transcription';

interface Props {
  project: Project; page: PageInfo; line: TranscriptLine; scan: Scan; ink?: InkPage;
  c: Copy; preferred?: string; insert(text: string): void;
}

export function LineKeys({ project, page, line, scan, ink, c, preferred, insert }: Props) {
  const t = lineCopy(c.locale);
  const known = lineReadings(project, page, line);
  const keys = confirmedKeys(project, line.hand.trim());
  const [id, setId] = useState(preferred);
  const key = keys.find(k => k.id === id) ?? keys.at(-1);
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
      const area = mapBox(line.box, page, ink);
      const { x, y, width, height } = area;
      const mask = new Uint8Array(width * height);
      for (let row = 0; row < height; row++) {
        const start = (y + row) * ink.width + x;
        mask.set(ink.mask.subarray(start, start + width), row * width);
      }
      const exclude = exclusions(project, page, key).flatMap(box => {
        const b = mapBox(box, page, ink);
        const left = Math.max(x, b.x), top = Math.max(y, b.y);
        const w = Math.min(x + width, b.x + b.width) - left, h = Math.min(y + height, b.y + b.height) - top;
        return w > 0 && h > 0 ? [{ x: left - x, y: top - y, width: w, height: h }] : [];
      });
      const result = await searchPage({ page: { mask, width, height }, samples: searchExamples(project, key), exclude }, controller.signal);
      if (!controller.signal.aborted) setHits(result.sort((a, b) => a.box.x - b.box.x).map(hit => ({ ...hit,
        box: mapBox({ ...hit.box, x: x + hit.box.x, y: y + hit.box.y }, ink, page) })));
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
    {failed && <small role="alert">{c.failed}</small>}
    {hits && <><small role="status">{hits.length ? c.scoreHint : c.empty}</small>
      {hits.map((hit, i) => <button className="paleo-insert-key" type="button" key={i} title={t.insert}
        onClick={() => insert(key.literal)}><Detail scan={scan} box={hit.box} label={c.excerpt}/>
        <b>{key.literal}</b><span>{hit.similarity}/100</span></button>)}</>}
  </fieldset>;
}
