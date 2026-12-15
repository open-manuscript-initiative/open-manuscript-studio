import { inkCopy } from '../i18n/manuscriptInk';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import {
  AlignStartHorizontal, Blend, Blocks, CaseSensitive, Circle, ClipboardPaste, Copy, Eye, EyeOff, Grid3X3, Ruler, Scissors, Layers, Lock, Minus, MousePointer2, Palette, Pipette, Pencil, PenTool, Shapes, SlidersHorizontal, Square, Spline, Type, Unlock,
} from 'lucide-react';
import { getVectorLayoutCopy } from '../i18n/vectorLayout';
import { ArrangeControls, GapIndicator, LibraryControls } from './VectorLayoutControls';
import { getVectorEffectsCopy } from '../i18n/vectorEffects';
import { useEffectsPreview, VectorEffectsControls } from './VectorEffectsControls';
import { textLengthInUnits } from '../services/vectorTypography';
import { getVectorTypographyCopy } from '../i18n/vectorTypography';
import { GlyphControls, LetterControls, outlinedGroup } from './VectorTypographyControls';
import { getVectorShapeCopy } from '../i18n/vectorShapes';
import { ArrowControls, ShapeControls, SimplifyControls, type SimplifyPreview } from './VectorShapeControls';
import { getSwatchCopy } from '../i18n/publicationSwatches';
import { solidRgb } from '../model/publicationSwatches';
import { PublicationSwatches } from './PublicationSwatches';
import { sampleArtwork } from './sampleArtwork';
import { readVectorClipboard, writeVectorClipboard } from '../app/vectorClipboard';
import type { VectorArtboard } from '../model/imageEditing';
import { drawingScale, pixelsPerUnit, type DrawingUnit, type FrameSize } from '../services/vectorMeasurements';
import { VectorArtboardControls, VectorRulers } from './VectorArtboardControls';
import { ArtworkTool, ArtworkWorkspace } from './ArtworkWorkspace';
import { getImageEditingCopy } from '../i18n/imageEditing';
import { VectorCanvasZoom, vectorCanvasStyle } from './VectorCanvasStage';
import {
  applyVectorDocumentEdit, copyVectorObjects, pasteVectorObjects, resizeVectorArtboard, inspectVectorDocument, invertVectorMatrix, readVectorPath,
  serializeVectorPath, transformVectorPoint,
  type VectorBounds, type VectorDocumentEdit, type VectorElementInfo, type VectorPathSegment,
} from '../services/vectorDocumentEditing';
import {
  adjustVectorPenHandle, buildVectorPenPath, collectVectorSnapTargets, snapVectorPoint, snapVectorTranslation, vectorBoundsFromPoints,
  vectorGridLines, vectorMarqueeSelection, vectorPenAnchor, vectorResizeTransform,
  type VectorGuide, type VectorPenAnchor, type VectorResizeCorner, type VectorSnapContext, type VectorSnapIndicator, type VectorSnapTargets,
} from '../services/vectorDrawingTools';
import {
  bezierJunction, canCreateHandles, createBezierHandles, cubicFromEdge, handleMetrics, handlePosition,
  moveBezierHandle, pairedHandles, type HandleMode, type HandleSide,
} from '../services/vectorBezierHandles';
import { placeVectorNodes, removeVectorNodes, vectorNodeLayout, vectorNodesInBox, type NodePlacement } from '../services/vectorNodeSelection';
import { getVectorEditingCopy } from '../i18n/vectorEditing';
import { checkEffectCanvas } from '../services/vectorEffectGeometry';
import { VectorGradientCanvas, type GradientPanel, type GradientSession } from './VectorGradientCanvas';
import { gradientSpace } from '../services/vectorGradientGeometry';
import { VectorEffectCanvas, type VectorEffectSession } from './VectorEffectCanvas';
import { VectorDefinitionControls } from './VectorDefinitionControls';
import { VectorPathCanvas, type PathSession } from './VectorPathCanvas';
import { VectorPathOperationControls } from './VectorPathOperationControls';
import './vector-artwork-editor.css';

type Point = { x: number; y: number };
type Tool = 'eyedropper' | 'select' | 'nodes' | 'pen' | 'freehand';
type Handle = { index: number; point: 'end' | HandleSide };
const handleSides = ['incoming', 'outgoing'] as const;
interface Gesture {
  kind: 'move' | 'node' | 'freehand' | 'pen' | 'marquee' | 'node-marquee' | 'guide' | 'resize' | 'rotate';
  pointerId: number; start: Point; base: string; output: string;
  ids: string[]; element?: VectorElementInfo; handle?: Handle; points?: Point[];
  source: string; parentId?: string; bounds?: VectorBounds; targets?: VectorSnapTargets;
  lastClient?: Point; nodeIndices?: number[];
  penHandle?: { index: number; side: 'incoming' | 'outgoing' };
  penBefore?: VectorPenAnchor[]; guideId?: string; guidesBefore?: VectorGuide[];
  corner?: VectorResizeCorner; additive?: boolean;
}
interface Props {
  value: string; locale: string; disabled: boolean; tracing?: ReactNode;
  frame?: FrameSize;
  scan?: { width: number; height: number; url?: string; enabled: boolean;
    region?: { x: number; y: number; width: number; height: number } };
  initialRegion?: { x: number; y: number; width: number; height: number };
  onChange(svg: string, group?: string | null, board?: VectorArtboard): void;
  onEndGroup(): void; onPendingChange(pending: boolean): void;
}

