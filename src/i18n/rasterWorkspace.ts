const en = {
  width: 'Print width (mm)', target: 'Target (ppi)', profile: 'Press profile minimum', frame: 'DTP placement',
  sheet: 'Separate PDF / ZIP', low: 'Below target', max: 'Maximum width', need: 'Width required',
  fit: 'Fit to pixel limit', physical: 'Only the separate PDF and press package use this width. Pixels and frame stay unchanged.',
  invalid: 'Enter a print width of at least 0.01 mm.', details: 'Inspect pixels', split: 'Comparison position',
  pan: 'Drag or use the arrow keys to pan. Both sides use the same crop, orientation and output size.',
  before: 'Before colour adjustments', after: 'Result', centre: 'Centre',
  trace: 'Vectorize cropped area', region: 'Draw a crop to trace only that area. The rest of the artboard will be transparent. The original remains available.',
};
const hu: typeof en = {
  width: 'Nyomtatási szélesség (mm)', target: 'Célérték (ppi)', profile: 'Nyomdai profil minimuma', frame: 'DTP-elhelyezés',
  sheet: 'Önálló PDF / ZIP', low: 'Célérték alatt', max: 'Legnagyobb szélesség', need: 'Szükséges szélesség',
  fit: 'Igazítás a képponthatárhoz', physical: 'Ez a szélesség csak az önálló PDF-re és a nyomdai csomagra vonatkozik. A képpontok és a keret változatlanok maradnak.',
  invalid: 'Legalább 0,01 mm nyomtatási szélességet adj meg.', details: 'Részletnézet', split: 'Összehasonlítás helye',
  pan: 'Húzással vagy a nyílbillentyűkkel pásztázhatsz. A kivágás, a tájolás és a kimeneti méret mindkét oldalon azonos.',
  before: 'Színkorrekció előtt', after: 'Eredmény', centre: 'Középre',
  trace: 'Kivágás vektorizálása', region: 'Jelöld ki a részletet a vágókerettel. Vektorizálásakor a rajzlap többi része átlátszó lesz. Az eredeti visszaállítható.',
};
const de: typeof en = {
  width: 'Druckbreite (mm)', target: 'Zielwert (ppi)', profile: 'Minimum im Druckprofil', frame: 'DTP-Platzierung',
  sheet: 'Separates PDF / ZIP', low: 'Unter dem Zielwert', max: 'Maximale Breite', need: 'Erforderliche Breite',
  fit: 'An Pixelgrenze anpassen', physical: 'Diese Breite gilt nur für das separate PDF und das Druckpaket. Pixel und Rahmen bleiben unverändert.',
  invalid: 'Eine Druckbreite von mindestens 0,01 mm eingeben.', details: 'Detailansicht', split: 'Vergleichsposition',
  pan: 'Zum Verschieben ziehen oder Pfeiltasten verwenden. Ausschnitt, Ausrichtung und Ausgabegröße sind auf beiden Seiten gleich.',
  before: 'Vor Farbkorrektur', after: 'Ergebnis', centre: 'Zentrieren',
  trace: 'Ausschnitt vektorisieren', region: 'Den Ausschnitt mit dem Zuschneider auswählen. Der Rest der Zeichenfläche wird transparent. Das Original bleibt verfügbar.',
};
export function rasterWorkspaceCopy(locale: string) {
  return locale.startsWith('hu') ? hu : locale.startsWith('de') ? de : en;
}
