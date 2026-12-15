const en = {
  title: 'Trace handwriting', detect: 'Ink detection', manual: 'Manual correction', overlay: 'Overlay', ink: 'Ink only', source: 'Scan',
  contrast: 'Minimum contrast', radius: 'Paper sampling radius (px)', minArea: 'Minimum speck size (px)',
  fine: 'Lower the contrast to recover pale ink. Increase the radius for thick strokes. At size 1, all dots and accents are kept.',
  add: 'Add ink', erase: 'Erase ink', restore: 'Restore detection', diameter: 'Brush diameter (px)', clear: 'Clear corrections',
  hint: 'Paint on the scan or move the brush with the arrow keys and press Space. Restore detection returns the area to its automatic selection.',
  detected: 'Detected', added: 'Added', erased: 'Erased', fit: 'Fit', zoom: 'Zoom', canvas: 'Handwriting correction canvas',
  output: 'Create editable paths', description: 'Trace the letter shapes as SVG outlines. This does not transcribe the text.',
  region: 'Current crop', whole: 'Whole page', reduced: 'Reduced preview. For finer details, crop to a line or a signature first.',
  empty: 'No ink selected. Lower the contrast or paint a stroke.', complex: 'Too many contours. Raise the minimum speck size or crop to a shorter passage.',
  reference: 'Show scan behind paths', opacity: 'Path opacity in preview', replace: 'Tracing again replaces the vector draft. Undo restores it.',
};
const hu: typeof en = {
  title: 'Kézírás vektorizálása', detect: 'Tinta felismerése', manual: 'Kézi javítás', overlay: 'Kijelölés', ink: 'Csak a tinta', source: 'Forráskép',
  contrast: 'Legkisebb kontraszt', radius: 'Mintavételi sugár a papíron (px)', minArea: 'Legkisebb megtartott folt (px)',
  fine: 'Halvány tintához csökkentsd a kontrasztot, vastag vonásokhoz növeld a sugarat. Az 1-es foltméret minden pontot és ékezetet megtart.',
  add: 'Tinta hozzáadása', erase: 'Radír', restore: 'Felismerés visszaállítása', diameter: 'Ecsetátmérő (px)', clear: 'Kézi javítások törlése',
  hint: 'Fess a képre, vagy mozgasd az ecsetet a nyilakkal, és nyomd meg a szóközt. A visszaállító ecset az automatikus kijelölést hozza vissza.',
  detected: 'Felismert', added: 'Hozzáadott', erased: 'Törölt', fit: 'Ablakhoz', zoom: 'Nagyítás', canvas: 'Kézírás javítása a képen',
  output: 'Szerkeszthető útvonalak készítése', description: 'A betűk körvonalai SVG-útvonalakká alakulnak. Szöveges átirat nem készül.',
  region: 'Aktuális kivágás', whole: 'Teljes lap', reduced: 'Kicsinyített munkakép. Finom részletekhez előbb jelölj ki egy sort vagy egy aláírást a vágókerettel.',
  empty: 'Nincs kijelölt tinta. Csökkentsd a kontrasztot, vagy rajzolj egy vonást.', complex: 'Túl sok a körvonal. Növeld a megtartott foltok legkisebb méretét, vagy vágj ki rövidebb részletet.',
  reference: 'Forráskép az útvonalak mögött', opacity: 'Útvonalak fedettsége az előnézetben', replace: 'Az új vektorizálás lecseréli a jelenlegi vázlatot. A Visszavonás visszahozza azt.',
};
const de: typeof en = {
  title: 'Handschrift vektorisieren', detect: 'Tintenerkennung', manual: 'Manuelle Korrektur', overlay: 'Auswahl', ink: 'Nur Tinte', source: 'Vorlage',
  contrast: 'Mindestkontrast', radius: 'Radius der Papierprobe (px)', minArea: 'Kleinste erhaltene Fläche (px)',
  fine: 'Bei blasser Tinte den Kontrast senken, bei breiten Strichen den Radius erhöhen. Bei Größe 1 bleiben alle Punkte und Akzente erhalten.',
  add: 'Tinte ergänzen', erase: 'Radieren', restore: 'Erkennung wiederherstellen', diameter: 'Pinseldurchmesser (px)', clear: 'Korrekturen löschen',
  hint: 'Auf die Vorlage malen oder den Pinsel mit den Pfeiltasten bewegen und die Leertaste drücken. Der Wiederherstellungspinsel setzt die Auswahl auf die automatische Erkennung zurück.',
  detected: 'Erkannt', added: 'Ergänzt', erased: 'Entfernt', fit: 'Einpassen', zoom: 'Zoom', canvas: 'Handschrift korrigieren',
  output: 'Bearbeitbare Pfade erstellen', description: 'Die Buchstaben werden als SVG-Konturen nachgezeichnet. Es entsteht keine Transkription.',
  region: 'Aktueller Ausschnitt', whole: 'Ganze Seite', reduced: 'Verkleinerte Ansicht. Für feine Details zuerst eine Zeile oder Unterschrift ausschneiden.',
  empty: 'Keine Tinte ausgewählt. Kontrast senken oder einen Strich hinzufügen.', complex: 'Zu viele Konturen. Mindestfläche erhöhen oder eine kürzere Passage auswählen.',
  reference: 'Vorlage hinter Pfaden anzeigen', opacity: 'Pfaddeckkraft in der Vorschau', replace: 'Erneutes Nachzeichnen ersetzt den Entwurf. Rückgängig stellt ihn wieder her.',
};
export const inkCopy = (locale: string) => locale.startsWith('hu') ? hu : locale.startsWith('de') ? de : en;
