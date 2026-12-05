import type { SharedStudyOwner, SharedStudySurface } from '../workspace/sharedStudySurface';
import type { WorkspaceDocumentIdentity } from '../workspace/documentSession';
import type { OmiManuscriptState } from '../types/omi';
import type { VolumeSelectionPoint } from './volumeSelection';
import { extendVolumeSelectionByStudy, volumeSelectionKeyDirection } from './volumeKeyboardSelection';
import { buildVolumeClipboard, isVolumeCopyShortcut, writeVolumeClipboard } from './volumeSelectionClipboard';
import { createVolumePointerSelection } from './volumePointerSelection';
import { buildVolumeDOMRanges, resolveVolumePointerHit, volumePointerHitIsCurrent, type VolumeSelectionView } from './volumeSelectionDOM';

export const VOLUME_HIGHLIGHT_NAME = 'omi-volume-selection';
type HighlightRegistry = { set(name: string, value: unknown): unknown; delete(name: string): boolean; get(name: string): unknown };
export function createVolumeHighlight(registry: HighlightRegistry, create: (ranges: Range[]) => unknown) {
  let owned: unknown;
  function clear() {
    if (owned !== undefined && registry.get(VOLUME_HIGHLIGHT_NAME) === owned) registry.delete(VOLUME_HIGHLIGHT_NAME);
    owned = undefined;
  }
  return {
    clear,
    render(ranges: Range[] | null): boolean {
      clear();
      if (!ranges?.length) return false;
      owned = create(ranges);
      registry.set(VOLUME_HIGHLIGHT_NAME, owned);
      return true;
    },
  };
}

/** Experimental read-only preview. Until mutation routing is
 * implemented, use an explicit Alt-drag gesture rather than replacing native
 * selection. Unsupported browsers retain all existing behavior. */
export function attachVolumeSelectionPreview(surface: SharedStudySurface, identity: WorkspaceDocumentIdentity,
  readManuscript: () => OmiManuscriptState, document: Document): () => void {
  const win = document.defaultView;
  const api = win as unknown as { CSS?: { highlights?: HighlightRegistry }; Highlight?: new (...ranges: Range[]) => unknown } | null;
  const registry = api?.CSS?.highlights, Highlight = api?.Highlight;
  if (!win || !registry || !Highlight) return () => {};
  const highlight = createVolumeHighlight(registry, ranges => new Highlight(...ranges));
  const views = (): VolumeSelectionView[] => [...surface.store.getState().owners.values()].flatMap(owner =>
    owner.scope?.kind === 'study' && !owner.editor.isDestroyed ? [{ rootSectionId: owner.scope.rootSectionId, identity: owner.editor, view: owner.editor.view }] : []);
  const clear = () => { surface.clearVolumeSelection(); highlight.clear(); };
  function select(anchor: VolumeSelectionPoint, head: VolumeSelectionPoint) {
    const selection = surface.setVolumeSelection(readManuscript(), identity, anchor, head);
    if (selection && highlight.render(buildVolumeDOMRanges(selection, views()))) return selection;
    clear(); return null;
  }
  const controller = createVolumePointerSelection({
    hit: (x, y) => resolveVolumePointerHit(views(), document.elementFromPoint(x, y), x, y),
    isCurrent: hit => volumePointerHitIsCurrent(hit, views()),
    select,
    clear,
  });
  let pointer: number | null = null;
  const cancel = () => { pointer = null; controller.cancel(); };
  const normalized = (event: PointerEvent) => ({
    pointerId: event.pointerId, pointerType: event.pointerType, isPrimary: event.isPrimary, button: event.button,
    buttons: event.buttons, clientX: event.clientX, clientY: event.clientY,
    altKey: false, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey,
  });
  const start = (event: PointerEvent) => {
    cancel();
    if (!event.altKey || !controller.start(normalized(event))) return;
    pointer = event.pointerId;
    event.preventDefault();
  };
  const move = (event: PointerEvent) => {
    if (pointer !== event.pointerId) return;
    if (!(event.buttons & 1)) { cancel(); return; }
    controller.move(normalized(event)); event.preventDefault();
  };
  const finish = (event: PointerEvent) => {
    if (pointer !== event.pointerId) return;
    controller.finish(normalized(event)); pointer = null; event.preventDefault();
  };
  // Preview only: never allow a logical selection to be mistaken for an
  // actionable native selection on a subsequent keyboard operation.
  const copy = (event: ClipboardEvent) => {
    if (pointer !== null) return;
    const selection = surface.readVolumeSelection(readManuscript(), identity);
    const active = document.activeElement;
    if (!selection || !active || !views().some(owner => owner.view.dom.contains(active))) return;
    const payload = buildVolumeClipboard(selection, document);
    if (payload && writeVolumeClipboard(event, payload)) event.stopImmediatePropagation();
    else cancel();
  };
  const key = (event: KeyboardEvent) => {
    // Let the browser generate a trusted copy event; don't clear the preview
    // before that event arrives. Modifier-only key presses also retain it.
    if (isVolumeCopyShortcut(event) || ['Control', 'Meta', 'Shift', 'Alt'].includes(event.key)) return;
    const direction = volumeSelectionKeyDirection(event);
    if (direction === null || pointer !== null) { cancel(); return; }
    const focused = views().filter(owner => owner.view.hasFocus() && owner.view.dom.contains(document.activeElement));
    const owner = focused[0];
    const manuscript = readManuscript();
    const owners = surface.readVolumeSelectionOwners(manuscript, identity);
    if (focused.length !== 1 || !owner || !owners || !owner.view.state.selection.empty) { cancel(); return; }
    const previous = surface.readVolumeSelection(manuscript, identity);
    if (previous && previous.anchor.rootSectionId !== owner.rootSectionId) { cancel(); return; }
    const anchor = { rootSectionId: owner.rootSectionId, position: owner.view.state.selection.anchor };
    const next = extendVolumeSelectionByStudy(owners, anchor, previous, direction, select);
    if (!next) clear();
    // Only explicit preview shortcuts inside a fully eligible editor are consumed.
    event.preventDefault();
  };
  const unsubscribe = surface.store.subscribe(cancel);
  const editors = new Set<SharedStudyOwner>();
  const onTransaction = () => cancel();
  const sync = () => {
    const current = new Set(surface.store.getState().owners.values());
    for (const owner of editors) if (!current.has(owner)) { owner.editor.off('transaction', onTransaction); editors.delete(owner); }
    for (const owner of current) if (!editors.has(owner)) { owner.editor.on('transaction', onTransaction); editors.add(owner); }
  };
  sync();
  const unsubscribeOwners = surface.store.subscribe(sync);
  document.addEventListener('pointerdown', start, true);
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerup', finish, true);
  document.addEventListener('pointercancel', cancel, true);
  document.addEventListener('keydown', key, true);
  document.addEventListener('copy', copy, true);
  win.addEventListener('blur', cancel);
  return () => {
    cancel(); unsubscribe(); unsubscribeOwners();
    for (const owner of editors) owner.editor.off('transaction', onTransaction);
    document.removeEventListener('pointerdown', start, true);
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('pointerup', finish, true);
    document.removeEventListener('pointercancel', cancel, true);
    document.removeEventListener('keydown', key, true);
    document.removeEventListener('copy', copy, true);
    win.removeEventListener('blur', cancel);
  };
}
