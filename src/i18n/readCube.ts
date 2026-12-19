const en = {
  title: 'ReadCube', category: 'Reference managers', open: 'Open ReadCube tools',
  description: 'Search an exported ReadCube library on this device. Only the references you add become part of the manuscript.',
  help: 'In ReadCube, choose Export to from the library or list menu. Open the CSV, RIS or BibTeX file here. To transfer references back, import the saved RIS file in ReadCube.',
  choose: 'Open ReadCube file', clear: 'Close file', search: 'Search by title, author or identifier',
  matches: 'Results', skipped: 'Skipped without a title', selected: 'Selected', select: 'Select this page',
  reset: 'Clear selection', add: 'Add to manuscript', added: 'Added', omitted: 'Not added (duplicates or editing restricted)',
  next: 'Next', prev: 'Previous', link: 'Open in ReadCube', existing: 'Already in manuscript',
  scope: 'Export scope', all: 'All manuscript references', bibliography: 'Bibliography only', save: 'Export RIS',
  invalid: 'No usable references. Check the file format and title fields.',
  limit: 'The file exceeds 16 MiB. Export a smaller list from ReadCube.',
  failed: 'Could not save the RIS file.',
};
const hu: typeof en = {
  title: 'ReadCube', category: 'Hivatkozáskezelők', open: 'ReadCube-eszközök megnyitása',
  description: 'A ReadCube-ból exportált könyvtárban ezen az eszközön kereshetsz. Csak a hozzáadott tételek kerülnek a kéziratba.',
  help: 'A ReadCube könyvtárának vagy listájának menüjében válaszd az Export to lehetőséget. Nyisd meg itt a CSV-, RIS- vagy BibTeX-fájlt. A visszavitelhez importáld a mentett RIS-fájlt a ReadCube-ban.',
  choose: 'ReadCube-fájl megnyitása', clear: 'Fájl bezárása', search: 'Keresés cím, szerző vagy azonosító alapján',
  matches: 'Találatok', skipped: 'Cím nélkül kihagyva', selected: 'Kijelölve', select: 'Az oldal kijelölése',
  reset: 'Kijelölés törlése', add: 'Hozzáadás a kézirathoz', added: 'Hozzáadva', omitted: 'Kihagyva (ismétlődés vagy szerkesztési korlátozás)',
  next: 'Következő', prev: 'Előző', link: 'Megnyitás a ReadCube-ban', existing: 'Már a kéziratban van',
  scope: 'Exportálandó tételek', all: 'A kézirat összes hivatkozása', bibliography: 'Csak az irodalomjegyzék', save: 'RIS-export',
  invalid: 'Nem található használható tétel. Ellenőrizd a formátumot és a címmezőket.',
  limit: 'A fájl nagyobb 16 MiB-nál. Exportálj kisebb listát a ReadCube-ból.',
  failed: 'Nem sikerült menteni a RIS-fájlt.',
};
const de: typeof en = {
  title: 'ReadCube', category: 'Literaturverwaltung', open: 'ReadCube-Werkzeuge öffnen',
  description: 'Durchsuchen Sie die exportierte ReadCube-Bibliothek lokal. Nur hinzugefügte Einträge gelangen ins Manuskript.',
  help: 'Wählen Sie in ReadCube im Menü der Bibliothek oder Liste Export to. Öffnen Sie hier die CSV-, RIS- oder BibTeX-Datei. Importieren Sie die gespeicherte RIS-Datei in ReadCube, um Einträge zurückzuübertragen.',
  choose: 'ReadCube-Datei öffnen', clear: 'Datei schließen', search: 'Nach Titel, Autor oder Kennung suchen',
  matches: 'Treffer', skipped: 'Ohne Titel übersprungen', selected: 'Ausgewählt', select: 'Seite auswählen',
  reset: 'Auswahl aufheben', add: 'Zum Manuskript hinzufügen', added: 'Hinzugefügt', omitted: 'Übersprungen (Duplikate oder Bearbeitung gesperrt)',
  next: 'Weiter', prev: 'Zurück', link: 'In ReadCube öffnen', existing: 'Bereits im Manuskript',
  scope: 'Exportumfang', all: 'Alle Quellen des Manuskripts', bibliography: 'Nur Literaturverzeichnis', save: 'RIS exportieren',
  invalid: 'Keine verwendbaren Einträge. Prüfen Sie das Format und die Titelfelder.',
  limit: 'Die Datei ist größer als 16 MiB. Exportieren Sie eine kleinere Liste aus ReadCube.',
  failed: 'Die RIS-Datei konnte nicht gespeichert werden.',
};

export function readCubeCopy(locale: string) {
  return locale === 'hu' ? hu : locale === 'de' ? de : en;
}
