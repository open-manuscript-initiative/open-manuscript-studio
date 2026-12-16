const en = {
  title: 'Divide into lines', count: 'Number of lines', gaps: 'Align to ink gaps', divider: 'Divider',
  earlier: 'Previous divider', later: 'Next divider', up: 'Move divider up', down: 'Move divider down',
  undo: 'Undo adjustment', apply: 'Apply frames', frames: 'Frames', skip: 'Already framed',
  hint: 'Drag the dividers between lines. Use the arrows to fine-tune the selected divider.',
  invalid: 'Choose a whole number of lines in this range',
  existing: 'The full transcription stays in the first frame. Review all resulting lines again.',
  blocked: 'Existing lines cover the selection. Select one frame to divide it, or draw another area.',
  limit: 'Too many lines. Remaining capacity', split: 'Select a column or a merged line to divide it by line count.',
};
const hu: typeof en = {
  title: 'Felosztás sorokra', count: 'Sorok száma', gaps: 'Igazítás a sorközökhöz', divider: 'Sorhatár',
  earlier: 'Előző sorhatár', later: 'Következő sorhatár', up: 'Sorhatár feljebb', down: 'Sorhatár lejjebb',
  undo: 'Igazítás visszavonása', apply: 'Keretek alkalmazása', frames: 'Sorkeretek', skip: 'Már van kerete',
  hint: 'Húzd a határokat a sorok közé. A kiválasztott határt a nyilakkal pontosíthatod.',
  invalid: 'A sorok számát egész számmal add meg ebben a tartományban',
  existing: 'A teljes átírás az első keretben marad. Felosztás után minden érintett sort újra jóvá kell hagyni.',
  blocked: 'A kijelölést meglévő sorok fedik. Válassz ki egy keretet a felosztáshoz, vagy jelölj ki másik területet.',
  limit: 'Túl sok sor. Ennyi új sor fér még el', split: 'Egy kijelölt hasáb vagy összevont sor a sorok száma alapján is felosztható.',
};
const de: typeof en = {
  title: 'In Zeilen aufteilen', count: 'Zeilenzahl', gaps: 'An Zeilenzwischenräumen ausrichten', divider: 'Trennlinie',
  earlier: 'Vorherige Trennlinie', later: 'Nächste Trennlinie', up: 'Trennlinie nach oben', down: 'Trennlinie nach unten',
  undo: 'Anpassung rückgängig machen', apply: 'Rahmen übernehmen', frames: 'Zeilenrahmen', skip: 'Bereits eingerahmt',
  hint: 'Trennlinien zwischen die Zeilen ziehen. Die ausgewählte Trennlinie mit den Pfeilen feinjustieren.',
  invalid: 'Eine ganze Zeilenzahl in diesem Bereich wählen',
  existing: 'Die gesamte Transkription bleibt im ersten Rahmen. Alle aufgeteilten Zeilen erneut prüfen und bestätigen.',
  blocked: 'Vorhandene Zeilen decken die Auswahl ab. Einen Rahmen zum Aufteilen oder einen anderen Bereich wählen.',
  limit: 'Zu viele Zeilen. Noch verfügbare Zeilen', split: 'Eine markierte Spalte oder verbundene Zeile anhand der Zeilenzahl aufteilen.',
};
export const guidedCopy = (locale: string) => locale === 'hu' ? hu : locale === 'de' ? de : en;
