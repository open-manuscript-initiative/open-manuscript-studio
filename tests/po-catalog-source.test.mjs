import { CATALOG_LOCALES as primaryLocales } from '../src/i18n/catalogLocales.ts';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { flattenStrings, parsePo } from '../scripts/po-utils.mjs';
import { loadTranslationOverlay, resolveReviewedTranslation } from '../scripts/translation-overlays.mjs';

const repositoryRoot = process.cwd();


async function readCatalog(locale) {
  const source = await readFile(
    path.join(repositoryRoot, 'locale', locale, 'studio.po'),
    'utf8',
  );
  return parsePo(source);
}

// Keep template fields and publication shortcodes executable in every language.
function translationTokens(text) {
  return (text.match(/\{\{?\w+\}?\}|\[omi:[\w:-]+\]/g) ?? []).sort();
}

function readPointerValue(dictionary, pointer) {
  return pointer
    .slice(1)
    .split('/')
    .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
    .reduce((value, segment) => value?.[segment], dictionary);
}

test('primary PO catalogs are complete and drive the runtime dictionaries', async () => {
  const englishEntries = await readCatalog('en');
  const englishByPointer = new Map(
    englishEntries.map((entry) => [entry.pointer, entry]),
  );

  assert.equal(englishByPointer.size, englishEntries.length, 'English catalog keys must be unique');
  assert.ok(englishEntries.length > 0, 'English PO catalog must not be empty');
  assert.equal(
    englishEntries.filter((entry) => entry.pointer.startsWith('/researchModules/')).length,
    660 + englishEntries.filter((entry) => entry.pointer.startsWith('/researchModules/transkribus/')).length,
    'research module copy must be stored in the primary PO catalogs',
  );

  for (const entry of englishEntries) {
    assert.equal(entry.source, entry.translation, `English msgstr must match msgid at ${entry.pointer}`);
  }

  for (const locale of primaryLocales) {
    const entries = locale === 'en' ? englishEntries : await readCatalog(locale);
    const overlay = await loadTranslationOverlay(repositoryRoot, locale);
    const byPointer = new Map(entries.map((entry) => [entry.pointer, entry]));
    const actualKeys = [...byPointer.keys()].sort();
    const expectedKeys = [...englishByPointer.keys()].sort();

    assert.equal(byPointer.size, entries.length, `${locale} catalog keys must be unique`);
    assert.deepEqual(actualKeys, expectedKeys, `${locale} catalog must cover every English UI key`);

    const runtime = JSON.parse(
      await readFile(
        path.join(repositoryRoot, 'src', 'i18n', 'locales', locale, 'studio.json'),
        'utf8',
      ),
    );

    for (const [pointer, sourceEntry] of englishByPointer) {
      const entry = byPointer.get(pointer);
      assert.equal(entry.source, sourceEntry.source, `${locale} msgid must match English at ${pointer}`);
      assert.ok(entry.translation.trim(), `${locale} msgstr must be non-empty at ${pointer}`);
      const resolved = resolveReviewedTranslation({
        locale,
        pointer,
        source: sourceEntry.source,
        current: entry.translation,
        overlay,
      });
      assert.deepEqual(
        translationTokens(resolved.value),
        translationTokens(sourceEntry.source),
        `${locale} must preserve placeholders at ${pointer}`,
      );
      assert.equal(
        readPointerValue(runtime, pointer),
        resolved.value,
        `${locale} runtime value must be compiled from PO at ${pointer}`,
      );
    }

    const runtimeKeys = new Map(flattenStrings(runtime));
    assert.deepEqual([...runtimeKeys.keys()].sort(), expectedKeys, `${locale} runtime key set must match PO`);
  }
});

test('every primary privacy notice identifies the supported optional personal sign-ins', async () => {
  const expected = ['ORCID', 'Google', 'Microsoft', 'GitHub', 'Apple', 'Facebook', 'LinkedIn', 'Discord', 'GitLab', 'X'];
  for (const locale of primaryLocales) {
    const runtime = JSON.parse(await readFile(path.join(repositoryRoot, 'src', 'i18n', 'locales', locale, 'studio.json'), 'utf8'));
    const notice = runtime.interface.privacy.externalIdentityInfo;
    for (const provider of expected) {
      assert.ok(notice.includes(provider), `${locale}: privacy notice omits ${provider}`);
    }
  }
});
