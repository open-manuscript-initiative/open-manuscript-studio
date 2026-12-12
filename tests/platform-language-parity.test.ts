import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  GOOGLE_PLAY_LOCALES,
  GOOGLE_PLAY_TO_STUDIO_LOCALE,
  STUDIO_UI_LOCALES,
  getStudioLocaleDirection,
  localeLabels,
  resolveStudioUiLocale,
} from '../src/i18n/platformLocales.ts';

const PREVIOUS_STUDIO_LOCALES = [
  'bg', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fi', 'fr', 'ga', 'hr',
  'hu', 'it', 'lt', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'sk', 'sl', 'sv',
] as const;

test('Google Play parity registry contains exactly 49 platform locale entries', () => {
  assert.equal(GOOGLE_PLAY_LOCALES.length, 49);
  assert.equal(new Set(GOOGLE_PLAY_LOCALES).size, 49);
});

test('all Google Play locale entries resolve to a shared Studio UI locale', () => {
  for (const locale of GOOGLE_PLAY_LOCALES) {
    const studioLocale = GOOGLE_PLAY_TO_STUDIO_LOCALE[locale];
    assert.ok(
      STUDIO_UI_LOCALES.includes(studioLocale),
      `${locale} resolves to unsupported Studio locale ${studioLocale}`,
    );
  }
});

test('shared UI registry covers Play languages while retaining Irish and Maltese', () => {
  assert.equal(STUDIO_UI_LOCALES.length, 47);
  assert.equal(new Set(STUDIO_UI_LOCALES).size, 47);

  const configSource = readFileSync(
    new URL('../src/i18n/config.ts', import.meta.url),
    'utf8',
  );
  assert.match(
    configSource,
    /export const supportedLocales = \[\.\.\.STUDIO_UI_LOCALES\]/,
  );

  for (const locale of PREVIOUS_STUDIO_LOCALES) {
    assert.ok(STUDIO_UI_LOCALES.includes(locale));
  }

  assert.ok(STUDIO_UI_LOCALES.includes('ga'));
  assert.ok(STUDIO_UI_LOCALES.includes('mt'));
});

test('every shared UI locale has a native language label', () => {
  for (const locale of STUDIO_UI_LOCALES) {
    assert.equal(typeof localeLabels[locale], 'string');
    assert.ok(localeLabels[locale].trim().length > 0);
  }
});

test('regional Play locales and legacy Android language codes normalize correctly', () => {
  assert.equal(resolveStudioUiLocale('en-GB'), 'en');
  assert.equal(resolveStudioUiLocale('en-US'), 'en');
  assert.equal(resolveStudioUiLocale('es-419'), 'es');
  assert.equal(resolveStudioUiLocale('fr-CA'), 'fr');
  assert.equal(resolveStudioUiLocale('pt-BR'), 'pt');
  assert.equal(resolveStudioUiLocale('iw-IL'), 'he');
  assert.equal(resolveStudioUiLocale('in-ID'), 'id');
  assert.equal(resolveStudioUiLocale('zh-Hant-TW'), 'zh-TW');
  assert.equal(resolveStudioUiLocale('zh-Hant-HK'), 'zh-HK');
  assert.equal(resolveStudioUiLocale('zh-Hans-CN'), 'zh-CN');
});

test('Hebrew selects RTL while the other parity locales stay LTR', () => {
  assert.equal(getStudioLocaleDirection('he'), 'rtl');
  assert.equal(getStudioLocaleDirection('en'), 'ltr');
  assert.equal(getStudioLocaleDirection('ja'), 'ltr');
  assert.equal(getStudioLocaleDirection('zh-TW'), 'ltr');
});


test('canonical Studio locale dictionaries are lazy-loaded after the English fallback', () => {
  const configSource = readFileSync(
    new URL('../src/i18n/config.ts', import.meta.url),
    'utf8',
  );
  assert.match(
    configSource,
    /import englishDictionaryJson from '\.\/locales\/en\/studio\.json'/,
  );
  const viteLoaderSource = readFileSync(
    new URL('../src/i18n/registerViteLocaleLoaders.ts', import.meta.url),
    'utf8',
  );
  const mainSource = readFileSync(
    new URL('../src/main.tsx', import.meta.url),
    'utf8',
  );
  assert.ok(configSource.includes('export async function loadTranslationDictionary('));
  assert.ok(viteLoaderSource.includes('import.meta.glob'));
  assert.ok(viteLoaderSource.includes("'./locales/*/studio.json'"));
  assert.ok(mainSource.includes("import './i18n/registerViteLocaleLoaders';"));
  assert.ok(!viteLoaderSource.includes('eager: true'));
});

