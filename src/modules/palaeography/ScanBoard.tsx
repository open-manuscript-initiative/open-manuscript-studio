import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { RotateCcw, RotateCw } from 'lucide-react';
import { turn, type Rotation } from './orientation';
import { rotationCopy } from './rotationCopy';
import { mapBox, type Box, type PageInfo, type Reading, type Size, type TranscriptLine } from './model';
import type { InkPage } from './matching';
import type { Scan } from './recognition';
import { stripPolygon } from './lineStraightening';
import { lineCopy } from './lineCopy';
import type { Copy } from './copy';

function frame(box: Box, size: Size) {
  return { left: box.x / size.width * 100 + '%', top: box.y / size.height * 100 + '%',
    width: box.width / size.width * 100 + '%', height: box.height / size.height * 100 + '%' };
}
export function Detail({ scan, box, label }: { scan: Scan; box: Box; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const clip = mapBox(box, scan.page, scan);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    const context = canvas.getContext('2d')!;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(scan.canvas, clip.x, clip.y, clip.width, clip.height, 0, 0, clip.width, clip.height);
  }, [scan, clip.x, clip.y, clip.width, clip.height]);
  return <canvas aria-label={label} ref={ref} width={clip.width} height={clip.height} />;
}

export function Coordinates({ c, page, box, change }: { c: Copy; page: PageInfo; box: Box; change(b: Box): void }) {
  const [cleared, setCleared] = useState<keyof Box>();
  return <div className="paleo-coordinates">{(['x', 'y', 'width', 'height'] as const).map(field => {
    const min = field === 'x' || field === 'y' ? 0 : 1;
    const max = field === 'x' ? page.width - box.width : field === 'y' ? page.height - box.height :
      field === 'width' ? page.width - box.x : page.height - box.y;
    return <label key={field}>{c[field]}<input type="number" min={min} max={max} value={cleared === field ? '' : box[field]} onBlur={() => setCleared(undefined)}
      onChange={e => {
        if (e.currentTarget.value === '') { setCleared(field); return; }
        setCleared(undefined);
        const n = e.currentTarget.valueAsNumber;
        if (Number.isSafeInteger(n)) change({ ...box, [field]: Math.max(min, Math.min(n, max)) });
      }} /></label>;
  })}</div>;
}

interface Props {
  c: Copy; scan: Scan; ink?: InkPage; box?: Box;
  onRotate(angle: Rotation): void;
  contrast: number; onContrast(n: number): void; onSelect(box: Box): void;
  disabled: boolean; reviewing: boolean; focusId: string;
}

type Marks = { lines: TranscriptLine[]; onLine(id: string): void } |
  { lines?: undefined; readings: Reading[]; hits: Box[]; onReading(r: Reading): void; onHit(i: number): void };

