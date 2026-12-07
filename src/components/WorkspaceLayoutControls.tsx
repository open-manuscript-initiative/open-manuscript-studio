import { getCatalogSurface } from '../i18n/catalogSurface';
import { useState } from 'react';
import { useTranslation } from '../i18n';
import { MAX_NAMED_WORKSPACE_LAYOUTS, normalizeWorkspaceLayoutName, type AuthoringWorkspaceMode, type NamedWorkspaceLayout, type WorkspaceViewPreferences } from '../workspace/preferences';
import { proofreadingPanelIds, type ProofreadingPanelId } from '../workspace/proofreadingWorkspace';

const labels = {
  en: { panels: 'Proofreading panels', names: ['Changes', 'Comments', 'Language checking', 'History', 'Validation'], up: 'Move up', down: 'Move down', layouts: 'My layouts', name: 'Layout name', save: 'Save current layout', choose: 'Saved layout', none: 'Choose a layout', apply: 'Apply layout', remove: 'Delete layout', saved: 'Layout saved.', applied: 'Layout applied.', removed: 'Layout deleted.', failed: 'Layout change could not be saved.', hint: 'Saved on this device for your account. Panel availability still follows the current session.' },
  hu: { panels: 'Korrektúrapanelek', names: ['Változások', 'Megjegyzések', 'Nyelvi ellenőrzés', 'Előzmények', 'Validálás'], up: 'Mozgatás felfelé', down: 'Mozgatás lefelé', layouts: 'Saját elrendezések', name: 'Elrendezés neve', save: 'Jelenlegi elrendezés mentése', choose: 'Mentett elrendezés', none: 'Válasszon elrendezést', apply: 'Elrendezés alkalmazása', remove: 'Elrendezés törlése', saved: 'Elrendezés mentve.', applied: 'Elrendezés alkalmazva.', removed: 'Elrendezés törölve.', failed: 'Az elrendezés módosítása nem menthető.', hint: 'A fiókjához, ezen az eszközön mentve. A panelek elérhetőségét az aktuális munkamenet határozza meg.' },
  de: { panels: 'Korrekturpanels', names: ['Änderungen', 'Kommentare', 'Sprachprüfung', 'Verlauf', 'Validierung'], up: 'Nach oben', down: 'Nach unten', layouts: 'Meine Layouts', name: 'Layoutname', save: 'Aktuelles Layout speichern', choose: 'Gespeichertes Layout', none: 'Layout auswählen', apply: 'Layout anwenden', remove: 'Layout löschen', saved: 'Layout gespeichert.', applied: 'Layout angewendet.', removed: 'Layout gelöscht.', failed: 'Layoutänderung konnte nicht gespeichert werden.', hint: 'Für Ihr Konto auf diesem Gerät gespeichert. Die Verfügbarkeit richtet sich nach der aktuellen Sitzung.' },
} as const;

export function WorkspaceLayoutControls({ mode, view, layouts, historyAvailable, validationAvailable, onUpdate, onSave, onApply, onDelete }: {
  mode: AuthoringWorkspaceMode; view: WorkspaceViewPreferences; layouts: readonly NamedWorkspaceLayout[];
  historyAvailable: boolean; validationAvailable: boolean; onUpdate: (patch: Partial<WorkspaceViewPreferences>) => void;
  onSave: (name: string) => boolean; onApply: (name: string) => boolean; onDelete: (name: string) => boolean;
}) {
  const { locale } = useTranslation();
  const copy = getCatalogSurface(locale, 'interface', 'workspaceLayoutControlsCopy') ?? (locale === 'hu' ? labels.hu : locale === 'de' ? labels.de : labels.en);
  const [name, setName] = useState('');
  const [selected, setSelected] = useState('');
  const [status, setStatus] = useState('');
  const saved = layouts.filter(layout => layout.mode === mode);
  const normalizedName = normalizeWorkspaceLayoutName(name);
  const canSave = normalizedName !== null && layouts.length < MAX_NAMED_WORKSPACE_LAYOUTS && !saved.some(layout => layout.name === normalizedName);
  const canApply = saved.some(layout => layout.name === selected);
  const panelOrder = view.panelOrder.filter((id): id is ProofreadingPanelId => (proofreadingPanelIds as readonly string[]).includes(id));
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= panelOrder.length) return;
    const next = [...panelOrder];
    [next[index], next[target]] = [next[target]!, next[index]!];
    onUpdate({ panelOrder: next });
  };
  return <div className="omi-workspace-layout-controls">
    {mode === 'proofreading' ? <fieldset>
      <legend>{copy.panels}</legend>
      {panelOrder.map((id, index) => {
        const label = copy.names[proofreadingPanelIds.indexOf(id)];
        const unavailable = id === 'history' ? !historyAvailable : id === 'validation' ? !validationAvailable : false;
        return <div key={id} className="omi-workspace-panel-row" data-workspace-panel-setting={id}>
          <label className="omi-workspace-panel-toggle"><input type="checkbox" checked={view.visiblePanels.includes(id)} disabled={unavailable}
            onChange={event => onUpdate({ visiblePanels: event.target.checked ? [...view.visiblePanels, id] : view.visiblePanels.filter(panel => panel !== id) })} />{label}</label>
          <button type="button" aria-label={copy.up + ': ' + label} disabled={index === 0 || unavailable} onClick={() => move(index, -1)}>↑</button>
          <button type="button" aria-label={copy.down + ': ' + label} disabled={index === panelOrder.length - 1 || unavailable} onClick={() => move(index, 1)}>↓</button>
        </div>;
      })}
    </fieldset> : null}
    <fieldset>
      <legend>{copy.layouts}</legend>
      <p>{copy.hint}</p>
      <label>{copy.name}<input value={name} maxLength={60} onChange={event => { setName(event.target.value); setStatus(''); }} /></label>
      <button type="button" disabled={!canSave} onClick={() => {
        if (!normalizedName || !canSave) return;
        const success = onSave(normalizedName);
        setStatus(success ? copy.saved : copy.failed);
        if (success) { setSelected(normalizedName); setName(''); }
      }}>{copy.save}</button>
      <label>{copy.choose}<select value={canApply ? selected : ''} onChange={event => { setSelected(event.target.value); setStatus(''); }}>
        <option value="">{copy.none}</option>
        {saved.map(layout => <option key={layout.name} value={layout.name}>{layout.name}</option>)}
      </select></label>
      <div className="omi-workspace-layout-actions">
        <button type="button" disabled={!canApply} onClick={() => setStatus(onApply(selected) ? copy.applied : copy.failed)}>{copy.apply}</button>
        <button type="button" disabled={!canApply} onClick={() => {
          const success = onDelete(selected);
          setStatus(success ? copy.removed : copy.failed);
          if (success) setSelected('');
        }}>{copy.remove}</button>
      </div>
      {status ? <p role="status">{status}</p> : null}
    </fieldset>
  </div>;
}
