const en = {
  title: 'Code editor', open: 'Open file', save: 'Save file', close: 'Close', filename: 'File name',
  language: 'Language', indent: 'Indentation', spaces: 'spaces', wrap: 'Wrap lines', search: 'Find and replace',
  undo: 'Undo', redo: 'Redo', newFile: 'New file', insert: 'Insert into manuscript', update: 'Update code block',
  line: 'Line', column: 'Column', unsaved: 'Unsaved changes',
  invalid: 'Choose a UTF-8 text file up to 2 MiB.', failed: 'The file could not be saved.',
  stale: 'The manuscript or editing permissions changed. Save the code as a file before reopening the editor.',
  confirm: 'Discard unsaved changes?', text: 'Plain text', saved: 'File exported', tab: 'Tab',
  ready: 'Insert after the current block', edit: 'Editing a manuscript code block', standalone: 'Standalone file',
};
const hu: typeof en = {
  title: 'Kódszerkesztő', open: 'Fájl megnyitása', save: 'Fájl mentése', close: 'Bezárás', filename: 'Fájlnév',
  language: 'Nyelv', indent: 'Behúzás', spaces: 'szóköz', wrap: 'Sortördelés', search: 'Keresés és csere',
  undo: 'Visszavonás', redo: 'Újra', newFile: 'Új fájl', insert: 'Beszúrás a kéziratba', update: 'Kódblokk frissítése',
  line: 'Sor', column: 'Oszlop', unsaved: 'Mentetlen változások',
  invalid: 'Legfeljebb 2 MiB méretű, UTF-8 kódolású szövegfájlt válassz.', failed: 'Nem sikerült menteni a fájlt.',
  stale: 'A kézirat vagy a jogosultság megváltozott. Mentsd fájlba a kódot, majd nyisd meg újra a szerkesztőt.',
  confirm: 'Elveted a mentetlen módosításokat?', text: 'Egyszerű szöveg', saved: 'Fájl exportálva', tab: 'Tabulátor',
  ready: 'Beszúrás az aktuális blokk után', edit: 'Kéziratbeli kódblokk szerkesztése', standalone: 'Önálló fájl',
};
const de: typeof en = {
  title: 'Code-Editor', open: 'Datei öffnen', save: 'Datei speichern', close: 'Schließen', filename: 'Dateiname',
  language: 'Sprache', indent: 'Einzug', spaces: 'Leerzeichen', wrap: 'Zeilenumbruch', search: 'Suchen und ersetzen',
  undo: 'Rückgängig', redo: 'Wiederholen', newFile: 'Neue Datei', insert: 'Ins Manuskript einfügen', update: 'Codeblock aktualisieren',
  line: 'Zeile', column: 'Spalte', unsaved: 'Ungespeicherte Änderungen',
  invalid: 'Wählen Sie eine UTF-8-Textdatei bis 2 MiB.', failed: 'Datei konnte nicht gespeichert werden.',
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
