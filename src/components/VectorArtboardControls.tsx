import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ArrowLeftRight, Frame, Scaling } from 'lucide-react';
import type { VectorEditingCopy } from '../i18n/vectorEditing';
import type { VectorArtboard } from '../model/imageEditing';
import { frameArtboard, pixelsPerUnit, rulerTicks, type DrawingUnit, type FrameSize } from '../services/vectorMeasurements';
import { ArtworkTool } from './ArtworkWorkspace';

const rounded = (value: number) => Number(value.toFixed(5));

export function VectorArtboardControls({ copy, board, unit, frame, disabled, blank, onResize }: {
  copy: VectorEditingCopy; board: VectorArtboard; unit: DrawingUnit; frame?: FrameSize;
  disabled: boolean; blank: boolean; onResize(size: VectorArtboard): void;
}) {
  const scale = pixelsPerUnit[unit];
  const [dimensions, setDimensions] = useState<VectorArtboard>({ width: board.width, height: board.height });
  const [open, setOpen] = useState(blank);
  useLayoutEffect(() => { setDimensions({ width: board.width, height: board.height }); }, [board.width, board.height]);
  const changed = dimensions.width !== board.width || dimensions.height !== board.height;
  const valid = dimensions.width > 0 && dimensions.height > 0;
  return <details className="vector-drawing-settings vector-board-settings" open={open}
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><Scaling size={14} aria-hidden="true" /> {copy.artboard} · {rounded(board.width / scale)} × {rounded(board.height / scale)} {unit}</summary>
    <fieldset disabled={disabled}>
      <div className="vector-board-dimensions">
        {(['width', 'height'] as const).map(axis => {
          const label = axis === 'width' ? copy.boardWidth : copy.boardHeight;
          return <label key={axis}>{label} ({unit})
            <input aria-label={label} type="number" step="any" min={1 / scale}
              value={Number.isFinite(dimensions[axis]) ? rounded(dimensions[axis] / scale) : ''}
              onChange={event => setDimensions({ ...dimensions, [axis]: event.target.valueAsNumber * scale })}
              onKeyDown={event => {
                if (event.key === 'Enter' && valid && changed) { event.preventDefault(); onResize(dimensions); }
              }} />
          </label>;
        })}
        <ArtworkTool icon={ArrowLeftRight} label={copy.swapSize} onClick={() =>
          setDimensions({ width: dimensions.height, height: dimensions.width })} />
      </div>
      {frame && <button type="button" onClick={() => onResize(frameArtboard(frame))}>
        <Frame size={14} aria-hidden="true" />{copy.frameSize} · {rounded(frame.widthMm)} × {rounded(frame.heightMm)} mm
      </button>}
      <button type="button" disabled={!valid || !changed} onClick={() => onResize(dimensions)}>{copy.resizeBoard}</button>
      <p className="image-editor-hint">{copy.boardHint}</p>
    </fieldset>
  </details>;
}

export function VectorRulers({ canvas, board, unit, hint, disabled, onGuide }: {
  canvas: RefObject<SVGSVGElement | null>; board: VectorArtboard; unit: DrawingUnit; hint: string; disabled: boolean;
  onGuide(axis: 'x' | 'y', distance: number): void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState({ x: 0, y: 0, w: 0, h: 0, width: 0, height: 0 });
  useLayoutEffect(() => {
    const paper = canvas.current, wrapper = host.current;
    const scroller = paper?.closest('.vector-editor-canvas-scroll');
    if (!paper || !wrapper || !scroller) return;
    function measure() {
      const area = wrapper!.getBoundingClientRect(), sheet = paper!.getBoundingClientRect();
      setLayout({ x: sheet.left - area.left, y: sheet.top - area.top, w: sheet.width, h: sheet.height,
        width: area.width, height: area.height });
    }
    const observer = new ResizeObserver(measure);
    observer.observe(paper); observer.observe(wrapper); observer.observe(scroller);
    scroller.addEventListener('scroll', measure, { passive: true });
    measure();
    return () => { observer.disconnect(); scroller.removeEventListener('scroll', measure); };
  }, [canvas]);
  return <div ref={host} className="vector-rulers" aria-hidden="true">
    {(['x', 'y'] as const).map(axis => {
      const horizontal = axis === 'x';
      const total = (horizontal ? board.width : board.height) / pixelsPerUnit[unit];
      const screen = horizontal ? layout.w : layout.h;
      const ticks = rulerTicks(total, screen, layout[axis], horizontal ? layout.width : layout.height);
      return <div key={axis} data-ruler={axis} title={hint} onClick={event => {
        if (disabled || !canvas.current) return;
        const sheet = canvas.current.getBoundingClientRect();
        const fraction = horizontal ? (event.clientX - sheet.x) / sheet.width : (event.clientY - sheet.y) / sheet.height;
        if (fraction >= 0 && fraction <= 1) onGuide(axis, fraction * total);
      }}>
        {ticks.map(({ at, label }) => <span key={at} style={horizontal ? { left: at } : { top: at }}>{label}</span>)}
      </div>;
    })}
    <b>{unit}</b>
  </div>;
}
