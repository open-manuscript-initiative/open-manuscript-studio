import { resolveStudioUiLocale } from './platformLocales';
import { getCatalogSurface } from './catalogSurface';
import { authSupplementalTranslations } from './authSupplementalTranslations';
import { authTranslations, type AuthTranslationKey } from './authTranslations';
import { DEFAULT_LOCALE, translations } from './config';
import { resolveInitialUiLocale } from './storage';
import { getReturnedSupplementalString } from './returnedTranslationOverlay';
import {
  interpolateCatalogTranslation,
  resolveCatalogTranslation,
} from './catalogTranslation';
import type {
  CoreLocale,
  SupportedLocale,
  TranslationDictionary,
  TranslationKey,
} from './types';

export type AppTranslationKey = TranslationKey | AuthTranslationKey;

function resolveTranslation(
  dictionary: TranslationDictionary | undefined,
  key: TranslationKey,
): string | undefined {
  if (!dictionary) {
    return undefined;
  }

  const value = key.split('.').reduce<unknown>((current, segment) => {
    if (typeof current === 'object' && current !== null && segment in current) {
      return (current as Record<string, unknown>)[segment];
    }
    return undefined;
  }, dictionary);

  return typeof value === 'string' ? value : undefined;
}

function resolveAuthTranslation(
  locale: string,
  key: AppTranslationKey,
): string | undefined {
  return (
    authSupplementalTranslations[locale]?.[key as AuthTranslationKey] ??
    authTranslations[locale as CoreLocale]?.[key as AuthTranslationKey]
  );
}

export function localizeStudioName(locale: string, value: string): string {
  return locale === 'hu' ? value.replace(/\bStudio\b/g, 'Stúdió') : value;
}

export function translate(
  locale: SupportedLocale,
  key: AppTranslationKey,
): string {
  const localizedAuth = resolveAuthTranslation(locale, key);
  const englishAuth = resolveAuthTranslation(DEFAULT_LOCALE, key);
  const returnedAuth = getReturnedSupplementalString(
    locale,
    'auth',
    key as string,
  );
  const authValue =
    returnedAuth &&
    (localizedAuth === undefined || localizedAuth === englishAuth)
      ? returnedAuth
      : localizedAuth;

  const value =
    getCatalogSurface(locale, 'interface', 'authFields')?.[key as AuthTranslationKey] ??
    authValue ??
    resolveTranslation(translations[locale], key as TranslationKey) ??
    englishAuth ??
    resolveTranslation(translations[DEFAULT_LOCALE], key as TranslationKey) ??
    key;

  return localizeStudioName(locale, value);
}

export function translateCatalog(
  locale: string,
  key: string,
  values: Record<string, string | number> = {},
): string {
  const language = resolveStudioUiLocale(locale) ?? DEFAULT_LOCALE;
  const value =
    resolveCatalogTranslation(translations[language], key) ??
    resolveCatalogTranslation(translations[DEFAULT_LOCALE], key) ??
    key;
  const interpolated = interpolateCatalogTranslation(value, values);
  return localizeStudioName(language, interpolated);
}

export function tCatalog(
  key: string,
  values: Record<string, string | number> = {},
): string {
  return translateCatalog(resolveInitialUiLocale(), key, values);
}
