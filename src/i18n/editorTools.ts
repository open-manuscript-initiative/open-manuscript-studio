const en = {
  files: 'Project files', tabs: 'Open files', close: 'Close tab', all: 'Apply all drafts',
  confirm: 'Discard all unapplied drafts and close the editor?', discard: 'Discard changes to this tab?',
  pending: 'Apply all drafts before inserting results or changing references.',
  invalid: 'Check file sizes, paths and duplicate names. No drafts were applied.',
  rename: 'Rename symbol', next: 'New identifier', review: 'Preview rename', apply: 'Apply symbol rename',
  prepare: 'Checking references…', conflict: 'Cannot verify this rename. Check the identifier, name conflicts and project errors.',
  saved: 'Apply the drafts first. Symbol rename works on stored sources.',
  format: 'Format code', auto: 'Format on save', failed: 'Formatting failed. Check syntax and the 256 KiB limit.',
  changed: 'The source changed during formatting. Try again.', formatted: 'Code formatted.',
};
const hu: typeof en = {
  files: 'Projektfájlok', tabs: 'Nyitott fájlok', close: 'Fül bezárása', all: 'Összes piszkozat alkalmazása',
  confirm: 'Elveted az összes nem alkalmazott piszkozatot és bezárod a szerkesztőt?', discard: 'Elveted a fül módosításait?',
  pending: 'Eredmények beszúrása vagy hivatkozások módosítása előtt alkalmazd az összes piszkozatot.',
  invalid: 'Ellenőrizd a fájlméreteket, útvonalakat és az ismétlődő neveket. A piszkozatok változatlanok.',
  rename: 'Azonosító átnevezése', next: 'Új azonosító', review: 'Átnevezés előnézete', apply: 'Azonosító átnevezésének alkalmazása',
  prepare: 'Hivatkozások ellenőrzése…', conflict: 'Az átnevezés nem ellenőrizhető. Vizsgáld meg az azonosítót, a névütközéseket és a projekthibákat.',
  saved: 'Előbb alkalmazd a piszkozatokat. Az átnevezés a projektben tárolt forrásokon működik.',
  format: 'Kód formázása', auto: 'Formázás mentéskor', failed: 'A formázás nem sikerült. Ellenőrizd a szintaxist és a 256 KiB-os korlátot.',
  changed: 'Formázás közben megváltozott a forrás. Próbáld újra.', formatted: 'A kód formázása elkészült.',
};
const de: typeof en = {
  files: 'Projektdateien', tabs: 'Offene Dateien', close: 'Tab schließen', all: 'Alle Entwürfe übernehmen',
  confirm: 'Alle offenen Änderungen verwerfen und den Editor schließen?', discard: 'Änderungen in diesem Tab verwerfen?',
  pending: 'Vor dem Einfügen von Ergebnissen oder Ändern von Verweisen alle Entwürfe übernehmen.',
  invalid: 'Dateigrößen, Pfade und doppelte Namen prüfen. Keine Entwürfe übernommen.',
  rename: 'Symbol umbenennen', next: 'Neuer Bezeichner', review: 'Umbenennung prüfen', apply: 'Symbol umbenennen und übernehmen',
  prepare: 'Verweise werden geprüft…', conflict: 'Umbenennung nicht überprüfbar. Bezeichner, Namenskonflikte und Projektfehler prüfen.',
  saved: 'Zuerst die Entwürfe übernehmen. Umbenennung verwendet gespeicherte Quellen.',
  format: 'Code formatieren', auto: 'Beim Speichern formatieren', failed: 'Formatierung fehlgeschlagen. Syntax und 256-KiB-Grenze prüfen.',
  changed: 'Quelldatei während der Formatierung geändert. Erneut versuchen.', formatted: 'Code formatiert.',
};
export const editorTools = (lang: string) => lang === 'hu' ? hu : lang === 'de' ? de : en;
