import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArtworkTool, ArtworkWorkspace } from './ArtworkWorkspace';
import { ArtworkExportDialog } from './ArtworkExportDialog';
import { artworkExportCopy } from '../i18n/artworkExport';
import { Check, Download, Feather, Crop as CropIcon, FlipHorizontal, FlipVertical, Image as ImageIcon, Maximize, PenTool, Scaling,
  ScanLine, SlidersHorizontal, ZoomIn, RotateCcw, RotateCw, Undo2, Redo2, X } from 'lucide-react';
import {
  applyImageEditingSession, loadImageEditingSession, restoreImageEditingSession,
  type ImageEditingSession,
} from '../app/imageEditingActions';
import { useStudioStore } from '../app/useStudioStore';
import { isExplicitAcceptanceMutationBlocked, useExplicitAcceptanceMutationBlocked } from '../editor/publicationEditorActivity';
import { useTranslation } from '../i18n';
import { getImageEditingCopy, type ImageEditingCopy } from '../i18n/imageEditing';
import { getRasterVectorizationCopy } from '../i18n/rasterVectorization';
import {
  DEFAULT_IMAGE_EDITS, IMAGE_EDIT_MAX_OUTPUT_EDGE, ImageEditingError,
  imageEditDimensions, normalizeImageEdits, type ImageEditRecipe, type VectorArtboard,
} from '../model/imageEditing';
import { sameSwatches, type Swatches } from '../model/publicationSwatches';
import type { PrintProductionSettings } from '../model/printProduction';
import { findManuscriptBlock } from '../model/manuscriptTreeTraversal';
import { renderEditedImage } from '../services/imageEditing';
import { ManuscriptInkDialog } from './ManuscriptInkDialog';
import { inkCopy } from '../i18n/manuscriptInk';
import { vectorizeRasterImage, vectorizeRasterPixels } from '../services/rasterVectorization';
import { DEFAULT_RASTER_VECTORIZATION_OPTIONS, type RasterVectorizationOptions, type RasterVectorizationRequest } from '../services/rasterVectorizationProtocol';
import { RasterVectorizationControls, type RasterVectorizationSummary } from './RasterVectorizationControls';
import type { PublicationFrame } from '../model/publicationFrames';
import { frameImagePlacement } from '../model/publicationLayoutDiagnostics';
import { getAppliedPublicationTemplate } from '../model/publicationTemplates';
import { exceedsImageLimits, largestRasterOutput } from '../model/rasterOutput';
import { rasterWorkspaceCopy } from '../i18n/rasterWorkspace';
import { scanCopy } from '../i18n/scanCorrection';
import { scanSurface, type ScanCorners } from '../model/scanCorrection';
import { ScanCorrectionDialog } from './ScanCorrectionDialog';
import { useScanPreview } from './useScanPreview';
import { RasterDetailDialog } from './RasterDetailDialog';
import { RasterPrintSize } from './RasterPrintSize';
import { RasterHistogramPanel } from './RasterHistogramPanel';
import { RasterToneControls } from './RasterToneControls';
import { rasterToneCopy } from '../i18n/rasterTone';
import { ArtworkColors } from './PublicationSwatches';
import { VectorArtworkEditor } from './VectorArtworkEditor';
import { getVectorEditingCopy } from '../i18n/vectorEditing';
import './image-editor.css';

type Aspect = 'free' | 'original' | 'square' | '4:3' | '3:2' | '16:9' | '3:4';
type Corner = 'nw' | 'ne' | 'sw' | 'se';
type Crop = ImageEditRecipe['crop'];
interface Draft { perspective?: ScanCorners; swatches: Swatches | null; recipe: ImageEditRecipe; aspect: Aspect; vectorSvg?: string; artboard?: VectorArtboard }
interface DraftHistory { past: Draft[]; present: Draft; future: Draft[] }
interface CropDrag {
  pointerId: number;
  lastClientX: number;
  lastClientY: number;
  mode: 'move' | 'create' | Corner;
  x: number;
  y: number;
  crop: Crop;
  before: DraftHistory;
}
interface Preview { session: ImageEditingSession; perspective?: ScanCorners; key: string; vectorSvg?: string; url: string; blob: Blob }
interface Failure { phase: 'load' | 'preview' | 'apply'; error: unknown }

const MAX_DRAFT_HISTORY = 60;
const PREVIEW_DELAY_MS = 180;
const PREVIEW_MAX_EDGE = 1200;
const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];
const initialHistory = (recipe: ImageEditRecipe, vectorSvg?: string, artboard?: VectorArtboard, swatches: Swatches | null = null, perspective?: ScanCorners): DraftHistory => ({
  past: [], present: { recipe: normalizeImageEdits(recipe), aspect: 'free', vectorSvg, artboard, swatches, perspective }, future: [],
});