/** SVG is displayed in an isolated image. Only our own controls enter the page DOM. */
export function VectorArtworkEditor({ value, frame, scan, initialRegion, locale, disabled, tracing, onChange, onEndGroup, onPendingChange }: Props) {
  const copy = getVectorEditingCopy(locale);
  const ink = inkCopy(locale);
  const [showScan, setShowScan] = useState(scan?.enabled ?? false);
  const [pathOpacity, setPathOpacity] = useState(65);
  const [measure, setMeasure] = useState<DrawingUnit>(frame ? 'mm' : 'px');
  const [rulers, setRulers] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 3500);
    return () => clearTimeout(timer);
  }, [copied]);
  const [effectSession, setEffectSession] = useState<VectorEffectSession | GradientSession | PathSession | null>(null);
  const [gradientPanel, setGradientPanel] = useState<GradientPanel>();
  const [layersOpen, setLayersOpen] = useState(true);
  const [tool, setTool] = useState<Tool>('select');
  const typography = getVectorTypographyCopy(locale);
  const layout = getVectorLayoutCopy(locale);
  const arrangement = useRef<HTMLDetailsElement>(null);
  const library = useRef<HTMLDetailsElement>(null);
  const [spacing, setSpacing] = useState(true);
  const typePanel = useRef<HTMLDetailsElement>(null);
  const glyphPanel = useRef<HTMLDivElement>(null);
  const shapePanel = useRef<HTMLDetailsElement>(null);
  const shapes = getVectorShapeCopy(locale);
  const [proposal, setProposal] = useState<SimplifyPreview>();
  const palettePanel = useRef<HTMLDetailsElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const colors = getSwatchCopy(locale);
  const [channel, setChannel] = useState<'fill' | 'stroke'>('fill');
  const [sampled, setSampled] = useState('#000000');
  const [emptySample, setEmptySample] = useState(false);
  const sampling = tool === 'eyedropper';
  const [selected, setSelected] = useState<string[]>([]);
  const [nodeIndex, setPrimaryNode] = useState(0);
  const [nodeGroup, setNodeGroup] = useState<number[]>([]);
  const handleInput = useRef<{ group: string; svg: string; path: VectorPathSegment[] } | null>(null);
  const [handleMode, setHandleMode] = useState<HandleMode>('free');
  const [addNodes, setAddNodes] = useState(false);
  function setNodeIndex(index: number) { setPrimaryNode(index); setNodeGroup([]); }
  const [draft, setDraft] = useState<string | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [pen, setPen] = useState<VectorPenAnchor[]>([]);
  const penRef = useRef(pen);
  const penBase = useRef<{ svg: string; source: string; parentId?: string; targets: VectorSnapTargets } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [operation, setOperation] = useState<'font' | 'boolean' | null>(null);
  const [pathOperationPending, setPathOperationPending] = useState(false);
  const [error, setError] = useState('');
  const [url, setUrl] = useState('');
  const [region] = useState(initialRegion);
  const [zoom, setZoom] = useState(() => region ?
    [8, 4, 2, 1.5].find(n => n * Math.max(region.width, region.height) <= .95) ?? 1 : 1);
  const [angle, setAngle] = useState(0);
  const [skewX, setSkewX] = useState(0), [skewY, setSkewY] = useState(0);
  const [font, setFont] = useState<{ bytes: Uint8Array; name: string } | null>(null);
  const [pathData, setPathData] = useState('');
  const [activeLayer, setActiveLayer] = useState<string | null>(null);
  const [layerName, setLayerName] = useState('');
  const [renameText, setRenameText] = useState('');
  const [targetLayer, setTargetLayer] = useState<string | null>(null);
  const [showGrid, setShowGrid] = useState(false), [showGuides, setShowGuides] = useState(true);
  const [snapEnabled, setSnapEnabled] = useState(false);
  const [snapGrid, setSnapGrid] = useState(true), [snapGuides, setSnapGuides] = useState(true);
  const [snapObjects, setSnapObjects] = useState(true), [snapNodes, setSnapNodes] = useState(true);
  const [gridSpacing, setGridSpacing] = useState(10), [snapTolerance, setSnapTolerance] = useState(8);
  const [guides, setGuides] = useState<VectorGuide[]>([]);
  const [guideAxis, setGuideAxis] = useState<'x' | 'y'>('x'), [guidePosition, setGuidePosition] = useState(0);
  const guideSequence = useRef(0);
  const [snapIndicators, setSnapIndicators] = useState<VectorSnapIndicator[]>([]);
  const [marquee, setMarquee] = useState<VectorBounds | null>(null);
  const [penHover, setPenHover] = useState<Point | null>(null);
  const overlay = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    if (!region) return;
    const frame = requestAnimationFrame(() => {
      const canvas = overlay.current?.parentElement, scroll = canvas?.parentElement;
      if (!canvas || !scroll) return;
      scroll.scrollLeft = canvas.clientWidth * (region.x + region.width / 2) - scroll.clientWidth / 2;
      scroll.scrollTop = canvas.clientHeight * (region.y + region.height / 2) - scroll.clientHeight / 2;
    });
    return () => cancelAnimationFrame(frame);
  }, [region]);
  const gesture = useRef<Gesture | null>(null);
  const pendingController = useRef<AbortController | null>(null);
  const operationSource = useRef<string | null>(null);
  const fontReadGeneration = useRef(0);
  const valueRef = useRef(value), disabledRef = useRef(disabled);
  valueRef.current = value; disabledRef.current = disabled;
  const inspection = useMemo(() => {
    try { return { view: inspectVectorDocument(draft ?? value), error: '' }; }
    catch { return { view: null, error: copy.unsupportedEdit }; }
  }, [draft, value, copy.unsupportedEdit]);
  const view = inspection.view;
  useEffect(() => {
    if (gradientPanel && (gradientPanel.source !== view?.svg || selected.length !== 1 || selected[0] !== gradientPanel.id))
      setGradientPanel(undefined);
  }, [gradientPanel, view, selected]);
  const picked = selectionRoots(view?.elements ?? [], selected);
  const first = picked.length === 1 ? picked[0] : undefined;
  const lettering = outlinedGroup(view?.elements ?? [], first);
  const bounds = combinedBounds(picked);
  const node = first?.path?.[nodeIndex];
  const pathLength = first?.path?.length;
  const nodeLayout = useMemo(() => vectorNodeLayout(first?.path ?? []), [first?.path]);
  const activeNode = nodeLayout.canonical[nodeIndex] ?? -1;
  const selectedNodes = new Set<number>();
  if (activeNode >= 0) selectedNodes.add(activeNode);
  if (tool === 'nodes') for (const index of nodeGroup) {
    const current = nodeLayout.canonical[index];
    if (current !== undefined && current >= 0) selectedNodes.add(current);
  }
  const multipleNodes = selectedNodes.size > 1;
  const junction = tool === 'nodes' && first?.path && !multipleNodes ? bezierJunction(first.path, nodeIndex) : undefined;
  const paired = junction && pairedHandles(junction);
  const nodeTopology = first?.path?.map(segment => segment.command).join('');
  useEffect(() => { setNodeGroup([]); setAddNodes(false); }, [first?.id, nodeTopology, tool]);
  const waiting = operation !== null;
  const drawing = points.length > 0 || pen.length > 0;
  const protectedSelection = hasProtectedSelection(view?.elements ?? [], picked);
  const fxCopy = getVectorEffectsCopy(locale);
  const fxDisabled = disabled || waiting || dragging || drawing || pathOperationPending || protectedSelection || !!effectSession;
  const fx = useEffectsPreview(view?.svg, first, fxDisabled);
  const baseBlocked = disabled || waiting || dragging || drawing || !!fx.draft;
  const blocked = baseBlocked || pathOperationPending;
  const contentBlocked = blocked || protectedSelection;
  const artwork = useMemo(() => {
    const values = new Set<string>();
    for (const item of view?.elements ?? []) {
      for (const key of ['fill', 'stroke']) {
        const rgb = solidRgb(styleValue(item, key, ''));
        if (rgb) values.add(rgb);
      }
    }
    return [...values];
  }, [view]);
  const currentRgb = picked.length ? solidRgb(styleValue(picked[0]!, channel, channel === 'fill' ? '#000000' : 'none')) : sampled;
  useEffect(() => { if (contentBlocked && sampling) setTool('select'); }, [contentBlocked, sampling]);
  const preview = !contentBlocked && proposal && proposal.source === view?.svg && proposal.id === first?.id ? proposal : undefined;
  useEffect(() => { setProposal(undefined); }, [value, first?.id, measure, disabled]);
  const pending = !!preview || !!effectSession || !!fx.draft || dragging || waiting || drawing || pathOperationPending;
  const layers = view?.elements.filter(element => element.isLayer) ?? [];
  const drawingLayer = activeLayer ? layers.find(element => element.id === activeLayer) : undefined;
  const drawingLayerAvailable = !activeLayer || !!drawingLayer && !drawingLayer.hidden && !drawingLayer.locked;
  const defaultGuidePosition = view ? (guideAxis === 'x' ? view.viewBox.x + view.viewBox.width / 2 : view.viewBox.y + view.viewBox.height / 2) : undefined;

  useEffect(() => {
    if (effectSession && (disabled || effectSession.source !== value)) setEffectSession(null);
  }, [value, disabled, effectSession]);
  useEffect(() => { onPendingChange(pending); return () => onPendingChange(false); }, [pending, onPendingChange]);
  useEffect(() => () => { pendingController.current?.abort(); fontReadGeneration.current++; }, []);
  // Commit a replacement image in the same frame that revokes the previous
  // URL. A drag ending on the last preview should keep that preview alive.
  const canvasSvg = fx.preview ?? view?.svg;
  useLayoutEffect(() => {
    if (!canvasSvg) { setUrl(''); return; }
    const next = URL.createObjectURL(new Blob([canvasSvg], { type: 'image/svg+xml' }));
    setUrl(next); return () => URL.revokeObjectURL(next);
  }, [canvasSvg]);
  useEffect(() => {
    setPathData(first?.attributes.d ?? '');
    if (pathLength !== undefined && nodeIndex >= pathLength) setNodeIndex(Math.max(0, pathLength - 1));
  }, [first?.attributes.d, first?.id, pathLength, nodeIndex]);
  useEffect(() => { setRenameText(first?.label ?? ''); }, [first?.id, first?.label]);
  useEffect(() => {
    if (defaultGuidePosition !== undefined) setGuidePosition(defaultGuidePosition);
  }, [defaultGuidePosition]);
  useEffect(() => {
    if (activeLayer && !view?.elements.some(element => element.id === activeLayer && element.isLayer)) setActiveLayer(null);
    if (targetLayer && !view?.elements.some(element => element.id === targetLayer && element.isLayer)) setTargetLayer(null);
  }, [activeLayer, targetLayer, view]);
  useEffect(() => {
    if (!disabled) return;
    pendingController.current?.abort(); pendingController.current = null; operationSource.current = null;
    const current = gesture.current; gesture.current = null;
    if (current?.guidesBefore) setGuides(current.guidesBefore);
    if (current && overlay.current?.hasPointerCapture(current.pointerId)) overlay.current.releasePointerCapture(current.pointerId);
    fontReadGeneration.current++;
    penRef.current = []; penBase.current = null;
    setDraft(null); setPoints([]); setPen([]); setPenHover(null); setDragging(false); setOperation(null); setMarquee(null); setSnapIndicators([]);
  }, [disabled]);
  useEffect(() => {
    if (operationSource.current !== null && operationSource.current !== value) {
      pendingController.current?.abort(); pendingController.current = null; operationSource.current = null; setOperation(null);
    }
    // A gesture or unfinished path may outlive an external document revision.
    // Never let its captured SVG overwrite the newer artwork on pointer-up.
    if ((!gesture.current || gesture.current.source === value) && (!penBase.current || penBase.current.source === value)) return;
    const current = gesture.current; gesture.current = null;
    if (current?.guidesBefore) setGuides(current.guidesBefore);
    if (current && overlay.current?.hasPointerCapture(current.pointerId)) overlay.current.releasePointerCapture(current.pointerId);
    penBase.current = null; penRef.current = [];
    setDraft(null); setPoints([]); setPen([]); setPenHover(null); setDragging(false); setMarquee(null); setSnapIndicators([]);
  }, [value]);

  function report(failure: unknown) {
    const code = failure && typeof failure === 'object' && 'code' in failure ? failure.code : '';
    setError(code === 'unsupported-source' ? copy.unsupportedEdit : copy.error);
  }
  function commit(command: VectorDocumentEdit, group: string | null = null) {
    if (!view || blocked) return;
    try {
      const svg = applyVectorDocumentEdit(view.svg, command);
      const next = inspectVectorDocument(svg);
      if (command.type === 'add' || command.type === 'symbol-place' || command.type === 'duplicate' || command.type === 'group' || command.type === 'layer-add') {
        const previous = new Set(view.elements.map(element => element.id));
        const created = next.elements.filter(element => !previous.has(element.id));
        setSelected(command.type === 'group' ? created.filter(element => element.tag === 'g').map(element => element.id)
          : created.filter(element => !created.some(parent => parent.id === element.parentId)).map(element => element.id));
        if (command.type === 'layer-add') { setActiveLayer(created.find(element => element.isLayer)?.id ?? null); setLayerName(''); }
      } else setSelected(current => current.filter(id => next.elements.some(element => element.id === id)));
      if (command.type === 'layer-role') setActiveLayer(containingLayer(next.elements, command.id));
      onChange(svg, group); setError(''); return { svg, next };
    } catch (failure) {
      if (command.type.startsWith('symbol-') || command.type === 'pattern' || command.type === 'arrange') setError(layout.error);
      else report(failure);
    }
  }
  function choose(id: string, additive = false) {
    if (blocked) return;
    setSelected(current => additive ? current.includes(id) ? current.filter(value => value !== id) : [...current, id] : [id]);
    setActiveLayer(containingLayer(view?.elements ?? [], id));
    setNodeIndex(0); setError(''); onEndGroup();
  }
  function changePen(anchors: VectorPenAnchor[]) { penRef.current = anchors; setPen(anchors); }
  // A square on paper can require different X and Y steps in SVG units.
  const paper = view ? drawingScale(view, 'px') : undefined;
  function snapContext(targets?: VectorSnapTargets, bypass = false, excludedGuide?: string): VectorSnapContext {
    const matrix = overlay.current?.getScreenCTM();
    return { enabled: snapEnabled, bypass, tolerancePx: snapTolerance,
      scaleX: matrix ? Math.hypot(matrix.a, matrix.b) : 1, scaleY: matrix ? Math.hypot(matrix.c, matrix.d) : 1,
      ...(snapGrid && paper ? { grid: { spacing: paper.local('width', gridSpacing), spacingY: paper.local('height', gridSpacing),
        origin: { x: paper.local('x', 0), y: paper.local('y', 0) } } } : {}),
      ...(snapGuides && showGuides ? { guides: guides.filter(guide => guide.id !== excludedGuide) } : {}), targets };
  }
  function targets(ids: string[] = [], handle?: Handle, indices?: number[]): VectorSnapTargets {
    return collectVectorSnapTargets(view?.elements ?? [], { excludeIds: ids, spacing: snapEnabled && spacing && !!ids.length && !handle, bounds: snapObjects, nodes: snapNodes,
      ...(handle && first ? { editingNode: { id: first.id, index: handle.index, indices } } : {}) });
  }
  function beginGesture(event: PointerEvent<SVGElement>, next: Gesture) {
    if (next.kind === 'pen' || next.kind === 'node') next.lastClient = { x: event.clientX, y: event.clientY };
    gesture.current = next; setDragging(true); setPenHover(null); onEndGroup();
    overlay.current?.setPointerCapture(event.pointerId);
  }
  function cancelDrawing() {
    const current = gesture.current;
    gesture.current = null;
    if (current?.guidesBefore) setGuides(current.guidesBefore);
    if (current && overlay.current?.hasPointerCapture(current.pointerId)) overlay.current.releasePointerCapture(current.pointerId);
    penBase.current = null; changePen([]); setPoints([]); setPenHover(null); setDraft(null);
    setDragging(false); setMarquee(null); setSnapIndicators([]); onEndGroup();
  }
  function pointAt(clientX: number, clientY: number): Point | null {
    const matrix = overlay.current?.getScreenCTM();
    if (!matrix) return null;
    try {
      const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
      return Number.isFinite(point.x) && Number.isFinite(point.y) ? { x: point.x, y: point.y } : null;
    } catch { return null; }
  }
  function hitAt(point: Point) {
    const screen = snapContext(), tolerance = 5 / Math.min(screen.scaleX, screen.scaleY);
    return [...(view?.elements ?? [])].reverse().find(element => {
      if (element.hidden || element.locked || element.isLayer) return false;
      const b = element.bounds;
      return point.x >= b.x - tolerance && point.x <= b.x + b.width + tolerance
        && point.y >= b.y - tolerance && point.y <= b.y + b.height + tolerance;
    });
  }
  function selectNodes(indices: number[], primary = indices[0]) {
    if (primary === undefined) return;
    setPrimaryNode(primary); setNodeGroup(indices); setError(''); onEndGroup();
  }
  function toggleNode(index: number) {
    const next = new Set(selectedNodes);
    if (!next.has(index)) { next.add(index); selectNodes([...next], index); }
    else if (next.size > 1) { next.delete(index); selectNodes([...next]); }
  }
  function selectContour() {
    const origin = nodeLayout.origins[nodeIndex];
    const contour = nodeLayout.anchors.filter(i => nodeLayout.origins[i] === origin);
    selectNodes(contour, activeNode >= 0 ? nodeIndex : contour[0]);
  }
  function selectAllNodes() {
    selectNodes(nodeLayout.anchors, activeNode >= 0 ? nodeIndex : nodeLayout.anchors[0]);
  }
  function start(event: PointerEvent<SVGSVGElement>, handle?: Handle) {
    if (!view || disabled || waiting || fx.draft || pathOperationPending || dragging || event.button !== 0) return;
    const point = pointAt(event.clientX, event.clientY);
    if (!point) return;
    event.preventDefault(); event.stopPropagation();
    overlay.current?.focus({ preventScroll: true });
    const base = { pointerId: event.pointerId, base: view.svg, output: view.svg, source: value,
      ...(activeLayer ? { parentId: activeLayer } : {}) };
    if (tool === 'pen' || tool === 'freehand') {
      if (!drawingLayerAvailable) { setError(copy.layerUnavailable); return; }
      if (tool === 'pen' && penRef.current.length >= 4000) { setError(copy.drawingLimit); return; }
      try {
        const magnets = penBase.current?.targets ?? targets();
        const snapped = snapVectorPoint(point, snapContext(magnets, event.altKey));
        setSnapIndicators(snapped.indicators);
        if (tool === 'pen') {
          const before = penRef.current;
          if (!before.length) penBase.current = { svg: view.svg, source: value, parentId: base.parentId, targets: magnets };
          changePen([...before, vectorPenAnchor(snapped.point)]);
          beginGesture(event, { ...base, kind: 'pen', start: snapped.point, ids: [], penBefore: before, targets: magnets });
        } else {
          beginGesture(event, { ...base, kind: 'freehand', start: snapped.point, ids: [], points: [snapped.point], targets: magnets });
          setPoints([snapped.point]);
        }
      } catch (failure) { report(failure); }
      return;
    }
    let ids = selected, nodeIndices: number[] | undefined;
    const additiveNodes = addNodes || event.shiftKey || event.ctrlKey || event.metaKey;
    if (handle && first?.path) {
      if (handle.point === 'end') {
        if (additiveNodes) { toggleNode(handle.index); return; }
        nodeIndices = selectedNodes.has(handle.index) ? [...selectedNodes] : [handle.index];
        selectNodes(nodeIndices, handle.index);
      }
    } else if (tool === 'nodes' && first?.path && !protectedSelection) {
      setMarquee(vectorBoundsFromPoints(point, point));
      beginGesture(event, { ...base, kind: 'node-marquee', start: point, ids, element: first,
        nodeIndices: additiveNodes ? [...selectedNodes] : [] });
      return;
    } else {
      const hit = hitAt(point);
      if (!hit) {
        const additive = event.shiftKey || event.ctrlKey || event.metaKey;
        if (!additive) setSelected([]);
        setMarquee(vectorBoundsFromPoints(point, point));
        beginGesture(event, { ...base, kind: 'marquee', start: point, ids: additive ? selected : [], additive });
        return;
      }
      if (event.shiftKey || event.ctrlKey || event.metaKey) { choose(hit.id, true); return; }
      ids = selected.includes(hit.id) ? selected : [hit.id];
      setSelected(ids); setNodeIndex(0); setActiveLayer(containingLayer(view.elements, hit.id));
    }
    const roots = selectionRoots(view.elements, ids);
    if (!ids.length || hasProtectedSelection(view.elements, roots)) return;
    beginGesture(event, { ...base, kind: handle ? 'node' : 'move', start: point, ids,
      bounds: combinedBounds(roots) ?? undefined, targets: targets(ids, handle, nodeIndices), nodeIndices,
      ...(handle && first ? { handle, element: first } : {}) });
  }
  function startPenHandle(event: PointerEvent<SVGCircleElement>, index: number, side: 'incoming' | 'outgoing') {
    event.stopPropagation();
    const base = penBase.current, anchor = penRef.current[index];
    if (!base || !anchor || disabled || waiting || fx.draft || dragging || event.button !== 0 || base.source !== value) return;
    event.preventDefault(); overlay.current?.focus({ preventScroll: true });
    beginGesture(event, { kind: 'pen', pointerId: event.pointerId, start: anchor, base: base.svg,
      output: base.svg, source: base.source, ids: [], penBefore: penRef.current, penHandle: { index, side }, targets: base.targets });
  }
  function startTransform(event: PointerEvent<SVGElement>, corner: VectorResizeCorner | 'rotate') {
    if (!view || !bounds || contentBlocked || event.button !== 0) return;
    const point = pointAt(event.clientX, event.clientY);
    if (!point) return;
    event.preventDefault(); event.stopPropagation(); overlay.current?.focus({ preventScroll: true });
    beginGesture(event as unknown as PointerEvent<SVGSVGElement>, { kind: corner === 'rotate' ? 'rotate' : 'resize',
      pointerId: event.pointerId, start: point, base: view.svg, output: view.svg, source: value,
      ids: selected, bounds, targets: targets(selected), ...(corner === 'rotate' ? {} : { corner }) });
  }
  function startGuide(event: PointerEvent<SVGLineElement>, guide: VectorGuide) {
    if (event.altKey || blocked || !view || event.button !== 0) return;
    const point = pointAt(event.clientX, event.clientY);
    if (!point) return;
    event.preventDefault(); event.stopPropagation(); overlay.current?.focus({ preventScroll: true });
    beginGesture(event as unknown as PointerEvent<SVGSVGElement>, { kind: 'guide', pointerId: event.pointerId,
      start: point, base: view.svg, output: view.svg, source: value, ids: [], guideId: guide.id, guidesBefore: guides, targets: targets() });
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const current = gesture.current, point = pointAt(event.clientX, event.clientY);
    if (!point || disabled) return;
    if (!current) {
      if (tool === 'pen' && penRef.current.length && penBase.current) {
        try {
          if (event.target instanceof SVGCircleElement) {
            setPenHover(event.target.dataset.penAnchor === '0' ? penRef.current[0]! : null);
            setSnapIndicators([]); return;
          }
          const snapped = snapVectorPoint(point, snapContext(penBase.current.targets, event.altKey));
          setPenHover(snapped.point); setSnapIndicators(snapped.indicators);
        } catch (failure) { report(failure); }
      }
      return;
    }
    if (current.pointerId !== event.pointerId || current.source !== valueRef.current) return;
    try {
      if (current.kind === 'pen') {
        current.lastClient = { x: event.clientX, y: event.clientY };
        const screen = snapContext(current.targets, event.altKey);
        const distance = Math.hypot((point.x - current.start.x) * screen.scaleX, (point.y - current.start.y) * screen.scaleY);
        const snapped = event.shiftKey ? { point, indicators: [] } : snapVectorPoint(point, screen);
        const endpoint = distance >= 3 ? snapped.point : undefined;
        const before = current.penBefore ?? [];
        if (current.penHandle) {
          const { index, side } = current.penHandle;
          const changed = adjustVectorPenHandle(before[index]!, side, endpoint, event.shiftKey, event.ctrlKey || event.metaKey);
          changePen(before.map((anchor, i) => i === index ? changed : anchor));
        } else changePen([...before, vectorPenAnchor(current.start, endpoint, event.shiftKey)]);
        setSnapIndicators(snapped.indicators);
      } else if (current.kind === 'marquee' || current.kind === 'node-marquee') setMarquee(vectorBoundsFromPoints(current.start, point));
      else if (current.kind === 'guide') {
        const source = current.guidesBefore?.find(guide => guide.id === current.guideId);
        if (!source) return;
        const snapped = snapVectorPoint(point, snapContext(current.targets, event.altKey, source.id));
        setGuides(previous => previous.map(guide => guide.id === source.id ? { ...guide, position: snapped.point[source.axis] } : guide));
        setSnapIndicators(snapped.indicators.filter(indicator => indicator.kind === 'node' || indicator.axis === source.axis));
      } else if (current.points) {
        setSnapIndicators([]);
        const previous = current.points.at(-1)!;
        if (current.points.length < 4000 && Math.hypot(point.x - previous.x, point.y - previous.y) > 0.5) {
          current.points.push(point); setPoints([...current.points]);
        }
      } else {
        let command: VectorDocumentEdit;
        if (current.kind === 'node' && current.handle && current.element) {
          current.lastClient = { x: event.clientX, y: event.clientY };
          const { element, handle, nodeIndices } = current;
          if (!element.path) return;
          const dx = point.x - current.start.x, dy = point.y - current.start.y;
          if (!dx && !dy) {
            current.output = current.base; setDraft(null); setSnapIndicators([]); return;
          }
          const side = handle.point;
          const joint = side === 'end' ? undefined : bezierJunction(element.path, handle.index);
          const target = side === 'end' ? element.path[handle.index] : joint?.[side]?.control?.position;
          if (!target) return;
          const origin = transformVectorPoint(element.matrix, target.x!, target.y!);
          const constrain = side !== 'end' && event.shiftKey;
          const snapped = snapVectorPoint({ x: origin.x + dx, y: origin.y + dy }, snapContext(current.targets, event.altKey || constrain));
          if (side === 'end' && nodeIndices) {
            const segments = placeVectorNodes(element.path, element.matrix, nodeIndices, {
              type: 'move', dx: snapped.point.x - origin.x, dy: snapped.point.y - origin.y,
            });
            command = { type: 'path', id: element.id, segments };
          } else if (side !== 'end' && joint) {
            const local = transformVectorPoint(invertVectorMatrix(element.matrix), snapped.point.x, snapped.point.y);
            const mode = event.ctrlKey || event.metaKey || !pairedHandles(joint) ? 'free' : handleMode;
            command = { type: 'path', id: element.id,
              segments: moveBezierHandle(element.path, handle.index, side, local, mode, element.matrix, constrain) };
          } else return;
          setSnapIndicators(snapped.indicators);
        } else if (current.kind === 'resize' && current.bounds && current.corner) {
          const snapped = snapVectorPoint(point, snapContext(current.targets, event.altKey || event.shiftKey));
          command = { type: 'transform', ids: current.ids, ...vectorResizeTransform(current.bounds, current.corner, snapped.point, event.shiftKey) };
          setSnapIndicators(snapped.indicators);
        } else if (current.kind === 'rotate' && current.bounds) {
          const centerX = current.bounds.x + current.bounds.width / 2, centerY = current.bounds.y + current.bounds.height / 2;
          let rotation = (Math.atan2(point.y - centerY, point.x - centerX) - Math.atan2(current.start.y - centerY, current.start.x - centerX)) * 180 / Math.PI;
          if (event.shiftKey) rotation = Math.round(rotation / 15) * 15;
          command = { type: 'transform', ids: current.ids, rotation, centerX, centerY }; setSnapIndicators([]);
        } else if (current.bounds) {
          const snapped = snapVectorTranslation(current.bounds, { x: point.x - current.start.x, y: point.y - current.start.y }, snapContext(current.targets, event.altKey));
          command = { type: 'transform', ids: current.ids, translateX: snapped.delta.x, translateY: snapped.delta.y }; setSnapIndicators(snapped.indicators);
        } else return;
        current.output = applyVectorDocumentEdit(current.base, command);
        setDraft(current.output);
      }
    } catch (failure) {
      if (current.kind === 'node') { current.output = current.base; setDraft(null); setSnapIndicators([]); }
      report(failure);
    }
  }
  function finish(event: PointerEvent<SVGSVGElement>, cancel = false) {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const abandon = cancel || disabledRef.current || current.source !== valueRef.current;
    // A browser can coalesce the final move. Use the actual release position,
    // but do not mirror an independent handle when it was only clicked.
    const last = current.lastClient;
    if (!abandon && last && (last.x !== event.clientX || last.y !== event.clientY)) move(event);
    gesture.current = null;
    if (current.kind === 'pen') {
      if (abandon) changePen(current.penBefore ?? []);
      if (!penRef.current.length) penBase.current = null;
    } else if (current.kind === 'guide') {
      if (abandon && current.guidesBefore) setGuides(current.guidesBefore);
    } else if (!abandon && current.kind === 'node-marquee' && current.element?.path) {
      const end = pointAt(event.clientX, event.clientY);
      if (end) {
        try {
          const inside = vectorNodesInBox(current.element.path, current.element.matrix, vectorBoundsFromPoints(current.start, end));
          const indices = [...new Set([...(current.nodeIndices ?? []), ...inside])];
          const hit = end.x === current.start.x && end.y === current.start.y && !current.nodeIndices?.length ? hitAt(end) : undefined;
          if (hit && hit.id !== current.element.id) {
            setSelected([hit.id]); setNodeIndex(0); setActiveLayer(containingLayer(view?.elements ?? [], hit.id));
          } else if (indices.length) selectNodes(indices);
          else setNodeIndex(nodeIndex);
        } catch (failure) { report(failure); }
      }
    } else if (!abandon && current.kind === 'marquee' && view && marquee) {
      try { setSelected([...new Set([...current.ids, ...vectorMarqueeSelection(view.elements, marquee)])]); setNodeIndex(0); }
      catch (failure) { report(failure); }
    } else if (!abandon && current.points && current.points.length > 1) {
      finishDrawing(false, current.points, current.base, current.parentId);
    } else if (!abandon && current.output !== current.base) onChange(current.output);
    setDraft(null); setPoints([]); setDragging(false); setMarquee(null); setSnapIndicators([]); onEndGroup();
    if (overlay.current?.hasPointerCapture(event.pointerId)) overlay.current.releasePointerCapture(event.pointerId);
  }
  function finishDrawing(close: boolean, vertices = points, base = view?.svg, parentId?: string) {
    if (!base || disabled || vertices.length < 2) return;
    try {
      const path: VectorPathSegment[] = vertices.map((point, index) => ({ command: index === 0 ? 'M' : 'L', ...point }));
      if (close) path.push({ command: 'Z' });
      const svg = applyVectorDocumentEdit(base, { type: 'add', kind: 'path', parentId, attributes: {
        d: serializeVectorPath(path), fill: close ? '#99b9e8' : 'none', stroke: '#243c5a', 'stroke-width': 2,
      } });
      const previous = new Set(inspectVectorDocument(base).elements.map(element => element.id));
      setSelected(inspectVectorDocument(svg).elements.filter(element => !previous.has(element.id)).map(element => element.id));
      setPoints([]); setTool('nodes'); onChange(svg); onEndGroup(); setError('');
    } catch (failure) { report(failure); }
  }
  function finishPen(close: boolean) {
    const base = penBase.current;
    if (!base || disabled || waiting || dragging || penRef.current.length < 2 || base.source !== valueRef.current) return;
    try {
      const path = buildVectorPenPath(penRef.current, close);
      const svg = applyVectorDocumentEdit(base.svg, { type: 'add', kind: 'path', parentId: base.parentId,
        attributes: { d: serializeVectorPath(path), fill: close ? '#99b9e8' : 'none', stroke: '#243c5a', 'stroke-width': 2 } });
      const previous = new Set(inspectVectorDocument(base.svg).elements.map(element => element.id));
      setSelected(inspectVectorDocument(svg).elements.filter(element => !previous.has(element.id)).map(element => element.id));
      penBase.current = null; changePen([]); setPenHover(null); setSnapIndicators([]);
      setTool('nodes'); onChange(svg); onEndGroup(); setError('');
    } catch (failure) { report(failure); }
  }
  function add(kind: 'rect' | 'ellipse' | 'line' | 'text') {
    if (!view || blocked || !drawingLayerAvailable) return;
    const b = view.viewBox, x = b.x + b.width / 4, y = b.y + b.height / 4, width = b.width / 3, height = b.height / 3;
    const attributes: Record<string, string | number | null> = kind === 'ellipse' ? { cx: x + width / 2, cy: y + height / 2, rx: width / 2, ry: height / 2 }
      : kind === 'line' ? { x1: x, y1: y, x2: x + width, y2: y + height }
      : kind === 'text' ? { x, y: y + height / 2, 'font-size': Math.max(12, b.height / 8), 'font-family': 'serif' }
      : { x, y, width, height };
    commit({ type: 'add', kind, ...(activeLayer ? { parentId: activeLayer } : {}), attributes: { ...attributes, fill: kind === 'line' ? 'none' : kind === 'text' ? '#243c5a' : '#99b9e8',
      stroke: kind === 'text' ? 'none' : '#243c5a', 'stroke-width': 2 }, ...(kind === 'text' ? { text: copy.textSample } : {}) });
    setTool('select');
  }
  function attr(name: string, value: string | number) {
    if (!view || contentBlocked || !picked.length) return;
    try {
      let next = view.svg;
      for (const element of picked) next = applyVectorDocumentEdit(next, { type: 'attributes', id: element.id, attributes: { [name]: value } });
      onChange(next, `vector-attribute-${selected.join(',')}-${name}`); setError('');
    } catch (failure) { report(failure); }
  }
  function pickColor(rgb: string) {
    if (contentBlocked || !solidRgb(rgb)) return;
    if (sampling) setTool('select');
    setSampled(rgb);
    if (!picked.length) return;
    onEndGroup();
    commit({ type: 'paint', ids: picked.map(item => item.id), channel, rgb });
    onEndGroup();
  }
  function sample(event: PointerEvent<SVGSVGElement>) {
    if (!sampling) return;
    event.preventDefault(); event.stopPropagation();
    if (event.button !== 0 || !event.isPrimary || contentBlocked || !image.current || image.current.src !== url) return;
    const rgb = sampleArtwork(image.current, event.clientX, event.clientY);
    setEmptySample(!rgb);
    if (rgb) pickColor(rgb);
  }
  function resize(axis: 'x' | 'y' | 'width' | 'height', value: number) {
    if (!bounds) return;
    if (axis === 'x' || axis === 'y') commit({ type: 'transform', ids: selected,
      translateX: axis === 'x' ? value - bounds.x : 0, translateY: axis === 'y' ? value - bounds.y : 0 }, `vector-${axis}`);
    else if (bounds[axis] > 0 && value > 0) commit({ type: 'transform', ids: selected, centerX: bounds.x, centerY: bounds.y,
      scaleX: axis === 'width' ? value / bounds.width : 1, scaleY: axis === 'height' ? value / bounds.height : 1 }, `vector-${axis}`);
  }
  function arrangeNodes(action: NodePlacement, group: string | null = null) {
    if (!first?.path || contentBlocked || !selectedNodes.size) return;
    try {
      const segments = placeVectorNodes(first.path, first.matrix, [...selectedNodes], action);
      if (serializeVectorPath(segments) !== serializeVectorPath(first.path)) commit({ type: 'path', id: first.id, segments }, group);
    } catch (failure) { report(failure); }
  }
  function deleteNodes() {
    if (!first?.path || contentBlocked || !selectedNodes.size) return;
    try {
      const removed = removeVectorNodes(first.path, [...selectedNodes]);
      if (commit({ type: 'path', id: first.id, segments: removed.segments })) {
        setNodeIndex(removed.nodeIndex); onEndGroup();
      }
    } catch { setError(copy.keepNodes); }
  }
  function updateHandle(side: HandleSide, field?: 'x' | 'y' | 'length' | 'angle', inputValue = 0) {
    if (!first?.path || !junction) return;
    // Keep an exact baseline while typing multiple digits. Intermediate SVG
    // rounding or a temporary length of zero must not change the tangent.
    const group = field ? ['vector-handle', first.id, nodeIndex, side, field].join('-') : null;
    const input = handleInput.current;
    const path = input && input.group === group && input.svg === value ? input.path : first.path;
    try {
      const position = bezierJunction(path, nodeIndex)?.[side]?.control?.position;
      if (!position) return;
      let next = position;
      if (field === 'x' || field === 'y') next = { ...position, [field]: inputValue };
      else if (field) {
        const { length, angle } = handleMetrics(first.matrix, junction.anchor, position);
        next = handlePosition(first.matrix, junction.anchor, field === 'length' ? inputValue : length, field === 'angle' ? inputValue : angle);
      }
      const segments = moveBezierHandle(path, nodeIndex, side, next, paired ? handleMode : 'free', first.matrix);
      const svg = commit({ type: 'path', id: first.id, segments }, group)?.svg;
      handleInput.current = svg && group ? { group, svg, path } : null;
    } catch (failure) { report(failure); }
  }
  function finishHandleInput() { handleInput.current = null; onEndGroup(); }
  function updateNode(key: keyof VectorPathSegment, value: number | VectorPathSegment['command']) {
    if (!first?.path || !node) return;
    if (typeof value === 'number' && ['x', 'y', 'x1', 'y1', 'x2', 'y2'].includes(key)) {
      if (multipleNodes && (key === 'x' || key === 'y')) {
        arrangeNodes({ type: 'move', space: 'local', dx: key === 'x' ? value - node.x! : 0, dy: key === 'y' ? value - node.y! : 0 },
          'vector-nodes-' + first.id + '-' + key);
        return;
      }
      const point = key === 'x' || key === 'y' ? 'end' : key === 'x1' || key === 'y1' ? 'control1' : 'control2';
      const x = key.startsWith('x') ? value : point === 'end' ? node.x : point === 'control1' ? node.x1 : node.x2;
      const y = key.startsWith('y') ? value : point === 'end' ? node.y : point === 'control1' ? node.y1 : node.y2;
      if (x !== undefined && y !== undefined) commit({ type: 'path-node', id: first.id, index: nodeIndex, point, x, y },
        `vector-node-${first.id}-${nodeIndex}-${key}`);
      return;
    }
    const segments = first.path.map(segment => ({ ...segment }));
    if (key === 'command' && value === 'C' && node.command === 'Q') {
      const edge = bezierJunction(first.path, nodeIndex)?.incoming;
      if (!edge) { setError(copy.unsupportedEdit); return; }
      segments[nodeIndex] = cubicFromEdge(edge);
    } else if (key === 'command') {
      const previous = segments.slice(0, nodeIndex).reverse().find(segment => segment.x !== undefined && segment.y !== undefined);
      const x = node.x ?? 0, y = node.y ?? 0, px = previous?.x ?? x, py = previous?.y ?? y;
      segments[nodeIndex] = { command: value as VectorPathSegment['command'], x, y,
        x1: px + (x - px) / 3, y1: py + (y - py) / 3, x2: px + (x - px) * 2 / 3, y2: py + (y - py) * 2 / 3,
        rx: Math.max(1, Math.abs(x - px) / 2), ry: Math.max(1, Math.abs(y - py) / 2), rotation: 0, largeArc: 0, sweep: 1 };
    } else segments[nodeIndex] = { ...segments[nodeIndex]!, [key]: value };
    commit({ type: 'path', id: first.id, segments }, `vector-node-${first.id}-${nodeIndex}-${key}`);
  }
  async function outline() {
    if (!first || first.tag !== 'text' || !view || contentBlocked || pendingController.current) return;
    if (!font) { setError(copy.noFont); return; }
    const source = value, id = first.id, svg = view.svg, controller = new AbortController();
    pendingController.current = controller; operationSource.current = source; setOperation('font'); setError('');
    try {
      const { outlineVectorText } = await import('../services/vectorFontOutlines');
      const result = await outlineVectorText(svg, id, font.bytes, { fileName: font.name, signal: controller.signal });
      if (pendingController.current !== controller || controller.signal.aborted || disabledRef.current || valueRef.current !== source) return;
      onChange(result.svg); setSelected([id]); setTool('nodes'); onEndGroup();
      requestAnimationFrame(() => glyphPanel.current?.scrollIntoView({ block: 'nearest' }));
    } catch (failure) {
      if (pendingController.current === controller && !controller.signal.aborted && !disabledRef.current && valueRef.current === source) { report(failure); setError(copy.outlineUnsupported); }
    } finally {
      if (pendingController.current === controller) { pendingController.current = null; operationSource.current = null; setOperation(null); }
    }
  }
  async function boolean(operation: 'union' | 'intersection' | 'subtract' | 'exclude') {
    if (!view || contentBlocked || selected.length < 2 || pendingController.current) return;
    const source = value, svg = view.svg, controller = new AbortController();
    pendingController.current = controller; operationSource.current = source; setOperation('boolean'); setError('');
    try {
      const { applyVectorBoolean } = await import('../services/vectorBooleanOperations');
      const result = await applyVectorBoolean(svg, selected, operation, { signal: controller.signal });
      if (pendingController.current !== controller || controller.signal.aborted || disabledRef.current || valueRef.current !== source) return;
      onChange(result); setSelected([]); setTool('nodes'); onEndGroup();
    } catch (failure) {
      if (pendingController.current === controller && !controller.signal.aborted && !disabledRef.current && valueRef.current === source) report(failure);
    } finally {
      if (pendingController.current === controller) { pendingController.current = null; operationSource.current = null; setOperation(null); }
    }
  }
  function keyboard(event: KeyboardEvent<SVGSVGElement>) {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (!gesture.current && tool === 'nodes') { setNodeIndex(nodeIndex); setAddNodes(false); }
      cancelDrawing(); return;
    }
    if (event.key === 'Enter' && penRef.current.length > 1) { event.preventDefault(); event.stopPropagation(); finishPen(false); return; }
    if (event.key === 'Backspace' && penRef.current.length && !dragging) {
      event.preventDefault(); event.stopPropagation(); changePen(penRef.current.slice(0, -1)); setPenHover(null); setSnapIndicators([]);
      if (!penRef.current.length) penBase.current = null;
      return;
    }
    if (tool === 'select' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
        ['a', 'd'].includes(event.key.toLowerCase())) {
      event.preventDefault(); event.stopPropagation();
      if (!view || blocked || event.repeat) return;
      if (event.key.toLowerCase() === 'a') {
        try {
          setSelected(vectorMarqueeSelection(view.elements)); setNodeIndex(0); setError(''); onEndGroup();
        } catch (failure) { report(failure); }
      } else if (selected.length && !contentBlocked) commit({ type: 'duplicate', ids: selected });
      return;
    }
    if (contentBlocked || !selected.length) return;
    if (tool === 'nodes' && first?.path && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault(); event.stopPropagation(); selectAllNodes(); return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault(); event.stopPropagation();
      if (tool === 'nodes') { if (!event.repeat) deleteNodes(); }
      else commit({ type: 'delete', ids: selected });
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const step = event.shiftKey ? 10 : 1, dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    if (tool === 'nodes' && first?.path) arrangeNodes({ type: 'move', dx, dy }, 'vector-keyboard-node');
    else commit({ type: 'transform', ids: selected, translateX: dx, translateY: dy }, 'vector-keyboard');
  }
  function resizeBoard(board: VectorArtboard) {
    if (!view || blocked) return;
    try {
      const next = resizeVectorArtboard(view.svg, board);
      onEndGroup(); onChange(next, null, board); setError('');
    } catch { setError(copy.boardError); }
  }
  function transfer(action: 'copy' | 'cut' | 'paste') {
    if (!view || blocked) return;
    try {
      if (action === 'paste') {
        const part = readVectorClipboard();
        if (!drawingLayerAvailable || !part) return;
        const next = pasteVectorObjects(view.svg, part, activeLayer);
        onEndGroup(); onChange(next.svg); setSelected(next.ids); setTool('select'); setCopied(false);
      } else {
        if (contentBlocked || !picked.length) return;
        const part = copyVectorObjects(view.svg, selected);
        // Validate deletion before replacing the previous clipboard.
        const cut = action === 'cut' ? applyVectorDocumentEdit(view.svg, { type: 'delete', ids: selected }) : null;
        writeVectorClipboard(part);
        if (cut) { onEndGroup(); onChange(cut); setSelected([]); }
        setCopied(true);
      }
      setError(''); onEndGroup();
    } catch { setError(copy.transferError); }
  }
  function clipboardKey(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey ||
      (event.target as Element).closest('input, textarea, select, [contenteditable=true]')) return;
    const key = event.key.toLowerCase();
    if (key !== 'c' && key !== 'x' && key !== 'v') return;
    event.preventDefault(); event.stopPropagation();
    if (!event.repeat) transfer(key === 'v' ? 'paste' : key === 'x' ? 'cut' : 'copy');
  }
  function addGuide(axis: 'x' | 'y', position: number) {
    if (blocked || guides.length >= 128) return;
    const id = 'guide-' + ++guideSequence.current;
    setGuides(current => [...current, { id, axis, position }]); setShowGuides(true);
  }
  function externalChange(svg: string) {
    if (disabledRef.current) return;
    try {
      const next = inspectVectorDocument(svg);
      setSelected(current => current.filter(id => next.elements.some(element => element.id === id)));
      onEndGroup(); onChange(next.svg); onEndGroup(); setError('');
    } catch (failure) { report(failure); }
  }

  if (!view) return <p role="alert">{inspection.error}</p>;
  const scale = drawingScale(view, measure);
  const unit = Math.max(view.viewBox.width, view.viewBox.height) / (180 * zoom);
  const box = view.viewBox;
  // Only align an unmodified tracing viewport. The reference stays outside
  // the SVG so it cannot affect sampling, exported artwork or history.
  const reference = scan && box.x === 0 && box.y === 0 && box.width === scan.width && box.height === scan.height
    && view.width === scan.width && view.height === scan.height ? scan.url : undefined;
  const sheet = { x: paper!.local('x', 0), y: paper!.local('y', 0),
    width: paper!.local('width', view.width), height: paper!.local('height', view.height) };
  const lines = showGrid ? vectorGridLines({ x: 0, y: 0, width: view.width, height: view.height }, gridSpacing) : { x: [], y: [] };
  const grid = { x: lines.x.map(x => paper!.local('x', x)), y: lines.y.map(y => paper!.local('y', y)) };
  if (effectSession && effectSession.source === value && !disabled) {
    const canvasProps = {
      view, locale, zoom, setZoom, grid, guides: showGuides ? guides : [],
      snapping: snapContext(), snapObjects, snapNodes,
      onExit(svg?: string, insertedNode?: number) {
        if (svg && valueRef.current === effectSession.source && !disabledRef.current) {
          externalChange(svg);
          if (insertedNode !== undefined) { setTool('nodes'); setNodeIndex(insertedNode); }
        }
        setEffectSession(null);
      },
    };
    if (effectSession.effect === 'path') return <VectorPathCanvas {...canvasProps} session={effectSession} originalUrl={url} />;
    return effectSession.effect === 'gradient'
      ? <VectorGradientCanvas {...canvasProps} session={effectSession} />
      : <VectorEffectCanvas {...canvasProps} session={effectSession} />;
  }
  const closing = pen.length > 1 && penHover === pen[0];
  const penPath = pen.length ? serializeVectorPath(buildVectorPenPath(
    penHover && !closing && pen.length < 4000 ? [...pen, penHover] : pen, closing)) : '';
  const centre = bounds ? { centerX: bounds.x + bounds.width / 2, centerY: bounds.y + bounds.height / 2 } : {};
  const handle = (index: number, point: 'end' | 'control1' | 'control2', x: number, y: number, side?: HandleSide) => {
    if (!first) return null;
    const transformed = transformVectorPoint(first.matrix, x, y);
    const chosen = point === 'end' && selectedNodes.has(index);
    return <circle key={`${index}-${point}`} cx={transformed.x} cy={transformed.y} r={unit * (point === 'end' ? 1.25 : 1.15)}
      data-node-index={index} data-node-point={point} data-bezier-side={side} data-active-node={point === 'end' && activeNode === index || undefined} className={`vector-node ${point === 'end' ? 'vector-node--end' : 'vector-node--control'} ${chosen ? 'is-selected' : ''}`}
      onPointerDown={event => { event.stopPropagation(); start(event as unknown as PointerEvent<SVGSVGElement>, side ? { index: nodeIndex, point: side } : { index, point: 'end' }); }}>
      {side && <title>{side === 'incoming' ? copy.incomingHandle : copy.outgoingHandle}</title>}
    </circle>;
  };
  const nodePanel = first?.path ? <div className="vector-node-controls">
    {tool === 'nodes' && <>
      <div className="vector-property-grid vector-node-arrange">
        <output data-node-count={selectedNodes.size}>{copy.selectedNodes} · {selectedNodes.size}</output>
        <button type="button" aria-pressed={addNodes} onClick={() => setAddNodes(!addNodes)}>{copy.addNodes}</button>
        <button type="button" onClick={selectContour}>{copy.selectContour}</button>
        <button type="button" onClick={selectAllNodes}>{copy.allNodes}</button>
        <button type="button" disabled={!multipleNodes} onClick={() => { setNodeIndex(nodeIndex); setAddNodes(false); onEndGroup(); }}>{copy.onlyActive}</button>
      </div>
      {multipleNodes && <>
        <div className="vector-property-grid vector-node-arrange">
          {(['x', 'y'] as const).map(axis => <button key={axis} type="button"
            onClick={() => arrangeNodes({ type: 'align', axis, reference: activeNode })}>{axis === 'x' ? copy.alignNodesX : copy.alignNodesY}</button>)}
          {(['x', 'y'] as const).map(axis => <button key={axis} type="button" disabled={selectedNodes.size < 3}
            onClick={() => arrangeNodes({ type: 'distribute', axis })}>{axis === 'x' ? copy.spaceNodesX : copy.spaceNodesY}</button>)}
        </div>
        <p className="image-editor-hint">{copy.groupHint}</p>
      </>}
    </>}
    <label>{copy.node}<select aria-label={copy.node} value={nodeIndex} onChange={event => {
      const index = Number(event.target.value), anchor = nodeLayout.canonical[index];
      if (tool === 'nodes' && addNodes && anchor !== undefined && anchor >= 0) toggleNode(anchor);
      else setNodeIndex(index);
      setTool('nodes'); onEndGroup();
    }}>
      {first.path.map((segment, index) => <option key={index} value={index}>{index + 1} · {segment.command}</option>)}</select></label>
    {node && node.command !== 'Z' ? <>
      {!multipleNodes && node.command !== 'M' ? <label>{copy.nodeKind}<select aria-label={copy.nodeKind} value={node.command} onChange={event => updateNode('command', event.target.value as VectorPathSegment['command'])} onBlur={onEndGroup}>
        <option value="L">{copy.line}</option><option value="C">{copy.cubic}</option><option value="Q">{copy.quadratic}</option><option value="A">{copy.arc}</option>
      </select></label> : null}
      <div className="vector-property-grid">
        <VectorNumber label={copy.nodeX} value={node.x ?? 0} onChange={value => updateNode('x', value)} onEnd={onEndGroup} />
        <VectorNumber label={copy.nodeY} value={node.y ?? 0} onChange={value => updateNode('y', value)} onEnd={onEndGroup} />
        {tool !== 'nodes' && (node.command === 'C' || node.command === 'Q') ? <>
          <VectorNumber label={copy.control1X} value={node.x1 ?? 0} onChange={value => updateNode('x1', value)} onEnd={onEndGroup} />
          <VectorNumber label={copy.control1Y} value={node.y1 ?? 0} onChange={value => updateNode('y1', value)} onEnd={onEndGroup} />
        </> : null}
        {tool !== 'nodes' && node.command === 'C' ? <>
          <VectorNumber label={copy.control2X} value={node.x2 ?? 0} onChange={value => updateNode('x2', value)} onEnd={onEndGroup} />
          <VectorNumber label={copy.control2Y} value={node.y2 ?? 0} onChange={value => updateNode('y2', value)} onEnd={onEndGroup} />
        </> : null}
        {!multipleNodes && node.command === 'A' ? <>
          <VectorNumber label={copy.radiusX} value={node.rx ?? 0} min={0} onChange={value => updateNode('rx', value)} onEnd={onEndGroup} />
          <VectorNumber label={copy.radiusY} value={node.ry ?? 0} min={0} onChange={value => updateNode('ry', value)} onEnd={onEndGroup} />
          <VectorNumber label={copy.arcRotation} value={node.rotation ?? 0} onChange={value => updateNode('rotation', value)} onEnd={onEndGroup} />
          <label><input type="checkbox" checked={node.largeArc === 1} onChange={event => updateNode('largeArc', event.target.checked ? 1 : 0)} />{copy.largeArc}</label>
          <label><input type="checkbox" checked={node.sweep === 1} onChange={event => updateNode('sweep', event.target.checked ? 1 : 0)} />{copy.sweep}</label>
        </> : null}
      </div>
      {junction && <>
        {canCreateHandles(junction) && <button type="button" onClick={() => {
          try { commit({ type: 'path', id: first.id, segments: createBezierHandles(first.path!, nodeIndex) }); }
          catch (failure) { report(failure); }
        }}>{copy.createHandles}</button>}
        {paired && <label>{copy.handleMode}<select aria-label={copy.handleMode} value={handleMode}
          onChange={event => { setHandleMode(event.target.value as HandleMode); onEndGroup(); }}>
          <option value="free">{copy.freeHandles}</option><option value="smooth">{copy.smoothHandles}</option>
          <option value="symmetric">{copy.symmetricHandles}</option>
        </select></label>}
        {handleSides.map(side => {
          const position = junction[side]?.control?.position;
          if (!position) return null;
          const { length, angle } = handleMetrics(first.matrix, junction.anchor, position);
          const label = side === 'incoming' ? copy.incomingHandle : copy.outgoingHandle;
          return <div key={side} className="vector-property-grid vector-handle-fields" data-control-side={side}>
            <VectorNumber label={label + ' X'} value={position.x} onChange={value => updateHandle(side, 'x', value)} onEnd={finishHandleInput} />
            <VectorNumber label={label + ' Y'} value={position.y} onChange={value => updateHandle(side, 'y', value)} onEnd={finishHandleInput} />
            <VectorNumber label={label + ' · ' + copy.handleLength} value={length} min={0} onChange={value => updateHandle(side, 'length', value)} onEnd={finishHandleInput} />
            <VectorNumber label={label + ' · ' + copy.handleAngle} value={angle} min={-360} max={360} onChange={value => updateHandle(side, 'angle', value)} onEnd={finishHandleInput} />
            {paired && handleMode !== 'free' && <button type="button" onClick={() => updateHandle(side)}>
              {side === 'incoming' ? copy.matchIncoming : copy.matchOutgoing}
            </button>}
          </div>;
        })}
        {(junction.incoming?.control || junction.outgoing?.control) && <p className="image-editor-hint">{copy.handleHint}</p>}
      </>}
    </> : null}
    <div className="vector-editor-toolbar">
      {multipleNodes ? <button type="button" onClick={deleteNodes}>{copy.deleteNodes}</button>
        : (['insert-node', 'delete-node', 'smooth-node', 'corner-node'] as const).map(type => <button key={type} type="button" onClick={() => {
          if (type === 'delete-node') deleteNodes();
          else commit({ type, id: first.id, index: nodeIndex });
          setTool('nodes');
        }}>
        {copy[({ 'insert-node': 'insertNode', 'delete-node': 'deleteNode', 'smooth-node': 'smoothNode', 'corner-node': 'cornerNode' } as const)[type]]}</button>)}
    </div>
    <details><summary>{copy.pathData}</summary><p className="image-editor-hint">{copy.pathDataHint}</p>
      <textarea aria-label={copy.pathData} value={pathData} onChange={event => setPathData(event.target.value)} spellCheck={false} />
      <button type="button" onClick={() => { try { commit({ type: 'path', id: first.id, segments: readVectorPath(pathData) }); } catch (failure) { report(failure); } }}>{copy.applyPathData}</button>
    </details>
  </div> : null;
  const guidePanel = <details className="vector-drawing-settings"><summary><Grid3X3 size={14} aria-hidden="true" /> {copy.gridAndGuides}</summary>
      <fieldset disabled={blocked}>
        <div className="vector-settings-grid">
          {([[copy.showGrid, showGrid, setShowGrid], [copy.showGuides, showGuides, setShowGuides],
            [copy.snapEnabled, snapEnabled, setSnapEnabled], [copy.snapGrid, snapGrid, setSnapGrid],
            [copy.snapGuides, snapGuides, setSnapGuides], [copy.snapObjects, snapObjects, setSnapObjects],
            [copy.snapNodes, snapNodes, setSnapNodes], [layout.smart, spacing, setSpacing]] as const).map(([label, checked, change]) => <label key={label} className="vector-checkbox">
            <input type="checkbox" checked={checked} onChange={event => change(event.target.checked)} />{label}</label>)}
          <VectorNumber label={copy.gridSpacing} value={gridSpacing / pixelsPerUnit[measure]} min={0.0001}
            max={1_000_000 / pixelsPerUnit[measure]} onChange={v => setGridSpacing(v * pixelsPerUnit[measure])} onEnd={() => {}} />
          <VectorNumber label={copy.snapTolerance} value={snapTolerance} min={0} max={64} onChange={setSnapTolerance} onEnd={() => {}} />
        </div>
        <p className="image-editor-hint">{copy.snapHint}</p>
        <div className="vector-guide-create">
          <label>{copy.guideDirection}<select aria-label={copy.guideDirection} value={guideAxis} onChange={event => setGuideAxis(event.target.value as 'x' | 'y')}>
            <option value="x">{copy.vertical}</option><option value="y">{copy.horizontal}</option></select></label>
          <VectorNumber label={copy.guidePosition} value={scale.display(guideAxis, guidePosition)} onChange={v => setGuidePosition(scale.local(guideAxis, v))} onEnd={() => {}} />
          <button type="button" disabled={guides.length >= 128} onClick={() => addGuide(guideAxis, guidePosition)}>{copy.addGuide}</button>
        </div>
        {guides.length ? <ul className="vector-guide-list">{guides.map(guide => <li key={guide.id}>
          <span>{guide.axis === 'x' ? copy.vertical : copy.horizontal}: {Number(scale.display(guide.axis, guide.position).toFixed(3))} {measure}</span>
          <button type="button" aria-label={`${copy.deleteGuide} ${guide.id}`} onClick={() => setGuides(current => current.filter(item => item.id !== guide.id))}>{copy.deleteGuide}</button>
        </li>)}</ul> : null}
      </fieldset>
    </details>;
  const layerPanel = <aside hidden={!layersOpen || !!fx.draft} className="vector-editor-elements" aria-label={copy.layers}>
        <h3><Layers size={15} aria-hidden="true" />{copy.layers}</h3>
        <label className="vector-active-layer">{copy.activeLayer}<select aria-label={copy.activeLayer} disabled={blocked}
          value={activeLayer ?? ''} onChange={event => setActiveLayer(event.target.value || null)}>
          <option value="">{copy.rootLayer}</option>
          {layers.map(layer => <option key={layer.id} value={layer.id} disabled={layer.hidden || layer.locked}>{layer.label}</option>)}
        </select></label>
        <details className="vector-layer-management"><summary>{copy.layerManagement}</summary>
          <fieldset disabled={blocked}>
            <label>{copy.layerName}<input type="text" aria-label={copy.layerName} value={layerName} maxLength={120} placeholder={copy.newLayer}
              onChange={event => setLayerName(event.target.value)} /></label>
            <button type="button" onClick={() => commit({ type: 'layer-add', name: layerName.trim() || copy.newLayer })}>{copy.addLayer}</button>
            {first?.tag === 'g' ? <button type="button" disabled={protectedSelection}
              onClick={() => commit({ type: 'layer-role', id: first.id, enabled: !first.isLayer })}>
              {first.isLayer ? copy.layerToGroup : copy.groupToLayer}
            </button> : null}
            {first ? <><label>{copy.objectName}<input type="text" aria-label={copy.objectName} value={renameText} maxLength={120}
              disabled={protectedSelection} onChange={event => setRenameText(event.target.value)} /></label>
            <button type="button" disabled={protectedSelection || !renameText.trim() || renameText.trim() === first.label}
              onClick={() => commit({ type: 'rename', id: first.id, name: renameText })}>{copy.rename}</button></> : null}
            <label>{copy.targetLayer}<select aria-label={copy.targetLayer} value={targetLayer ?? ''}
              onChange={event => setTargetLayer(event.target.value || null)}>
              <option value="">{copy.rootLayer}</option>
              {layers.map(layer => <option key={layer.id} value={layer.id} disabled={layer.hidden || layer.locked || invalidLayerTarget(view.elements, selected, layer.id)}>{layer.label}</option>)}
            </select></label>
            <button type="button" disabled={!picked.length || protectedSelection || !!targetLayer && (invalidLayerTarget(view.elements, selected, targetLayer)
              || !layers.some(layer => layer.id === targetLayer && !layer.hidden && !layer.locked))}
              onClick={() => commit({ type: 'move-to-layer', ids: selected, layerId: targetLayer })}>{copy.moveToLayer}</button>
          </fieldset>
        </details>
        <div className="vector-element-list">
          {view.elements.map(element => <div key={element.id} className={`vector-element-row${element.isLayer ? ' is-layer' : ''}${element.hidden ? ' is-hidden' : ''}${element.locked ? ' is-locked' : ''}`}
            data-layer-id={element.isLayer ? element.id : undefined} data-locked={element.locked} data-hidden={element.hidden}>
          <button type="button" data-element-id={element.id}
            aria-pressed={selected.includes(element.id)} disabled={blocked} title={`${element.tag} · ${element.id}`}
            style={{ paddingInlineStart: `${5 + Math.min(element.depth, 8) * 8}px` }}
            onClick={event => choose(element.id, event.ctrlKey || event.metaKey || event.shiftKey)}>
            <span className="vector-element-tag">{element.isLayer ? copy.newLayer : element.tag}</span> {element.label || element.id}
          </button>
          <button type="button" className="vector-element-toggle" disabled={blocked} data-visibility-id={element.id}
            aria-label={`${element.ownHidden ? copy.show : copy.hide} ${element.label || element.id}`}
            title={element.hidden && !element.ownHidden ? copy.inheritedProtection : element.ownHidden ? copy.show : copy.hide}
            onClick={() => commit({ type: 'visibility', id: element.id, visible: element.ownHidden })}>
            {element.ownHidden ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}</button>
          <button type="button" className="vector-element-toggle" disabled={blocked} data-lock-id={element.id}
            aria-label={`${element.ownLocked ? copy.unlock : copy.lock} ${element.label || element.id}`}
            title={element.locked && !element.ownLocked ? copy.inheritedProtection : element.ownLocked ? copy.unlock : copy.lock}
            onClick={() => commit({ type: 'lock', id: element.id, locked: !element.ownLocked })}>
            {element.ownLocked ? <Lock size={14} aria-hidden="true" /> : <Unlock size={14} aria-hidden="true" />}</button>
          </div>)}
        </div>
      </aside>;
  const properties = <aside className="vector-editor-properties" data-effects-active={!!fx.draft} aria-label={copy.properties}>
        {reference && <div className="ink-reference">
          <label className="image-editor-checkbox"><input type="checkbox" checked={showScan}
            onChange={e => setShowScan(e.target.checked)} />{ink.reference}</label>
          {showScan && <label>{ink.opacity} · {pathOpacity}%
            <input aria-label={ink.opacity} type="range" min={0} max={100} value={pathOpacity}
              onChange={e => setPathOpacity(e.target.valueAsNumber)} /></label>}
        </div>}
        {tracing}
        <VectorArtboardControls copy={copy} board={view} frame={frame} unit={measure} disabled={blocked}
          blank={!view.elements.length} onResize={resizeBoard} />
        {guidePanel}
        <ShapeControls copy={shapes} panel={shapePanel} disabled={blocked || !drawingLayerAvailable}
          onCommit={settings => {
            if (blocked || !drawingLayerAvailable) return;
            onEndGroup();
            if (commit({ type: 'add', kind: 'shape', parentId: activeLayer ?? undefined, settings })) {
              setTool('select');
              if (shapePanel.current) shapePanel.current.open = false;
            }
          }} />
        <LibraryControls panel={library} copy={layout} picked={picked} disabled={blocked}
          protectedSelection={protectedSelection} view={view} layer={activeLayer ?? undefined} canInsert={drawingLayerAvailable}
          edit={command => {
            onEndGroup();
            const result = commit(command);
            if (result && (command.type === 'symbol-place' || command.type === 'symbol-detach')) setTool('select');
            return result?.next;
          }} />
        <PublicationSwatches panel={palettePanel} locale={locale} channel={channel} artwork={artwork} rgb={currentRgb}
          onChannel={key => { if (key !== 'color') setChannel(key); }} disabled={contentBlocked} onPick={pickColor} />
        <h3><SlidersHorizontal size={15} aria-hidden="true" />{copy.properties}{picked.length ? ` · ${picked.length}` : ''}</h3>
        {!picked.length ? <p className="image-editor-hint">{copy.empty}</p> : <>
          {protectedSelection ? <p className="image-editor-notice">{copy.selectionProtected}</p> : null}
          {first && <VectorEffectsControls key={first.id} api={fx} item={first} copy={fxCopy}
            disabled={fxDisabled} onApply={externalChange} />}
          <fieldset disabled={contentBlocked}>
          <ArrangeControls panel={arrangement} picked={picked} copy={layout} labels={copy} scale={scale} unit={measure}
            onArrange={rule => { onEndGroup(); commit({ type: 'arrange', ids: selected, rule }); }} />
          {lettering && first && <GlyphControls key={first.id} group={lettering} selected={first.id} elements={view.elements}
            panel={glyphPanel} copy={typography} onSelect={id => {
              choose(id); setTool(id === lettering.id ? 'select' : 'nodes');
            }} onRestore={() => {
              if (contentBlocked) return;
              onEndGroup();
              if (commit({ type: 'restore-text', id: lettering.id })) {
                setSelected([lettering.id]); setTool('select'); setNodeIndex(0);
                requestAnimationFrame(() => typePanel.current?.scrollIntoView({ block: 'nearest' }));
              }
            }} />}
          {first?.path && <ShapeControls copy={shapes} selected={first} disabled={contentBlocked}
            onCommit={settings => { onEndGroup(); commit({ type: 'reshape', id: first.id, settings }); }} />}
          {tool === 'nodes' && nodePanel}
          <div className="vector-property-grid">
            {bounds ? (['x', 'y', 'width', 'height'] as const).map(axis => <VectorNumber key={axis} label={copy[axis]} value={scale.display(axis, bounds[axis])}
              min={axis === 'width' || axis === 'height' ? 0.0001 : undefined} onChange={value => resize(axis, scale.local(axis, value))} onEnd={onEndGroup} />) : null}
            <VectorNumber label={copy.rotation} value={angle} onChange={setAngle} onEnd={onEndGroup} />
            <button type="button" onClick={() => commit({ type: 'transform', ids: selected, rotation: angle, ...centre })}>{copy.rotate}</button>
            <VectorNumber label={layout.skewX} value={skewX} min={-85} max={85} onChange={setSkewX} onEnd={onEndGroup} />
            <VectorNumber label={layout.skewY} value={skewY} min={-85} max={85} onChange={setSkewY} onEnd={onEndGroup} />
            <button type="button" disabled={!skewX && !skewY} title={layout.skewHint} onClick={() => {
              onEndGroup(); commit({ type: 'transform', ids: selected, skewX, skewY, ...centre });
            }}>{layout.skew}</button>
          </div>
          <div className="vector-editor-toolbar">
            <button type="button" onClick={() => commit({ type: 'transform', ids: selected, scaleX: -1, ...centre })}>{copy.flipX}</button>
            <button type="button" onClick={() => commit({ type: 'transform', ids: selected, scaleY: -1, ...centre })}>{copy.flipY}</button>
          </div>
          <div className="vector-property-grid">
            <VectorText label={copy.fill} value={styleValue(picked[0]!, 'fill', '#000000')} onChange={value => attr('fill', value)} onEnd={onEndGroup} />
            <VectorText label={copy.stroke} value={styleValue(picked[0]!, 'stroke', 'none')} onChange={value => attr('stroke', value)} onEnd={onEndGroup} />
            <VectorNumber label={copy.strokeWidth} value={numericStyle(picked[0]!, 'stroke-width', 1)} min={0} onChange={value => attr('stroke-width', value)} onEnd={onEndGroup} />
            <VectorNumber label={copy.opacity} value={numericStyle(picked[0]!, 'opacity', 1)} min={0} max={1} onChange={value => attr('opacity', value)} onEnd={onEndGroup} />
            <label>{copy.linecap}<select aria-label={copy.linecap} value={styleValue(picked[0]!, 'stroke-linecap', 'butt')} onChange={event => attr('stroke-linecap', event.target.value)} onBlur={onEndGroup}>
              {['butt', 'round', 'square'].map(value => <option key={value}>{value}</option>)}</select></label>
            <label>{copy.linejoin}<select aria-label={copy.linejoin} value={styleValue(picked[0]!, 'stroke-linejoin', 'miter')} onChange={event => attr('stroke-linejoin', event.target.value)} onBlur={onEndGroup}>
              {['miter', 'round', 'bevel'].map(value => <option key={value}>{value}</option>)}</select></label>
          </div>
          {first && <ArrowControls item={first} copy={shapes}
            onCommit={settings => { onEndGroup(); commit({ type: 'arrows', id: first.id, settings }); }} />}
          {first && ['path', 'polygon', 'polyline'].includes(first.tag) &&
            <SimplifyControls key={first.id + measure} copy={shapes} view={view} item={first} unit={measure}
              preview={preview} onPreview={setProposal} onCommit={result => {
                if (contentBlocked || result.source !== view.svg || result.id !== first.id) return;
                onEndGroup();
                if (commit({ type: 'path', id: first.id, segments: result.segments })) {
                  setNodeIndex(0); setProposal(undefined);
                }
              }} />}
          <VectorText label={copy.dash} value={styleValue(picked[0]!, 'stroke-dasharray', 'none')} onChange={value => attr('stroke-dasharray', value)} onEnd={onEndGroup} />
          <div className="vector-editor-toolbar">
            <button type="button" onClick={() => commit({ type: 'duplicate', ids: selected })}>{copy.duplicate}</button>
            <button type="button" onClick={() => commit({ type: 'delete', ids: selected })}>{tool === 'nodes' && first?.path ? copy.deleteObject : copy.delete}</button>
            <button type="button" disabled={picked.length < 2} onClick={() => commit({ type: 'group', ids: selected })}>{copy.group}</button>
            <button type="button" disabled={first?.tag !== 'g'} onClick={() => first && commit({ type: 'ungroup', id: first.id })}>{copy.ungroup}</button>
            {(['front', 'forward', 'backward', 'back'] as const).map(direction => <button key={direction} type="button" disabled={!first} onClick={() => first && commit({ type: 'reorder', id: first.id, direction })}>{copy[direction]}</button>)}
          </div>
          {picked.length > 1 ? <div className="vector-editor-toolbar">
            {(['union', 'intersection', 'subtract', 'exclude'] as const).map(operation => <button key={operation} type="button" onClick={() => void boolean(operation)}>{copy[operation === 'intersection' ? 'intersect' : operation]}</button>)}
          </div> : null}
          <button type="button" onClick={() => { commit({ type: 'convert-to-path', ids: selected }); setTool('nodes'); }}>{copy.convertPath}</button>
          {first?.tag === 'text' ? <div className="vector-text-controls">
            <p className="image-editor-hint">{copy.textHint}</p>
            {!first.attributes['data-omi-text-layout'] && <VectorText label={copy.text} value={first.text ?? ''} onChange={text => commit({ type: 'attributes', id: first.id, attributes: {}, text }, `vector-text-${first.id}`)} onEnd={onEndGroup} />}
            <VectorText label={copy.fontFamily} value={styleValue(first, 'font-family', 'serif')} onChange={value => attr('font-family', value)} onEnd={onEndGroup} />
            <div className="vector-property-grid">
              <VectorNumber label={copy.fontSize} value={numericStyle(first, 'font-size', 16)} min={0.01} onChange={value => attr('font-size', value)} onEnd={onEndGroup} />
              <VectorText label={copy.fontWeight} value={styleValue(first, 'font-weight', 'normal')} onChange={value => attr('font-weight', value)} onEnd={onEndGroup} />
              <VectorNumber label={copy.letterSpacing} value={numericStyle(first, 'letter-spacing', 0)} onChange={value => attr('letter-spacing', value)} onEnd={onEndGroup} />
            </div>
            <details className="vector-drawing-settings vector-typography" ref={typePanel} tabIndex={-1}>
              <summary><CaseSensitive size={16} aria-hidden="true" /> {typography.title}</summary>
              <fieldset>
                <div className="vector-property-grid">
                  <VectorNumber label={typography.sizePt} value={numericStyle(first, 'font-size', 16) / pixelsPerUnit.pt}
                    min={.01} max={10000} onChange={size => attr('font-size', size * pixelsPerUnit.pt)} onEnd={onEndGroup} />
                  <VectorNumber label={typography.words} value={numericStyle(first, 'word-spacing', 0)}
                    onChange={distance => attr('word-spacing', distance)} onEnd={onEndGroup} />
                  <label>{typography.fontStyle}<select value={styleValue(first, 'font-style', 'normal')}
                    onChange={event => { onEndGroup(); attr('font-style', event.target.value); onEndGroup(); }}>
                    {(['normal', 'italic', 'oblique'] as const).map(style => <option key={style} value={style}>{typography[style]}</option>)}
                  </select></label>
                  {first.letters && <label>{typography.anchor}<select value={styleValue(first, 'text-anchor', 'start')}
                    onChange={event => { onEndGroup(); attr('text-anchor', event.target.value); onEndGroup(); }}>
                    {(['start', 'middle', 'end'] as const).map(anchor => <option key={anchor} value={anchor}>{typography[anchor]}</option>)}
                  </select></label>}
                </div>
                {first.letters ? <LetterControls key={first.id + '-' + first.text} layout={first.letters} copy={typography}
                  onChange={(index, position) => {
                    if (contentBlocked) return;
                    onEndGroup(); commit({ type: 'letter', id: first.id, index, position });
                  }} /> : <small className="image-editor-hint">{typography.unavailable}</small>}
              </fieldset>
            </details>
            <label>{copy.fontFile}<input type="file" aria-label={copy.fontFile} accept=".ttf,.otf" onChange={event => {
              const file = event.target.files?.[0], generation = ++fontReadGeneration.current; setFont(null); setError('');
              if (!file) return;
              if (file.size > 16 * 1024 * 1024) { setError(copy.fontLimit); return; }
              void file.arrayBuffer().then(buffer => {
                if (!disabledRef.current && fontReadGeneration.current === generation) setFont({ bytes: new Uint8Array(buffer), name: file.name });
              }).catch(failure => { if (fontReadGeneration.current === generation) report(failure); });
            }} /></label>
            {font && <small className="vector-font-selection">{typography.file} · {font.name}</small>}
            <p className="image-editor-hint">{copy.fontHint}</p>
            <button type="button" disabled={!font} onClick={() => void outline()}>{copy.outlineText}</button>
          </div> : null}
          {tool !== 'nodes' && nodePanel}
          </fieldset>
          <VectorDefinitionControls value={view.svg} selected={selected} locale={locale} disabled={contentBlocked} onChange={externalChange}
            initialPanel={gradientPanel}
            onEditGradient={panel => {
              if (contentBlocked || first?.id !== panel.id) return;
              try {
                const space = gradientSpace(first, panel.gradient);
                onEndGroup(); setError(''); setGradientPanel(panel);
                setEffectSession({ ...panel, source: value, effect: 'gradient', space });
              } catch (failure) { report(failure); }
            }}
            onEditEffect={(id, effect, path) => {
              if (contentBlocked || first?.id !== id) return;
              try {
                checkEffectCanvas(readVectorPath(path.d), path.matrix);
                onEndGroup(); setError(''); setEffectSession({ source: value, id, effect, path });
              } catch (failure) { report(failure); }
            }} />
          <VectorPathOperationControls value={view.svg} selected={selected} nodeIndex={nodeIndex} locale={locale}
            onEditCanvas={(paths, endpoints) => {
              if (contentBlocked) return;
              onEndGroup(); setError(''); setEffectSession({ source: value, effect: 'path', paths, endpoints, nodeIndex });
            }}
            disabled={baseBlocked || protectedSelection} onChange={externalChange} onPendingChange={setPathOperationPending} />
        </>}
      </aside>;
  return <section className="vector-editor" aria-label={copy.objects} onKeyDown={clipboardKey} onKeyDownCapture={event => {
    if (fx.draft && event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); fx.cancel();
    } else if (preview && event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); setProposal(undefined);
    } else if (sampling && event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); setTool('select');
    }
  }}>
    {!drawingLayerAvailable ? <p className="image-editor-notice">{copy.layerUnavailable}</p> : null}
    <ArtworkWorkspace label={copy.objects} dockLabel={getImageEditingCopy(locale).inspector} disabled={dragging}
      tools={(reveal, expanded) => <>
        {([['select', MousePointer2], ['nodes', Spline], ['pen', PenTool], ['freehand', Pencil]] as const).map(([item, icon]) =>
          <ArtworkTool key={item} label={copy[item]} icon={icon} disabled={blocked || ((item === 'pen' || item === 'freehand') && !drawingLayerAvailable)}
            aria-pressed={tool === item} onClick={() => { setTool(item); setSnapIndicators([]); setPenHover(null); onEndGroup(); }} />)}
        <hr />
        {([['rect', Square, copy.addRect], ['ellipse', Circle, copy.addEllipse], ['line', Minus, copy.addLine], ['text', Type, copy.addText]] as const)
          .map(([kind, icon, label]) => <ArtworkTool key={kind} label={label} icon={icon} disabled={blocked || !drawingLayerAvailable} onClick={() => add(kind)} />)}
        <hr />
        <ArtworkTool icon={CaseSensitive} label={typography.title}
          disabled={contentBlocked || (first?.tag !== 'text' && !lettering)} onClick={() => {
            if (typePanel.current) typePanel.current.open = true;
            reveal(typePanel.current ?? glyphPanel.current);
          }} />
        <ArtworkTool icon={Shapes} label={shapes.shapes} disabled={blocked || !drawingLayerAvailable} onClick={() => {
          if (shapePanel.current) { shapePanel.current.open = true; reveal(shapePanel.current); }
        }} />
        <ArtworkTool icon={AlignStartHorizontal} label={layout.arrange} disabled={contentBlocked || !picked.length} onClick={() => {
          if (arrangement.current) { arrangement.current.open = true; reveal(arrangement.current); }
        }} />
        <ArtworkTool icon={Blocks} label={layout.library} disabled={blocked} onClick={() => {
          if (library.current) { library.current.open = true; reveal(library.current); }
        }} />
        <ArtworkTool icon={Blend} label={fxCopy.title} disabled={fxDisabled || !first} aria-pressed={!!fx.draft}
          onClick={() => {
            if (fx.panel.current) { fx.panel.current.open = true; reveal(fx.panel.current); }
          }} />
        <ArtworkTool icon={Pipette} label={colors.pipette} aria-pressed={sampling} disabled={contentBlocked} onClick={() => {
          onEndGroup(); setEmptySample(false); setTool(sampling ? 'select' : 'eyedropper');
          if (!sampling && palettePanel.current) { palettePanel.current.open = true; reveal(palettePanel.current); }
        }} />
        <ArtworkTool icon={Palette} label={colors.palette} disabled={dragging || !!fx.draft} onClick={() => {
          if (palettePanel.current) { palettePanel.current.open = true; reveal(palettePanel.current); }
        }} />
        <ArtworkTool icon={Layers} label={copy.layers} aria-pressed={expanded && layersOpen && !fx.draft} disabled={dragging || !!fx.draft}
          onClick={() => { if (!expanded) reveal(); setLayersOpen(!expanded || !layersOpen); }} />
      </>}
      toolbar={<>
        <strong>{sampling ? colors.pipette : copy[tool]}</strong>
        <div className="vector-board-actions">
          <ArtworkTool label={copy.copyObjects} icon={Copy} disabled={contentBlocked || !picked.length} onClick={() => transfer('copy')} />
          <ArtworkTool label={copy.cutObjects} icon={Scissors} disabled={contentBlocked || !picked.length} onClick={() => transfer('cut')} />
          <ArtworkTool label={copy.pasteObjects} icon={ClipboardPaste} disabled={blocked || !drawingLayerAvailable || !readVectorClipboard()} onClick={() => transfer('paste')} />
          <ArtworkTool label={copy.rulers} icon={Ruler} aria-pressed={rulers} disabled={dragging} onClick={() => setRulers(!rulers)} />
          <select aria-label={copy.measure} title={copy.measure} value={measure} disabled={dragging}
            onChange={event => { onEndGroup(); setMeasure(event.target.value as DrawingUnit); }}>
            <option>px</option><option>mm</option><option>pt</option>
          </select>
        </div>
        {/* Reserve the controls before pointer-down so the first drag cannot shift the canvas. */}
        {tool === 'pen' || tool === 'freehand' ? <div className="vector-editor-toolbar">
          <button type="button" disabled={disabled || dragging || pen.length < 2} onClick={() => finishPen(false)}>{copy.finishPath}</button>
          <button type="button" disabled={disabled || dragging || pen.length < 2} onClick={() => finishPen(true)}>{copy.closePath}</button>
          <button type="button" disabled={!drawing} onClick={cancelDrawing}>{copy.cancelPath}</button>
        </div> : null}
        {waiting ? <div className="vector-editor-toolbar"><span role="status">{operation === 'font' ? copy.outlining : copy.processing}</span>
          <button type="button" onClick={() => {
            pendingController.current?.abort(); pendingController.current = null; operationSource.current = null; setOperation(null);
          }}>{copy.cancelOperation}</button></div> : null}
        <VectorCanvasZoom locale={locale} zoom={zoom} setZoom={setZoom} disabled={dragging} />
      </>}
      hint={fx.draft ? <span role="status">{fx.original ? fxCopy.original : fxCopy.preview}</span> : sampling ? <span role="status">{emptySample ? colors.transparent : colors.sample}</span> : copied ? <span role="status">{copy.copied}</span> : tool === 'nodes' ? copy.nodeHint : tool === 'pen' || tool === 'freehand' ? copy.drawHint : copy.selectionHint}
      dock={<>{layerPanel}{properties}</>}>
      <div className="vector-paper" data-rulers={rulers}>
      <div className="vector-editor-canvas-scroll">
        <div className="vector-editor-canvas" style={vectorCanvasStyle(view, zoom)}>
          {reference && showScan && <img className="ink-underlay" alt="" draggable={false} src={reference}
            style={scan?.region && { left: scan.region.x * 100 / scan.width + '%', top: scan.region.y * 100 / scan.height + '%',
              width: scan.region.width * 100 / scan.width + '%', height: scan.region.height * 100 / scan.height + '%' }} />}
          {url ? <img ref={image} src={url} alt="" draggable={false}
            style={reference && showScan ? { opacity: pathOpacity / 100 } : undefined} /> : null}
          <svg ref={overlay} data-effects-preview={fx.draft ? 'true' : undefined} className={sampling ? 'is-sampling' : undefined} onPointerDownCapture={sample} viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
            preserveAspectRatio={view.preserveAspectRatio ?? 'xMidYMid meet'} tabIndex={0} role="application" aria-label={copy.canvas}
            onPointerDown={event => start(event)} onPointerMove={move} onPointerUp={event => finish(event)}
            onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}
            onPointerLeave={() => { if (!gesture.current) { setPenHover(null); setSnapIndicators([]); } }}
            onKeyDown={keyboard} onKeyUp={onEndGroup}>
            <g className="vector-grid" pointerEvents="none" aria-hidden="true">
              {grid.x.map(x => <line key={`x${x}`} x1={x} y1={sheet.y} x2={x} y2={sheet.y + sheet.height} vectorEffect="non-scaling-stroke" />)}
              {grid.y.map(y => <line key={`y${y}`} x1={sheet.x} y1={y} x2={sheet.x + sheet.width} y2={y} vectorEffect="non-scaling-stroke" />)}
            </g>
            {showGuides ? guides.map(guide => <line key={guide.id} data-guide-id={guide.id} className={`vector-guide vector-guide--${guide.axis}`}
              x1={guide.axis === 'x' ? guide.position : sheet.x} y1={guide.axis === 'y' ? guide.position : sheet.y}
              x2={guide.axis === 'x' ? guide.position : sheet.x + sheet.width} y2={guide.axis === 'y' ? guide.position : sheet.y + sheet.height}
              vectorEffect="non-scaling-stroke" onPointerDown={event => startGuide(event, guide)} />) : null}
            {preview && first && preview.after < preview.before &&
              <g transform={'matrix(' + first.matrix.join(' ') + ')'} pointerEvents="none" fill="none" aria-hidden="true">
                <path d={preview.d} stroke="white" strokeWidth="4" vectorEffect="non-scaling-stroke" />
                <path d={preview.d} data-simplify-preview="true" stroke="#a2145d" strokeWidth="2" strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />
              </g>}
            {picked.filter(element => !element.hidden).map(element => <rect key={element.id} {...element.bounds} fill="none" className="vector-selection"
              strokeWidth={unit / 3} strokeDasharray={`${unit} ${unit / 2}`} pointerEvents="none" />)}
            {tool === 'select' && bounds && !disabled && !waiting && !pathOperationPending && !drawing && !protectedSelection ? <g className="vector-transform-handles">
              {bounds.width > 0 && bounds.height > 0 ? (['nw', 'ne', 'sw', 'se'] as const).map(corner => {
                const x = bounds.x + (corner.endsWith('e') ? bounds.width : 0), y = bounds.y + (corner.startsWith('s') ? bounds.height : 0);
                return <rect key={corner} data-transform-handle={corner} x={x - unit} y={y - unit} width={unit * 2} height={unit * 2}
                  className={`vector-resize-handle vector-resize-handle--${corner}`} strokeWidth={unit / 3}
                  onPointerDown={event => startTransform(event, corner)}><title>{copy.resizeHandle}</title></rect>;
              }) : null}
              <line x1={bounds.x + bounds.width / 2} y1={bounds.y} x2={bounds.x + bounds.width / 2} y2={bounds.y - unit * 6}
                strokeWidth={unit / 3} className="vector-control-line" pointerEvents="none" />
              <circle data-transform-handle="rotate" cx={bounds.x + bounds.width / 2} cy={bounds.y - unit * 6} r={unit * 1.2}
                className="vector-rotate-handle" strokeWidth={unit / 3} onPointerDown={event => startTransform(event, 'rotate')}><title>{copy.rotateHandle}</title></circle>
            </g> : null}
            {tool === 'nodes' && first?.path && !protectedSelection ? first.path.flatMap((segment, index) => {
              const items = [];
              if (segment.x !== undefined && segment.y !== undefined && nodeLayout.canonical[index] === index) {
                if (multipleNodes && index === activeNode) {
                  const active = transformVectorPoint(first.matrix, segment.x, segment.y);
                  items.push(<circle key={index + '-active'} cx={active.x} cy={active.y} r={unit * 2.2}
                    fill="none" stroke="#ab4505" strokeWidth="2" vectorEffect="non-scaling-stroke" pointerEvents="none" />);
                }
                items.push(handle(index, 'end', segment.x, segment.y));
              }
              return items;
            }) : null}
            {first && junction && !protectedSelection ? handleSides.map(side => {
              const edge = junction[side], control = edge?.control;
              if (!edge || !control) return null;
              const { x, y } = control.position;
              if (x === junction.anchor.x && y === junction.anchor.y) return null;
              if (side === 'outgoing' && edge.command === 'Q' && edge.index === junction.incoming?.index) return null;
              const start = transformVectorPoint(first.matrix, junction.anchor.x, junction.anchor.y);
              const end = transformVectorPoint(first.matrix, x, y);
              return <g key={side}>
                <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} className="vector-control-line" strokeWidth={unit / 3} pointerEvents="none" />
                {handle(edge.index, control.key, x, y, side)}
              </g>;
            }) : null}
            {points.length ? <polyline points={points.map(point => `${point.x},${point.y}`).join(' ')} fill="none" stroke="#2671cc" strokeWidth={unit / 2} pointerEvents="none" /> : null}
            {penPath ? <g className="vector-pen-preview" pointerEvents="none">
              <path data-pen-preview="true" d={penPath} fill="none" stroke="#2671cc" strokeWidth={unit / 2} />
              {pen.flatMap((anchor, index) => [
                <circle key={`${index}-anchor`} data-pen-anchor={index} cx={anchor.x} cy={anchor.y}
                  r={unit * (index === 0 && pen.length > 1 ? 1.65 : 1)} className={closing && !index ? 'vector-node is-selected' : 'vector-node'}
                  pointerEvents={index === 0 && pen.length > 1 ? 'all' : 'none'} onPointerDown={event => {
                    if (index !== 0 || event.button !== 0 || pen.length < 2) return;
                    event.stopPropagation(); event.preventDefault(); finishPen(true);
                  }}>{index === 0 && pen.length > 1 ? <title>{copy.closePath}</title> : null}</circle>,
                ...(['incoming', 'outgoing'] as const).flatMap(side => anchor[side] ? [
                  <line key={`${index}-${side}-line`} x1={anchor.x} y1={anchor.y} x2={anchor[side]!.x} y2={anchor[side]!.y} className="vector-control-line" strokeWidth={unit / 3} />,
                  <circle key={`${index}-${side}`} data-pen-handle={`${index}-${side}`} cx={anchor[side]!.x} cy={anchor[side]!.y} r={unit * 1.1}
                    pointerEvents="all" onPointerDown={event => startPenHandle(event, index, side)} className="vector-node vector-node--control" />,
                ] : []),
              ])}
            </g> : null}
            {marquee ? <rect data-vector-marquee="true" {...marquee} className="vector-marquee" vectorEffect="non-scaling-stroke" pointerEvents="none" /> : null}
            <g className="vector-snap-indicators" pointerEvents="none" aria-hidden="true">{snapIndicators.map((indicator, index) => indicator.kind === 'node'
              ? <circle key={index} data-snap-kind="node" cx={indicator.point.x} cy={indicator.point.y} r={unit * 2} vectorEffect="non-scaling-stroke" />
              : indicator.kind === 'gap' ? <GapIndicator key={index} guide={indicator} unit={measure} scale={scale} size={unit} />
              : <line key={index} data-snap-kind={indicator.kind} data-snap-axis={indicator.axis}
                x1={indicator.axis === 'x' ? indicator.position : box.x} y1={indicator.axis === 'y' ? indicator.position : box.y}
                x2={indicator.axis === 'x' ? indicator.position : box.x + box.width} y2={indicator.axis === 'y' ? indicator.position : box.y + box.height}
                vectorEffect="non-scaling-stroke" />)}</g>
          </svg>
        </div>
        <span className="vector-snap-status" role="status">{snapIndicators.length ? copy.snapped : ''}</span>
      </div>
      {rulers && <VectorRulers canvas={overlay} board={view} unit={measure} hint={copy.rulerHint}
        disabled={blocked} onGuide={(axis, distance) => addGuide(axis, scale.local(axis, distance))} />}
      </div>
    </ArtworkWorkspace>
    {error ? <p className="image-editor-error" role="alert">{error}</p> : null}
  </section>;
}

