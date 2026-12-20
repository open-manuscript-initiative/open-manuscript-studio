import { STUDIO_MODULE_API_VERSION, type StudioModuleManifest } from '../types';

export const mechanicsModule: StudioModuleManifest = {
  id: 'org.omi.mechanics',
  version: '0.1.0',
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
      overview: 'Tartószerkezetek statikája',
      description: 'Vizsgáld a terhek hatását a támaszokra, a keresztmetszetekre és a rácsos tartók rúdjaira.',
    };
  if (language === 'de')
    return {
      title: 'Mechanik',
      overview: 'Baustatik',
      description: 'Lasten, Auflagerreaktionen, Schnittgrößen und Stabkräfte untersuchen.',
    };
  return {
    title: 'Mechanics',
    overview: 'Structural statics',
    description: 'Explore how loads affect support reactions, internal forces and truss members.',
  };
}
