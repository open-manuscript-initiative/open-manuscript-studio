import { CATALOG_LOCALES } from '../src/i18n/catalogLocales.ts';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const localesRoot = resolve('src/i18n/locales');
const referenceLocale = 'en';

function flatten(value, prefix = '') {
  if (typeof value === 'string') {
    return [[prefix, value]];
  }

  if (Array.isArray(value)) {
    return value.flatMap((child, index) =>
      flatten(child, `${prefix}[${index}]`),
    );
  }

  if (!value || typeof value !== 'object') {
    throw new TypeError(`Expected translation value at ${prefix || '<root>'}.`);
  }

  return Object.entries(value).flatMap(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return flatten(child, path);
  });
}

async function loadLocale(locale) {
  const file = resolve(localesRoot, locale, 'studio.json');
  const source = await readFile(file, 'utf8');
  return JSON.parse(source);
}

const directoryEntries = await readdir(localesRoot, { withFileTypes: true });
const locales = directoryEntries
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

if (!locales.includes(referenceLocale)) {
  throw new Error(`Reference locale ${referenceLocale}/studio.json is missing.`);
}

const reference = await loadLocale(referenceLocale);
const referenceEntries = flatten(reference);
const referenceKeys = new Set(referenceEntries.map(([key]) => key));
const primaryLocales = new Set(CATALOG_LOCALES);

for (const locale of locales) {
  const dictionary = await loadLocale(locale);
  const entries = flatten(dictionary);
  const keys = new Set(entries.map(([key]) => key));

  // Research-module, supplemental UI and experimental translation-workflow
  // catalogs ship in the primary locales first. Other runtime dictionaries
  // use the existing English copy fallback for these namespaces.
  const expectedKeys = primaryLocales.has(locale)
    ? referenceKeys
    : new Set(
        [...referenceKeys].filter(
          (key) =>
            !key.startsWith('researchModules.') &&
            !key.startsWith('uncataloguedUi.') &&
            !key.startsWith('interface.') &&
            !key.startsWith('translationModel.'),
        ),
      );
  const missing = [...expectedKeys].filter((key) => !keys.has(key));
  const extra = [...keys].filter((key) => !expectedKeys.has(key));
  const empty = entries
    .filter(([, value]) => value.trim().length === 0)
    .map(([key]) => key);

  if (missing.length || extra.length || empty.length) {
    const details = [
      missing.length ? `missing: ${missing.join(', ')}` : '',
      extra.length ? `extra: ${extra.join(', ')}` : '',
      empty.length ? `empty: ${empty.join(', ')}` : '',
    ].filter(Boolean).join('\n');

    throw new Error(`Locale ${locale} failed validation:\n${details}`);
  }

  console.log(`Validated ${locale}: ${entries.length} keys`);
}

console.log(`Validated ${locales.length} JSON locales against ${referenceLocale}.`);
