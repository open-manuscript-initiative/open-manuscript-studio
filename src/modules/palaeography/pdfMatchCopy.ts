import { RANGE_LIMIT } from './pdfMatches';

const en = {
  title: 'Search PDF pages', back: 'PDF matches', from: 'First page', to: 'Last page',
  limit: 'Choose up to ' + RANGE_LIMIT + ' consecutive pages.', nextRange: 'Next page range',
  start: 'Search range', pause: 'Pause', resume: 'Resume search', paused: 'Paused', done: 'Complete',
  ready: 'Choose the pages to search for this specimen.', progress: 'Pages processed', failed: 'Pages that could not be searched',
  hint: 'Search runs on this device. Opening a match adds its page to the project. Review each proposed reading before saving.',
  minimum: 'Minimum similarity', order: 'Sort by', best: 'Highest score', pageOrder: 'Page order',
  review: 'Review match', previous: 'Previous matches', next: 'Next matches',
  noMore: 'No unreviewed matches at this score.', current: 'Searching page',
};
const hu: typeof en = {
  title: 'Keresés a PDF oldalain', back: 'PDF-találatok', from: 'Első oldal', to: 'Utolsó oldal',
  limit: 'Egyszerre legfeljebb ' + RANGE_LIMIT + ' egymást követő oldalt választhatsz.', nextRange: 'Következő oldaltartomány',
  start: 'Keresés indítása', pause: 'Szünet', resume: 'Keresés folytatása', paused: 'Szünetel', done: 'Kész',
  ready: 'Válaszd ki, mely oldalakon keresse a Stúdió a mintát.', progress: 'Feldolgozott oldalak', failed: 'Nem sikerült átvizsgálni ezeket az oldalakat',
  hint: 'A keresés helyben fut. A találat megnyitásakor az oldal bekerül a projektbe. Mentés előtt ellenőrizd a javasolt olvasatot.',
  minimum: 'Legkisebb hasonlóság', order: 'Rendezés', best: 'Legjobb egyezés', pageOrder: 'Oldalsorrend',
  review: 'Találat ellenőrzése', previous: 'Előző találatok', next: 'Következő találatok',
  noMore: 'Ennél a küszöbnél nincs további ellenőrizendő találat.', current: 'Vizsgált oldal',
};
const de: typeof en = {
  title: 'PDF-Seiten durchsuchen', back: 'PDF-Treffer', from: 'Erste Seite', to: 'Letzte Seite',
  limit: 'Bis zu ' + RANGE_LIMIT + ' aufeinanderfolgende Seiten auswählen.', nextRange: 'Nächster Seitenbereich',
  start: 'Suche starten', pause: 'Pause', resume: 'Suche fortsetzen', paused: 'Pausiert', done: 'Fertig',
  ready: 'Seiten für die Suche nach dieser Schriftprobe auswählen.', progress: 'Bearbeitete Seiten', failed: 'Nicht durchsuchbare Seiten',
  hint: 'Die Suche läuft lokal. Beim Öffnen eines Treffers wird die Seite ins Projekt aufgenommen. Jede Lesung vor dem Speichern prüfen.',
  minimum: 'Mindestähnlichkeit', order: 'Sortierung', best: 'Beste Übereinstimmung', pageOrder: 'Seitenfolge',
  review: 'Treffer prüfen', previous: 'Vorherige Treffer', next: 'Weitere Treffer',
  noMore: 'Keine weiteren ungeprüften Treffer bei diesem Schwellenwert.', current: 'Durchsuchte Seite',
};
export const pdfMatchCopy = (locale: string) => locale === 'hu' ? hu : locale === 'de' ? de : en;
