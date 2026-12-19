const en = {
  title: 'ReadCube', category: 'Reference managers', open: 'Open ReadCube tools',
  description: 'Search a local export or check a ReadCube Enterprise library for changes. Review references before adding them.',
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
  description: 'Kereshetsz az exportált fájlban, vagy lekérheted az Enterprise-könyvtár változásait. Csak a jóváhagyott tételek kerülnek a kéziratba.',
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
  description: 'Durchsuchen Sie lokale Exporte oder prüfen Sie Änderungen in der Enterprise-Bibliothek vor der Übernahme.',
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

const enterpriseEn = {
  preview: 'Preview — licensed endpoint and native device validation pending.',
  title: 'ReadCube Enterprise API', help: 'Fetch library metadata and review changes before applying them. The remote library stays unchanged.',
  inactive: 'This server has no active Enterprise API profile. File exchange remains available.',
  key: 'Personal Enterprise API key or token', connect: 'Connect and fetch', sync: 'Check for changes',
  disconnect: 'Disconnect', checked: 'Last fetch', loading: 'Connecting…', empty: 'The library is empty.',
  failed: 'Could not load the library. Check the connection and server configuration.',
  denied: 'Access denied or connection changed. Check your Enterprise access and reconnect.',
  new: 'New', update: 'Update', unchanged: 'Unchanged', conflict: 'Identifier conflict',
  previous: 'Current', proposed: 'Proposed', apply: 'Apply selected changes', close: 'Close preview',
  stale: 'The manuscript changed. Fetch the library again before applying changes.',
  applied: 'Changes applied', changed: 'Show new and changed records only', saved: 'The server stores your key encrypted after a successful fetch.',
};
const enterpriseHu: typeof enterpriseEn = {
  preview: 'Előzetes funkció — a licencelt végpont és a natív alkalmazások ellenőrzése még szükséges.',
  title: 'ReadCube Enterprise API', help: 'Töltsd le a könyvtár adatait, majd ellenőrizd a változásokat. A ReadCube-könyvtár változatlan marad.',
  inactive: 'Ezen a szerveren nincs aktív Enterprise API-beállítás. A fájlcsere továbbra is használható.',
  key: 'Személyes Enterprise API-kulcs vagy token', connect: 'Kapcsolódás és lekérés', sync: 'Változások keresése',
  disconnect: 'Leválasztás', checked: 'Utolsó lekérés', loading: 'Kapcsolódás…', empty: 'A könyvtár üres.',
  failed: 'A könyvtár lekérése sikertelen. Ellenőrizd a kapcsolatot és a szerverbeállításokat.',
  denied: 'A hozzáférés megszűnt vagy a kapcsolat megváltozott. Ellenőrizd az Enterprise-jogosultságot és kapcsolódj újra.',
  new: 'Új', update: 'Frissítés', unchanged: 'Változatlan', conflict: 'Azonosítóütközés',
  previous: 'Jelenlegi', proposed: 'Javasolt', apply: 'Kijelölt módosítások alkalmazása', close: 'Előnézet bezárása',
  stale: 'A kézirat megváltozott. A módosítások előtt kérd le újra a könyvtárat.',
  applied: 'Alkalmazott változások', changed: 'Csak az új és módosult tételek', saved: 'Sikeres lekérés után a szerver titkosítva tárolja a kulcsot.',
};
const enterpriseDe: typeof enterpriseEn = {
  preview: 'Vorschau — Prüfung des lizenzierten Endpunkts und der nativen Apps steht aus.',
  title: 'ReadCube Enterprise API', help: 'Bibliotheksdaten abrufen und Änderungen vor der Übernahme prüfen. Die externe Bibliothek bleibt unverändert.',
  inactive: 'Auf diesem Server ist kein Enterprise-API-Profil aktiv. Der Dateiaustausch ist weiterhin verfügbar.',
  key: 'Persönlicher Enterprise-API-Schlüssel oder Token', connect: 'Verbinden und abrufen', sync: 'Änderungen suchen',
  disconnect: 'Trennen', checked: 'Letzter Abruf', loading: 'Verbindung wird hergestellt…', empty: 'Die Bibliothek ist leer.',
  failed: 'Abruf fehlgeschlagen. Prüfen Sie Verbindung und Serverkonfiguration.',
  denied: 'Zugriff verweigert oder Verbindung geändert. Prüfen Sie den Enterprise-Zugang und verbinden Sie sich erneut.',
  new: 'Neu', update: 'Aktualisieren', unchanged: 'Unverändert', conflict: 'Kennungskonflikt',
  previous: 'Aktuell', proposed: 'Vorschlag', apply: 'Auswahl übernehmen', close: 'Vorschau schließen',
  stale: 'Das Manuskript wurde geändert. Rufen Sie die Bibliothek vor der Übernahme erneut ab.',
  applied: 'Änderungen übernommen', changed: 'Nur neue und geänderte Einträge', saved: 'Nach erfolgreichem Abruf speichert der Server den Schlüssel verschlüsselt.',
};
export function readCubeEnterpriseCopy(locale: string) {
  return locale === 'hu' ? enterpriseHu : locale === 'de' ? enterpriseDe : enterpriseEn;
}
