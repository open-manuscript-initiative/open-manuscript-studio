import { getCatalogSurface } from '../i18n/catalogSurface';
import type { ReactNode } from 'react';
import { useTranslation } from '../i18n';
import { normalizePublicationDockWidth, PUBLICATION_DOCK_WIDTH } from './publicationWorkspaceLayout';

export function WorkspaceDockSettings({ width, side, onWidth, onSide, onReset, children }: {
  width: number; side: 'left' | 'right'; onWidth: (value: number) => void;
  onSide: (value: 'left' | 'right') => void; onReset: () => void; children?: ReactNode;
}) {
  const { locale } = useTranslation();
  const c = getCatalogSurface(locale, 'interface', 'workspaceDockSettingsC') ?? (locale === 'hu' ? ['Dokk beállításai', 'Dokk szélessége', 'Dokk helye', 'Bal', 'Jobb', 'Munkaterület visszaállítása']
    : locale === 'de' ? ['Dock-Einstellungen', 'Dockbreite', 'Dockposition', 'Links', 'Rechts', 'Arbeitsbereich zurücksetzen']
    : ['Dock settings', 'Dock width', 'Dock position', 'Left', 'Right', 'Reset workspace']);
  return <details className="omi-workspace-dock-settings">
    <summary>{c[0]}</summary>
    <label data-wide-dock-setting>{c[1]} ({width} px)
      <input type="range" min={PUBLICATION_DOCK_WIDTH.min} max={PUBLICATION_DOCK_WIDTH.max} step={1}
        value={width} aria-label={c[1]} onChange={event => onWidth(normalizePublicationDockWidth(event.target.valueAsNumber))} />
    </label>
    <label data-wide-dock-setting>{c[2]}
      <select value={side} aria-label={c[2]} onChange={event => onSide(event.target.value === 'left' ? 'left' : 'right')}>
        <option value="left">{c[3]}</option><option value="right">{c[4]}</option>
      </select>
    </label>
    <button type="button" onClick={onReset}>{c[5]}</button>
    {children}
  </details>;
}
