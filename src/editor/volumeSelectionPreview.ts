import type { Transaction } from '@tiptap/pm/state';
import { useVolumeFormattingPreview, clearVolumeFormattingPreview } from './volumeFormattingPreviewStore';
import type { SharedStudyOwner, SharedStudySurface } from '../workspace/sharedStudySurface';
import type { WorkspaceDocumentIdentity } from '../workspace/documentSession';
import type { OmiManuscriptState } from '../types/omi';
import type { VolumeSelectionOwner, VolumeSelectionPoint } from './volumeSelection';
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

/** Match the entire canonical owner set, never a partial mounted volume. */
export function eligibleVolumePreviewViews(owners: readonly VolumeSelectionOwner[] | null,
  views: readonly VolumeSelectionView[]): VolumeSelectionView[] {
  if (!owners || owners.length < 2 || owners.length !== views.length) return [];
  const result: VolumeSelectionView[] = [];
  for (const owner of owners) {
    const matches = views.filter(view => view.rootSectionId === owner.rootSectionId && view.identity === owner.identity
      && view.view.state.doc === owner.doc && view.view.dom.isConnected);
    if (matches.length !== 1) return [];
    result.push(matches[0]!);
  }
  return new Set(result).size === owners.length ? result : [];
}

/** While a read-only volume selection is visible, editing shortcuts must
 * never fall through to the unrelated native caret or selection. */
export function blocksVolumePreviewKey(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'isComposing'>): boolean {
  if (event.isComposing) return true;
  if (event.key === 'Backspace' || event.key === 'Delete' || event.key === 'Enter' || event.key === 'Tab') return true;
  if (event.ctrlKey || event.metaKey) return ['b', 'i', 'u', 'x', 'v', 'z', 'y'].includes(event.key.toLowerCase());
  return event.key.length === 1;
}

/** All existing local formatting panels share these markers. Keep the
 * logical selection intact and consume their activation until group routing
 * is available; clearing it on pointerdown would allow a local mutation. */
export function isVolumeLocalFormattingControl(target: EventTarget | null): boolean {
  const element = target as Element | null;
  return Boolean(element && typeof element.closest === 'function'
    && element.closest('[data-editor-formatting-controls], .omi-rich-text-toolbar'));
}

export function invalidatesVolumePreviewTransaction(transaction: Pick<Transaction, 'docChanged'>): boolean {
  return transaction.docChanged;
}