test('Studio preloads the active locale and switches languages only after loading', () => {
  const mainSource = readFileSync(
    new URL('../src/main.tsx', import.meta.url),
    'utf8',
  );
  const providerSource = readFileSync(
    new URL('../src/i18n/I18nProvider.tsx', import.meta.url),
    'utf8',
  );

  assert.match(mainSource, /loadTranslationDictionary\(initialLocale\)/);
  assert.match(mainSource, /LOCALE_BOOT_BUDGET_MS/);
  assert.match(
    providerSource,
    /loadTranslationDictionary\(nextLocale\)[\s\S]*setLocaleState\(nextLocale\)/,
  );
  assert.match(
    providerSource,
    /isTranslationDictionaryLoaded\(locale\)/,
  );
});

test('Hebrew base strings match catalog keys and cover each account form', async () => {
  const { hebrewBaseTranslations } = await import('../src/i18n/hebrewBaseTranslations.ts');
  const { resolveCatalogTranslation } = await import('../src/i18n/catalogTranslation.ts');
  const english = JSON.parse(readFileSync(new URL('../src/i18n/locales/en/studio.json', import.meta.url), 'utf8'));
  for (const [pointer, text] of Object.entries(hebrewBaseTranslations)) {
    assert.equal(typeof resolveCatalogTranslation(english, pointer), 'string', pointer);
    assert.ok(text.trim().length, pointer);
  }
  for (const surface of ['authFields', 'loginHero', 'loginPathway', 'institutionAdmin', 'registerHero', 'passwordRecoveryPage']) {
    for (const key of Object.keys(english.interface[surface])) {
      assert.ok(hebrewBaseTranslations['/interface/' + surface + '/' + key], surface + '.' + key);
    }
  }
});

test('installer controls are available for every selectable language before any pack is loaded', async () => {
  const { setupLabels, setupNotes } = await import('../src/i18n/uiSetupCopy.ts');
  assert.deepEqual(Object.keys(setupLabels).sort(), [...STUDIO_UI_LOCALES].sort());
  assert.deepEqual(Object.keys(setupNotes).sort(), [...STUDIO_UI_LOCALES].sort());
  for (const tag of STUDIO_UI_LOCALES) {
    assert.equal(setupLabels[tag].length, 6);
    assert.equal(setupNotes[tag].length, 5);
    for (const text of [...setupLabels[tag], ...setupNotes[tag]]) {
      assert.ok(text.trim(), tag);
      assert.doesNotMatch(text, /["$\r\n]/, tag);
    }
  }
});

test('Windows setup respects an explicit default, including a non-device language, and reads older lists', async () => {
  const { readInstallerSelection } = await import('../src/i18n/nativeUiPacks.ts');
  for (const active of STUDIO_UI_LOCALES) {
    const locales = [...STUDIO_UI_LOCALES];
    assert.deepEqual(readInstallerSelection(JSON.stringify({ active, locales }), 'hu'), { active, locales });
  }
  assert.deepEqual(readInstallerSelection('hu,de,hu,unknown\r\n', 'hu'), { active: 'hu', locales: ['de', 'hu'] });
  assert.deepEqual(readInstallerSelection('uk,ru', 'uk'), { active: 'uk', locales: ['ru', 'uk'] });
});

test('damaged, incomplete or inconsistent installer preferences return to setup', async () => {
  const { readInstallerSelection } = await import('../src/i18n/nativeUiPacks.ts');
  for (const value of [
    '', 'null', '[]', 'unknown', '{"active":"hu","locales":["hu"', '{"locales":["hu"]}',
    '{"active":"hu","locales":"hu"}', '{"active":"hu","locales":["de"]}',
    '{"active":"hu","locales":["hu","hu"]}', '{"active":"hu","locales":["hu","unknown"]}',
    '{"active":"hu","locales":["hu",null]}', 'hu,'.repeat(500),
  ]) assert.equal(readInstallerSelection(value, 'hu'), undefined, value);
});

test('native UI selection rejects malformed values, deduplicates and never selects a missing language', async () => {
  const { uiSelection } = await import('../src/i18n/nativeUiPacks.ts');
  assert.equal(uiSelection('hu', 'hu'), undefined);
  assert.equal(uiSelection([null, 'arbitrary', '../'], 'en'), undefined);
  assert.deepEqual(uiSelection(['hu', 'de', 'hu', 'unknown'], 'hu-HU'), { locales: ['de', 'hu'], active: 'hu' });
  assert.deepEqual(uiSelection(['uk'], 'ru'), { locales: ['uk'], active: 'uk' });
  assert.deepEqual(uiSelection(['zh-TW', 'zh-HK'], 'zh-Hant-TW'), { locales: ['zh-HK', 'zh-TW'], active: 'zh-TW' });
});
