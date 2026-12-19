const en = {
  insertOutput: 'Insert output', insertBoth: 'Insert code and output',
  insertedOutput: 'Output inserted. You can save the source as a file before closing.',
  run: 'Run locally', stop: 'Stop', output: 'Local output', clearOutput: 'Clear output',
  supported: 'Run JavaScript, TypeScript, Python, Lua or SQL on this device.',
  preparing: 'Loading runtime…', running: 'Running…', done: 'Completed', failed: 'Execution failed',
  overflow: 'Output limit reached (64 KiB)', stopped: 'Stopped', timeout: 'Stopped after 5 seconds',
  unavailable: 'Cannot load the local runtime. Check WebAssembly support and the installation or connection.',
  tooLarge: 'Run up to 256 KiB of UTF-8 text without null characters.',
  title: 'Code editor', open: 'Open file', save: 'Save file', close: 'Close', filename: 'File name',
  language: 'Language', indent: 'Indentation', spaces: 'spaces', wrap: 'Wrap lines', search: 'Find and replace',
  undo: 'Undo', redo: 'Redo', newFile: 'New file', insert: 'Insert into manuscript', update: 'Update code block',
  line: 'Line', column: 'Column', unsaved: 'Unsaved changes',
  invalid: 'Choose a UTF-8 text file up to 2 MiB.', saveFailed: 'The file could not be saved.',
  stale: 'The manuscript or editing permissions changed. Save the code as a file before reopening the editor.',
  confirm: 'Discard unsaved changes?', text: 'Plain text', saved: 'File exported', tab: 'Tab',
  ready: 'Insert after the current block', edit: 'Editing a manuscript code block', standalone: 'Standalone file',
};
const hu: typeof en = {
  insertOutput: 'Eredmény beszúrása', insertBoth: 'Kód és eredmény beszúrása',
  insertedOutput: 'Az eredmény bekerült a kéziratba. Bezárás előtt fájlba mentheted a forráskódot.',
  run: 'Helyi futtatás', stop: 'Leállítás', output: 'Helyi kimenet', clearOutput: 'Kimenet törlése',
  supported: 'Ezen az eszközön JavaScript, TypeScript, Python, Lua és SQL futtatható.',
  preparing: 'Futtatókörnyezet betöltése…', running: 'Fut…', done: 'Befejeződött', failed: 'Futtatási hiba',
  overflow: 'A kimenet elérte a 64 KiB-os korlátot.', stopped: 'Leállítva', timeout: '5 másodperc után leállítva',
  unavailable: 'A helyi futtató nem tölthető be. Ellenőrizd a WebAssembly támogatását és a telepítést vagy a kapcsolatot.',
  tooLarge: 'Legfeljebb 256 KiB méretű, nullkarakter nélküli UTF-8 szöveg futtatható.',
  title: 'Kódszerkesztő', open: 'Fájl megnyitása', save: 'Fájl mentése', close: 'Bezárás', filename: 'Fájlnév',
  language: 'Nyelv', indent: 'Behúzás', spaces: 'szóköz', wrap: 'Sortördelés', search: 'Keresés és csere',
  undo: 'Visszavonás', redo: 'Újra', newFile: 'Új fájl', insert: 'Beszúrás a kéziratba', update: 'Kódblokk frissítése',
  line: 'Sor', column: 'Oszlop', unsaved: 'Mentetlen változások',
  invalid: 'Legfeljebb 2 MiB méretű, UTF-8 kódolású szövegfájlt válassz.', saveFailed: 'Nem sikerült menteni a fájlt.',
  stale: 'A kézirat vagy a jogosultság megváltozott. Mentsd fájlba a kódot, majd nyisd meg újra a szerkesztőt.',
  confirm: 'Elveted a mentetlen módosításokat?', text: 'Egyszerű szöveg', saved: 'Fájl exportálva', tab: 'Tabulátor',
  ready: 'Beszúrás az aktuális blokk után', edit: 'Kéziratbeli kódblokk szerkesztése', standalone: 'Önálló fájl',
};
const de: typeof en = {
  insertOutput: 'Ausgabe einfügen', insertBoth: 'Code und Ausgabe einfügen',
  insertedOutput: 'Ausgabe eingefügt. Vor dem Schließen kannst du den Quellcode als Datei speichern.',
  run: 'Lokal ausführen', stop: 'Stoppen', output: 'Lokale Ausgabe', clearOutput: 'Ausgabe löschen',
  supported: 'Auf diesem Gerät können JavaScript, TypeScript, Python, Lua und SQL ausgeführt werden.',
  preparing: 'Laufzeitumgebung wird geladen…', running: 'Läuft…', done: 'Abgeschlossen', failed: 'Ausführungsfehler',
  overflow: 'Ausgabelimit erreicht (64 KiB)', stopped: 'Gestoppt', timeout: 'Nach 5 Sekunden gestoppt',
  unavailable: 'Lokale Laufzeitumgebung nicht verfügbar. WebAssembly-Unterstützung und Installation oder Verbindung prüfen.',
  tooLarge: 'Maximal 256 KiB UTF-8-Text ohne Nullzeichen ausführbar.',
  title: 'Code-Editor', open: 'Datei öffnen', save: 'Datei speichern', close: 'Schließen', filename: 'Dateiname',
  language: 'Sprache', indent: 'Einzug', spaces: 'Leerzeichen', wrap: 'Zeilenumbruch', search: 'Suchen und ersetzen',
  undo: 'Rückgängig', redo: 'Wiederholen', newFile: 'Neue Datei', insert: 'Ins Manuskript einfügen', update: 'Codeblock aktualisieren',
  line: 'Zeile', column: 'Spalte', unsaved: 'Ungespeicherte Änderungen',
  invalid: 'Wählen Sie eine UTF-8-Textdatei bis 2 MiB.', saveFailed: 'Datei konnte nicht gespeichert werden.',
  stale: 'Manuskript oder Berechtigungen geändert. Speichern Sie den Code als Datei und öffnen Sie den Editor erneut.',
  confirm: 'Ungespeicherte Änderungen verwerfen?', text: 'Klartext', saved: 'Datei exportiert', tab: 'Tabulator',
  ready: 'Nach dem aktuellen Block einfügen', edit: 'Codeblock im Manuskript bearbeiten', standalone: 'Eigenständige Datei',
};

export function codeEditorCopy(locale: string) {
  const language = locale.toLowerCase().split('-')[0];
  return language === 'hu' ? hu : language === 'de' ? de : en;
}

export const searchPhrases = {
  hu: { 'Find': 'Keresés', 'Replace': 'Csere', 'next': 'következő', 'previous': 'előző', 'all': 'mind',
    'match case': 'kis- és nagybetűk', 'regexp': 'reguláris kifejezés', 'by word': 'teljes szó',
    'replace': 'csere', 'replace all': 'összes cseréje', 'close': 'bezárás', 'Go to line': 'Ugrás a sorra', 'go': 'ugrás' },
  de: { 'Find': 'Suchen', 'Replace': 'Ersetzen', 'next': 'weiter', 'previous': 'zurück', 'all': 'alle',
    'match case': 'Groß-/Kleinschreibung', 'regexp': 'Regulärer Ausdruck', 'by word': 'Ganzes Wort',
    'replace': 'ersetzen', 'replace all': 'alle ersetzen', 'close': 'schließen', 'Go to line': 'Gehe zu Zeile', 'go': 'los' },
};
