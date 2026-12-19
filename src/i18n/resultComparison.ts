const en = {
  compare: 'Compare with current', title: 'Compare results', close: 'Close comparison',
  previous: 'Previous', current: 'Current', added: 'Added', removed: 'Removed', modified: 'Changed',
  same: 'Unchanged', unchanged: 'The two versions contain identical data.', empty: 'Empty cell',
  positions: 'Cells are matched by row and column position, including headings. Reordering also counts as a change.',
  filter: 'Hide unchanged rows and columns', chartFilter: 'Only changed points', table: 'Data table', chart: 'Chart',
  chartNote: 'The upper bar shows the previous value, the lower bar the current value on the same scale. Missing or non-numeric values have no bar.',
  rows: 'Rows', columns: 'Columns', points: 'Data points', back: 'Previous page', next: 'Next page',
  stale: 'This result has changed. Close the comparison and select a version again.',
  native: 'Highlight changes on the original charts', nativeNote: 'Each chart uses its own scale. Rings mark affected points.',
};
const hu: typeof en = {
  compare: 'Összehasonlítás az aktuálissal', title: 'Eredmények összehasonlítása', close: 'Összehasonlítás bezárása',
  previous: 'Korábbi', current: 'Aktuális', added: 'Hozzáadva', removed: 'Törölve', modified: 'Módosítva',
  same: 'Változatlan', unchanged: 'A két változat adatai azonosak.', empty: 'Üres cella',
  positions: 'Az összehasonlítás a sorok és oszlopok helye alapján történik, a fejléceket is beleértve. Az átrendezés is változásnak számít.',
  filter: 'Változatlan sorok és oszlopok elrejtése', chartFilter: 'Csak a változott adatpontok', table: 'Adattáblázat', chart: 'Grafikon',
  chartNote: 'A felső sáv a korábbi, az alsó az aktuális értéket mutatja közös skálán. Hiányzó vagy nem számszerű értéknél nincs sáv.',
  rows: 'Sorok', columns: 'Oszlopok', points: 'Adatpontok', back: 'Előző oldal', next: 'Következő oldal',
  stale: 'Az eredmény közben megváltozott. Zárd be az összehasonlítást, majd válaszd ki újra a változatot.',
  native: 'Változások kiemelése az eredeti grafikonokon', nativeNote: 'A grafikonok saját skálát használnak. A karikák az érintett adatpontokat jelölik.',
};
const de: typeof en = {
  compare: 'Mit aktueller Version vergleichen', title: 'Ergebnisse vergleichen', close: 'Vergleich schließen',
  previous: 'Früher', current: 'Aktuell', added: 'Hinzugefügt', removed: 'Entfernt', modified: 'Geändert',
  same: 'Unverändert', unchanged: 'Die Daten beider Versionen sind identisch.', empty: 'Leere Zelle',
  positions: 'Der Vergleich erfolgt nach Zeilen- und Spaltenposition einschließlich Überschriften. Umsortierungen gelten als Änderungen.',
  filter: 'Unveränderte Zeilen und Spalten ausblenden', chartFilter: 'Nur geänderte Punkte', table: 'Datentabelle', chart: 'Diagramm',
  chartNote: 'Der obere Balken zeigt den früheren, der untere den aktuellen Wert auf derselben Skala. Fehlende oder nicht numerische Werte haben keinen Balken.',
  rows: 'Zeilen', columns: 'Spalten', points: 'Datenpunkte', back: 'Vorherige Seite', next: 'Nächste Seite',
  stale: 'Dieses Ergebnis hat sich geändert. Schließen Sie den Vergleich und wählen Sie erneut eine Version.',
  native: 'Änderungen in den ursprünglichen Diagrammen markieren', nativeNote: 'Die Diagramme verwenden eigene Skalen. Ringe markieren betroffene Punkte.',
};
export function resultComparisonCopy(locale: string) {
  return locale.startsWith('hu') ? hu : locale.startsWith('de') ? de : en;
}
