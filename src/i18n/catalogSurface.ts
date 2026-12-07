import { translations } from './config';
import type english from './locales/en/studio.json';
import { resolveStudioUiLocale } from './platformLocales';

type Catalog = Pick<typeof english, 'interface' | 'modules'>;

/** Read the selected language's lazy-loaded copy for a complete UI surface. */
export function getCatalogSurface<N extends keyof Catalog, K extends keyof Catalog[N]>(
  locale: string,
  namespace: N,
  key: K,
): Catalog[N][K] | undefined {
  const language = resolveStudioUiLocale(locale);
  const dictionary = language && translations[language];
  if (!dictionary || dictionary === translations.en) return undefined;
  const section: Catalog[N] | undefined = (dictionary as Partial<Catalog>)[namespace];
  return section?.[key];
}
