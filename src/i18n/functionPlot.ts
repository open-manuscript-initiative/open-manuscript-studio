const en = {
  plot: 'Function plot', back: 'Equation', expressions: 'Functions (one per line)', title: 'Chart title', caption: 'Caption',
  x: 'X-axis label', y: 'Y-axis label', auto: 'Auto', insert: 'Insert function plot', apply: 'Update plot', code: 'Insert plot code',
  help: 'Up to four functions of x, in radians. Use * for multiplication. Leave both y limits blank for automatic scaling.',
  note: '401 samples per curve. Check discontinuities and rapidly varying functions before publication.',
  invalid: 'Check the functions and axis limits. Each curve needs two adjacent real values. At least one curve must be visible.',
  linked: 'Edit the functions in the linked code and refresh the chart.',
};

const hu: typeof en = {
  plot: 'Függvényábra', back: 'Egyenlet', expressions: 'Függvények (soronként egy)', title: 'Az ábra címe', caption: 'Képaláírás',
  x: 'Az x tengely felirata', y: 'Az y tengely felirata', auto: 'Automatikus', insert: 'Függvényábra beszúrása',
  apply: 'Ábra frissítése', code: 'Ábrázoló kód beszúrása',
  help: 'Legfeljebb négy függvény adható meg. A változó x, a szögek radiánban értendők. Szorzáshoz használj * jelet. Automatikus skálázáshoz hagyd üresen mindkét y-határt.',
  note: 'Görbénként 401 mintapont. Kiadás előtt ellenőrizd a szakadásokat és a gyorsan változó szakaszokat.',
  invalid: 'Ellenőrizd a képleteket és a tengelyhatárokat. Minden görbéhez két szomszédos valós érték szükséges. Legalább egy görbének látszania kell.',
  linked: 'A függvényeket a kapcsolt kódban módosíthatod, majd frissítsd az ábrát.',
};

const de: typeof en = {
  plot: 'Funktionsgraph', back: 'Gleichung', expressions: 'Funktionen (eine pro Zeile)', title: 'Diagrammtitel', caption: 'Bildunterschrift',
  x: 'Beschriftung der x-Achse', y: 'Beschriftung der y-Achse', auto: 'Automatisch', insert: 'Funktionsgraph einfügen',
  apply: 'Graph aktualisieren', code: 'Code für Graph einfügen',
  help: 'Bis zu vier Funktionen von x. Winkel im Bogenmaß, * für Multiplikation. Für automatische Skalierung beide y-Grenzen leer lassen.',
  note: '401 Punkte je Kurve. Vor der Veröffentlichung Unstetigkeiten und schnelle Änderungen prüfen.',
  invalid: 'Funktionen und Achsengrenzen prüfen. Jede Kurve benötigt zwei benachbarte reelle Werte. Mindestens eine Kurve muss sichtbar sein.',
  linked: 'Funktionen im verknüpften Code bearbeiten und Diagramm aktualisieren.',
};

export function plotCopy(locale: string) {
  return locale.startsWith('hu') ? hu : locale.startsWith('de') ? de : en;
}
