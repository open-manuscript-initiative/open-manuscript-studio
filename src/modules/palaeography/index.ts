import { STUDIO_MODULE_API_VERSION, type StudioModuleManifest } from '../types';

export const palaeographyModule: StudioModuleManifest = {
  id: 'org.omi.palaeography', version: '0.12.0', apiVersion: STUDIO_MODULE_API_VERSION,
  titleKey: 'modules.palaeography.title', descriptionKey: 'modules.palaeography.description',
  disciplines: ['palaeography', 'history', 'philology', 'archival-studies'],
  requiredCapabilities: [],
  contributions: [{ id: 'overview', slot: 'research-navigation', titleKey: 'modules.palaeography.overview',
    descriptionKey: 'modules.palaeography.description' }],
};

const en = {
  title: 'Palaeography and handwriting recognition', overview: 'Handwriting samples',
  description: 'Compare scribal hands, detect lines and search across PDF pages. Build and review line drafts using verified specimens.',
};
export function palaeographyCatalog(language: string) {
  if (language === 'hu') return {
    title: 'Paleográfia és kézírás-felismerés', overview: 'Írásminták és olvasatok',
    description: 'Hasonlítsd össze az írnoki kezeket, keress sorokat a felvételeken és írásmintákat a PDF több oldalán. Készíts és ellenőrizz sorvázlatot a már igazolt mintákból.',
  };
  if (language === 'de') return {
    title: 'Paläographie und Handschriftenerkennung', overview: 'Schriftproben und Lesarten',
    description: 'Schreiberhände vergleichen, Zeilen erkennen und PDF-Seiten durchsuchen. Zeilenentwürfe mit bestätigten Schriftproben erstellen und prüfen.',
  };
  return en;
}