/** Context-menu clipboard actions do not necessarily emit a keyboard event. */
export function blocksVolumeClipboardMutation(event: Pick<Event, 'type' | 'cancelable'>, selectionCurrent: boolean, insideOwner: boolean): boolean {
  return selectionCurrent && insideOwner && event.cancelable && ['cut', 'paste', 'drop'].includes(event.type);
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
  const views = (): VolumeSelectionView[] => {
    try {
      const owners = surface.readVolumeSelectionOwners(readManuscript(), identity);
      if (!owners) return [];
      const mounted = [...surface.store.getState().owners.values()].flatMap(owner =>
        owner.scope?.kind === 'study' && !owner.editor.isDestroyed ? [{ rootSectionId: owner.scope.rootSectionId, identity: owner.editor, view: owner.editor.view }] : []);
      return eligibleVolumePreviewViews(owners, mounted);
    } catch { return []; }
  };
  const clear = () => { surface.clearVolumeSelection(); highlight.clear(); clearVolumeFormattingPreview(surface); };
  function select(anchor: VolumeSelectionPoint, head: VolumeSelectionPoint) {
    const selection = surface.setVolumeSelection(readManuscript(), identity, anchor, head);
    if (selection && highlight.render(buildVolumeDOMRanges(selection, views()))) {
      const state = surface.readVolumeFormattingState(readManuscript(), identity);
      if (state) useVolumeFormattingPreview.setState({ preview: { surface, state, count: selection.ranges.length } });
      else clearVolumeFormattingPreview(surface);
      return selection;
    }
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
  const blockLocalFormatting = (event: Event): boolean => {
    if (!isVolumeLocalFormattingControl(event.target)
      || !surface.readVolumeSelection(readManuscript(), identity)) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  };
  const start = (event: PointerEvent) => {
    if (blockLocalFormatting(event)) return;
    if (event.button === 2 && surface.readVolumeSelection(readManuscript(), identity)
      && event.target instanceof Node && views().some(owner => owner.view.dom.contains(event.target as Node))) return;
    cancel();
    if (!event.altKey || !views().length || !controller.start(normalized(event))) return;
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
    if (pointer !== null || !event.isTrusted) return;
    const selection = surface.readVolumeSelection(readManuscript(), identity);
    const active = document.activeElement;
    if (!selection || !active || !views().some(owner => owner.view.dom.contains(active))) return;
    const payload = buildVolumeClipboard(selection, document);
    if (payload && writeVolumeClipboard(event, payload)) event.stopImmediatePropagation();
    else cancel();
  };
  const key = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' && blockLocalFormatting(event)) return;
    // Let the browser generate a trusted copy event; don't clear the preview
    // before that event arrives. Modifier-only key presses also retain it.
    if (isVolumeCopyShortcut(event) || ['Control', 'Meta', 'Shift', 'Alt'].includes(event.key)) return;
    const currentSelection = surface.readVolumeSelection(readManuscript(), identity);
    const active = document.activeElement;
    if (currentSelection && views().some(owner => (active && owner.view.dom.contains(active))
      || (event.target instanceof Node && owner.view.dom.contains(event.target as Node)))
      && blocksVolumePreviewKey(event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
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
    // Prevent native ProseMirror key handlers from also moving the caret.
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const clipboardMutation = (event: Event) => {
    const active = document.activeElement;
    const target = event.target;
    const insideOwner = views().some(owner => (active && owner.view.dom.contains(active))
      || (target instanceof Node && owner.view.dom.contains(target)));
    if (!blocksVolumeClipboardMutation(event, Boolean(surface.readVolumeSelection(readManuscript(), identity)), insideOwner)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const beforeInput = (event: InputEvent) => {
    const active = document.activeElement;
    if (!active || !views().some(owner => owner.view.dom.contains(active))
      || !surface.readVolumeSelection(readManuscript(), identity)) return;
    if (event.cancelable) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else {
      // An IME/noncancelable browser edit cannot safely retain the preview.
      cancel();
    }
  };
  const unsubscribe = surface.store.subscribe(cancel);
  const editors = new Set<SharedStudyOwner>();
  const onTransaction = ({ transaction }: { transaction: Transaction }) => {
    // Focus/selection/plugin metadata transactions may follow the shortcut.
    // They do not invalidate exact document snapshots. User navigation is
    // handled separately by key and pointer capture.
    if (invalidatesVolumePreviewTransaction(transaction)) cancel();
  };
  const sync = () => {
    const current = new Set(surface.store.getState().owners.values());
    for (const owner of editors) if (!current.has(owner)) { owner.editor.off('transaction', onTransaction); editors.delete(owner); }
    for (const owner of current) if (!editors.has(owner)) { owner.editor.on('transaction', onTransaction); editors.add(owner); }
  };
  sync();
  const unsubscribeOwners = surface.store.subscribe(sync);
  const localActivation = (event: Event) => { blockLocalFormatting(event); };
  document.addEventListener('pointerdown', start, true);
  document.addEventListener('mousedown', localActivation, true);
  document.addEventListener('click', localActivation, true);
  document.addEventListener('change', localActivation, true);
  document.addEventListener('input', localActivation, true);
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerup', finish, true);
  document.addEventListener('pointercancel', cancel, true);
  document.addEventListener('keydown', key, true);
  document.addEventListener('copy', copy, true);
  document.addEventListener('cut', clipboardMutation, true);
  document.addEventListener('paste', clipboardMutation, true);
  document.addEventListener('drop', clipboardMutation, true);
  document.addEventListener('beforeinput', beforeInput, true);
  win.addEventListener('blur', cancel);
  return () => {
    cancel(); unsubscribe(); unsubscribeOwners();
    for (const owner of editors) owner.editor.off('transaction', onTransaction);
    document.removeEventListener('pointerdown', start, true);
    document.removeEventListener('mousedown', localActivation, true);
    document.removeEventListener('click', localActivation, true);
    document.removeEventListener('change', localActivation, true);
    document.removeEventListener('input', localActivation, true);
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('pointerup', finish, true);
    document.removeEventListener('pointercancel', cancel, true);
    document.removeEventListener('keydown', key, true);
    document.removeEventListener('copy', copy, true);
    document.removeEventListener('cut', clipboardMutation, true);
    document.removeEventListener('paste', clipboardMutation, true);
    document.removeEventListener('drop', clipboardMutation, true);
    document.removeEventListener('beforeinput', beforeInput, true);
    win.removeEventListener('blur', cancel);
  };
}
