import { publicationCommandDefinitions } from './publicationCommands';
import type { PublicationToolId } from './publicationWorkspaceLayout';

/** Deliberately limited to navigation/display commands, not destructive or
 * persistent document changes. The physical key code is layout independent. */
export const publicationShortcutIds = ['styles', 'paragraphStyles', 'tableStyles', 'typography', 'pageStyles', 'thumbnails', 'page', 'margins', 'proofing', 'resources', 'view', 'units', 'ruler', 'presentation', 'frames', 'workspace', 'export'] as const satisfies readonly PublicationToolId[];
export type PublicationShortcutId = typeof publicationShortcutIds[number];
export type PublicationShortcutKey = string;
export type PublicationShortcuts = Partial<Record<PublicationShortcutId, PublicationShortcutKey>>;
export const PUBLICATION_SHORTCUTS_KEY = 'omi.publication.shortcuts.v1';
export const DEFAULT_PUBLICATION_SHORTCUTS: Readonly<PublicationShortcuts> = Object.freeze({ thumbnails: 'KeyP', typography: 'KeyT', frames: 'KeyF', workspace: 'KeyW' });
export const publicationShortcutKeys = Array.from({ length: 26 }, (_, index) => 'Key' + String.fromCharCode(65 + index));

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
export function isPublicationShortcutKey(value: unknown): value is PublicationShortcutKey {
  return typeof value === 'string' && /^Key[A-Z]$/.test(value);
}
export function normalizePublicationShortcuts(value: unknown): PublicationShortcuts {
  const result: PublicationShortcuts = {};
  if (!value || typeof value !== 'object') return { ...DEFAULT_PUBLICATION_SHORTCUTS };
  const raw = value as Record<string, unknown>, used = new Set<string>();
  for (const id of publicationShortcutIds) {
    const key = raw[id];
    if (isPublicationShortcutKey(key) && !used.has(key)) { result[id] = key; used.add(key); }
  }
  return result;
}
export function readPublicationShortcuts(storage?: StorageLike): PublicationShortcuts {
  try {
    const raw = JSON.parse((storage ?? globalThis.localStorage)?.getItem(PUBLICATION_SHORTCUTS_KEY) ?? 'null');
    return raw?.version === 1 ? normalizePublicationShortcuts(raw.bindings) : { ...DEFAULT_PUBLICATION_SHORTCUTS };
  } catch { return { ...DEFAULT_PUBLICATION_SHORTCUTS }; }
}
export function savePublicationShortcuts(bindings: PublicationShortcuts, storage?: StorageLike) {
  try { (storage ?? globalThis.localStorage)?.setItem(PUBLICATION_SHORTCUTS_KEY, JSON.stringify({ version: 1, bindings: normalizePublicationShortcuts(bindings) })); }
  catch { /* unavailable storage does not prevent editing */ }
}

export function assignPublicationShortcut(bindings: PublicationShortcuts, id: PublicationShortcutId, key: string):
  { ok: true; bindings: PublicationShortcuts } | { ok: false; conflict?: PublicationShortcutId } {
  if (!publicationShortcutIds.includes(id)) return { ok: false };
  if (!key) { const next = { ...bindings }; delete next[id]; return { ok: true, bindings: next }; }
  if (!isPublicationShortcutKey(key)) return { ok: false };
  const conflict = publicationShortcutIds.find(other => other !== id && bindings[other] === key);
  if (conflict) return { ok: false, conflict };
  return { ok: true, bindings: { ...bindings, [id]: key } };
}
export function publicationShortcutLabel(key: PublicationShortcutKey): string {
  return 'Ctrl+Alt+Shift+' + key.slice(3);
}
export function publicationShortcutAria(key: PublicationShortcutKey): string {
  return 'Control+Alt+Shift+' + key.slice(3);
}
type ShortcutEvent = Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'code' | 'repeat' | 'isComposing' | 'defaultPrevented' | 'getModifierState'>;
export function matchPublicationShortcut(bindings: PublicationShortcuts, event: ShortcutEvent): PublicationShortcutId | undefined {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.metaKey ||
      !event.ctrlKey || !event.altKey || !event.shiftKey || event.getModifierState('AltGraph') ||
      !isPublicationShortcutKey(event.code)) return undefined;
  return publicationShortcutIds.find(id => Object.hasOwn(publicationCommandDefinitions, id) && bindings[id] === event.code);
}
