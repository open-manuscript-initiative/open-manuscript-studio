import { translateCatalog } from '../i18n/translate';
import type { NamedPublicationLayout } from '../workspace/namedPublicationLayouts';
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from '../i18n';
import { publicationCommandCategories, type PublicationCommandCategory, type PublicationCommandRegistry } from './publicationCommands';

import { publicationShortcutLabel, publicationShortcutAria, type PublicationShortcuts, type PublicationShortcutId } from './publicationShortcuts';
import { WorkspaceMenuNavigationContext } from '../workspace/workspaceMenuNavigationContext';
import { buildHistoryMenu, buildUnifiedMenu, executeUnifiedMenuEntry, type UnifiedMenuEntry } from '../workspace/unifiedMenu';
import { getWorkspaceMenuLabels, getLegacyRouteLabels } from '../i18n/workspaceMenuLabels';
import { workspaceMenuCategories, type WorkspaceMenuCategory } from '../workspace/registry';
import { useVolumeHistoryActions, useEditorHistoryActions } from '../editor/useEditorHistoryActions';

const labels: Record<string, readonly string[]> = {
  en: ['Publication commands', 'Document', 'Layout', 'Typography', 'Objects', 'Tables', 'Publishing', 'View', 'Workspace', 'Integrations'],
  hu: ['Kiadványszerkesztési parancsok', 'Dokumentum', 'Tördelés', 'Tipográfia', 'Objektumok', 'Táblázat', 'Publikálás', 'Nézet', 'Munkaterület', 'Integrációk'],
  de: ['Publikationsbefehle', 'Dokument', 'Satz', 'Typografie', 'Objekte', 'Tabellen', 'Publizieren', 'Ansicht', 'Arbeitsbereich', 'Integrationen'],
};

export function PublicationCommandMenu({ registry, shortcuts, namedLayouts = [], onApplyLayout }: { registry: PublicationCommandRegistry; shortcuts: PublicationShortcuts;
  namedLayouts?: readonly NamedPublicationLayout[]; onApplyLayout?: (name: string) => boolean }) {
  const { locale, t } = useTranslation();
  const navigation = useContext(WorkspaceMenuNavigationContext);
  const history = useEditorHistoryActions(locale, registry.typography.enabled);
  const volume = useVolumeHistoryActions(locale, registry.typography.enabled);
  const unifiedLabels = getWorkspaceMenuLabels(locale);
  const unified = navigation ? buildUnifiedMenu(registry, navigation.routes, getLegacyRouteLabels(locale, t), history) : null;
  type MenuCategory = PublicationCommandCategory | WorkspaceMenuCategory;
  const categories: readonly MenuCategory[] = navigation ? workspaceMenuCategories
    : ['document', 'edit', ...publicationCommandCategories.filter(category => category !== 'document')];
  const menuName = navigation ? unifiedLabels.title : (labels[locale] ?? labels.en!)[0];
  const copy = labels[locale] ?? labels.en!;
  const layoutLabel = translateCatalog(locale, "/interface/uiLabels/publicationCommandMenu.apply-layout-23bcdc5");
  const [open, setOpen] = useState<MenuCategory | null>(null);
  const groupId = useId();
  const focusEdge = useRef<'first' | 'last' | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open && focusEdge.current) {
      const items = list.current?.querySelectorAll<HTMLButtonElement>('button:enabled');
      if (items?.length) items[focusEdge.current === 'first' ? 0 : items.length - 1]?.focus();
    }
    focusEdge.current = null;
  }, [open]);
  const root = useRef<HTMLElement>(null);
  const buttons = useRef<Partial<Record<MenuCategory, HTMLButtonElement | null>>>({});
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(null);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  return <nav ref={root} className="publication-command-menu" data-unified-command-menu={navigation ? 'true' : undefined} aria-label={menuName} onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      buttons.current[open]?.focus();
      setOpen(null);
    }
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(null);
  }}>
    {categories.map(category => {
      const commands: UnifiedMenuEntry[] = unified
        ? unified.filter(command => command.category === category)
        : Object.values(registry).filter(command => command.category === category).map(command => ({
          kind: 'publication', id: `publication:${command.id}`, category: command.category, label: command.label,
          command: command.id, enabled: command.enabled, active: command.active,
        }));
      if (!unified && category === 'edit') commands.push(...buildHistoryMenu(history));
      if (!commands.length) return null;
      const label = navigation || category === 'edit' ? unifiedLabels.categories[category as WorkspaceMenuCategory]
        : copy[publicationCommandCategories.indexOf(category as PublicationCommandCategory) + 1];
      return <div key={category} className="publication-command-group">
        <button type="button" className="publication-command-category" ref={element => { buttons.current[category] = element; }}
          aria-label={menuName + ': ' + label} aria-expanded={open === category}
          aria-controls={open === category ? groupId : undefined}
          onKeyDown={event => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            event.stopPropagation();
            const first = event.key === 'ArrowDown';
            if (open === category) {
              const items = list.current?.querySelectorAll<HTMLButtonElement>('button:enabled');
              if (items?.length) items[first ? 0 : items.length - 1]?.focus();
            } else {
              focusEdge.current = first ? 'first' : 'last';
              setOpen(category);
            }
          }}
          onClick={() => setOpen(current => current === category ? null : category)}>
          {label}<ChevronDown size={12} aria-hidden="true" />
        </button>
        {open === category ? <div className="publication-command-list" id={groupId} ref={list} role="group" aria-label={label}
          onKeyDown={event => {
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
            const index = items.indexOf(event.target as HTMLButtonElement);
            if (index < 0) return;
            event.preventDefault();
            event.stopPropagation();
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
              : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
            items[next]?.focus();
          }}>
          {commands.map(command => { const shortcut = command.kind === 'publication' ? shortcuts[command.command as PublicationShortcutId] : undefined; return <button key={command.id} type="button" disabled={!command.enabled}
            data-workspace-command={command.id}
            data-editor-history-command={command.kind === 'history' ? command.command : undefined}
            data-publication-command={command.kind === 'publication' ? command.command : undefined} aria-pressed={command.active}
            aria-keyshortcuts={shortcut ? publicationShortcutAria(shortcut) : command.kind === 'history'
              ? command.command === 'undo' ? 'Control+z Meta+z' : 'Control+y Control+Shift+z Meta+Shift+z' : undefined}
            onClick={() => {
              if (executeUnifiedMenuEntry(command, registry, navigation?.open, history)) {
                if (command.kind !== 'history') buttons.current[category]?.focus();
                setOpen(null);
              }
            }}><span>{command.label}</span>{shortcut ? <kbd>{publicationShortcutLabel(shortcut)}</kbd>
              : command.kind === 'history' ? <kbd>{command.command === 'undo' ? 'Ctrl+Z' : 'Ctrl+Y'}</kbd> : null}</button>; })}
          {category === 'edit' && volume ? (['undo', 'redo'] as const).map(kind =>
            <button key={'volume-history:' + kind} type="button" disabled={!volume[kind].enabled}
              data-volume-history-command={kind} onClick={() => { volume[kind].execute(); setOpen(null); }}>
              <span>{volume[kind].label}</span>
            </button>) : null}
          {category === 'workspace' && registry.workspace.enabled && onApplyLayout ? namedLayouts.map(layout => <button key={'layout:' + layout.name} type="button" data-publication-named-layout={layout.name}
            onClick={() => { if (onApplyLayout(layout.name)) { buttons.current[category]?.focus(); setOpen(null); } }}>
            <span>{layoutLabel + ': ' + layout.name}</span>
          </button>) : null}
        </div> : null}
      </div>;
    })}
  </nav>;
}
