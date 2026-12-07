import { CATALOG_LOCALES } from '../src/i18n/catalogLocales.ts';
import { loadTranslationDictionary, registerTranslationDictionaryLoaders } from '../src/i18n/config.ts';
import type { TranslationDictionary } from '../src/i18n/types.ts';

export async function loadPrimaryLocaleDictionariesForTest(): Promise<void> {
  const loaders = CATALOG_LOCALES.map((locale) => [
    `./locales/${locale}/studio.json`,
    async () => {
      const module = await import(`../src/i18n/locales/${locale}/studio.json`, { with: { type: 'json' } });
      return module.default as TranslationDictionary;
    },
  ]);
  registerTranslationDictionaryLoaders(Object.fromEntries(loaders));
  await Promise.all(CATALOG_LOCALES.map(loadTranslationDictionary));
}
