const en = {
  question: 'Save before closing?',
  discard: 'Close without saving',
  download: 'Check that your .omi file finished downloading before closing this tab.',
  failed: 'The current document could not be saved. The tab is still open.',
};
const hu = {
  question: 'Menti a dokumentumot bezárás előtt?',
  discard: 'Bezárás mentés nélkül',
  download: 'Bezárás előtt ellenőrizze, hogy az .omi fájl letöltése befejeződött-e.',
  failed: 'A dokumentum aktuális változatát nem sikerült menteni. A lap nyitva maradt.',
};
const de = {
  question: 'Dokument vor dem Schließen speichern?',
  discard: 'Ohne Speichern schließen',
  download: 'Prüfen Sie vor dem Schließen, ob der Download der .omi-Datei abgeschlossen ist.',
  failed: 'Die aktuelle Fassung konnte nicht gespeichert werden. Die Registerkarte bleibt geöffnet.',
};

export function documentTabCloseCopy(locale: string) {
  return locale === 'hu' ? hu : locale === 'de' ? de : en;
}
