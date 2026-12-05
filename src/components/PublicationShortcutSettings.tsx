import { useState } from 'react';
import { useTranslation } from '../i18n';
import type { PublicationToolId } from './publicationWorkspaceLayout';
import { assignPublicationShortcut, DEFAULT_PUBLICATION_SHORTCUTS, publicationShortcutIds, publicationShortcutKeys, publicationShortcutLabel, type PublicationShortcuts } from './publicationShortcuts';

const labels: Record<string, readonly string[]> = {
 en: ['Keyboard shortcuts', 'Unassigned', 'Restore default shortcuts', 'This combination is already assigned to', 'Shortcuts work when a non-editing control in the publication workspace has focus. Choose a physical letter key with Ctrl+Alt+Shift. Operating system shortcuts may take priority.'],
 hu: ['Billentyűparancsok', 'Nincs hozzárendelve', 'Alapértelmezett billentyűparancsok visszaállítása', 'Ez a kombináció már ehhez van rendelve:', 'A gyorsbillentyűk akkor működnek, ha a kiadványszerkesztő nem szövegszerkesztő vezérlője van fókuszban. Válassz fizikai betűbillentyűt a Ctrl+Alt+Shift kombinációhoz. Az operációs rendszer gyorsbillentyűi elsőbbséget élvezhetnek.'],
 de: ['Tastenkürzel', 'Nicht zugewiesen', 'Standardkürzel wiederherstellen', 'Diese Kombination ist bereits zugewiesen:', 'Kürzel funktionieren bei Fokus auf einem nicht editierbaren Steuerelement im Publikationsbereich. Wählen Sie eine physische Buchstabentaste mit Strg+Alt+Umschalt. Betriebssystemkürzel können Vorrang haben.'],
};

export function PublicationShortcutSettings({ bindings, onChange, toolNames }: {
  bindings: PublicationShortcuts;
  onChange: (value: PublicationShortcuts) => void;
  toolNames: Record<PublicationToolId, string>;
}) {
  const { locale } = useTranslation();
  const c = labels[locale] ?? labels.en!;
  const [message, setMessage] = useState('');
  return <section className="publication-shortcut-settings" aria-label={c[0]}>
    <h4>{c[0]}</h4>
    <small>{c[4]}</small>
    {publicationShortcutIds.map(id => <label key={id}>{toolNames[id]}
      <select value={bindings[id] ?? ''} data-shortcut-command={id} onChange={event => {
        const result = assignPublicationShortcut(bindings, id, event.target.value);
        if (result.ok) { onChange(result.bindings); setMessage(''); }
        else if (result.conflict) setMessage(c[3] + ' ' + toolNames[result.conflict]);
      }}>
        <option value="">{c[1]}</option>
        {publicationShortcutKeys.map(key => <option key={key} value={key}>{publicationShortcutLabel(key)}</option>)}
      </select>
    </label>)}
    {message ? <p role="alert">{message}</p> : null}
    <button type="button" className="studio-menu-secondary-action" onClick={() => { onChange({ ...DEFAULT_PUBLICATION_SHORTCUTS }); setMessage(''); }}>{c[2]}</button>
  </section>;
}
