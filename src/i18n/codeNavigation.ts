const en = {
  title: 'Quick navigation', files: 'Go to file', local: 'File outline', project: 'Project symbols',
  back: 'Navigate back', forward: 'Navigate forward', query: 'Filter results',
  path: 'File name or path, e.g. calc.py:12:3', symbol: 'Name, class or path',
  invalid: 'No such line or column.', empty: 'No matches', partial: 'Some symbols may be missing.',
  support: 'Python, JavaScript, TypeScript, JSX, TSX', more: 'Showing the first 100. Refine the filter.',
  function: 'Function', class: 'Class', method: 'Method', type: 'Type',
};
const hu: typeof en = {
  title: 'Gyors navigáció', files: 'Ugrás fájlra', local: 'Fájl szerkezete', project: 'Projekt azonosítói',
  back: 'Visszalépés', forward: 'Előrelépés', query: 'Találatok szűrése',
  path: 'Fájlnév vagy útvonal, pl. calc.py:12:3', symbol: 'Név, osztály vagy útvonal',
  invalid: 'Nincs ilyen sor vagy oszlop.', empty: 'Nincs találat', partial: 'A lista hiányos lehet.',
  support: en.support, more: 'Az első 100 találat látható. Szűkítsd a keresést.',
  function: 'Függvény', class: 'Osztály', method: 'Metódus', type: 'Típus',
};
const de: typeof en = {
  title: 'Schnellnavigation', files: 'Gehe zu Datei', local: 'Dateistruktur', project: 'Projektsymbole',
  back: 'Zurück navigieren', forward: 'Vorwärts navigieren', query: 'Ergebnisse filtern',
  path: 'Dateiname oder Pfad, z. B. calc.py:12:3', symbol: 'Name, Klasse oder Pfad',
  invalid: 'Zeile oder Spalte existiert nicht.', empty: 'Keine Treffer', partial: 'Die Liste ist möglicherweise unvollständig.',
  support: en.support, more: 'Die ersten 100 Treffer werden angezeigt. Suche eingrenzen.',
  function: 'Funktion', class: 'Klasse', method: 'Methode', type: 'Typ',
};
export const navigationCopy = (lang: string) => lang === 'hu' ? hu : lang === 'de' ? de : en;
