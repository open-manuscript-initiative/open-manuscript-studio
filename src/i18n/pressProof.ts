const en = {
  title: 'Color separations and ICC proof', importHelp: 'Select all PNG files and proof-report.json from one locally generated operator proof folder. No files are uploaded. Only one proof page is retained.',
  importFiles: 'Import local proof files', loading: 'Checking proof files and hashes…', invalid: 'The proof files are invalid, incomplete or do not match this reviewed PDF and ICC profile.',
  clear: 'Remove imported proof', otherPage: 'Imported proof is for page {page}. Navigate there to view it.',
  view: 'Proof view', pdf: 'Normal PDF view', cyan: 'Cyan plate', magenta: 'Magenta plate', yellow: 'Yellow plate', black: 'Black plate',
  tac: 'Process TAC map (0–400%)', mask: 'Above-limit mask', relative: 'ICC relative colorimetric (sRGB)', absolute: 'ICC absolute colorimetric (sRGB)',
  stats: 'Reported sampled maximum: {max}%; threshold: {limit}%; samples above: {above} / {total}.',
  scope: 'Imported advisory evidence: 96 DPI, MediaBox including marks. Black on a plate means solid ink; white on the mask means above threshold. Hashes check consistency, not renderer authenticity. Not a calibrated contract proof or a PDF/X validation.',
  spots: 'ICC composite unavailable because spot inks were reported or detected. Process plates and TAC do not include spot coverage.',
};
type Copy = typeof en;
const hu: Copy = {
  title: 'Színkivonatok és ICC-próbanézet', importHelp: 'Válaszd ki egy helyben előállított operátori próbacsomag összes PNG-fájlját és a proof-report.json fájlt. Nincs feltöltés. Egyszerre egy oldal próbacsomagja marad meg.',
  importFiles: 'Helyi próbafájlok beolvasása', loading: 'Próbafájlok és ellenőrzőösszegek vizsgálata…', invalid: 'A próbafájlok hibásak, hiányosak, vagy nem ehhez az ellenőrzött PDF-hez és ICC-profilhoz tartoznak.',
  clear: 'Beolvasott próbacsomag eltávolítása', otherPage: 'A beolvasott próbacsomag a(z) {page}. oldalhoz tartozik. A megtekintéshez lépj arra az oldalra.',
  view: 'Próbanézet', pdf: 'Normál PDF-nézet', cyan: 'Ciánlemez', magenta: 'Bíborlemez', yellow: 'Sárgalemez', black: 'Feketelemez',
  tac: 'Processzfesték-terhelési térkép (0–400%)', mask: 'Határérték-túllépési maszk', relative: 'ICC relatív kolorimetrikus (sRGB)', absolute: 'ICC abszolút kolorimetrikus (sRGB)',
  stats: 'Jelentett mintavételi maximum: {max}%; határérték: {limit}%; felette: {above} / {total} minta.',
  scope: 'Importált tájékoztató eredmény: 96 DPI, MediaBox a nyomdai jelekkel. A lemezen fekete = tömör festék, a maszkon fehér = határérték felett. A hash az adatok összetartozását, nem a renderelő hitelességét ellenőrzi. Nem kalibrált próbanyomat vagy PDF/X-validálás.',
  spots: 'A direktfestékek miatt az ICC-kompozit nem érhető el. A processzlemezek és a festékösszeg nem tartalmazzák a direktfesték-terhelést.',
};
const de: Copy = {
  title: 'Farbauszüge und ICC-Proof', importHelp: 'Alle PNG-Dateien und proof-report.json eines lokal erzeugten Proof-Ordners auswählen. Kein Upload. Nur eine Proof-Seite wird vorgehalten.',
  importFiles: 'Lokale Proof-Dateien importieren', loading: 'Proof-Dateien und Prüfsummen werden geprüft…', invalid: 'Proof-Dateien ungültig, unvollständig oder nicht passend zur geprüften PDF und zum ICC-Profil.',
  clear: 'Importierten Proof entfernen', otherPage: 'Der importierte Proof gehört zu Seite {page}. Zur Anzeige dorthin wechseln.',
  view: 'Proof-Ansicht', pdf: 'Normale PDF-Ansicht', cyan: 'Cyan-Auszug', magenta: 'Magenta-Auszug', yellow: 'Gelb-Auszug', black: 'Schwarz-Auszug',
  tac: 'Prozessfarbauftrag (0–400%)', mask: 'Grenzwertüberschreitungsmaske', relative: 'ICC relativ farbmetrisch (sRGB)', absolute: 'ICC absolut farbmetrisch (sRGB)',
  stats: 'Gemeldetes Stichprobenmaximum: {max}%; Grenzwert: {limit}%; darüber: {above} / {total} Stichproben.',
  scope: 'Importierte Hinweise: 96 DPI, MediaBox mit Druckmarken. Schwarz im Auszug bedeutet Vollton; Weiß in der Maske bedeutet Grenzwertüberschreitung. Prüfsummen belegen Konsistenz, keine Renderer-Authentizität. Kein kalibrierter Kontraktproof und keine PDF/X-Prüfung.',
  spots: 'ICC-Komposit wegen gemeldeter oder erkannter Sonderfarben nicht verfügbar. Prozessauszüge und Farbauftrag enthalten keine Sonderfarbdeckung.',
};
export function pressProofCopy(locale: string): Copy { return locale.startsWith('hu') ? hu : locale.startsWith('de') ? de : en; }
