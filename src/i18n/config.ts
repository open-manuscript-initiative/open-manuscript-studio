import { readUiPack } from './nativeUiPacks';
import { applyPlayCatalog } from './playCatalog';
import { CATALOG_LOCALES } from './catalogLocales';
import englishDictionaryJson from './locales/en/studio.json' with { type: 'json' };
import {
  localeLabels,
  STUDIO_UI_LOCALES,
  type StudioUiLocale,
} from './platformLocales';
import { applyReturnedCanonicalOverlay } from './returnedTranslationOverlay';
import type { SupportedLocale, TranslationDictionary } from './types';

export const DEFAULT_LOCALE: SupportedLocale = 'en';

export type LocaleDictionaryLoader = () => Promise<TranslationDictionary>;

const jsonLocaleModules: Record<string, LocaleDictionaryLoader> = {};

type PlatformCatalogLoader = (locale: SupportedLocale) => Promise<Record<string, string>>;
let loadPlatformCatalog: PlatformCatalogLoader | undefined;

export function registerTranslationDictionaryLoaders(
  loaders: Record<string, LocaleDictionaryLoader>,
  platformCatalog?: PlatformCatalogLoader,
): void {
  if (platformCatalog) loadPlatformCatalog = platformCatalog;
  Object.assign(jsonLocaleModules, loaders);
}

const englishDictionary = englishDictionaryJson as TranslationDictionary;
const canonicalLocales = new Set<string>(CATALOG_LOCALES);

export const translations: Partial<
  Record<string, TranslationDictionary>
> = {
  [DEFAULT_LOCALE]: applyReturnedCanonicalOverlay(
    DEFAULT_LOCALE,
    englishDictionary,
    englishDictionary,
  ),
};

const localeLoadPromises = new Map<
  string,
  Promise<TranslationDictionary>
>();

function localeModulePath(locale: string): string {
  return `./locales/${locale}/studio.json`;
}

export function isTranslationDictionaryLoaded(
  locale: SupportedLocale,
): boolean {
  return translations[locale] !== undefined;
}

export async function unpackUiDictionary(locale: SupportedLocale): Promise<TranslationDictionary | null> {
  const loader = jsonLocaleModules[localeModulePath(locale)];
  const dictionary = loader
    ? await loader()
    : englishDictionary;
  const baseTranslations = locale === 'he'
    ? (await import('./hebrewBaseTranslations')).hebrewBaseTranslations
    : locale === 'id'
      ? (await import('./indonesianBaseTranslations')).indonesianBaseTranslations
      : undefined;
  const localized = canonicalLocales.has(locale)
    ? dictionary
    : applyReturnedCanonicalOverlay(locale, dictionary, englishDictionary, baseTranslations);
  return localized === englishDictionary ? null : localized;
}

export async function loadTranslationDictionary(
  locale: SupportedLocale,
): Promise<TranslationDictionary> {
  const cached = translations[locale];
  if (cached) {
    return cached;
  }

  const pending = localeLoadPromises.get(locale);
  if (pending) {
    return pending;
  }

  const loadPromise = (async () => {
    const localized = (await readUiPack(locale, unpackUiDictionary)) ?? englishDictionary;
    let result = localized;
    if (loadPlatformCatalog) {
      try {
        const strings = await loadPlatformCatalog(locale);
        if (Object.keys(strings).length) {
          result = applyPlayCatalog(localized, englishDictionary, strings);
        }
      } catch (error) {
        console.warn('Android translations unavailable for ' + locale, error);
      }
    }
    translations[locale] = result;
    return result;
  })().finally(() => {
    localeLoadPromises.delete(locale);
  });

  localeLoadPromises.set(locale, loadPromise);
  return loadPromise;
}

export { localeLabels };

export const supportedLocales = [...STUDIO_UI_LOCALES] as SupportedLocale[];

export function isSupportedLocale(value: string): value is SupportedLocale {
  return STUDIO_UI_LOCALES.includes(value as StudioUiLocale);
}
