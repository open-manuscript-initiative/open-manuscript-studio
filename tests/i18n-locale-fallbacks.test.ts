import assert from 'node:assert/strict';
import test from 'node:test';

import { getExportFormatCopy } from '../src/i18n/exportFormats.ts';
import { getHelpCopy } from '../src/i18n/help.ts';
import { getLocalizedHelpCopy } from '../src/i18n/helpResolver.ts';
import { getReturnedSupplementalString } from '../src/i18n/returnedTranslationOverlay.ts';

const newlyAddedEuLocales = [
  'bg', 'cs', 'da', 'el', 'es', 'et', 'fi', 'fr', 'ga', 'hr', 'it',
  'lt', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'sk', 'sl', 'sv',
] as const;

test('the legacy help fallback stays English while the Studio menu uses localized help', () => {
  for (const locale of newlyAddedEuLocales) {
    assert.equal(getHelpCopy(locale).navigation, 'Help');
    assert.notEqual(getLocalizedHelpCopy(locale).title, getHelpCopy('en').title, locale);
  }
});

test('export titles use returned translations before the English fallback when dictionaries are unloaded', () => {
  assert.equal(getExportFormatCopy('en').title, 'Export');
  for (const locale of newlyAddedEuLocales) {
    const translated = getReturnedSupplementalString(locale, 'exportFormats', 'title');
    assert.equal(getExportFormatCopy(locale).title, translated ?? 'Export', locale);
  }
});
