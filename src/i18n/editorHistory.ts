import { getCatalogSurface } from './catalogSurface';
const labels = {
  en: { undo: 'Undo', redo: 'Redo' },
  hu: { undo: 'Visszavonás', redo: 'Mégis' },
  de: { undo: 'Rückgängig', redo: 'Wiederholen' },
};

export function getEditorHistoryCopy(locale: string) {
  return getCatalogSurface(locale, 'interface', 'editorHistoryCopy') ?? (
    labels[locale.split(/[-_]/)[0] as keyof typeof labels] ?? labels.en
  );
}

export function getVolumeHistoryCopy(locale: string) {
  const localized = getCatalogSurface(locale, 'interface', 'volumeHistoryCopy');
  if (localized) return localized;

  const language = locale.split(/[-_]/)[0];
  return language === 'hu' ? { undo: 'Kötetszintű visszavonás', redo: 'Kötetszintű újraalkalmazás' }
    : language === 'de' ? { undo: 'Bandweit rückgängig', redo: 'Bandweit wiederholen' }
    : { undo: 'Volume undo', redo: 'Volume redo' };
}
