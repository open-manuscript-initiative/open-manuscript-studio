const en = {
  packages: "Local packages",
  local: "Add the library source under vendor and pin its exact version in omi.lock.json. No automatic downloads.",
  lockError: "Check version and file",
  path: 'Use a relative project path such as src/lib/main.js (up to 8 folders).', tests: 'Project tests', runTests: 'Run tests', pass: 'Passed', fail: 'Failed', expected: 'Expected', invalid: 'Invalid test suite or missing entry', example: 'Add a JSON source such as checks.test.json with the expected text output.',
  batch: 'Trial run', run: 'Run selected programs', hint: 'Review the selection before running. The draft stays open and results are read-only.',
  compare: 'Compare with manuscript', affected: 'Select affected programs', none: 'Clear selection',
};
const hu: typeof en = {
  packages: "Helyi csomagok",
  local: "A könyvtár forrását a vendor mappába tedd, a pontos verziót az omi.lock.json fájlban rögzítsd. Nincs automatikus letöltés.",
  lockError: "Ellenőrizd a verziót és a fájlt",
  path: 'Adj meg projekten belüli útvonalat, például src/lib/main.js (legfeljebb 8 mappa).', tests: 'Projekttesztek', runTests: 'Tesztek futtatása', pass: 'Sikeres', fail: 'Sikertelen', expected: 'Elvárt kimenet', invalid: 'Hibás tesztfájl vagy hiányzó indítófájl', example: 'Adj hozzá egy JSON-forrást például checks.test.json néven, és add meg az elvárt szöveges kimenetet.',
  batch: 'Csoportos próbafuttatás', run: 'Kijelölt programok futtatása', hint: 'Indítás előtt ellenőrizd a kijelölést. A vázlat nyitva marad, az eredmények csak megtekinthetők.',
  compare: 'Összehasonlítás a kézirattal', affected: 'Érintett programok kijelölése', none: 'Kijelölés törlése',
};
const de: typeof en = {
  packages: "Lokale Pakete",
  local: "Bibliotheksquellen unter vendor ablegen und die genaue Version in omi.lock.json angeben. Keine automatischen Downloads.",
  lockError: "Version und Datei prüfen",
  path: 'Relativen Projektpfad wie src/lib/main.js angeben (bis zu 8 Ordner).', tests: 'Projekttests', runTests: 'Tests ausführen', pass: 'Bestanden', fail: 'Fehlgeschlagen', expected: 'Erwartet', invalid: 'Ungültige Tests oder fehlende Startdatei', example: 'Eine JSON-Datei wie checks.test.json mit der erwarteten Textausgabe hinzufügen.',
  batch: 'Probelauf', run: 'Ausgewählte Programme ausführen', hint: 'Auswahl vor dem Start prüfen. Der Entwurf bleibt geöffnet und die Ergebnisse sind schreibgeschützt.',
  compare: 'Mit Manuskript vergleichen', affected: 'Betroffene Programme auswählen', none: 'Auswahl aufheben',
};
export const projectTools = (lang: string) => lang.startsWith('hu') ? hu : lang.startsWith('de') ? de : en;
