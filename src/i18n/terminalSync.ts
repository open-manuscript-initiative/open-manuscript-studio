const en = {
  title: 'Sync project files', refresh: 'Refresh list', compare: 'Compare files', file: 'File to compare',
  project: 'Project', terminal: 'Terminal', missing: 'Missing', push: 'Send to terminal', pull: 'Update editor draft',
  create: 'Add hidden project source', same: 'Files match.', conflict: 'Both copies changed. Choose which version to keep.',
  confirm: 'Replace the other version with this copy?', stale: 'File changed or unavailable. Compare again.',
  saved: 'Transfer complete.', partial: 'Only part of the folder is listed.',
  hint: 'Stop programs writing the file before comparing or transferring it. Compare one UTF-8 file at a time. Save editor drafts to keep them. Files are never deleted automatically.',
  collision: 'A project file already uses this name.', clean: 'Save project drafts before adding a new file.',
};
const hu: typeof en = {
  title: 'Projektfájlok szinkronizálása', refresh: 'Lista frissítése', compare: 'Fájlok összehasonlítása', file: 'Összehasonlítandó fájl',
  project: 'Projekt', terminal: 'Terminál', missing: 'Hiányzik', push: 'Küldés a terminálba', pull: 'Szerkesztői piszkozat frissítése',
  create: 'Hozzáadás a projekthez rejtett forrásként', same: 'A fájlok azonosak.', conflict: 'Mindkét példány megváltozott. Válaszd ki, melyiket tartod meg.',
  confirm: 'Felülírod a másik változatot ezzel a példánnyal?', stale: 'A fájl módosult vagy nem érhető el. Hasonlítsd össze újra.',
  saved: 'Az átvitel sikerült.', partial: 'A lista a mappa egy részét mutatja.',
  hint: 'Az összehasonlítás vagy átvitel előtt állítsd le a fájlba író programokat. Egyszerre egy UTF-8 fájlt hasonlíthatsz össze. A piszkozatot külön mentsd el. A rendszer nem töröl automatikusan fájlokat.',
  collision: 'A projektben már van ilyen nevű fájl.', clean: 'Új fájl hozzáadása előtt mentsd el a projekt piszkozatait.',
};
const de: typeof en = {
  title: 'Projektdateien synchronisieren', refresh: 'Liste aktualisieren', compare: 'Dateien vergleichen', file: 'Datei zum Vergleich',
  project: 'Projekt', terminal: 'Terminal', missing: 'Fehlt', push: 'An Terminal senden', pull: 'Editorentwurf aktualisieren',
  create: 'Als verborgene Projektquelle hinzufügen', same: 'Dateien sind identisch.', conflict: 'Beide Kopien wurden geändert. Version auswählen.',
  confirm: 'Die andere Version mit dieser Kopie überschreiben?', stale: 'Datei geändert oder nicht verfügbar. Erneut vergleichen.',
  saved: 'Übertragung abgeschlossen.', partial: 'Nur ein Teil des Ordners wird angezeigt.',
  hint: 'Vor dem Vergleich oder der Übertragung Programme anhalten, die in die Datei schreiben. Eine UTF-8-Datei pro Vergleich. Entwürfe separat speichern. Dateien werden nie automatisch gelöscht.',
  collision: 'Der Dateiname ist im Projekt bereits vergeben.', clean: 'Vor dem Hinzufügen einer Datei die Projektentwürfe speichern.',
};
export const syncCopy = (lang: string) => lang === 'hu' ? hu : lang === 'de' ? de : en;
