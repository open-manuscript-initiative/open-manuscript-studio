import { STUDIO_MODULE_API_VERSION, type StudioModuleManifest } from '../types';

export const palaeographyModule: StudioModuleManifest = {
  id: 'org.omi.palaeography', version: '0.2.0', apiVersion: STUDIO_MODULE_API_VERSION,
  titleKey: 'modules.palaeography.title', descriptionKey: 'modules.palaeography.description',
  disciplines: ['palaeography', 'history', 'philology', 'archival-studies'],
  requiredCapabilities: [],
  contributions: [{ id: 'overview', slot: 'research-navigation', titleKey: 'modules.palaeography.overview',
    descriptionKey: 'modules.palaeography.description' }],
};

const en = {
  title: 'Palaeography and handwriting recognition', overview: 'Handwriting samples',
  description: 'Compare letterforms and abbreviations across scribal hands. Use verified specimens to find and review similar shapes on a page.',
};
export function palaeographyCatalog(language: string) {
  if (language === 'hu') return {
    title: 'Paleográfia és kézírás-felismerés', overview: 'Írásminták és olvasatok',
    description: 'Hasonlítsd össze az írnokok betűalakjait és rövidítéseit az írásmintatárban. Keress hasonló írásképeket az ellenőrzött minták alapján.',
  };
  if (language === 'de') return {
    title: 'Paläographie und Handschriftenerkennung', overview: 'Schriftproben und Lesarten',
    description: 'Buchstabenformen und Abkürzungen verschiedener Schreiberhände vergleichen. Mit bestätigten Schriftproben ähnliche Formen suchen und prüfen.',
  };
  return en;
}
