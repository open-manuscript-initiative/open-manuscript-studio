const en = {
  title: 'Export artwork', format: 'File format', save: 'Save file', press: 'Press package (ZIP)', ppi: 'Sampling density (ppi)',
  local: 'This copy includes your current edits. Saving it locally leaves the manuscript unchanged.',
  processor: 'The selected workstation or server receives this figure and its output settings. Your manuscript stays unchanged.',
  hidden: 'Vector data can retain hidden and cropped objects. Use PNG to share only the visible area.',
  size: 'Choose 36–1200 ppi, up to 8192 px per side and 16 million pixels in total.',
  page: 'PDF size is based on 96 px per inch. Press output uses the exact sheet with no bleed or marks.',
  limits: 'Each side of the press sheet must be 20–1200 mm.',
  prepare: 'Prepare for review', back: 'Edit settings', busy: 'Preparing file…',
  failed: 'Could not save this file. Check the output size and the selected processor for PDF export.',
  mismatch: 'The returned PDF does not match the single artwork page. No file was saved.',
  paints: 'Add a source colour as an ink. CMYK values are estimates. Check the actual separations before printing.',
  reset: 'The saved press settings are invalid. Review the defaults before continuing.',
  plates: 'Reported spot plates', missing: 'Requested spot colours missing from the report', none: 'None',
};
const hu: typeof en = {
  title: 'Ábra exportálása', format: 'Fájlformátum', save: 'Fájl mentése', press: 'Nyomdai csomag (ZIP)', ppi: 'Mintavételi felbontás (ppi)',
  local: 'A helyi másolat tartalmazza az aktuális módosításokat. A kézirat változatlan marad.',
  processor: 'A kiválasztott munkaállomás vagy szerver az ábrát és a kimeneti beállításokat kapja meg. A kézirat változatlan marad.',
  hidden: 'A vektoros adatok megőrizhetik a rejtett és a kivágott objektumokat. Ha csak a látható részt szeretnéd megosztani, válaszd a PNG-t.',
  size: 'Adj meg 36–1200 ppi közötti értéket. Az oldalankénti határ 8192 képpont, a teljes képé 16 millió képpont.',
  page: 'A PDF méretének alapja 96 képpont hüvelykenként. A nyomdai csomagban a lap az ábra méretét követi, kifutó és nyomdai jelek nélkül.',
  limits: 'A nyomdai lap mindkét oldala 20–1200 mm lehet.',
  prepare: 'Előkészítés ellenőrzésre', back: 'Beállítások módosítása', busy: 'Fájl előkészítése…',
  failed: 'Nem sikerült menteni a fájlt. Ellenőrizd a kimeneti méretet, PDF esetén a kiválasztott feldolgozót is.',
  mismatch: 'A visszakapott PDF oldalszáma vagy lapmérete eltér az ábráétól. Nem történt mentés.',
  paints: 'Az ábra színeit kattintással veheted fel a festékek közé. A CMYK-értékek becslések. Nyomtatás előtt ellenőrizd a színbontást.',
  reset: 'A mentett nyomdai beállítások hibásak. Folytatás előtt ellenőrizd az alapértékeket.',
  plates: 'A jelentésben szereplő direkt színek', missing: 'A jelentésből hiányzó kért direkt színek', none: 'Nincs',
};
const de: typeof en = {
  title: 'Grafik exportieren', format: 'Dateiformat', save: 'Datei speichern', press: 'Druckpaket (ZIP)', ppi: 'Abtastauflösung (ppi)',
  local: 'Die lokale Kopie enthält die aktuellen Änderungen. Das Manuskript bleibt unverändert.',
  processor: 'Die gewählte Arbeitsstation oder der Server erhält diese Grafik und die Ausgabeeinstellungen. Das Manuskript bleibt unverändert.',
  hidden: 'Vektordaten können ausgeblendete und beschnittene Objekte enthalten. Für den sichtbaren Bereich allein bitte PNG wählen.',
  size: '36–1200 ppi wählen. Höchstens 8192 Pixel pro Seite und insgesamt 16 Millionen Pixel.',
  page: 'Die PDF-Größe basiert auf 96 Pixeln pro Zoll. Die Druckausgabe entspricht der Grafik ohne Beschnitt und Marken.',
  limits: 'Beide Seiten des Druckbogens müssen 20–1200 mm lang sein.',
  prepare: 'Zur Prüfung vorbereiten', back: 'Einstellungen ändern', busy: 'Datei wird vorbereitet…',
  failed: 'Speichern fehlgeschlagen. Ausgabegröße und bei PDF auch den gewählten Prozessor prüfen.',
  mismatch: 'Seitenzahl oder Format der erzeugten PDF-Datei stimmt nicht mit der Grafik überein. Keine Datei gespeichert.',
  paints: 'Quellfarbe als Druckfarbe hinzufügen. CMYK-Werte sind Schätzungen. Vor dem Druck die Farbauszüge prüfen.',
  reset: 'Die gespeicherten Druckeinstellungen sind ungültig. Bitte die Standardwerte vor dem Fortfahren prüfen.',
  plates: 'Gemeldete Sonderfarben', missing: 'Angeforderte, im Bericht fehlende Sonderfarben', none: 'Keine',
};
export function artworkExportCopy(locale: string) {
  return locale.startsWith('hu') ? hu : locale.startsWith('de') ? de : en;
}
