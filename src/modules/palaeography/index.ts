import { STUDIO_MODULE_API_VERSION, type StudioModuleManifest } from '../types';

export const palaeographyModule: StudioModuleManifest = {
  id: 'org.omi.palaeography', version: '0.3.0', apiVersion: STUDIO_MODULE_API_VERSION,
  titleKey: 'modules.palaeography.title', descriptionKey: 'modules.palaeography.description',
  disciplines: ['palaeography', 'history', 'philology', 'archival-studies'],
  requiredCapabilities: [],
  contributions: [{ id: 'overview', slot: 'research-navigation', titleKey: 'modules.palaeography.overview',
    descriptionKey: 'modules.palaeography.description' }],
};

const en = {
  title: 'Palaeography and handwriting recognition', overview: 'Handwriting samples',
  description: 'Detect manuscript lines and review each transcription. Compare scribal hands and search with verified specimens.',
};
export function palaeographyCatalog(language: string) {
  if (language === 'hu') return {
    title: 'Paleográfia és kézírás-felismerés', overview: 'Írásminták és olvasatok',
    description: 'Keresd meg a kézirat sorait, és ellenőrizd az átírást soronként. Hasonlítsd össze az írnoki kezeket, és keress az írásmintatár mintáival.',
  };
  if (language === 'de') return {
    title: 'Paläographie und Handschriftenerkennung', overview: 'Schriftproben und Lesarten',
    description: 'Zeilen erkennen und die Transkription zeilenweise prüfen. Schreiberhände vergleichen und mit bestätigten Schriftproben suchen.',
  };
  return en;
}
