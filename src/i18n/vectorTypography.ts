const en = {
  title: 'Typography', sizePt: 'Type size (pt)', fontStyle: 'Font style', normal: 'Regular', italic: 'Italic', oblique: 'Oblique',
  anchor: 'Text anchor', start: 'Start', middle: 'Middle', end: 'End', words: 'Word spacing',
  letters: 'Character positioning', character: 'Character', space: 'Space', next: 'Next character', previous: 'Previous character',
  dx: 'Space before', rise: 'Baseline shift', angle: 'Character rotation (°)', apply: 'Apply character settings', reset: 'Reset all positions',
  hint: 'Spacing and shift use local SVG units. Positive shift raises this character. Spacing moves the following characters too.',
  unavailable: 'Individual placement requires a simple horizontal text run with up to 256 characters.',
  glyphs: 'Outlined letters', edit: 'Edit glyph', group: 'Select lettering group', restore: 'Restore editable text',
  warning: 'Restoring the original text replaces individual outline edits. You can undo this step.',
  confirm: 'Replace outlines with text', cancel: 'Keep outlines', file: 'Selected font file',
};
const hu: typeof en = {
  title: 'Tipográfia', sizePt: 'Betűméret (pt)', fontStyle: 'Betűstílus', normal: 'Álló', italic: 'Dőlt', oblique: 'Döntött',
  anchor: 'Szöveg rögzítése', start: 'Elejéhez', middle: 'Közepéhez', end: 'Végéhez', words: 'Szóköz mérete',
  letters: 'Betűnkénti elhelyezés', character: 'Karakter', space: 'Szóköz', next: 'Következő karakter', previous: 'Előző karakter',
  dx: 'Térköz előtte', rise: 'Alapvonal-eltolás', angle: 'Karakter forgatása (°)', apply: 'Karakterbeállítások alkalmazása', reset: 'Összes eltolás és forgatás törlése',
  hint: 'A térköz és az eltolás egysége a helyi SVG-egység. A pozitív eltolás megemeli ezt a betűt. A térköz a következő betűket is elmozdítja.',
  unavailable: 'A betűnkénti elhelyezéshez legfeljebb 256 karakteres, egyszerű, vízszintes felirat szükséges.',
  glyphs: 'Körvonalazott betűk', edit: 'Betűforma szerkesztése', group: 'Betűcsoport kijelölése', restore: 'Szerkeszthető szöveg visszaállítása',
  warning: 'A visszaállítás az eredeti szövegre cseréli az egyedileg módosított betűformákat is. A művelet visszavonható.',
  confirm: 'Körvonalak cseréje szövegre', cancel: 'Körvonalak megtartása', file: 'Kiválasztott betűtípusfájl',
};
const de: typeof en = {
  title: 'Typografie', sizePt: 'Schriftgrad (pt)', fontStyle: 'Schriftschnitt', normal: 'Aufrecht', italic: 'Kursiv', oblique: 'Schräg',
  anchor: 'Textanker', start: 'Anfang', middle: 'Mitte', end: 'Ende', words: 'Wortabstand',
  letters: 'Zeichenpositionierung', character: 'Zeichen', space: 'Leerzeichen', next: 'Nächstes Zeichen', previous: 'Vorheriges Zeichen',
  dx: 'Abstand davor', rise: 'Grundlinienversatz', angle: 'Zeichendrehung (°)', apply: 'Zeicheneinstellungen anwenden', reset: 'Alle Positionen zurücksetzen',
  hint: 'Abstand und Versatz verwenden lokale SVG-Einheiten. Positiver Versatz hebt dieses Zeichen an. Der Abstand verschiebt auch die folgenden Zeichen.',
  unavailable: 'Einzelne Zeichen können in einfachem horizontalem Text mit bis zu 256 Zeichen positioniert werden.',
  glyphs: 'Buchstabenkonturen', edit: 'Glyphe bearbeiten', group: 'Buchstabengruppe auswählen', restore: 'Bearbeitbaren Text wiederherstellen',
  warning: 'Die Wiederherstellung ersetzt einzelne Konturänderungen durch den Originaltext. Dies kann rückgängig gemacht werden.',
  confirm: 'Konturen durch Text ersetzen', cancel: 'Konturen behalten', file: 'Ausgewählte Schriftdatei',
};
export const getVectorTypographyCopy = (locale: string) => locale === 'hu' ? hu : locale === 'de' ? de : en;
