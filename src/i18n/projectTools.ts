const en = {
  batch: 'Trial run', run: 'Run selected programs', hint: 'Review the selection before running. The draft stays open and results are read-only.',
  compare: 'Compare with manuscript', affected: 'Select affected programs', none: 'Clear selection',
};
const hu: typeof en = {
  batch: 'Csoportos próbafuttatás', run: 'Kijelölt programok futtatása', hint: 'Indítás előtt ellenőrizd a kijelölést. A vázlat nyitva marad, az eredmények csak megtekinthetők.',
  compare: 'Összehasonlítás a kézirattal', affected: 'Érintett programok kijelölése', none: 'Kijelölés törlése',
};
const de: typeof en = {
  batch: 'Probelauf', run: 'Ausgewählte Programme ausführen', hint: 'Auswahl vor dem Start prüfen. Der Entwurf bleibt geöffnet und die Ergebnisse sind schreibgeschützt.',
  compare: 'Mit Manuskript vergleichen', affected: 'Betroffene Programme auswählen', none: 'Auswahl aufheben',
};
export const projectTools = (lang: string) => lang.startsWith('hu') ? hu : lang.startsWith('de') ? de : en;
