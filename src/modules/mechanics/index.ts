import { STUDIO_MODULE_API_VERSION, type StudioModuleManifest } from '../types';

export const mechanicsModule: StudioModuleManifest = {
  id: 'org.omi.mechanics',
  version: '0.3.0',
  apiVersion: STUDIO_MODULE_API_VERSION,
  titleKey: 'modules.mechanics.title',
  descriptionKey: 'modules.mechanics.description',
  disciplines: ['engineering', 'mechanics', 'physics', 'structural-engineering'],
  requiredCapabilities: [],
  contributions: [
    {
      id: 'overview',
      slot: 'research-navigation',
      titleKey: 'modules.mechanics.overview',
      descriptionKey: 'modules.mechanics.description',
    },
  ],
};

export function mechanicsCatalog(language: string) {
  if (language === 'hu')
    return {
      title: 'Mechanika',
      overview: 'Tartószerkezetek mechanikája',
      description: 'Vizsgáld a támaszerőket, feszültségeket, elmozdulásokat és a gerendák rezgéseit.',
    };
  if (language === 'de')
    return {
      title: 'Mechanik',
      overview: 'Strukturmechanik',
      description: 'Auflagerkräfte, Spannungen, Verformungen und Balkenschwingungen untersuchen.',
    };
  return {
    title: 'Mechanics',
    overview: 'Structural mechanics',
    description: 'Explore reactions, stress, displacement and beam vibrations.',
  };
}