/** Local drafts never change the manuscript. Apply performs a guarded asset transaction. */
export function ImageEditorDialog({ blockId, frame, production, onClose }: { blockId: string; production?: PrintProductionSettings; frame?: PublicationFrame; onClose(): void }) {
  const { locale } = useTranslation();
  const copy = getImageEditingCopy(locale);
  const vectorCopy = getVectorEditingCopy(locale);
  const raster = rasterWorkspaceCopy(locale);
  const [printWidth, setPrintWidth] = useState<number | undefined>();
  const [targetPpi, setTargetPpi] = useState(300);
  const minimum = useStudioStore(({ manuscript }) => (production ??
    (getAppliedPublicationTemplate(manuscript)?.style ?? manuscript.embeddedPublicationProfile?.publicationStyle)?.printProduction
  )?.preflightProfile?.minImageAxisDpi);
  const target = minimum ?? targetPpi;
  const traceCopy = getRasterVectorizationCopy(locale);
  const titleId = useId(), descriptionId = useId(), cropHintId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const imageSections = useRef<Partial<Record<'crop' | 'orientation' | 'size' | 'adjustments', HTMLFieldSetElement | null>>>({});
  const scan = scanCopy(locale);
  const [correcting, setCorrecting] = useState(false);
  const [detail, setDetail] = useState(false);
  const [largePreview, setLargePreview] = useState(false);
  const sourceBoard = useRef<HTMLDivElement>(null);
  const cropStage = useRef<HTMLDivElement>(null);
  const drag = useRef<CropDrag | null>(null);
  const alive = useRef(false), closed = useRef(false);
  const loadController = useRef<AbortController | null>(null);
  const previewController = useRef<AbortController | null>(null);
  const applyController = useRef<AbortController | null>(null);
  const traceController = useRef<AbortController | null>(null);
  const [exportDraft, setExportDraft] = useState<{ session: ImageEditingSession; draft: Draft }>();
  const [session, setSession] = useState<ImageEditingSession | null>(null);
  const [history, setHistory] = useState(() => initialHistory(DEFAULT_IMAGE_EDITS));
  const historyRef = useRef(history), historyGroup = useRef<string | null>(null);
  const [sourceUrl, setSourceUrl] = useState('');
  const [vectorSourceUrl, setVectorSourceUrl] = useState('');
  const [editMode, setEditMode] = useState<'image' | 'objects'>('image');
  const [vectorPending, setVectorPending] = useState(false);
  const [inkDraft, setInkDraft] = useState<{ session: ImageEditingSession; draft: Draft }>();
  const [inkOverlay, setInkOverlay] = useState(false);
  const [tracePending, setTracePending] = useState(false);
  const [traceSettings, setTraceSettings] = useState<RasterVectorizationOptions>(() => ({ ...DEFAULT_RASTER_VECTORIZATION_OPTIONS }));
  const [traceError, setTraceError] = useState<unknown>();
  const [traceSummary, setTraceSummary] = useState<(RasterVectorizationSummary & { svg: string }) | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [comparison, setComparison] = useState<'original' | 'edited'>('edited');
  const [boardSize, setBoardSize] = useState({ width: 400, height: 260 });
  const activeManuscriptId = useStudioStore(state => state.manuscript.id);
  const hasOpenDocument = useStudioStore(state => state.hasOpenDocument);
  const currentVisual = useStudioStore(state => findManuscriptBlock(state.manuscript.sections, blockId)?.block.visual);
  const currentSourceAsset = useStudioStore(state => session?.sourceWasRegistered
    ? state.manuscript.assets?.find(asset => asset.id === session.sourceAsset.id) : undefined);
  const mutationBlocked = useExplicitAcceptanceMutationBlocked(activeManuscriptId);
  const sourceChanged = useMemo(() => !!session && (JSON.stringify(currentVisual) !== JSON.stringify(session.visual)
    || (session.sourceWasRegistered && JSON.stringify(currentSourceAsset) !== JSON.stringify(session.sourceAsset))), [session, currentVisual, currentSourceAsset]);
  const stale = !!session && (!hasOpenDocument || activeManuscriptId !== session.manuscriptId || sourceChanged);
  const traceContext = useRef({ blockId, session, mutationBlocked, stale });
  traceContext.current = { blockId, session, mutationBlocked, stale };
  const unavailable = busy || tracePending || mutationBlocked || stale;
  useEffect(() => {
    if (unavailable || vectorPending || exportDraft && (session !== exportDraft.session || history.present !== exportDraft.draft)) {
      setCorrecting(false); setDetail(false); setExportDraft(undefined);
    }
  }, [session, history.present, vectorPending, unavailable, exportDraft]);
  const geometryLocked = !!session?.geometryLocked;
  const recipe = history.present.recipe;
  const vectorSvg = history.present.vectorSvg;
  const vector = vectorSvg !== undefined;
  const perspective = history.present.perspective;
  const rasterSource = !!session && ['image/png', 'image/jpeg', 'image/webp'].includes(session.sourceMediaType);
  const inkOpen = !recipe.tone && !!session && inkDraft?.session === session && inkDraft.draft === history.present &&
    !vectorPending && !stale && !mutationBlocked && !busy && !geometryLocked;
  const cropped = recipe.crop.width < 1 || recipe.crop.height < 1;
  // Sample a selected line before downscaling. Enlarging the full-page
  // thumbnail behind its paths would hide the fine strokes under review.
  const scanRecipe = useMemo(() => vector && editMode === 'objects' && rasterSource && cropped
    ? normalizeImageEdits({ crop: recipe.crop }) : undefined, [vector, editMode, rasterSource, cropped, recipe.crop]);
  const corrected = useScanPreview(session, scanRecipe ?? ((!vector || editMode === 'objects') && perspective
    ? DEFAULT_IMAGE_EDITS : undefined), perspective);
  const cropUrl = vector ? vectorSourceUrl : perspective ? corrected?.url : sourceUrl;
  const page = session && scanSurface(session.source, perspective);
  const recipeKey = JSON.stringify(recipe);
  const paletteChanged = !!session && !sameSwatches(session.swatches, history.present.swatches);
  const dirty = !!session && (paletteChanged || JSON.stringify(perspective) !== JSON.stringify(session.perspective)
    || recipeKey !== JSON.stringify(normalizeImageEdits(session.recipe)) || vectorSvg !== session.vectorSvg);
  const previewReady = !!session && preview?.session === session && preview.key === recipeKey
    && preview.vectorSvg === vectorSvg && preview.perspective === perspective;
  const sourceWidth = history.present.artboard?.width ?? page?.width ?? 1;
  const sourceHeight = history.present.artboard?.height ?? page?.height ?? 1;
  const outputSize = useMemo(() => dimensions(sourceWidth, sourceHeight, recipe, vector), [sourceWidth, sourceHeight, recipe, vector]);
  const nativeSize = useMemo(() => dimensions(sourceWidth, sourceHeight, { ...recipe, outputWidth: undefined }, vector), [sourceWidth, sourceHeight, recipe, vector]);
  const outputTooLarge = !!outputSize && exceedsImageLimits(outputSize);
  const fit = outputTooLarge && !vector && outputSize ? largestRasterOutput(outputSize) : undefined;
  const placed = !vector && frame && outputSize ? frameImagePlacement(frame, outputSize) : undefined;
  const widthMm = printWidth ?? placed?.width ?? (outputSize?.width ?? 1) * 25.4 / 96;
  const previewPpi = !vector && outputSize ? placed?.ppi ?? outputSize.width * 25.4 / widthMm : undefined;
  const displayScale = Math.min(boardSize.width / sourceWidth, boardSize.height / sourceHeight);
  const cropPixels = {
    x: recipe.crop.x * sourceWidth, y: recipe.crop.y * sourceHeight,
    width: recipe.crop.width * sourceWidth, height: recipe.crop.height * sourceHeight,
  };

  useEffect(() => {
    alive.current = true; closed.current = false;
    const target = dialog.current;
    const previousFocus = document.activeElement;
    if (target && !target.open) target.showModal();
    return () => {
      alive.current = false;
      loadController.current?.abort();
      previewController.current?.abort();
      applyController.current?.abort();
      traceController.current?.abort();
      target?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    let active = true;
    let url = '';
    const controller = new AbortController();
    loadController.current = controller;
    setCorrecting(false); setDetail(false); setPrintWidth(undefined); setTargetPpi(300);
    setLoading(true); setSession(null); setSourceUrl(''); setFailure(null); setPreview(null);
    setInkDraft(undefined); setInkOverlay(false); setTraceError(undefined); setTraceSummary(null); setEditMode('image'); setVectorPending(false);
    void loadImageEditingSession(blockId, controller.signal).then(result => {
      if (!active || controller.signal.aborted) return;
      url = URL.createObjectURL(result.originalPreview);
      const next = initialHistory(result.recipe, result.vectorSvg, result.artboard, result.swatches, result.perspective);
      historyRef.current = next; historyGroup.current = null;
      setHistory(next); setSourceUrl(url); setSession(result);
    }).catch(error => {
      if (active && !controller.signal.aborted) setFailure({ phase: 'load', error });
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [blockId]);

  useEffect(() => {
    // A trace belongs to one source session and one writable document. Close,
    // source replacement, and access changes must never publish an older job.
    const controller = traceController.current;
    traceController.current = null;
    controller?.abort();
    setTracePending(false); setInkDraft(undefined);
    return () => {
      traceController.current?.abort();
      traceController.current = null;
    };
  }, [blockId, session, stale, mutationBlocked]);

  useEffect(() => {
    if (!vectorSvg) { setVectorSourceUrl(''); return; }
    const url = URL.createObjectURL(new Blob([vectorSvg], { type: 'image/svg+xml' }));
    setVectorSourceUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [vectorSvg]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    let url = '';
    const controller = new AbortController();
    previewController.current = controller;
    setPreview(null);
    setFailure(current => current?.phase === 'preview' ? null : current);
    const timer = setTimeout(() => {
      void renderEditedImage(vectorSvg === undefined ? session.sourceBytes : new TextEncoder().encode(vectorSvg),
        vectorSvg === undefined ? session.sourceMediaType : 'image/svg+xml', recipe, {
        previewMaxEdge: PREVIEW_MAX_EDGE, signal: controller.signal, perspective: vectorSvg ? undefined : perspective,
      }).then(result => {
        if (!active || controller.signal.aborted) return;
        url = URL.createObjectURL(result.blob);
        setPreview({ session, perspective, key: JSON.stringify(recipe), vectorSvg, url, blob: result.blob });
      }).catch(error => {
        if (active && !controller.signal.aborted) setFailure({ phase: 'preview', error });
      });
    }, PREVIEW_DELAY_MS);
    return () => { active = false; clearTimeout(timer); controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [session, recipe, vectorSvg, perspective]);

  useEffect(() => {
    const element = sourceBoard.current;
    if (!element) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width > 0 && height > 0) setBoardSize(current =>
        Math.abs(current.width - width + 2) < 1 && Math.abs(current.height - height + 2) < 1
          ? current : { width: Math.max(1, width - 2), height: Math.max(1, height - 2) });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [session, editMode, largePreview]);

  function close() {
    if (closed.current) return;
    closed.current = true;
    loadController.current?.abort(); previewController.current?.abort(); applyController.current?.abort();
    traceController.current?.abort();
    onClose();
  }

  function endGroup() { historyGroup.current = null; }
  function replaceHistory(next: DraftHistory) {
    // Vector drafts can be much larger than scalar recipes. Bound undo memory
    // independently of the gesture count while keeping the current artwork.
    const bounded = { ...next, past: boundDrafts(next.past), future: boundDrafts(next.future, true) };
    historyRef.current = bounded; setHistory(bounded);
  }
  function change(nextRecipe: ImageEditRecipe, group: string | null = null, aspect = historyRef.current.present.aspect) {
    if (!session || unavailable) return;
    let normalized = normalizeImageEdits(nextRecipe);
    if (geometryLocked) normalized = { ...normalized, ...geometry(session.recipe) };
    const natural = dimensions(sourceWidth, sourceHeight, { ...normalized, outputWidth: undefined }, vector);
    if (!vector && natural && normalized.outputWidth !== undefined && normalized.outputWidth > natural.width) {
      normalized = normalizeImageEdits({ ...normalized, outputWidth: natural.width });
    }
    const current = historyRef.current;
    const next = { ...current.present, recipe: normalized, aspect };
    if (JSON.stringify(current.present) === JSON.stringify(next)) return;
    replaceHistory({
      past: group && historyGroup.current === group ? current.past : [...current.past, current.present].slice(-MAX_DRAFT_HISTORY),
      present: next, future: [],
    });
    historyGroup.current = group;
    setFailure(current => current?.phase === 'apply' ? null : current);
  }
  function patch(changes: Partial<ImageEditRecipe>, group: string | null = null) {
    change({ ...historyRef.current.present.recipe, ...changes }, group);
  }
  function changeSwatches(swatches: Swatches) {
    const current = historyRef.current;
    if (!session || unavailable || vectorPending || geometryLocked || !current.present.swatches) return;
    endGroup();
    replaceHistory({ past: [...current.past, current.present], present: { ...current.present, swatches }, future: [] });
    setFailure(current => current?.phase === 'apply' ? null : current);
  }
  function changeVector(svg: string, group: string | null = null, artboard = historyRef.current.present.artboard) {
    if (!session || unavailable || geometryLocked || svg === historyRef.current.present.vectorSvg) return;
    const current = historyRef.current;
    replaceHistory({ past: group && historyGroup.current === group ? current.past : [...current.past, current.present],
      present: { ...current.present, vectorSvg: svg, artboard }, future: [] });
    historyGroup.current = group;
    setFailure(current => current?.phase === 'apply' ? null : current);
  }
  function undo() {
    if (unavailable || vectorPending) return;
    const current = historyRef.current, previous = current.past.at(-1);
    if (!previous) return;
    endGroup(); replaceHistory({ past: current.past.slice(0, -1), present: previous, future: [current.present, ...current.future] });
    setFailure(current => current?.phase === 'apply' ? null : current);
  }
  function redo() {
    if (unavailable || vectorPending) return;
    const current = historyRef.current, next = current.future[0];
    if (!next) return;
    endGroup(); replaceHistory({ past: [...current.past, current.present], present: next, future: current.future.slice(1) });
    setFailure(current => current?.phase === 'apply' ? null : current);
  }
  function reset() {
    if (!session || unavailable || vectorPending) return;
    const current = historyRef.current;
    const next: Draft = { swatches: current.present.swatches, recipe: geometryLocked ? { ...normalizeImageEdits(DEFAULT_IMAGE_EDITS), ...geometry(session.recipe) }
      : normalizeImageEdits(DEFAULT_IMAGE_EDITS), aspect: 'free', vectorSvg: geometryLocked ? session.vectorSvg : session.originalVectorSvg,
      artboard: geometryLocked ? session.artboard : undefined, perspective: geometryLocked ? session.perspective : undefined };
    if (JSON.stringify(next) === JSON.stringify(current.present)) return;
    endGroup(); replaceHistory({ past: [...current.past, current.present], present: next, future: [] });
  }
  function acceptScan(next: ImageEditRecipe, corners?: ScanCorners) {
    if (!session || geometryLocked || unavailable || vector || !correcting) return;
    const current = historyRef.current;
    endGroup();
    replaceHistory({ past: [...current.past, current.present], future: [],
      present: { ...current.present, recipe: next, perspective: corners, aspect: 'free' } });
    setComparison('edited'); setFailure(null); setCorrecting(false);
  }
  function cancelTrace() {
    const controller = traceController.current;
    traceController.current = null;
    controller?.abort();
    setTracePending(false);
  }
  async function traceRaster(region = false, ink?: RasterVectorizationRequest) {
    if (!session || !rasterSource || unavailable || vectorPending || geometryLocked || historyRef.current.present.recipe.tone || traceController.current) return;
    const target = session, before = historyRef.current;
    const controller = new AbortController();
    traceController.current = controller;
    endGroup(); setTracePending(true); setTraceError(undefined); setFailure(null);
    try {
      const result = ink
        ? { ...await vectorizeRasterPixels(ink, { signal: controller.signal }), workingWidth: ink.width, workingHeight: ink.height }
        : await vectorizeRasterImage(target.sourceBytes, target.sourceMediaType, traceSettings, {
          signal: controller.signal, perspective: before.present.perspective, crop: region ? before.present.recipe.crop : undefined,
        });
      const context = traceContext.current;
      if (!alive.current || closed.current || controller.signal.aborted || traceController.current !== controller ||
          context.blockId !== target.blockId || context.session !== target || context.stale || context.mutationBlocked ||
          historyRef.current !== before) return;
      // Check the store as well as the rendered context: an external image or
      // document update may arrive before React has rendered its subscription.
      const state = useStudioStore.getState();
      const current = findManuscriptBlock(state.manuscript.sections, target.blockId)?.block.visual;
      if (!state.hasOpenDocument || state.manuscript.id !== target.manuscriptId ||
          isExplicitAcceptanceMutationBlocked(target.manuscriptId) || JSON.stringify(current) !== JSON.stringify(target.visual) ||
          (target.sourceWasRegistered && JSON.stringify(state.manuscript.assets?.find(asset => asset.id === target.sourceAsset.id)) !== JSON.stringify(target.sourceAsset))) {
        throw new ImageEditingError('stale-session', 'The image or active manuscript changed. Reopen the image editor.');
      }
      if (result.svg !== before.present.vectorSvg) replaceHistory({
        past: [...before.past, before.present], present: { ...before.present, vectorSvg: result.svg, artboard: undefined }, future: [],
      });
      setInkOverlay(!!ink); setInkDraft(undefined);
      setTraceSummary(result); setComparison('edited'); setEditMode(region || ink ? 'objects' : 'image');
    } catch (error) {
      if (alive.current && !closed.current && !controller.signal.aborted && traceController.current === controller) {
        if (error instanceof ImageEditingError && error.code === 'stale-session') setFailure({ phase: 'apply', error });
        else setTraceError(error);
      }
    } finally {
      if (traceController.current === controller) {
        traceController.current = null;
        if (alive.current && !closed.current) setTracePending(false);
      }
    }
  }
  function selectAspect(aspect: Aspect) {
    const current = historyRef.current.present.recipe;
    const ratio = aspectRatio(aspect, sourceWidth, sourceHeight);
    if (!ratio) { change(current, null, aspect); return; }
    const width = current.crop.width * sourceWidth, height = current.crop.height * sourceHeight;
    const nextWidth = Math.min(width, height * ratio), nextHeight = nextWidth / ratio;
    change({ ...current, crop: {
      x: current.crop.x + (width - nextWidth) / sourceWidth / 2,
      y: current.crop.y + (height - nextHeight) / sourceHeight / 2,
      width: nextWidth / sourceWidth, height: nextHeight / sourceHeight,
    } }, null, aspect);
  }
  function numericCrop(key: keyof Crop, value: number) {
    const current = historyRef.current.present;
    const horizontal = key === 'x' || key === 'width';
    const extent = horizontal ? sourceWidth : sourceHeight;
    const length = horizontal ? current.recipe.crop.width : current.recipe.crop.height;
    const start = horizontal ? current.recipe.crop.x : current.recipe.crop.y;
    const position = key === 'x' || key === 'y';
    const bounded = clamp(value, position ? 0 : Math.min(1, length * extent), (1 - (position ? length : start)) * extent);
    const crop = { ...current.recipe.crop, [key]: bounded / extent };
    const ratio = aspectRatio(current.aspect, sourceWidth, sourceHeight);
    if (ratio && (key === 'width' || key === 'height')) {
      let width = crop.width * sourceWidth, height = crop.height * sourceHeight;
      if (key === 'width') height = width / ratio; else width = height * ratio;
      const factor = Math.min(1, (1 - crop.x) * sourceWidth / width, (1 - crop.y) * sourceHeight / height);
      crop.width = width * factor / sourceWidth; crop.height = height * factor / sourceHeight;
    }
    change({ ...current.recipe, crop }, `crop-${key}`);
  }
  function sourcePoint(clientX: number, clientY: number) {
    const bounds = cropStage.current?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return null;
    return { x: clamp((clientX - bounds.left) / bounds.width, 0, 1), y: clamp((clientY - bounds.top) / bounds.height, 0, 1) };
  }
  function startCrop(event: PointerEvent<HTMLElement>, mode: CropDrag['mode']) {
    if (unavailable || geometryLocked || !cropUrl || event.button !== 0 || !session) return;
    const point = sourcePoint(event.clientX, event.clientY);
    if (!point) return;
    event.preventDefault(); event.stopPropagation();
    const current = historyRef.current;
    drag.current = { pointerId: event.pointerId, mode, lastClientX: event.clientX, lastClientY: event.clientY,
      x: mode === 'create' ? clamp(point.x, 0, 1 - 1 / sourceWidth) : point.x,
      y: mode === 'create' ? clamp(point.y, 0, 1 - 1 / sourceHeight) : point.y,
      crop: { ...current.present.recipe.crop }, before: current };
    endGroup();
    cropStage.current?.setPointerCapture(event.pointerId);
  }
  function moveCrop(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId || unavailable || geometryLocked) return;
    const point = sourcePoint(event.clientX, event.clientY);
    if (!point) return;
    current.lastClientX = event.clientX; current.lastClientY = event.clientY;
    const ratio = aspectRatio(historyRef.current.present.aspect, sourceWidth, sourceHeight);
    let crop: Crop;
    if (current.mode === 'move') crop = { ...current.crop,
      x: clamp(current.crop.x + point.x - current.x, 0, 1 - current.crop.width),
      y: clamp(current.crop.y + point.y - current.y, 0, 1 - current.crop.height) };
    else if (current.mode === 'create') {
      const corner: Corner = `${point.y < current.y ? 'n' : 's'}${point.x < current.x ? 'w' : 'e'}` as Corner;
      const start = { x: current.x, y: current.y, width: 0, height: 0 };
      crop = resizeCrop(start, corner, point, sourceWidth, sourceHeight, ratio);
    } else crop = resizeCrop(current.crop, current.mode, point, sourceWidth, sourceHeight, ratio);
    patch({ crop }, 'crop-drag');
  }
  function finishCrop(event: PointerEvent<HTMLDivElement>, cancel = false) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    // A fast resize can end between pointer moves. Include the release in
    // the same history entry without resizing on an ordinary handle click.
    if (!cancel && (event.clientX !== current.lastClientX || event.clientY !== current.lastClientY)) moveCrop(event);
    drag.current = null;
    if (cancel) replaceHistory(current.before);
    endGroup();
    if (cropStage.current?.hasPointerCapture(event.pointerId)) cropStage.current.releasePointerCapture(event.pointerId);
  }
  function cropKey(event: KeyboardEvent<HTMLButtonElement>, corner?: Corner) {
    if (unavailable || geometryLocked || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const amount = event.shiftKey ? 10 : 1;
    const dx = (event.key === 'ArrowRight' ? amount : event.key === 'ArrowLeft' ? -amount : 0) / sourceWidth;
    const dy = (event.key === 'ArrowDown' ? amount : event.key === 'ArrowUp' ? -amount : 0) / sourceHeight;
    const current = historyRef.current.present, crop = current.recipe.crop;
    if (corner) {
      const ratio = aspectRatio(current.aspect, sourceWidth, sourceHeight);
      const point = { x: crop.x + (corner.endsWith('e') ? crop.width : 0) + dx,
        y: crop.y + (corner.startsWith('s') ? crop.height : 0) + dy };
      if (ratio) {
        const sameDirection = corner === 'se' || corner === 'nw' ? 1 : -1;
        if (dx) point.y += dx * sourceWidth / ratio / sourceHeight * sameDirection;
        else point.x += dy * sourceHeight * ratio / sourceWidth * sameDirection;
      }
      patch({ crop: resizeCrop(crop, corner, point, sourceWidth, sourceHeight,
        ratio) }, 'crop-keyboard');
    } else patch({ crop: { ...crop, x: clamp(crop.x + dx, 0, 1 - crop.width), y: clamp(crop.y + dy, 0, 1 - crop.height) } }, 'crop-keyboard');
  }

  async function apply(restore = false) {
    if (!session || unavailable || vectorPending || (restore ? paletteChanged || !session.canRestore : !dirty || !previewReady || outputTooLarge)) return;
    endGroup(); setBusy(true); setFailure(null);
    const controller = new AbortController();
    applyController.current = controller;
    try {
      if (restore) await restoreImageEditingSession(session, controller.signal);
      else await applyImageEditingSession(session, historyRef.current.present.recipe, controller.signal, historyRef.current.present.vectorSvg ?? null,
        paletteChanged ? historyRef.current.present.swatches ?? undefined : undefined, historyRef.current.present.perspective ?? null);
      if (alive.current && !closed.current && !controller.signal.aborted) close();
    } catch (error) {
      if (alive.current && !closed.current && !controller.signal.aborted) setFailure({ phase: 'apply', error });
    } finally { if (alive.current && !closed.current) setBusy(false); }
  }

  function keyDown(event: KeyboardEvent<HTMLDialogElement>) {
    event.stopPropagation();
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
    else if (event.key.toLowerCase() === 'y') { event.preventDefault(); redo(); }
  }

  const error = stale ? copy.stale : mutationBlocked ? copy.locked : failure ? errorText(failure, copy, vector)
    : outputTooLarge ? copy.outputLimit : '';
  const tracing = rasterSource ? <RasterVectorizationControls locale={locale} settings={traceSettings}
        disabled={unavailable || vectorPending || !!recipe.tone} locked={geometryLocked} pending={tracePending} hasVector={vector}
        objectMode={vector && editMode === 'objects'}
        summary={traceSummary && traceSummary.svg === vectorSvg ? traceSummary : undefined} error={traceError}
        onChange={settings => { setTraceSettings(settings); setTraceError(undefined); }}
        onTraceRegion={cropped ? () => void traceRaster(true) : undefined}
        onTrace={() => void traceRaster()} onCancel={cancelTrace} /> : null;
  const objects = vector && editMode === 'objects' && vectorSvg !== undefined;
  return createPortal(<dialog ref={dialog} className="image-editor-dialog" aria-labelledby={titleId}
    aria-describedby={descriptionId} onCancel={event => { event.preventDefault(); close(); }} onKeyDown={keyDown}>
    <header className="image-editor-header">
      <h2 id={titleId}>{objects ? <PenTool size={17} aria-hidden="true" /> : <ImageIcon size={17} aria-hidden="true" />}{copy.title}</h2>
      <span className="artwork-name">{session?.visual.fileName}</span>
      <span id={descriptionId} className="image-editor-sr-only">{copy.description}</span>
      <button type="button" className="image-editor-close" aria-label={copy.close} onClick={close}><X size={20} aria-hidden="true" /></button>
    </header>
    {loading ? <p className="image-editor-loading" role="status">{copy.loading}</p> : null}
    {session ? <div className="image-editor-body">
      <div className="image-editor-toolbar">
        <div className="image-editor-actions">
          <button type="button" disabled={unavailable || vectorPending || !history.past.length} onClick={undo}><Undo2 size={16} aria-hidden="true" />{copy.undo}</button>
          <button type="button" disabled={unavailable || vectorPending || !history.future.length} onClick={redo}><Redo2 size={16} aria-hidden="true" />{copy.redo}</button>
          <button type="button" disabled={unavailable || vectorPending} onClick={reset}>{geometryLocked ? copy.resetAdjustments : copy.reset}</button>
          {!vector && rasterSource && !geometryLocked && <button type="button" disabled={unavailable}
            onClick={() => setCorrecting(true)}><ScanLine size={16} aria-hidden="true" />{scan.title}</button>}
          {rasterSource && !geometryLocked && <button type="button" disabled={unavailable || vectorPending || !!recipe.tone}
            onClick={() => { endGroup(); setTraceError(undefined); setInkDraft({ session, draft: history.present }); }}>
            <Feather size={16} aria-hidden="true" />{inkCopy(locale).title}</button>}
          {!vector && rasterSource && <button type="button" disabled={unavailable || !outputSize || !previewReady} onClick={() => setDetail(true)}>
            <ZoomIn size={16} aria-hidden="true" />{raster.details}</button>}
          {!geometryLocked && <button type="button" disabled={unavailable || vectorPending || !previewReady || !outputSize || outputTooLarge}
            onClick={() => setExportDraft({ session, draft: history.present })}><Download size={16} aria-hidden="true" />{artworkExportCopy(locale).title}</button>}
        </div>
        {session.canRestore ? <button type="button" disabled={unavailable || vectorPending || paletteChanged} onClick={() => void apply(true)}>{copy.restore}</button> : null}
        {vector ? <div className="artwork-switch" role="group" aria-label={vectorCopy.mode}>
          <button type="button" disabled={unavailable || vectorPending} aria-pressed={editMode === 'image'} onClick={() => setEditMode('image')}><ImageIcon size={14} aria-hidden="true" />{vectorCopy.wholeImage}</button>
          <button type="button" disabled={unavailable || geometryLocked || vectorPending} aria-pressed={editMode === 'objects'} onClick={() => setEditMode('objects')}><PenTool size={14} aria-hidden="true" />{vectorCopy.objects}</button>
        </div> : null}
      </div>
      {geometryLocked ? <p className="image-editor-notice" role="status">{copy.geometryLocked}</p> : null}
      {objects ? <ArtworkColors inks={production?.inks} swatches={history.present.swatches} onSwatches={changeSwatches}>
        <VectorArtworkEditor frame={frame} tracing={tracing}
          scan={rasterSource && page ? { ...page, url: perspective || scanRecipe ? corrected?.url : sourceUrl,
            region: scanRecipe && imageEditDimensions(page.width, page.height, scanRecipe).crop, enabled: inkOverlay } : undefined}
          initialRegion={rasterSource && cropped ? recipe.crop : undefined} value={vectorSvg} onChange={changeVector}
        onEndGroup={endGroup} onPendingChange={setVectorPending} disabled={unavailable || geometryLocked} locale={locale} />
      </ArtworkColors> :
      <ArtworkWorkspace label={vectorCopy.wholeImage} dockLabel={copy.inspector} disabled={unavailable}
        tools={reveal => <>
          {([['crop', CropIcon], ['orientation', RotateCw], ['size', Scaling], ['adjustments', SlidersHorizontal]] as const).map(([key, icon]) =>
            <ArtworkTool key={key} icon={icon} label={copy[key]} disabled={unavailable || (geometryLocked && key !== 'adjustments')}
              onClick={() => { if (key === 'crop') setLargePreview(false); reveal(imageSections.current[key] ?? null); }} />)}
          <hr />
          <ArtworkTool icon={Maximize} label={copy.expandPreview} aria-pressed={largePreview}
            onClick={() => setLargePreview(current => !current)} />
        </>}
        toolbar={<>
          <strong>{largePreview ? copy.preview : !vector && perspective ? scan.page : copy.source}</strong>
            <div className="image-editor-compare artwork-switch" role="group" aria-label={copy.compare}>
              <button type="button" aria-pressed={comparison === 'original'} onClick={() => setComparison('original')}>{copy.original}</button>
              <button type="button" aria-pressed={comparison === 'edited'} onClick={() => setComparison('edited')}>{copy.edited}</button>
            </div>
        </>}
        hint={largePreview ? copy.preview : copy.cropHint}
        dock={<aside className="image-editor-controls" aria-label={vectorCopy.properties}>
        <h3><SlidersHorizontal size={15} aria-hidden="true" />{vectorCopy.properties}</h3>
        {tracing}
        {recipe.tone && <p className="image-editor-hint" role="status">{rasterToneCopy(locale).vectorHint}</p>}
        <fieldset tabIndex={-1} ref={element => { imageSections.current.crop = element; }} disabled={unavailable || geometryLocked}><legend>{copy.crop}</legend>
          <label>{copy.aspect}<select value={history.present.aspect} onChange={event => selectAspect(event.target.value as Aspect)}>
            {([['free', copy.free], ['original', copy.originalAspect], ['square', copy.square], ['4:3', copy.landscape43], ['3:2', copy.landscape32], ['16:9', copy.wide], ['3:4', copy.portrait]] as const).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select></label>
          <div className="image-editor-numbers">
            <NumberField label={copy.cropX} value={cropPixels.x} min={0} max={Math.max(0, sourceWidth - cropPixels.width)} onChange={value => numericCrop('x', value)} onEnd={endGroup} />
            <NumberField label={copy.cropY} value={cropPixels.y} min={0} max={Math.max(0, sourceHeight - cropPixels.height)} onChange={value => numericCrop('y', value)} onEnd={endGroup} />
            <NumberField label={copy.cropWidth} value={cropPixels.width} min={Math.min(1, cropPixels.width)} max={sourceWidth - cropPixels.x} onChange={value => numericCrop('width', value)} onEnd={endGroup} />
            <NumberField label={copy.cropHeight} value={cropPixels.height} min={Math.min(1, cropPixels.height)} max={sourceHeight - cropPixels.y} onChange={value => numericCrop('height', value)} onEnd={endGroup} />
          </div>
          <button type="button" onClick={() => change({ ...recipe, crop: { x: 0, y: 0, width: 1, height: 1 } }, null, 'free')}>{copy.fullImage}</button>
        </fieldset>
        <div className="image-editor-control-column">
          <fieldset tabIndex={-1} ref={element => { imageSections.current.orientation = element; }} disabled={unavailable || geometryLocked}><legend>{copy.orientation}</legend>
            <div className="image-editor-button-row">
              <button type="button" onClick={() => patch({ rotation: wrapAngle(recipe.rotation - 90) })}><RotateCcw size={16} aria-hidden="true" />{copy.rotateLeft}</button>
              <button type="button" onClick={() => patch({ rotation: wrapAngle(recipe.rotation + 90) })}><RotateCw size={16} aria-hidden="true" />{copy.rotateRight}</button>
            </div>
            <NumberField label={copy.rotation} value={recipe.rotation} min={-180} max={180} onChange={rotation => patch({ rotation }, 'rotation')} onEnd={endGroup} />
            <div className="image-editor-button-row">
              <button type="button" aria-pressed={recipe.flipX} onClick={() => patch({ flipX: !recipe.flipX })}><FlipHorizontal size={15} aria-hidden="true" />{copy.flipHorizontal}</button>
              <button type="button" aria-pressed={recipe.flipY} onClick={() => patch({ flipY: !recipe.flipY })}><FlipVertical size={15} aria-hidden="true" />{copy.flipVertical}</button>
            </div>
          </fieldset>
          <fieldset tabIndex={-1} ref={element => { imageSections.current.size = element; }} disabled={unavailable || geometryLocked}><legend>{copy.size}</legend>
            <NumberField label={copy.outputWidth} value={recipe.outputWidth ?? outputSize?.width ?? 1} min={1} max={vector ? IMAGE_EDIT_MAX_OUTPUT_EDGE : Math.min(IMAGE_EDIT_MAX_OUTPUT_EDGE, nativeSize?.width ?? Math.max(sourceWidth, sourceHeight))}
              onChange={outputWidth => patch({ outputWidth: Math.round(outputWidth) }, 'output-width')} onEnd={endGroup} />
            <small className="image-editor-hint">{copy.proportional}</small>
            <button type="button" disabled={recipe.outputWidth === undefined} onClick={() => patch({ outputWidth: undefined })}>{copy.nativeSize}</button>
            {!vector && outputSize && <>
              {minimum != null ? <span>{raster.profile} · {minimum} ppi</span> :
                <NumberField label={raster.target} min={1} max={9600} value={targetPpi} onChange={setTargetPpi} onEnd={endGroup} />}
              {placed && <RasterPrintSize locale={locale} width={outputSize.width} target={target} placement={placed} frame />}
              <NumberField label={raster.width} min={.01} max={Number.MAX_SAFE_INTEGER} value={widthMm} onChange={setPrintWidth} onEnd={endGroup} />
              <RasterPrintSize locale={locale} width={outputSize.width} target={target} placement={{ width: widthMm,
                height: widthMm * outputSize.height / outputSize.width, ppi: outputSize.width * 25.4 / widthMm }} />
              <small className="image-editor-hint">{raster.physical}</small>
            </>}
          </fieldset>
        </div>
        <fieldset tabIndex={-1} ref={element => { imageSections.current.adjustments = element; }} disabled={unavailable}><legend>{copy.adjustments}</legend>
          {(['brightness', 'contrast', 'saturation'] as const).map(key => <label key={key}>
            <span className="image-editor-range-label"><span>{copy[key]}</span><output>{recipe[key] > 0 ? '+' : ''}{recipe[key]}</output></span>
            <input type="range" aria-label={copy[key]} min={-100} max={100} step={1} value={recipe[key]}
              onChange={event => patch({ [key]: event.currentTarget.valueAsNumber }, key)} onPointerUp={endGroup} onKeyUp={endGroup} onBlur={endGroup} />
          </label>)}
          <label className="image-editor-checkbox"><input type="checkbox" checked={recipe.grayscale} onChange={event => patch({ grayscale: event.target.checked })} />{copy.grayscale}</label>
          {rasterSource && !vector && <RasterToneControls locale={locale} tone={recipe.tone}
            onChange={(tone, group) => patch({ tone }, group)} onEnd={endGroup} />}
          {rasterSource && !vector && !unavailable && <RasterHistogramPanel locale={locale} session={session}
            geometryKey={JSON.stringify({ ...DEFAULT_IMAGE_EDITS, ...geometry(recipe) })} perspective={perspective}
            edited={previewReady ? preview.blob : undefined} previewFailed={failure?.phase === 'preview'} previewMaxEdge={PREVIEW_MAX_EDGE} />}
        </fieldset>
        </aside>}>
      <div className="image-editor-previews" data-expanded={largePreview}>
        <section className="image-editor-preview-panel" aria-label={copy.source} hidden={largePreview}>
          <div className="image-editor-board" style={boardStyle(sourceWidth, sourceHeight)} ref={sourceBoard}>
            <div className="image-editor-crop-stage" ref={cropStage}
              style={{ width: sourceWidth * displayScale, height: sourceHeight * displayScale }}
              onPointerDown={event => startCrop(event, 'create')} onPointerMove={moveCrop}
              onPointerUp={event => finishCrop(event)} onPointerCancel={event => finishCrop(event, true)}
              onLostPointerCapture={event => finishCrop(event, true)}>
              {cropUrl ? <img src={cropUrl} alt={session.visual.alt || copy.original} draggable={false} />
                : <span>{corrected?.failed ? copy.previewFailed : copy.preparing}</span>}
              <div className="image-editor-crop-selection" hidden={!cropUrl} style={{ left: `${recipe.crop.x * 100}%`, top: `${recipe.crop.y * 100}%`, width: `${recipe.crop.width * 100}%`, height: `${recipe.crop.height * 100}%` }}>
                <button type="button" className="image-editor-crop-move" aria-label={copy.moveCrop} aria-describedby={cropHintId}
                  disabled={unavailable || geometryLocked} onPointerDown={event => startCrop(event, 'move')}
                  onKeyDown={event => cropKey(event)} onKeyUp={endGroup}><span className="image-editor-crop-grid" aria-hidden="true" /></button>
                {!geometryLocked ? CORNERS.map(corner => <button key={corner} type="button" className="image-editor-crop-handle" data-corner={corner}
                  aria-label={copy[({ nw: 'resizeTopLeft', ne: 'resizeTopRight', sw: 'resizeBottomLeft', se: 'resizeBottomRight' } as const)[corner]]}
                  aria-describedby={cropHintId} disabled={unavailable} onPointerDown={event => startCrop(event, corner)}
                  onKeyDown={event => cropKey(event, corner)} onKeyUp={endGroup} />) : null}
              </div>
            </div>
          </div>
          <p className="image-editor-preview-meta">{perspective && !vector ? scan.page : copy.sourceSize}: {sourceWidth} × {sourceHeight} {copy.pixels}</p>
          <span id={cropHintId} className="image-editor-sr-only">{copy.cropKeyboard}</span>
        </section>
        <section className="image-editor-preview-panel" aria-label={copy.preview}>
          <div className="image-editor-board"
            style={comparison === 'edited' && outputSize ? boardStyle(outputSize.width, outputSize.height) : boardStyle(session.sourceWidth, session.sourceHeight)}
            aria-busy={!previewReady && comparison === 'edited'}>
            {comparison === 'original' ? <img src={sourceUrl} alt={session.visual.alt || copy.original} />
              : previewReady ? <img src={preview.url} alt={session.visual.alt || copy.edited} />
                : <span>{failure?.phase === 'preview' ? copy.previewFailed : copy.preparing}</span>}
          </div>
          <div className="image-editor-preview-meta"><span>{copy.resultSize}: {outputSize ? `${outputSize.width} × ${outputSize.height} ${copy.pixels}` : '—'}</span>
            {previewPpi !== undefined && <span className="raster-density" data-low={previewPpi + 1e-8 < target}
              title={placed ? raster.frame : raster.sheet}>
              {placed ? 'DTP' : 'PDF'} · {previewPpi.toLocaleString(locale, { maximumFractionDigits: 2 })} ppi
              {previewPpi + 1e-8 < target && <span> · {raster.low}</span>}
            </span>}
            <span role="status" aria-live="polite">{previewReady ? copy.previewReady : failure?.phase === 'preview' ? '' : copy.preparing}</span></div>
        </section>
      </div>
      </ArtworkWorkspace>}
    </div> : null}
    {error ? <div className="image-editor-error" role="alert">{error}
      {fit && !geometryLocked && !unavailable && <button type="button" className="raster-fit" onClick={() => patch({ outputWidth: fit.width })}>
        {raster.fit} · {fit.width} × {fit.height} px</button>}
    </div> : null}
    <footer className="image-editor-footer"><span className="image-editor-hint">{busy ? copy.applying : objects ? (rasterSource ? traceCopy.retained : vectorCopy.retained) : copy.description}</span>
      <div className="image-editor-actions"><button type="button" onClick={close}>{copy.cancel}</button>
        <button type="button" className="image-editor-primary" disabled={loading || unavailable || vectorPending || !dirty || !previewReady || !outputSize || outputTooLarge}
          onClick={() => void apply()}><Check size={15} aria-hidden="true" />{busy ? copy.applying : copy.apply}</button></div>
    </footer>
    {inkOpen && <ManuscriptInkDialog session={session} locale={locale} perspective={perspective}
      crop={cropped ? recipe.crop : undefined} replacing={vector} pending={tracePending} error={traceError}
      onTrace={request => void traceRaster(cropped, request)}
      onClose={() => { cancelTrace(); setInkDraft(undefined); setTraceError(undefined); }} />}
    {correcting && session && !vector && !geometryLocked && !unavailable && <ScanCorrectionDialog
      session={session} sourceUrl={sourceUrl} recipe={recipe} perspective={perspective} locale={locale}
      onClose={() => setCorrecting(false)} onAccept={acceptScan} />}
    {detail && session && !vector && !unavailable && outputSize && <RasterDetailDialog session={session}
      geometry={outputSize} perspective={perspective} recipe={recipe} locale={locale} onClose={() => setDetail(false)} />}
    {session && exportDraft?.session === session && exportDraft.draft === history.present && !unavailable && !vectorPending &&
      previewReady && outputSize && !outputTooLarge && <ArtworkExportDialog session={session} draft={history.present}
        preview={preview.url} size={outputSize} production={production} rasterWidthMm={vector ? undefined : widthMm} targetPpi={targetPpi} onClose={() => setExportDraft(undefined)} />}
  </dialog>, document.body);
}

function boardStyle(width: number, height: number) {
  const ratio = width / height;
  return { aspectRatio: ratio, width: 'min(100%, calc((100cqh - 3.5rem) * ' + ratio + '))' };
}

function NumberField({ label, value, min, max, onChange, onEnd }: {
  label: string; value: number; min: number; max: number; onChange(value: number): void; onEnd(): void;
}) {
  const [text, setText] = useState(() => formatNumber(value));
  useLayoutEffect(() => setText(formatNumber(value)), [value]);
  return <label>{label}<input type="number" aria-label={label} value={text} min={min} max={max} step="any"
    onChange={event => { setText(event.target.value); const next = event.target.valueAsNumber; if (Number.isFinite(next)) onChange(clamp(next, min, max)); }}
    onBlur={() => { setText(formatNumber(value)); onEnd(); }}
    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} /></label>;
}

function clamp(value: number, min: number, max: number) { return Math.min(Math.max(value, min), Math.max(min, max)); }
function formatNumber(value: number) { return String(Math.round(value * 100) / 100); }
function wrapAngle(angle: number) { return ((angle + 180) % 360 + 360) % 360 - 180; }
function geometry(recipe: ImageEditRecipe) {
  return { crop: { ...recipe.crop }, rotation: recipe.rotation, flipX: recipe.flipX, flipY: recipe.flipY, outputWidth: recipe.outputWidth };
}
function aspectRatio(aspect: Aspect, width: number, height: number) {
  return aspect === 'free' ? null : aspect === 'original' ? width / height : aspect === 'square' ? 1
    : aspect === '4:3' ? 4 / 3 : aspect === '3:2' ? 3 / 2 : aspect === '16:9' ? 16 / 9 : 3 / 4;
}
function dimensions(width: number, height: number, recipe: ImageEditRecipe, vector = false) {
  try { return imageEditDimensions(width, height, recipe, { vector }); } catch { return null; }
}

function boundDrafts(drafts: Draft[], future = false): Draft[] {
  const kept: Draft[] = [], artwork = new Set<string>();
  let bytes = 0;
  for (const draft of future ? drafts : [...drafts].reverse()) {
    const additional = draft.vectorSvg && !artwork.has(draft.vectorSvg) ? draft.vectorSvg.length * 2 : 0;
    if (kept.length >= MAX_DRAFT_HISTORY || (kept.length > 0 && bytes + additional > 16 * 1024 * 1024)) break;
    kept.push(draft); bytes += additional;
    if (draft.vectorSvg) artwork.add(draft.vectorSvg);
  }
  return future ? kept : kept.reverse();
}

function resizeCrop(crop: Crop, corner: Corner, point: { x: number; y: number }, width: number, height: number, ratio: number | null): Crop {
  const east = corner.endsWith('e'), south = corner.startsWith('s');
  const anchorX = crop.x + (east ? 0 : crop.width), anchorY = crop.y + (south ? 0 : crop.height);
  const maxWidth = (east ? 1 - anchorX : anchorX) * width, maxHeight = (south ? 1 - anchorY : anchorY) * height;
  let nextWidth = clamp((point.x - anchorX) * (east ? 1 : -1) * width, Math.min(1, maxWidth), maxWidth);
  let nextHeight = clamp((point.y - anchorY) * (south ? 1 : -1) * height, Math.min(1, maxHeight), maxHeight);
  if (ratio) {
    const widthDelta = Math.abs(nextWidth - crop.width * width);
    const heightDelta = Math.abs(nextHeight - crop.height * height) * ratio;
    nextWidth = Math.min(widthDelta >= heightDelta ? nextWidth : nextHeight * ratio, maxWidth, maxHeight * ratio);
    nextHeight = nextWidth / ratio;
  }
  const normalizedWidth = clamp(nextWidth / width, Number.EPSILON, 1);
  const normalizedHeight = clamp(nextHeight / height, Number.EPSILON, 1);
  return {
    x: clamp(east ? anchorX : anchorX - normalizedWidth, 0, 1 - normalizedWidth),
    y: clamp(south ? anchorY : anchorY - normalizedHeight, 0, 1 - normalizedHeight),
    width: normalizedWidth, height: normalizedHeight,
  };
}

function errorText({ error, phase }: Failure, copy: ImageEditingCopy, vector = false) {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  const messages: Record<string, string> = {
    'source-unavailable': copy.unavailable, 'source-mismatch': copy.sourceMismatch,
    'unsupported-format': copy.unsupported, 'unsupported-source': vector ? copy.unsupported : copy.animated, 'animated-source': copy.animated,
    'source-limit': copy.sourceLimit, 'output-limit': copy.outputLimit,
    'render-failed': phase === 'apply' ? copy.applyFailed : copy.previewFailed,
    'stale-session': copy.stale, 'geometry-locked': copy.geometryLocked,
  };
  return messages[code] ?? (phase === 'load' ? copy.loadFailed : phase === 'preview' ? copy.previewFailed : copy.applyFailed);
}
