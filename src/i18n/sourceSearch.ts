const en = {
  search: 'Search project', query: 'Find text', exact: 'Match case', word: 'Whole word',
  close: 'Close results', replace: 'Preview replacement', replacement: 'Replace with',
  select: 'Select all matches', apply: 'Apply selected replacements', remove: 'Delete match',
  matches: 'Matches', changes: 'Files to change', results: 'Results becoming outdated',
  limit: 'Too many matches. Narrow the search before replacing.',
  size: 'The file or project exceeds the size limit.', stale: 'The project changed. Reopen the editor.',
  draft: 'Apply the draft before switching files or replacing matches.',
  definition: 'Go to definition', references: 'Find references', complete: 'Code completion',
  loading: 'Looking up symbol…', failed: 'Symbol lookup unavailable. Try searching for text.',
  review: 'Literal replacement includes comments and strings. Review the selected changes.',
};
const hu: typeof en = {
  search: 'Keresés a projektben', query: 'Keresett szöveg', exact: 'Kis- és nagybetűk megkülönböztetése', word: 'Teljes szó',
  close: 'Találatok bezárása', replace: 'Csere előnézete', replacement: 'Csere erre',
  select: 'Minden találat kijelölése', apply: 'Kijelölt cserék alkalmazása', remove: 'Találat törlése',
  matches: 'Találatok', changes: 'Módosuló fájlok', results: 'Elavuló eredmények',
  limit: 'Túl sok találat. Csere előtt szűkítsd a keresést.',
  size: 'A fájl vagy a projekt meghaladja a méretkorlátot.', stale: 'A projekt megváltozott. Nyisd meg újra a szerkesztőt.',
  draft: 'Másik fájl megnyitása vagy csere előtt alkalmazd a piszkozatot.',
  definition: 'Ugrás a definícióhoz', references: 'Hivatkozások keresése', complete: 'Kódkiegészítés',
  loading: 'Azonosító keresése…', failed: 'Az azonosító nem vizsgálható. Próbálkozz szöveges kereséssel.',
  review: 'A szöveges csere a megjegyzésekre és a karakterláncokra is kiterjed. Ellenőrizd a kijelölt módosításokat.',
};
const de: typeof en = {
  search: 'Projekt durchsuchen', query: 'Suchtext', exact: 'Groß-/Kleinschreibung beachten', word: 'Ganzes Wort',
  close: 'Treffer schließen', replace: 'Ersetzung anzeigen', replacement: 'Ersetzen durch',
  select: 'Alle Treffer auswählen', apply: 'Auswahl ersetzen', remove: 'Treffer löschen',
  matches: 'Treffer', changes: 'Betroffene Dateien', results: 'Veraltende Ergebnisse',
  limit: 'Zu viele Treffer. Vor dem Ersetzen die Suche eingrenzen.',
  size: 'Datei oder Projekt überschreitet die Größenbegrenzung.', stale: 'Projekt geändert. Editor erneut öffnen.',
  draft: 'Vor Dateiwechsel oder Ersetzung den Entwurf übernehmen.',
  definition: 'Zur Definition', references: 'Verweise suchen', complete: 'Codevervollständigung',
  loading: 'Suche nach Symbol…', failed: 'Symbolsuche nicht verfügbar. Textsuche versuchen.',
  review: 'Auch Kommentare und Zeichenketten werden ersetzt. Auswahl prüfen.',
};
export const searchCopy = (lang: string) => lang === 'hu' ? hu : lang === 'de' ? de : en;
