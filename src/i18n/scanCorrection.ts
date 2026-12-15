const en = {
  title: 'Correct scan', page: 'Rectified page', line: 'Straighten', trim: 'Trim edges', corners: 'Perspective',
  lineHint: 'Mark two points on one line of text or a page edge. The line snaps to the nearer horizontal or vertical axis.',
  cornersHint: 'Drag the four points to the page corners, clockwise from the top left. The result uses the estimated page proportions.',
  trimHint: 'Find a uniform border in the page preview. Check faint writing, stamps and marginal notes before accepting. Drag the corners to adjust.',
  keys: 'Move a point with the arrow keys. Hold Shift for 10 px.',
  point: 'Point', detect: 'Detect edges', tolerance: 'Colour tolerance', padding: 'Margin (%)',
  noBorder: 'No clear border found. Adjust the selection by hand.', invalid: 'Separate the points and keep the corners in clockwise order.',
  reset: 'Reset this tool', accept: 'Use correction', remove: 'Remove perspective',
  compatibility: 'Saving perspective requires a version of Studio that can open the v2 image profile.',
};
const hu: typeof en = {
  title: 'Szkennelt lap javítása', page: 'Helyesbített lap', line: 'Kiegyenesítés', trim: 'Szélevágás', corners: 'Perspektíva',
  lineHint: 'Jelölj ki két pontot ugyanazon a szövegsoron vagy lapszélen. A vonal a közelebbi vízszintes vagy függőleges irányba fordul.',
  cornersHint: 'Igazítsd a négy pontot a lap sarkaihoz a bal felső saroktól az óramutató járása szerint. A program a szélekből becsüli meg a lap arányait.',
  trimHint: 'A program egyszínű szegélyt keres a lap előnézetén. Elfogadás előtt ellenőrizd a halvány írást, a pecséteket és a széljegyzeteket. A sarkokat húzással igazíthatod.',
  keys: 'A nyílbillentyűkkel 1, a Shift nyomva tartásával 10 képponttal mozgathatod a pontot.',
  point: 'Pont', detect: 'Szélek felismerése', tolerance: 'Színeltérés', padding: 'Ráhagyás (%)',
  noBorder: 'Nincs egyértelmű szegély. A vágást kézzel is beállíthatod.', invalid: 'A pontok legyenek külön, a sarkok az óramutató járása szerint kövessék egymást.',
  reset: 'Eszköz alaphelyzetbe', accept: 'Javítás használata', remove: 'Perspektívakorrekció törlése',
  compatibility: 'Mentés után a megnyitáshoz a v2-es képprofilt támogató Studio szükséges.',
};
const de: typeof en = {
  title: 'Scan korrigieren', page: 'Entzerrte Seite', line: 'Ausrichten', trim: 'Ränder zuschneiden', corners: 'Perspektive',
  lineHint: 'Zwei Punkte auf einer Textzeile oder Blattkante markieren. Die Linie wird an der näheren horizontalen oder vertikalen Achse ausgerichtet.',
  cornersHint: 'Die vier Punkte von links oben im Uhrzeigersinn zu den Blattecken ziehen. Die Proportionen werden aus den Kanten geschätzt.',
  trimHint: 'Die Vorschau wird auf einfarbige Ränder geprüft. Blasse Schrift, Stempel und Randnotizen vor dem Übernehmen prüfen. Die Ecken lassen sich verschieben.',
  keys: 'Mit den Pfeiltasten einen Punkt um 1 px verschieben, mit Umschalt um 10 px.',
  point: 'Punkt', detect: 'Ränder erkennen', tolerance: 'Farbtoleranz', padding: 'Zugabe (%)',
  noBorder: 'Kein eindeutiger Rand gefunden. Den Ausschnitt von Hand anpassen.', invalid: 'Punkte trennen und die Ecken im Uhrzeigersinn anordnen.',
  reset: 'Werkzeug zurücksetzen', accept: 'Korrektur übernehmen', remove: 'Entzerrung entfernen',
  compatibility: 'Nach dem Speichern ist zum Öffnen eine Studio-Version mit Unterstützung für das Bildprofil v2 erforderlich.',
};
export function scanCopy(locale: string) {
  return locale.startsWith('hu') ? hu : locale.startsWith('de') ? de : en;
}
