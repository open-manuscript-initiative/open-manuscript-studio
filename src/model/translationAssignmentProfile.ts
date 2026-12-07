import { getCatalogSurface } from '../i18n/catalogSurface';
import type { TranslationLanguagePair } from './user';
export function translationLanguage(value: string): string {
  if (value.length > 32) throw new Error('Invalid language.');
  const locale = new Intl.Locale(value.trim().replaceAll('_', '-'));
  if (locale.language === 'und') throw new Error('Choose a language.');
  return [locale.language, locale.script].filter(Boolean).join('-');
}
export function translationPairKey(pair: TranslationLanguagePair): string {
  return `${translationLanguage(pair.sourceLanguage)}>${translationLanguage(pair.targetLanguage)}`;
}
export function normalizeTranslationLanguagePairs(value: unknown): TranslationLanguagePair[] {
  if (!Array.isArray(value) || value.length > 32) throw new Error('Invalid translation language pairs.');
  const pairs = new Map<string, TranslationLanguagePair>();
  for (const raw of value) {
    const pair = raw as TranslationLanguagePair;
    const sourceLanguage = translationLanguage(pair.sourceLanguage), targetLanguage = translationLanguage(pair.targetLanguage);
    if (sourceLanguage === targetLanguage) throw new Error('Source and target languages must differ.');
    pairs.set(`${sourceLanguage}>${targetLanguage}`, { sourceLanguage, targetLanguage });
  }
  return [...pairs.values()];
}
export function translationTaskCopy(locale: string) {
  const catalogCopy = getCatalogSurface(locale, 'interface', 'translationTask');
  if (catalogCopy) return catalogCopy;

  if (locale === 'hu') return { profile: 'Fordítói nyelvpárok', hint: 'Csak a megadott irányú fordításokat vállalja. A fordított irány külön nyelvpár.', source: 'Forrásnyelv', target: 'Célnyelv', choose: 'Nyelv választása', add: 'Nyelvpár hozzáadása', remove: 'Eltávolítás', invalid: 'Válasszon két különböző, érvényes nyelvet.', setup: 'A fordítás előtt állítsa be a nyelvpárjait', setupHint: 'A személyes profiljában még nincs a feladathoz megfelelő nyelvpár. Mentse a vállalt fordítási irányokat, majd folytathatja a munkát.', save: 'Mentés és folytatás', cancel: 'Mégse', other: 'Egyéb feladataim', metadata: 'Kötelező metaadatfordítás', title: 'Lefordított cím', abstract: 'Lefordított összefoglaló', keywords: 'Lefordított kulcsszavak', keywordHint: 'A kulcsszavakat pontosvesszővel vagy új sorral válassza el.', sourceText: 'Eredeti szöveg', required: 'A cím, az összefoglaló és a kulcsszavak fordítása minden fordítói feladatban kötelező.', bodyRequired: 'A kiadvány ezen a nyelven is megjelenik: a teljes kézirat fordítása is kötelező.', metadataOnly: 'Ezen a célnyelven csak metaadatfordítás szükséges. A kézirat eredeti szövege tájékozódásra megnyitható.', documentDone: 'A teljes kézirat fordítását elkészítettem és ellenőriztem.', fullTextLanguage: 'A teljes szöveg ezen a célnyelven is megjelenik', incomplete: 'Töltse ki és mentse a kötelező fordításokat; teljes kéziratfordításnál annak elkészültét is igazolja.', pair: 'Feladatok nyelvpár szerint', reference: 'Eredeti kézirat megtekintése' };
  if (locale === 'de') return { profile: 'Übersetzungssprachen', hint: 'Jede Übersetzungsrichtung wird separat angegeben.', source: 'Ausgangssprache', target: 'Zielsprache', choose: 'Sprache wählen', add: 'Sprachpaar hinzufügen', remove: 'Entfernen', invalid: 'Wählen Sie zwei unterschiedliche gültige Sprachen.', setup: 'Sprachpaare vor Übersetzungsbeginn festlegen', setupHint: 'In Ihrem Profil fehlt das passende Sprachpaar. Speichern Sie Ihre Übersetzungsrichtungen, um fortzufahren.', save: 'Speichern und fortfahren', cancel: 'Abbrechen', other: 'Andere Aufgaben', metadata: 'Erforderliche Metadatenübersetzung', title: 'Übersetzter Titel', abstract: 'Übersetzte Zusammenfassung', keywords: 'Übersetzte Schlagwörter', keywordHint: 'Schlagwörter durch Semikolon oder Zeilenumbruch trennen.', sourceText: 'Ausgangstext', required: 'Titel, Zusammenfassung und Schlagwörter sind immer erforderlich.', bodyRequired: 'Die Publikation erscheint in dieser Sprache. Auch der vollständige Text muss übersetzt werden.', metadataOnly: 'Nur Metadaten sind in dieser Zielsprache erforderlich. Der Originaltext steht als Referenz bereit.', documentDone: 'Die vollständige Übersetzung ist fertig und geprüft.', fullTextLanguage: 'Der vollständige Text erscheint auch in dieser Zielsprache', incomplete: 'Speichern Sie alle erforderlichen Übersetzungen und bestätigen Sie gegebenenfalls den vollständigen Text.', pair: 'Aufgaben nach Sprachpaar', reference: 'Originalmanuskript anzeigen' };
  return { profile: 'Translation language pairs', hint: 'Each translation direction is configured separately.', source: 'Source language', target: 'Target language', choose: 'Choose language', add: 'Add language pair', remove: 'Remove', invalid: 'Choose two different valid languages.', setup: 'Configure your language pairs before translating', setupHint: 'Your profile does not yet cover this task. Save the translation directions you work in to continue.', save: 'Save and continue', cancel: 'Cancel', other: 'Other assigned tasks', metadata: 'Required metadata translation', title: 'Translated title', abstract: 'Translated abstract', keywords: 'Translated keywords', keywordHint: 'Separate keywords with semicolons or new lines.', sourceText: 'Source text', required: 'Translated title, abstract and keywords are required for every translation task.', bodyRequired: 'This publication appears in the target language, so the complete manuscript translation is also required.', metadataOnly: 'Only metadata translation is required in this target language. The original manuscript is available for reference.', documentDone: 'I have completed and checked the full manuscript translation.', fullTextLanguage: 'The full text will also appear in this target language', incomplete: 'Save all required translations and confirm the full manuscript translation when applicable.', pair: 'Tasks by language pair', reference: 'View original manuscript' };
}
