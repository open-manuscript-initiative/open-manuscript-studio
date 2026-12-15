const ENGLISH = {
  title: 'Advanced path operations',
  cutCanvas: 'Cut or insert on canvas', joinCanvas: 'Join on canvas', applyCanvas: 'Apply path edit', cancelCanvas: 'Discard path edit',
  cut: 'Cut path', segment: 'Path segment', parameter: 'Segment parameter (%)', nearest: 'Choose closest endpoints', gap: 'Gap',
  previewOnly: 'Hide editing marks', interior: 'Choose a point inside the segment.', compound: 'Separate subpaths before cutting. You can insert a node here.',
  cutHelp: 'Click or drag along the path. Adjust the parameter with the arrow keys. Alt bypasses snapping. The percentage is a curve parameter, not a length.',
  joinHelp: 'Choose one endpoint on each path. The dashed line shows the connection. A square marks the start and a circle marks the end.',
  reverse: 'Reverse path direction',
  join: 'Join endpoints', close: 'Close path', first: 'First path endpoint', second: 'Second path endpoint', start: 'Start', end: 'End',
  joinHint: 'Select two adjacent paths with matching paints. Endpoints are reversed when needed and connected by a straight segment.',
  split: 'Split at selected node', breakApart: 'Separate subpaths',
  splitHint: 'Splitting opens a closed contour or divides an open path. Separating compound subpaths can fill former holes. Existing curves are retained.',
  distance: 'Offset (path units)', distanceHint: 'Positive expands the filled region; negative insets it. Distances use the selected path’s own coordinate system.',
  offset: 'Apply offset / inset', outline: 'Stroke to filled path',
  joinStyle: 'Offset corner', miter: 'Miter', round: 'Round', bevel: 'Bevel', miterLimit: 'Miter limit', tolerance: 'Curve tolerance',
  approximateHint: 'Offset and stroke outlines approximate curves with polygons. Tolerance controls curve subdivision in path units; dash lengths follow those polygons. Smaller values keep more detail.',
  outlineHint: 'Outlining uses the current stroke width, caps, joins, dashes and paint order. The original fill and object opacity are retained.',
  processing: 'Computing paths locally…', cancel: 'Cancel path operation', ready: 'The path draft has been updated. Undo restores the previous geometry.',
  selection: 'Select one geometric path or shape, or two paths for joining.',
  failed: 'The path operation could not be completed. The previous draft has been retained.',
  invalid: 'Check the selection, chosen node, and numerical values.',
  protected: 'Unlock and show the selected object and its containing layers before changing its geometry.',
  referenced: 'Another SVG element references this object. Detach that reference before changing its path structure.',
  styles: 'These paths have incompatible paints, effects, or coordinate systems. Use matching styles and transforms, and remove object clips, masks, filters and markers first.',
  paint: 'This paint cannot keep its mapping after the operation. Use solid paint or a gradient with user-space coordinates; patterns and bounding-box stroke gradients are unsupported.',
  stroke: 'Use a visible ordinary stroke with absolute lengths. Non-scaling strokes, pathLength calibration and percentage or font-dependent dash lengths cannot be outlined safely.',
  dashed: 'Outline the dashed stroke first so a structural change cannot shift its dash pattern.',
  contour: 'Join and close require one open contour. Split requires an interior node on an open path, or a visible node on a closed path. Separate a compound path first.',
  closed: 'Offset and inset require filled, closed contours.',
  adjacent: 'Move both selected paths next to each other in the same layer before joining them.',
  sourceLimit: 'The selected geometry exceeds the input limit. Simplify the paths or shorten the dash pattern first.',
  outputLimit: 'The result exceeds the geometry limit. Increase the curve tolerance or dash lengths, or simplify the source.',
  timeout: 'The operation exceeded its local processing deadline. Simplify the source or increase the curve tolerance.',
  unavailable: 'The local path worker could not run in this browser. The previous draft has been retained.',
};
export type VectorPathOperationsCopy = { [Key in keyof typeof ENGLISH]: string };
const HUNGARIAN: VectorPathOperationsCopy = {
  title: 'Haladó útvonalműveletek',
  cutCanvas: 'Vágás vagy pontbeszúrás a vásznon', joinCanvas: 'Összekötés a vásznon', applyCanvas: 'Útvonalmódosítás alkalmazása', cancelCanvas: 'Útvonalmódosítás elvetése',
  cut: 'Útvonal felvágása', segment: 'Útvonalszakasz', parameter: 'Szakaszparaméter (%)', nearest: 'Legközelebbi végpontok kiválasztása', gap: 'Távolság',
  previewOnly: 'Szerkesztési jelek elrejtése', interior: 'Válassz egy pontot a szakasz belsejében.', compound: 'A vágás előtt válaszd szét az alútvonalakat. Csomópontot itt is beszúrhatsz.',
  cutHelp: 'Kattints az útvonalra, vagy húzd rajta a jelölőt. A nyílbillentyűkkel finomíthatsz, az Alt lenyomásával kikapcsolhatod az illesztést. A százalék a görbe paraméterét jelzi, nem a hosszát.',
  joinHelp: 'Válassz egy-egy végpontot a két útvonalon. A szaggatott vonal az összekötést mutatja. A négyzet a kezdőpontot, a kör a végpontot jelöli.',
  reverse: 'Útvonal irányának megfordítása',
  join: 'Végpontok összekötése', close: 'Útvonal bezárása', first: 'Első útvonal végpontja', second: 'Második útvonal végpontja', start: 'Kezdőpont', end: 'Végpont',
  joinHint: 'Jelölj ki két szomszédos, azonos festésű útvonalat. A művelet szükség esetén megfordítja az irányukat, és egyenes szakasszal összeköti a választott végpontokat.',
  split: 'Szétvágás a kijelölt csomópontnál', breakApart: 'Alútvonalak szétválasztása',
  splitHint: 'A szétvágás megnyitja a zárt körvonalat, vagy kettéosztja a nyitott útvonalat. Az összetett alútvonalak szétválasztásakor a korábbi lyukak kitöltődhetnek. A meglévő görbék megmaradnak.',
  distance: 'Eltolás (útvonalegység)', distanceHint: 'A pozitív érték növeli, a negatív szűkíti a kitöltött területet. A távolságok a kijelölt útvonal saját koordináta-rendszerére vonatkoznak.',
  offset: 'Külső / belső párhuzamos körvonal', outline: 'Körvonal átalakítása kitöltött útvonallá',
  joinStyle: 'Eltolás sarokképzése', miter: 'Csúcsos', round: 'Lekerekített', bevel: 'Levágott', miterLimit: 'Csúcshatár', tolerance: 'Görbeközelítés tűrése',
  approximateHint: 'Az eltolt és kitöltött körvonalak sokszögekkel közelítik a görbéket. A tűrés útvonalegységben szabályozza a görbék felosztását; a szaggatás hossza ezekhez a sokszögekhez igazodik. A kisebb érték több részletet tart meg.',
  outlineHint: 'Az átalakítás az aktuális vonalvastagságot, végződéseket, sarkokat, szaggatást és festési sorrendet használja. Az eredeti kitöltés és az objektum fedettsége megmarad.',
  processing: 'Útvonalak helyi számítása…', cancel: 'Útvonalművelet megszakítása', ready: 'Az útvonal vázlata frissült. A Visszavonás visszaállítja a korábbi geometriát.',
  selection: 'Jelölj ki egy geometriai útvonalat vagy alakzatot, összekötéshez pedig két útvonalat.',
  failed: 'Az útvonalművelet nem fejezhető be. A korábbi vázlat megmaradt.', invalid: 'Ellenőrizd a kijelölést, a választott csomópontot és a számértékeket.',
  protected: 'A geometria módosításához oldd fel és tedd láthatóvá a kijelölt objektumot és az azt tartalmazó rétegeket.',
  referenced: 'Egy másik SVG-elem hivatkozik erre az objektumra. Az útvonal szerkezetének módosítása előtt válaszd le a hivatkozást.',
  styles: 'Az útvonalak festése, effektjei vagy koordináta-rendszerei nem egyeztethetők össze. Használj azonos stílusokat és transzformációkat, és előbb távolítsd el az objektum vágását, maszkját, szűrőit és jelölőit.',
  paint: 'Ennek a festésnek az elhelyezése nem őrizhető meg a művelet után. Használj egyszínű festést vagy felhasználói koordinátákhoz kötött színátmenetet; a mintázatok és a körülhatároló téglalaphoz kötött vonalszínátmenetek nem támogatottak.',
  stroke: 'Használj látható, normál körvonalat abszolút hosszértékekkel. A nem méreteződő vonalak, a pathLength-kalibráció, valamint a százalékos vagy betűmérettől függő szaggatás nem alakítható át biztonságosan.',
  dashed: 'Előbb alakítsd kitöltött útvonallá a szaggatott vonalat, hogy a szerkezeti változás ne tolja el a szaggatási mintát.',
  contour: 'Az összekötéshez és bezáráshoz egy nyitott körvonal kell. A szétvágáshoz nyitott útvonal belső csomópontját vagy zárt útvonal látható csomópontját válaszd. Az összetett útvonalat előbb válaszd szét.',
  closed: 'A külső és belső párhuzamos körvonalhoz kitöltött, zárt alútvonalak szükségesek.',
  adjacent: 'Az összekötés előtt helyezd a két kijelölt útvonalat egymás mellé ugyanabban a rétegben.',
  sourceLimit: 'A kijelölt geometria túllépi a bemeneti korlátot. Előbb egyszerűsítsd az útvonalakat vagy rövidítsd a szaggatási mintát.',
  outputLimit: 'Az eredmény túllépi a geometriai korlátot. Növeld a görbeközelítés tűrését vagy a szaggatás hosszait, illetve egyszerűsítsd a forrást.',
  timeout: 'A művelet túllépte a helyi feldolgozási időt. Egyszerűsítsd a forrást vagy növeld a görbeközelítés tűrését.',
  unavailable: 'Ebben a böngészőben nem indítható el a helyi útvonalszámítás. A korábbi vázlat megmaradt.',
};
const GERMAN: VectorPathOperationsCopy = {
  title: 'Erweiterte Pfadoperationen',
  cutCanvas: 'Auf der Zeichenfläche teilen oder Knoten einfügen', joinCanvas: 'Auf der Zeichenfläche verbinden', applyCanvas: 'Pfadänderung anwenden', cancelCanvas: 'Pfadänderung verwerfen',
  cut: 'Pfad teilen', segment: 'Pfadsegment', parameter: 'Segmentparameter (%)', nearest: 'Nächstgelegene Endpunkte wählen', gap: 'Abstand',
  previewOnly: 'Bearbeitungsmarken ausblenden', interior: 'Einen Punkt innerhalb des Segments wählen.', compound: 'Vor dem Teilen die Teilpfade trennen. Knoten können hier eingefügt werden.',
  cutHelp: 'Auf den Pfad klicken oder die Markierung darauf ziehen. Mit den Pfeiltasten feinjustieren. Alt deaktiviert das Einrasten. Der Prozentwert bezeichnet den Kurvenparameter, keine Länge.',
  joinHelp: 'Je einen Endpunkt der beiden Pfade wählen. Die gestrichelte Linie zeigt die Verbindung. Das Quadrat markiert den Anfang und der Kreis das Ende.',
  reverse: 'Pfadrichtung umkehren',
  join: 'Endpunkte verbinden', close: 'Pfad schließen', first: 'Endpunkt des ersten Pfades', second: 'Endpunkt des zweiten Pfades', start: 'Anfang', end: 'Ende',
  joinHint: 'Zwei benachbarte Pfade mit gleicher Darstellung auswählen. Bei Bedarf wird ihre Richtung umgekehrt; die gewählten Endpunkte werden durch eine gerade Strecke verbunden.',
  split: 'Am ausgewählten Knoten teilen', breakApart: 'Teilpfade trennen',
  splitHint: 'Teilen öffnet eine geschlossene Kontur oder zerlegt einen offenen Pfad. Beim Trennen zusammengesetzter Teilpfade können bisherige Löcher gefüllt werden. Vorhandene Kurven bleiben erhalten.',
  distance: 'Versatz (Pfadeinheiten)', distanceHint: 'Positive Werte erweitern die gefüllte Fläche, negative Werte verkleinern sie. Abstände beziehen sich auf das eigene Koordinatensystem des Pfades.',
  offset: 'Außen- / Innenversatz anwenden', outline: 'Kontur in gefüllten Pfad umwandeln',
  joinStyle: 'Ecke beim Versatz', miter: 'Gehrung', round: 'Rund', bevel: 'Abgeschrägt', miterLimit: 'Gehrungsgrenze', tolerance: 'Kurventoleranz',
  approximateHint: 'Versatz und gefüllte Konturen nähern Kurven durch Polygone an. Die Toleranz steuert die Kurvenunterteilung in Pfadeinheiten; Strichlängen folgen diesen Polygonen. Kleinere Werte erhalten mehr Details.',
  outlineHint: 'Die Umwandlung verwendet die aktuelle Strichbreite, Enden, Ecken, Strichelung und Zeichenreihenfolge. Ursprüngliche Füllung und Objektdeckkraft bleiben erhalten.',
  processing: 'Pfade werden lokal berechnet…', cancel: 'Pfadoperation abbrechen', ready: 'Der Pfadentwurf wurde aktualisiert. Rückgängig stellt die vorherige Geometrie wieder her.',
  selection: 'Einen geometrischen Pfad oder eine Form auswählen, zum Verbinden zwei Pfade.',
  failed: 'Die Pfadoperation konnte nicht abgeschlossen werden. Der vorherige Entwurf bleibt erhalten.', invalid: 'Auswahl, Knoten und Zahlenwerte prüfen.',
  protected: 'Das ausgewählte Objekt und seine übergeordneten Ebenen vor der Geometrieänderung entsperren und einblenden.',
  referenced: 'Ein anderes SVG-Element verweist auf dieses Objekt. Den Verweis vor einer Änderung der Pfadstruktur lösen.',
  styles: 'Die Pfade haben unvereinbare Farben, Effekte oder Koordinatensysteme. Gleiche Stile und Transformationen verwenden und zuvor objektbezogene Beschneidungen, Masken, Filter und Marker entfernen.',
  paint: 'Die Zuordnung dieser Farbe kann nach der Änderung nicht erhalten bleiben. Eine einfarbige Füllung oder einen Verlauf in Benutzerkoordinaten verwenden; Muster und objektbezogene Konturverläufe werden nicht unterstützt.',
  stroke: 'Eine sichtbare gewöhnliche Kontur mit absoluten Längen verwenden. Nicht skalierende Konturen, pathLength-Kalibrierung und prozentuale oder schriftabhängige Strichlängen können nicht sicher umgewandelt werden.',
  dashed: 'Die gestrichelte Kontur zuerst in einen gefüllten Pfad umwandeln, damit eine Strukturänderung ihr Strichmuster nicht verschiebt.',
  contour: 'Verbinden und Schließen benötigen eine offene Kontur. Zum Teilen einen inneren Knoten eines offenen Pfades oder einen sichtbaren Knoten einer geschlossenen Kontur wählen. Zusammengesetzte Pfade zuerst trennen.',
  closed: 'Außen- und Innenversatz benötigen gefüllte, geschlossene Konturen.',
  adjacent: 'Die beiden Pfade vor dem Verbinden direkt nebeneinander in derselben Ebene anordnen.',
  sourceLimit: 'Die ausgewählte Geometrie überschreitet die Eingabegrenze. Pfade vereinfachen oder das Strichmuster verkürzen.',
  outputLimit: 'Das Ergebnis überschreitet die Geometriegrenze. Kurventoleranz oder Strichlängen erhöhen oder die Quelle vereinfachen.',
  timeout: 'Die Operation hat ihre lokale Verarbeitungszeit überschritten. Quelle vereinfachen oder Kurventoleranz erhöhen.',
  unavailable: 'Die lokale Pfadberechnung konnte in diesem Browser nicht gestartet werden. Der vorherige Entwurf bleibt erhalten.',
};
export function getVectorPathOperationsCopy(locale: string): VectorPathOperationsCopy {
  const language = locale.toLowerCase().split(/[-_]/)[0];
  return language === 'hu' ? HUNGARIAN : language === 'de' ? GERMAN : ENGLISH;
}
export function vectorPathOperationError(error: unknown, copy: VectorPathOperationsCopy): string {
  if (!error || typeof error !== 'object') return copy.failed;
  const code = 'code' in error ? String(error.code) : '', message = 'message' in error ? String(error.message) : '';
  if (code === 'geometry-locked' || /Unlock and show|contains a locked/.test(message)) return copy.protected;
  if (code === 'source-limit') return copy.sourceLimit;
  if (code === 'output-limit') return copy.outputLimit;
  if (code === 'timeout') return copy.timeout;
  if (code === 'unsupported-browser') return copy.unavailable;
  if (code === 'invalid-source') return copy.invalid;
  if (code !== 'unsupported-source') return copy.failed;
  if (/referenc/.test(message)) return copy.referenced;
  if (/gradient|paint server|bounding box|Patterns/.test(message)) return copy.paint;
  if (/dash phase/.test(message)) return copy.dashed;
  if (/stroke|pathLength|absolute lengths/.test(message) && !/matching|differently/.test(message)) return copy.stroke;
  if (/Offset and inset/.test(message)) return copy.closed;
  if (/next to|same group/.test(message)) return copy.adjacent;
  if (/contour|node|compound|open path/.test(message)) return copy.contour;
  return copy.styles;
}
