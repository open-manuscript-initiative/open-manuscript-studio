const en = {
  title: 'Straighten lines', slant: 'Slant', bend: 'Curvature', auto: 'Estimate from ink', reset: 'Reset correction',
  preview: 'Straightened preview', original: 'Show original frame',
  hint: 'Correct one column at a time. Adjust slant and curvature until the writing runs horizontally, then align the dividers. Leave room above and below: the corrected view shows the common height of all columns.',
  local: 'Only the reading view is corrected. The original source and coordinates are retained.',
  exclude: 'Recognition and reviewed readings follow the corrected strip. The original source frame remains available.',
};
const hu: typeof en = {
  title: 'Sorok kiegyenesítése', slant: 'Dőlés', bend: 'Íveltség', auto: 'Becslés a tinta alapján', reset: 'Korrekció nullázása',
  preview: 'Kiegyenesített előnézet', original: 'Eredeti keret megjelenítése',
  hint: 'Egyszerre egy hasábot igazíts. Állítsd a dőlést és az íveltséget, amíg az írás vízszintessé válik, majd pontosítsd a sorhatárokat. Hagyj margót felül és alul: az igazított nézet az oszlopok közös magasságát mutatja.',
  local: 'Csak az olvasási nézet változik. Az eredeti forrás és a koordináták megmaradnak.',
  exclude: 'A keresés és az ellenőrzött olvasatok az igazított sávot követik. Az eredeti forráskeret továbbra is elérhető.',
};
const de: typeof en = {
  title: 'Zeilen begradigen', slant: 'Neigung', bend: 'Krümmung', auto: 'Aus Tinte schätzen', reset: 'Korrektur zurücksetzen',
  preview: 'Begradigte Vorschau', original: 'Originalrahmen anzeigen',
  hint: 'Jeweils eine Spalte korrigieren. Neigung und Krümmung einstellen, bis die Schrift waagerecht verläuft, dann die Trennlinien anpassen. Oben und unten Platz lassen: Die korrigierte Ansicht zeigt die gemeinsame Höhe aller Spalten.',
  local: 'Nur die Leseansicht wird korrigiert. Originalquelle und Koordinaten bleiben erhalten.',
  exclude: 'Suche und bestätigte Lesarten folgen dem korrigierten Streifen. Der Originalrahmen bleibt verfügbar.',
};
export const straighteningCopy = (locale: string) => locale === 'hu' ? hu : locale === 'de' ? de : en;
