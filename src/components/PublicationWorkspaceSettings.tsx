import { useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import { useTranslation } from '../i18n';
import { activePublicationArrangement, defaultPublicationWorkspacePreferences, moveWorkspaceItem, publicationWorkspacePresets, type PublicationWorkspacePreferences, type PublicationWorkspaceArrangement, type PublicationToolGroupId, type PublicationToolId } from './publicationWorkspaceLayout';

const labels: Record<string, readonly string[]> = {
 en: ['Workspace', 'Preset', 'Typesetting', 'Typography', 'Graphics', 'Scholarly editing', 'Press preparation', 'Custom', 'Panel position', 'Left', 'Right', 'Tool group order', 'Tool order', 'Move up', 'Move down', 'Reset workspace', 'Changes are saved locally as Custom. Drag within a list or use the arrow buttons.'],
 hu: ['Munkaterület', 'Elrendezés', 'Tördelés', 'Tipográfia', 'Grafikai szerkesztés', 'Tudományos szerkesztés', 'Nyomdai előkészítés', 'Egyéni', 'Panelek helye', 'Bal', 'Jobb', 'Eszközcsoportok sorrendje', 'Eszközök sorrendje', 'Mozgatás felfelé', 'Mozgatás lefelé', 'Munkaterület visszaállítása', 'A módosítások helyben, Egyéni elrendezésként mentődnek. Húzd az elemeket a listában, vagy használd a nyílgombokat.'],
 de: ['Arbeitsbereich', 'Vorgabe', 'Satz', 'Typografie', 'Grafik', 'Wissenschaftliche Bearbeitung', 'Druckvorbereitung', 'Benutzerdefiniert', 'Panelposition', 'Links', 'Rechts', 'Reihenfolge der Werkzeuggruppen', 'Werkzeugreihenfolge', 'Nach oben', 'Nach unten', 'Arbeitsbereich zurücksetzen', 'Änderungen werden lokal als benutzerdefinierte Vorgabe gespeichert. Ziehen oder Pfeiltasten verwenden.'],
};
export function publicationWorkspaceLabel(locale: string) { return (labels[locale] ?? labels.en!)[0]!; }

function ReorderList<T extends string>({ order, names, onChange, up, down }: {
  order: readonly T[]; names: Record<T, string>; onChange: (order: T[]) => void; up: string; down: string;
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
      <button type="button" disabled={index === 0} title={up} aria-label={up + ': ' + names[id]} onClick={() => onChange(moveWorkspaceItem(order, id, order[index - 1]!))}><ArrowUp size={14} /></button>
      <button type="button" disabled={index === order.length - 1} title={down} aria-label={down + ': ' + names[id]} onClick={() => onChange(moveWorkspaceItem(order, id, order[index + 1]!))}><ArrowDown size={14} /></button>
    </li>)}
  </ol>;
}

export function PublicationWorkspaceSettings({ preferences, onChange, groupNames, toolNames }: {
  preferences: PublicationWorkspacePreferences;
  onChange: (next: PublicationWorkspacePreferences) => void;
  groupNames: Record<PublicationToolGroupId, string>;
  toolNames: Record<PublicationToolId, string>;
}) {
  const { locale } = useTranslation();
  const c = labels[locale] ?? labels.en!;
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
    <small>{c[16]}</small>
    <h4>{c[11]}</h4>
    <ReorderList order={layout.groupOrder} names={groupNames} onChange={groupOrder => customize({ groupOrder })} up={c[13]!} down={c[14]!} />
    <h4>{c[12]}</h4>
    {layout.groupOrder.map(group => <details key={group}><summary>{groupNames[group]}</summary>
      <ReorderList order={layout.toolOrder[group]} names={toolNames} onChange={order => customize({ toolOrder: { ...layout.toolOrder, [group]: order } })} up={c[13]!} down={c[14]!} />
    </details>)}
    <button type="button" className="studio-menu-secondary-action" onClick={() => onChange(defaultPublicationWorkspacePreferences())}>{c[15]}</button>
  </section>;
}