export function ScanBoard(props: Props & Marks) {
  const { c, scan, ink, box, contrast, onContrast, onSelect, disabled, reviewing, focusId } = props;
  const labels = lineCopy(c.locale);
  const [zoom, setZoom] = useState(1), [show, setShow] = useState(false);
  const [marks, setMarks] = useState(true);
  const ref = useRef<HTMLCanvasElement>(null), active = useRef<HTMLSpanElement>(null);
  const [draft, setDraft] = useState<Box>();
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const page = scan.page, rotation = page.rotation ?? 0;
  const rotate = rotationCopy(c.locale);
  useLayoutEffect(() => {
    const canvas = ref.current!, context = canvas.getContext('2d')!;
    context.clearRect(0, 0, scan.width, scan.height);
    context.drawImage(scan.canvas, 0, 0);
    if (!show || !ink) return;
    const data = context.getImageData(0, 0, scan.width, scan.height);
    for (let i = 0; i < ink.mask.length; i++) if (ink.mask[i]) data.data.set([22, 86, 190, 255], i * 4);
    context.putImageData(data, 0, 0);
  }, [scan, show, ink]);
  useEffect(() => {
    active.current?.scrollIntoView({ block: 'center', inline: 'center' });
  }, [focusId, zoom, rotation]);
  function point(e: PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(page.width, Math.round((e.clientX - rect.left) / rect.width * page.width))),
      y: Math.max(0, Math.min(page.height, Math.round((e.clientY - rect.top) / rect.height * page.height))) };
  }
  function selection(e: PointerEvent<HTMLCanvasElement>): Box | undefined {
    const start = drag.current;
    if (start?.id !== e.pointerId) return;
    const end = point(e);
    return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
      width: Math.abs(start.x - end.x), height: Math.abs(start.y - end.y) };
  }
  const current = draft ?? box;
  return <section className="paleo-view">
    <div className="paleo-row paleo-tools">
      <label>{c.zoom}<select value={zoom} onChange={e => setZoom(+e.target.value)}>
        {[1, 1.5, 2, 4, 8].map(n => <option key={n} value={n}>{n === 1 ? c.fit : n * 100 + '%'}</option>)}
      </select></label>
      <div className="paleo-rotation" role="group" aria-label={rotate.angle}>
        <button type="button" aria-label={rotate.left} title={rotate.left} disabled={disabled || !!draft}
          onClick={() => props.onRotate(turn(rotation, -1))}><RotateCcw size={16}/></button>
        <button type="button" title={rotate.reset} aria-label={rotate.reset} disabled={!rotation || disabled || !!draft}
          onClick={() => props.onRotate(0)}><bdi>{rotation === 270 ? '−90' : rotation}°</bdi></button>
        <button type="button" aria-label={rotate.right} title={rotate.right} disabled={disabled || !!draft}
          onClick={() => props.onRotate(turn(rotation, 1))}><RotateCw size={16}/></button>
      </div>
      <label><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />{c.viewInk}</label>
      <label title={props.lines ? labels.help : c.marksHint}><input type="checkbox" checked={marks} onChange={e => setMarks(e.target.checked)} />{c.marks}</label>
      <label>{c.contrast}<input type="range" min={2} max={100} disabled={disabled || reviewing} value={contrast}
        onChange={e => onContrast(+e.target.value)} />{contrast}</label>
    </div>
    <div className="paleo-stage">
      <div className="paleo-sheet" style={{ width: 'min(' + 100 * zoom + '%, ' + 100 * zoom * page.width / page.height + 'cqh)',
        aspectRatio: page.width / page.height }}>
        <canvas key={rotation} aria-label={props.lines ? labels.selection : c.select} ref={ref} width={scan.width} height={scan.height} tabIndex={0}
          onKeyDown={e => {
            if (disabled) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              onSelect({ x: Math.floor(page.width / 4), y: Math.floor(page.height / 3),
                width: Math.max(1, Math.floor(page.width / 3)), height: Math.max(1, Math.floor(page.height / 12)) });
            }
          }}
          onPointerDown={e => {
            if (disabled || !e.isPrimary || e.button !== 0 || drag.current) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { id: e.pointerId, ...point(e) };
          }}
          onPointerMove={e => { if (drag.current?.id === e.pointerId) setDraft(selection(e)); }}
          onPointerUp={e => {
            const b = selection(e);
            if (!b) return;
            drag.current = null; setDraft(undefined);
            if (!disabled && b.width > 1 && b.height > 1) onSelect(b);
          }}
          onLostPointerCapture={e => { if (drag.current?.id === e.pointerId) { drag.current = null; setDraft(undefined); } }} />
        {marks && props.lines?.map((line, i) => {
          const points = line.strip && stripPolygon(line.strip, rotation);
          return <button key={line.id} type="button"
          className={'paleo-mark paleo-line-mark ' + (points ? 'paleo-strip-mark ' : '') + (line.verified ? 'verified' : 'uncertain')}
          aria-label={labels.line + ' ' + (i + 1)} aria-pressed={line.id === focusId} style={frame(line.box, page)}
          disabled={disabled} onClick={() => props.onLine(line.id)}>
          {points && <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <polygon points={points.map(([u, v]) => (u * 100) + ',' + (v * 100)).join(' ')} vectorEffect="non-scaling-stroke"/>
          </svg>}
          <span>{i + 1}</span></button>;
        })}
        {marks && !props.lines && props.readings.filter(r => r.status !== 'rejected').map(r => <button key={r.id} type="button" className={'paleo-mark ' + r.status}
          title={r.literal || r.alternative} aria-label={c[r.status] + ' · ' + (r.literal || r.alternative)}
          disabled={disabled} style={frame(r.box, page)} onClick={() => props.onReading(r)} />)}
        {marks && !props.lines && props.hits.map((b, i) => <button key={i} type="button" className="paleo-mark hit" aria-label={c.review + ' ' + (i + 1)}
          disabled={disabled} style={frame(b, page)} onClick={() => props.onHit(i)} />)}
        {current && <span ref={active} aria-label={c.active} className={'paleo-mark active' + (!draft && props.lines?.some(line => line.id === focusId && !!line.strip) ? ' paleo-strip-active' : '')} style={frame(current, page)} />}
      </div>
    </div>
    <div className="paleo-row paleo-caption"><span>{page.width} × {page.height} px</span>
      <span className="verified">{c.verified}</span><span className="uncertain">{props.lines ? labels.draft : c.uncertain}</span>
      {!props.lines && <span className="hit">{c.results}</span>}
    </div>
  </section>;
}
