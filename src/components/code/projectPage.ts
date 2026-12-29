export const projectPageSize = 80;
// Browse all project sources without constructing a DOM option per file.
// Selection belongs to the caller, not to the current search/page.
export function projectPage<T extends { name: string }>(files: readonly T[], query: string, page: number, size = projectPageSize) {
  const tokens = query.normalize('NFC').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const filtered = tokens.length ? files.filter(file => {
    const name = file.name.normalize('NFC').toLowerCase();
    return tokens.every(token => name.includes(token));
  }) : files;
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const index = Math.min(Math.max(0, page), pages - 1);
  return { items: filtered.slice(index * size, (index + 1) * size), total: filtered.length, page: index, pages };
}

export const projectPageCopy = (locale: string) => locale.startsWith('hu') ? {
  search: 'Forrásfájlok keresése', previous: 'Előző oldal', next: 'Következő oldal', selectPage: 'Oldal kijelölése',
  clear: 'Kijelölés törlése', selected: 'Kijelölve', scope: 'A futtatás és ellenőrzés csak a kijelölt, méretkorláton belüli forrásokra terjed ki.',
} : locale.startsWith('de') ? {
  search: 'Quelldateien suchen', previous: 'Vorherige Seite', next: 'Nächste Seite', selectPage: 'Seite auswählen',
  clear: 'Auswahl löschen', selected: 'Ausgewählt', scope: 'Ausführung und Prüfung gelten nur für ausgewählte Quellen innerhalb der Größenlimits.',
} : {
  search: 'Search source files', previous: 'Previous page', next: 'Next page', selectPage: 'Select page',
  clear: 'Clear selection', selected: 'Selected', scope: 'Execution and checks cover only selected sources within the size limits.',
};
