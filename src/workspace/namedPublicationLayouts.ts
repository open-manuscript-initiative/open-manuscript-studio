import { activePublicationArrangement, normalizePublicationArrangement, normalizePublicationDockWidth, publicationWorkspacePresets, type PublicationWorkspacePreferences } from '../components/publicationWorkspaceLayout';
import { normalizeWorkspaceLayoutName, MAX_NAMED_WORKSPACE_LAYOUTS, type WorkspaceStorage } from './preferences';

export const NAMED_PUBLICATION_LAYOUTS_KEY = 'omi.publication.named-layouts.v1';
export interface NamedPublicationLayout {
  name: string;
  preferences: PublicationWorkspacePreferences;
  dockWidth: number;
}

export function normalizeNamedPublicationLayouts(raw: unknown): NamedPublicationLayout[] {
  if (!Array.isArray(raw)) return [];
  const layouts: NamedPublicationLayout[] = [];
  for (const candidate of raw.slice(0, 100)) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    const value = candidate as Partial<NamedPublicationLayout>;
    const name = normalizeWorkspaceLayoutName(value.name);
    const preferences = value.preferences;
    if (!name || !preferences || typeof preferences !== 'object' || !publicationWorkspacePresets.includes(preferences.preset)
      || layouts.some(layout => layout.name === name)) continue;
    layouts.push({ name, preferences: { preset: preferences.preset, custom: normalizePublicationArrangement(preferences.custom) },
      dockWidth: normalizePublicationDockWidth(value.dockWidth) });
    if (layouts.length >= MAX_NAMED_WORKSPACE_LAYOUTS) break;
  }
  return layouts;
}

/** Never fall back to unscoped localStorage for named user data. */
export function readNamedPublicationLayouts(storage?: WorkspaceStorage): NamedPublicationLayout[] {
  try {
    const raw = JSON.parse(storage?.getItem(NAMED_PUBLICATION_LAYOUTS_KEY) ?? 'null');
    return raw?.version === 1 ? normalizeNamedPublicationLayouts(raw.layouts) : [];
  } catch { return []; }
}

export function writeNamedPublicationLayouts(layouts: readonly NamedPublicationLayout[], storage?: WorkspaceStorage): boolean {
  if (!storage) return false;
  try {
    const previous = storage.getItem(NAMED_PUBLICATION_LAYOUTS_KEY);
    if (previous !== null) {
      let raw: { version?: number } | null = null;
      try { raw = JSON.parse(previous); } catch { /* replace corrupt data */ }
      if (typeof raw?.version === 'number' && raw.version > 1) return false;
    }
    const value = JSON.stringify({ version: 1, layouts: normalizeNamedPublicationLayouts(layouts) });
    storage.setItem(NAMED_PUBLICATION_LAYOUTS_KEY, value);
    return storage.getItem(NAMED_PUBLICATION_LAYOUTS_KEY) === value;
  } catch { return false; }
}

export function addNamedPublicationLayout(layouts: readonly NamedPublicationLayout[], rawName: string,
  preferences: PublicationWorkspacePreferences, dockWidth: number): NamedPublicationLayout[] | null {
  const name = normalizeWorkspaceLayoutName(rawName);
  if (!name || layouts.length >= MAX_NAMED_WORKSPACE_LAYOUTS || layouts.some(layout => layout.name === name)) return null;
  // Save the effective arrangement, not a mutable reference to the live preset.
  return normalizeNamedPublicationLayouts([...layouts, { name, preferences: {
    preset: 'custom', custom: activePublicationArrangement(preferences),
  }, dockWidth }]);
}
export function deleteNamedPublicationLayout(layouts: readonly NamedPublicationLayout[], name: string): NamedPublicationLayout[] | null {
  const next = layouts.filter(layout => layout.name !== name);
  return next.length === layouts.length ? null : normalizeNamedPublicationLayouts(next);
}
