const en = {
  title: 'Command palette', filter: 'Find a command or shortcut', snippet: 'Insert snippet',
  next: 'Select next occurrence', all: 'Select all occurrences', single: 'Keep main cursor',
  above: 'Add cursor above', below: 'Add cursor below', parent: 'Expand syntax selection',
  comment: 'Toggle comment', up: 'Move lines up', down: 'Move lines down',
  copyUp: 'Copy lines up', copyDown: 'Copy lines down', trim: 'Remove trailing whitespace',
  fold: 'Fold all', unfold: 'Unfold all', sort: 'Sort selected lines ascending',
  reverse: 'Sort selected lines descending', unique: 'Remove duplicate selected lines',
  upper: 'Uppercase selection', lower: 'Lowercase selection', line: 'Go to line',
  cursors: 'Cursors', unavailable: 'This command needs a different selection or language.',
  limit: 'Select up to 10,000 lines and 256 KiB for this operation.',
};
const hu: typeof en = {
  title: 'Parancspaletta', filter: 'Parancs vagy gyorsbillentyű keresése', snippet: 'Sablon beszúrása',
  next: 'Következő előfordulás kijelölése', all: 'Összes előfordulás kijelölése', single: 'Csak a fő kurzor megtartása',
  above: 'Kurzor hozzáadása felül', below: 'Kurzor hozzáadása alul', parent: 'Kijelölés bővítése a kód szerkezete szerint',
  comment: 'Megjegyzés be- és kikapcsolása', up: 'Sorok mozgatása felfelé', down: 'Sorok mozgatása lefelé',
  copyUp: 'Sorok másolása felfelé', copyDown: 'Sorok másolása lefelé', trim: 'Sorvégi szóközök törlése',
  fold: 'Összes blokk összecsukása', unfold: 'Összes blokk kibontása', sort: 'Kijelölt sorok növekvő rendezése',
  reverse: 'Kijelölt sorok csökkenő rendezése', unique: 'Ismétlődő kijelölt sorok törlése',
  upper: 'Kijelölés nagybetűssé alakítása', lower: 'Kijelölés kisbetűssé alakítása', line: 'Ugrás a sorra',
  cursors: 'Kurzorok', unavailable: 'A parancshoz más kijelölés vagy programnyelv szükséges.',
  limit: 'Ehhez a művelethez legfeljebb 10 000 sort és 256 KiB szöveget jelölj ki.',
};
const de: typeof en = {
  title: 'Befehlspalette', filter: 'Befehl oder Tastenkürzel suchen', snippet: 'Vorlage einfügen',
  next: 'Nächstes Vorkommen auswählen', all: 'Alle Vorkommen auswählen', single: 'Nur Hauptcursor behalten',
  above: 'Cursor oben hinzufügen', below: 'Cursor unten hinzufügen', parent: 'Syntaxauswahl erweitern',
  comment: 'Kommentar umschalten', up: 'Zeilen nach oben verschieben', down: 'Zeilen nach unten verschieben',
  copyUp: 'Zeilen nach oben kopieren', copyDown: 'Zeilen nach unten kopieren', trim: 'Leerzeichen am Zeilenende entfernen',
  fold: 'Alles einklappen', unfold: 'Alles ausklappen', sort: 'Ausgewählte Zeilen aufsteigend sortieren',
  reverse: 'Ausgewählte Zeilen absteigend sortieren', unique: 'Doppelte ausgewählte Zeilen entfernen',
  upper: 'Auswahl in Großbuchstaben', lower: 'Auswahl in Kleinbuchstaben', line: 'Gehe zu Zeile',
  cursors: 'Cursor', unavailable: 'Dieser Befehl erfordert eine andere Auswahl oder Sprache.',
  limit: 'Für diesen Befehl höchstens 10.000 Zeilen und 256 KiB auswählen.',
};
export const editorCommands = (lang: string) => lang === 'hu' ? hu : lang === 'de' ? de : en;
