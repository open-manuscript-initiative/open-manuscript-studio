const en = {
  palette: 'Publication swatches', pipette: 'Eyedropper', color: 'Text', fill: 'Fill', stroke: 'Stroke',
  sample: 'Click the artwork to pick RGB. Esc cancels.', transparent: 'No visible color here. Try another point.',
  basic: 'Basic colors', artwork: 'Artwork colors', frames: 'Frame colors', inks: 'Print inks · RGB',
  saved: 'Saved colors', name: 'Swatch name', save: 'Save swatch', rename: 'Rename swatch', remove: 'Remove swatch',
  manage: 'Manage swatches', target: 'Apply color to', rgb: 'Custom RGB color', choose: 'Choose a solid color',
  invalid: 'Use a unique name and RGB color.', limit: 'Palette full. Remove a swatch to add one.',
  unavailable: 'This palette cannot be changed. Its original data is preserved.',
  note: 'Colors are copied. Changing the palette leaves existing artwork and ink settings intact.',
  stop: 'Swatch for stop', spot: 'Spot', process: 'Process', more: 'Show more colors',
};
const hu: typeof en = {
  palette: 'Kiadvány színmintái', pipette: 'Színpipetta', color: 'Szöveg', fill: 'Kitöltés', stroke: 'Körvonal',
  sample: 'Kattints a rajzra az RGB-szín átvételéhez. Az Esc megszakítja a műveletet.', transparent: 'Itt nincs látható szín. Próbálj másik pontot.',
  basic: 'Alapszínek', artwork: 'A rajz színei', frames: 'Keretszínek', inks: 'Nyomdai festékek · RGB',
  saved: 'Mentett színek', name: 'Színminta neve', save: 'Színminta mentése', rename: 'Színminta átnevezése', remove: 'Színminta törlése',
  manage: 'Színminták kezelése', target: 'Színezés célja', rgb: 'Egyéni RGB-szín', choose: 'Válassz egyszínű kitöltést vagy körvonalat',
  invalid: 'A név és az RGB-szín is legyen egyedi.', limit: 'A paletta megtelt. Új szín mentéséhez törölj egy mintát.',
  unavailable: 'Ez a paletta nem módosítható. Az eredeti adatok megmaradnak.',
  note: 'A szín másolatként kerül az ábrára. A paletta módosítása a meglévő színeket és a festékbeállításokat érintetlenül hagyja.',
  stop: 'Színminta az átmenetpontnál', spot: 'Direkt szín', process: 'Négyszínnyomás', more: 'További színek',
};
const de: typeof en = {
  palette: 'Farbfelder der Publikation', pipette: 'Pipette', color: 'Text', fill: 'Füllung', stroke: 'Kontur',
  sample: 'Für die RGB-Aufnahme auf die Grafik klicken. Esc bricht ab.', transparent: 'Keine sichtbare Farbe. Anderen Punkt wählen.',
  basic: 'Grundfarben', artwork: 'Grafikfarben', frames: 'Rahmenfarben', inks: 'Druckfarben · RGB',
  saved: 'Gespeicherte Farben', name: 'Farbfeldname', save: 'Farbfeld speichern', rename: 'Farbfeld umbenennen', remove: 'Farbfeld entfernen',
  manage: 'Farbfelder verwalten', target: 'Farbe anwenden auf', rgb: 'Eigene RGB-Farbe', choose: 'Vollton wählen',
  invalid: 'Name und RGB-Farbe müssen eindeutig sein.', limit: 'Palette voll. Zuerst ein Farbfeld entfernen.',
  unavailable: 'Diese Palette kann nicht geändert werden. Die Originaldaten bleiben erhalten.',
  note: 'Farben werden kopiert. Änderungen der Palette behalten Grafik und Druckeinstellungen bei.',
  stop: 'Farbfeld für Stopp', spot: 'Sonderfarbe', process: 'Prozessfarbe', more: 'Weitere Farben',
};
export function getSwatchCopy(locale: string) {
  return locale === 'hu' ? hu : locale === 'de' ? de : en;
}
