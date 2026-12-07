import { getCatalogSurface } from '../i18n/catalogSurface';
import { useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import { useTranslation } from '../i18n';
import { MAX_NAMED_WORKSPACE_LAYOUTS, normalizeWorkspaceLayoutName } from '../workspace/preferences';
import type { NamedPublicationLayout } from '../workspace/namedPublicationLayouts';
import { normalizePublicationDockWidth, PUBLICATION_DOCK_WIDTH, activePublicationArrangement, defaultPublicationWorkspacePreferences, moveWorkspaceItem, publicationWorkspacePresets, type PublicationWorkspacePreferences, type PublicationWorkspaceArrangement, type PublicationToolGroupId, type PublicationToolId } from './publicationWorkspaceLayout';

const labels: Record<string, readonly string[]> = {
 en: ['Workspace', 'Preset', 'Typesetting', 'Typography', 'Graphics', 'Scholarly editing', 'Press preparation', 'Custom', 'Panel position', 'Left', 'Right', 'Tool group order', 'Tool order', 'Move up', 'Move down', 'Reset workspace', 'Changes are saved locally as Custom. Drag within a list or use the arrow buttons.'],
 hu: ['Munkaterület', 'Elrendezés', 'Tördelés', 'Tipográfia', 'Grafikai szerkesztés', 'Tudományos szerkesztés', 'Nyomdai előkészítés', 'Egyéni', 'Panelek helye', 'Bal', 'Jobb', 'Eszközcsoportok sorrendje', 'Eszközök sorrendje', 'Mozgatás felfelé', 'Mozgatás lefelé', 'Munkaterület visszaállítása', 'A módosítások helyben, Egyéni elrendezésként mentődnek. Húzd az elemeket a listában, vagy használd a nyílgombokat.'],
 de: ['Arbeitsbereich', 'Vorgabe', 'Satz', 'Typografie', 'Grafik', 'Wissenschaftliche Bearbeitung', 'Druckvorbereitung', 'Benutzerdefiniert', 'Panelposition', 'Links', 'Rechts', 'Reihenfolge der Werkzeuggruppen', 'Werkzeugreihenfolge', 'Nach oben', 'Nach unten', 'Arbeitsbereich zurücksetzen', 'Änderungen werden lokal als benutzerdefinierte Vorgabe gespeichert. Ziehen oder Pfeiltasten verwenden.'],
};
export function publicationWorkspaceLabel(locale: string) { return (labels[locale] ?? labels.en!)[0]!; }

function ReorderList<T extends string>({ order, names, onChange, up, down, visible, onVisibilityChange, visibilityLabel }: {
  order: readonly T[]; names: Record<T, string>; onChange: (order: T[]) => void; up: string; down: string;
  visible?: (id: T) => boolean; onVisibilityChange?: (id: T, show: boolean) => void; visibilityLabel?: string;
}) {
  const [dragged, setDragged] = useState<T | null>(null);
  return <ol className="publication-workspace-order">
    {order.map((id, index) => <li key={id} data-workspace-item={id}
      onDragOver={event => { if (dragged) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } }}
      onDrop={event => { if (!dragged) return; event.preventDefault(); onChange(moveWorkspaceItem(order, dragged, id)); setDragged(null); }}>
      <span className="publication-workspace-grip" draggable onDragStart={event => {
        setDragged(id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', id);
      }} onDragEnd={() => setDragged(null)} aria-hidden="true"><GripVertical size={16} /></span>
      <span>{names[id]}</span>
      {visible && onVisibilityChange && id !== 'workspace' && id !== 'layout' ? <input type="checkbox" aria-label={visibilityLabel + ': ' + names[id]} checked={visible(id)} onChange={event => onVisibilityChange(id, event.target.checked)} /> : null}
      <button type="button" disabled={index === 0} title={up} aria-label={up + ': ' + names[id]} onClick={() => onChange(moveWorkspaceItem(order, id, order[index - 1]!))}><ArrowUp size={14} /></button>
      <button type="button" disabled={index === order.length - 1} title={down} aria-label={down + ': ' + names[id]} onClick={() => onChange(moveWorkspaceItem(order, id, order[index + 1]!))}><ArrowDown size={14} /></button>
    </li>)}
  </ol>;
}

const namedCopy = {
  en: { width: 'Dock width', visibility: 'Show on toolbar', title: 'My layouts', name: 'Layout name', save: 'Save current layout', choose: 'Saved layout', none: 'Choose a layout', apply: 'Apply layout', remove: 'Delete layout', saved: 'Layout saved.', applied: 'Layout applied.', removed: 'Layout deleted.', failed: 'Layout change could not be saved.', hint: 'Toolbar visibility does not remove commands from the menu. Named layouts are stored for your account on this device.' },
  hu: { width: 'Dokk szélessége', visibility: 'Megjelenítés az eszköztáron', title: 'Saját elrendezések', name: 'Elrendezés neve', save: 'Jelenlegi elrendezés mentése', choose: 'Mentett elrendezés', none: 'Válasszon elrendezést', apply: 'Elrendezés alkalmazása', remove: 'Elrendezés törlése', saved: 'Elrendezés mentve.', applied: 'Elrendezés alkalmazva.', removed: 'Elrendezés törölve.', failed: 'Az elrendezés módosítása nem menthető.', hint: 'Az eszköztár láthatósága nem törli a menüparancsokat. Az elrendezések a fiókhoz, ezen az eszközön mentődnek.' },
  de: { width: 'Dockbreite', visibility: 'In Symbolleiste anzeigen', title: 'Meine Layouts', name: 'Layoutname', save: 'Aktuelles Layout speichern', choose: 'Gespeichertes Layout', none: 'Layout auswählen', apply: 'Layout anwenden', remove: 'Layout löschen', saved: 'Layout gespeichert.', applied: 'Layout angewendet.', removed: 'Layout gelöscht.', failed: 'Layoutänderung konnte nicht gespeichert werden.', hint: 'Befehle bleiben im Menü verfügbar. Layouts werden für Ihr Konto auf diesem Gerät gespeichert.' },
} as const;

export function PublicationWorkspaceSettings({ preferences, onChange, groupNames, toolNames, dockWidth, onDockWidthChange, namedLayouts, onSaveLayout, onApplyLayout, onDeleteLayout }: {
  preferences: PublicationWorkspacePreferences;
  onChange: (next: PublicationWorkspacePreferences) => void;
  groupNames: Record<PublicationToolGroupId, string>;
  toolNames: Record<PublicationToolId, string>;
  dockWidth: number; onDockWidthChange: (width: number) => void;
  namedLayouts: readonly NamedPublicationLayout[];
  onSaveLayout: (name: string) => boolean; onApplyLayout: (name: string) => boolean; onDeleteLayout: (name: string) => boolean;
}) {
  const { locale } = useTranslation();
  const c = labels[locale] ?? labels.en!;
  const copy = getCatalogSurface(locale, 'interface', 'publicationWorkspaceSettingsCopy') ?? (locale === 'hu' ? namedCopy.hu : locale === 'de' ? namedCopy.de : namedCopy.en);
  const [name, setName] = useState('');
  const [selected, setSelected] = useState('');
  const [status, setStatus] = useState('');
  const validName = normalizeWorkspaceLayoutName(name);
  const canSave = validName !== null && namedLayouts.length < MAX_NAMED_WORKSPACE_LAYOUTS && !namedLayouts.some(item => item.name === validName);
  const canApply = namedLayouts.some(item => item.name === selected);
  const layout = activePublicationArrangement(preferences);
  const customize = (patch: Partial<PublicationWorkspaceArrangement>) => onChange({ preset: 'custom', custom: { ...layout, ...patch } });
  return <section className="publication-workspace-settings">
    <label>{c[1]}<select value={preferences.preset} onChange={event => {
      const preset = publicationWorkspacePresets.find(item => item === event.target.value);
      if (preset) onChange({ ...preferences, preset });
    }}>{publicationWorkspacePresets.map((preset, index) => <option key={preset} value={preset}>{c[index + 2]}</option>)}</select></label>
    <label>{c[8]}<select value={layout.dockSide} onChange={event => customize({ dockSide: event.target.value === 'left' ? 'left' : 'right' })}>
      <option value="left">{c[9]}</option><option value="right">{c[10]}</option>
    </select></label>
    <label>{copy.width} ({dockWidth} px)<input type="range" min={PUBLICATION_DOCK_WIDTH.min} max={PUBLICATION_DOCK_WIDTH.max} value={dockWidth}
      aria-label={copy.width} onChange={event => onDockWidthChange(normalizePublicationDockWidth(event.target.valueAsNumber))} /></label>
    <small>{c[16]}</small>
    <small>{copy.hint}</small>
    <fieldset className="omi-workspace-layout-controls">
      <legend>{copy.title}</legend>
      <label>{copy.name}<input type="text" maxLength={60} value={name} onChange={event => { setName(event.target.value); setStatus(''); }} /></label>
      <button type="button" disabled={!canSave} onClick={() => {
        if (!validName || !canSave) return;
        const success = onSaveLayout(validName);
        setStatus(success ? copy.saved : copy.failed);
        if (success) { setSelected(validName); setName(''); }
      }}>{copy.save}</button>
      <label>{copy.choose}<select value={canApply ? selected : ''} onChange={event => { setSelected(event.target.value); setStatus(''); }}>
        <option value="">{copy.none}</option>
        {namedLayouts.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
      </select></label>
      <div className="omi-workspace-layout-actions">
        <button type="button" disabled={!canApply} onClick={() => setStatus(onApplyLayout(selected) ? copy.applied : copy.failed)}>{copy.apply}</button>
        <button type="button" disabled={!canApply} onClick={() => {
          const success = onDeleteLayout(selected);
          setStatus(success ? copy.removed : copy.failed);
          if (success) setSelected('');
        }}>{copy.remove}</button>
      </div>
      {status ? <p role="status">{status}</p> : null}
    </fieldset>
    <h4>{c[11]}</h4>
    <ReorderList order={layout.groupOrder} names={groupNames} onChange={groupOrder => customize({ groupOrder })} up={c[13]!} down={c[14]!}
      visible={id => !layout.hiddenGroups?.includes(id)} visibilityLabel={copy.visibility}
      onVisibilityChange={(id, show) => customize({ hiddenGroups: show ? (layout.hiddenGroups ?? []).filter(item => item !== id) : [...(layout.hiddenGroups ?? []), id] })} />
    <h4>{c[12]}</h4>
    {layout.groupOrder.map(group => <details key={group}><summary>{groupNames[group]}</summary>
      <ReorderList order={layout.toolOrder[group]} names={toolNames} onChange={order => customize({ toolOrder: { ...layout.toolOrder, [group]: order } })} up={c[13]!} down={c[14]!}
        visible={id => !layout.hiddenTools?.includes(id)} visibilityLabel={copy.visibility}
        onVisibilityChange={(id, show) => customize({ hiddenTools: show ? (layout.hiddenTools ?? []).filter(item => item !== id) : [...(layout.hiddenTools ?? []), id] })} />
    </details>)}
    <button type="button" className="studio-menu-secondary-action" onClick={() => { onChange(defaultPublicationWorkspacePreferences()); onDockWidthChange(PUBLICATION_DOCK_WIDTH.default); }}>{c[15]}</button>
  </section>;
}
