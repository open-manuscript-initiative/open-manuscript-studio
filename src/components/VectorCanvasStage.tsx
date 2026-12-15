import { useEffect, useState, type PointerEventHandler, type ReactNode, type Ref } from 'react';
import { getVectorEditingCopy } from '../i18n/vectorEditing';
import { applyVectorDefinitionEdit, type VectorDefinitionEdit } from '../services/vectorDefinitions';
import type { VectorDocumentView } from '../services/vectorDocumentEditing';
import type { VectorGuide, VectorPoint, VectorSnapContext } from '../services/vectorDrawingTools';

export interface VectorCanvasProps {
  view: VectorDocumentView; locale: string;
  zoom: number; setZoom(value: number): void;
  grid: { x: number[]; y: number[] }; guides: VectorGuide[];
  snapping: VectorSnapContext; snapObjects: boolean; snapNodes: boolean;
  onExit(svg?: string): void;
}

// Parse at most one draft per frame. A stale image may remain visible during
// fast gestures, but only a preview for the current command can be applied.
export function useVectorPreview(source: string, command: VectorDefinitionEdit | null) {
  const [preview, setPreview] = useState<{ command: typeof command; svg: string; url: string }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const svg = command === null ? source : applyVectorDefinitionEdit(source, command);
        const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        setPreview({ command, svg, url }); setFailed(false);
      } catch { setFailed(true); }
    });
    return () => cancelAnimationFrame(frame);
  }, [source, command]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  return { preview, failed };
}

export function VectorCanvasZoom({ locale, zoom, setZoom, disabled }: Pick<VectorCanvasProps, 'locale' | 'zoom' | 'setZoom'> & { disabled: boolean }) {
  const editor = getVectorEditingCopy(locale);
  return <label className="vector-zoom">{editor.zoom}<select disabled={disabled} value={zoom}
    onChange={event => setZoom(Number(event.target.value))}>
    {[0.5, 1, 1.5, 2, 4, 8].map(n => <option key={n} value={n}>{n * 100}%</option>)}
  </select></label>;
}

// Size 100% to the available work surface on both axes, including portrait
// artboards. The editable image and the interaction overlay scale together.
export function vectorCanvasStyle(view: VectorDocumentView, zoom: number) {
  const ratio = view.width / view.height;
  return { width: 'min(' + zoom * 100 + '%, ' + ratio * zoom * 100 + 'cqh)', aspectRatio: ratio };
}

export function VectorCanvasStage({ canvas, view, locale, grid, guides, zoom, url, move, end, snapped, children }:
  Pick<VectorCanvasProps, 'view' | 'locale' | 'grid' | 'guides' | 'zoom'> & {
    canvas: Ref<SVGSVGElement>; url?: string; snapped: VectorPoint | null;
    move: PointerEventHandler<SVGSVGElement>; end: PointerEventHandler<SVGSVGElement>; children: ReactNode;
  }) {
  const editor = getVectorEditingCopy(locale);
  const box = view.viewBox, unit = Math.max(box.width, box.height) / (180 * zoom);
  return <div className="vector-editor-canvas-scroll">
    <div className="vector-editor-canvas" style={vectorCanvasStyle(view, zoom)}>
      {url ? <img src={url} alt="" draggable={false} /> : null}
      <svg ref={canvas} viewBox={[box.x, box.y, box.width, box.height].join(' ')}
        preserveAspectRatio={view.preserveAspectRatio} role="application" aria-label={editor.canvas} tabIndex={0}
        onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
        <g className="vector-grid" pointerEvents="none">
          {grid.x.map(x => <line key={'x' + x} x1={x} y1={box.y} x2={x} y2={box.y + box.height} vectorEffect="non-scaling-stroke" />)}
          {grid.y.map(y => <line key={'y' + y} x1={box.x} y1={y} x2={box.x + box.width} y2={y} vectorEffect="non-scaling-stroke" />)}
        </g>
        {guides.map(g => <line className="vector-guide" key={g.id} pointerEvents="none" vectorEffect="non-scaling-stroke"
          x1={g.axis === 'x' ? g.position : box.x} y1={g.axis === 'y' ? g.position : box.y}
          x2={g.axis === 'x' ? g.position : box.x + box.width} y2={g.axis === 'y' ? g.position : box.y + box.height} />)}
        {children}
        {snapped ? <circle className="vector-snap-indicators" cx={snapped.x} cy={snapped.y}
          pointerEvents="none" r={unit * 3} vectorEffect="non-scaling-stroke" /> : null}
      </svg>
    </div>
  </div>;
}

// Keep partial input such as a leading minus or fractional separator while typing.
export function VectorCoordinate({ value, onEdit }: { value: number; onEdit(value: number): void }) {
  const [text, setText] = useState<string | null>(null);
  return <input type="number" step="any" value={text ?? Number(value.toPrecision(12))}
    onChange={event => {
      setText(event.target.value);
      if (Number.isFinite(event.target.valueAsNumber)) onEdit(event.target.valueAsNumber);
    }}
    onBlur={() => setText(null)}
    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />;
}