function selectionRoots(elements: VectorElementInfo[], ids: string[]): VectorElementInfo[] {
  const selected = new Set(ids), byId = new Map(elements.map(element => [element.id, element]));
  return elements.filter(element => {
    if (!selected.has(element.id)) return false;
    let parent = element.parentId;
    while (parent) {
      if (selected.has(parent)) return false;
      parent = byId.get(parent)?.parentId;
    }
    return true;
  });
}

function containingLayer(elements: VectorElementInfo[], id: string): string | null {
  const byId = new Map(elements.map(element => [element.id, element]));
  let current = byId.get(id);
  while (current) {
    if (current.isLayer) return current.id;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return null;
}
function invalidLayerTarget(elements: VectorElementInfo[], ids: string[], layerId: string): boolean {
  const selected = new Set(ids), byId = new Map(elements.map(element => [element.id, element]));
  let current: string | undefined = layerId;
  while (current) {
    if (selected.has(current)) return true;
    current = byId.get(current)?.parentId;
  }
  return false;
}
function hasProtectedSelection(elements: VectorElementInfo[], selected: VectorElementInfo[]): boolean {
  if (selected.some(element => element.hidden || element.locked)) return true;
  const roots = new Set(selected.map(element => element.id)), byId = new Map(elements.map(element => [element.id, element]));
  for (const element of elements) {
    if (!element.locked) continue;
    let parent = element.parentId;
    while (parent) {
      if (roots.has(parent)) return true;
      parent = byId.get(parent)?.parentId;
    }
  }
  return false;
}

function combinedBounds(elements: VectorElementInfo[]): VectorBounds | null {
  if (!elements.length) return null;
  const x = Math.min(...elements.map(element => element.bounds.x)), y = Math.min(...elements.map(element => element.bounds.y));
  return { x, y, width: Math.max(...elements.map(element => element.bounds.x + element.bounds.width)) - x,
    height: Math.max(...elements.map(element => element.bounds.y + element.bounds.height)) - y };
}
function styleValue(element: VectorElementInfo, key: string, fallback: string): string {
  if (element.attributes[key]) return element.attributes[key];
  const declarations = (element.attributes.style ?? '').split(';').map(part => part.split(':'));
  const inline = declarations.find(([name]) => name?.trim().toLowerCase() === key)?.slice(1).join(':').replace(/\s*!important\s*$/i, '').trim();
  return inline || fallback;
}
function numericStyle(element: VectorElementInfo, key: string, fallback: number): number {
  const value = styleValue(element, key, String(fallback));
  if (['font-size', 'letter-spacing', 'word-spacing'].includes(key)) {
    try { return textLengthInUnits(value, fallback); }
    catch { return fallback; }
  }
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
function VectorNumber({ label, value, min = -1_000_000, max = 1_000_000, onChange, onEnd }: {
  label: string; value: number; min?: number; max?: number; onChange(value: number): void; onEnd(): void;
}) {
  const format = (number: number) => String(Math.round(number * 10000) / 10000);
  const [text, setText] = useState(format(value));
  useEffect(() => setText(format(value)), [value]);
  return <label>{label}<input type="number" aria-label={label} value={text} min={min} max={max} step="any"
    onChange={event => { setText(event.target.value); const next = event.target.valueAsNumber; if (Number.isFinite(next) && next >= min && next <= max) onChange(next); }}
    onBlur={() => { setText(format(value)); onEnd(); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} /></label>;
}
function VectorText({ label, value, onChange, onEnd }: { label: string; value: string; onChange(value: string): void; onEnd(): void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return <label>{label}<input type="text" aria-label={label} value={text}
    onChange={event => { setText(event.target.value); onChange(event.target.value); }} onBlur={() => { setText(value); onEnd(); }} /></label>;
}
