const en = {
  title: 'Draft from specimens', choose: 'Select verified keys from this hand. Identical forms are grouped.',
  clear: 'Clear all', unselect: 'Deselect', run: 'Find readings', rtl: 'Right to left', again: 'Change keys',
  position: 'Position', use: 'Use reading', skip: 'Skip', before: 'Before this reading', space: 'Space', join: 'Join', gap: 'Gap […]',
  conflict: 'Overlaps a reading in the draft. Skip that reading first at position',
  preview: 'Draft preview', insert: 'Insert draft', discard: 'Discard these draft choices?',
  hint: 'Only chosen readings are inserted at the cursor or after the selection. Check missing text and verify the line separately.',
};
type Labels = typeof en;
const hu: Labels = {
  title: 'Sorvázlat írásmintákból', choose: 'Válassz az írnoki kéz ellenőrzött kulcsai közül. Az azonos alakok együtt szerepelnek.',
  clear: 'Kijelölések törlése', unselect: 'Kijelölés törlése', run: 'Olvasatok keresése', rtl: 'Jobbról balra', again: 'Kulcsok módosítása',
  position: 'Hely', use: 'Olvasat átvétele', skip: 'Kihagyás', before: 'Az olvasat előtt', space: 'Szóköz', join: 'Egybeírás', gap: 'Hiányjel […]',
  conflict: 'Átfedés egy már átvett olvasattal. Előbb hagyd ki a következő sorszámú részletet',
  preview: 'A vázlat előnézete', insert: 'Vázlat beszúrása', discard: 'Elveted a vázlathoz megadott döntéseket?',
  hint: 'Csak az átvett olvasatok kerülnek a kurzorhoz vagy a kijelölés után. Pótold a hiányokat, majd hagyd jóvá a sort külön.',
};
const de: Labels = {
  title: 'Zeilenentwurf aus Schriftproben', choose: 'Bestätigte Vorlagen dieser Hand auswählen. Gleiche Formen sind gruppiert.',
  clear: 'Auswahl aufheben', unselect: 'Abwählen', run: 'Lesarten suchen', rtl: 'Von rechts nach links', again: 'Vorlagen ändern',
  position: 'Position', use: 'Lesart übernehmen', skip: 'Überspringen', before: 'Vor der Lesart', space: 'Leerzeichen', join: 'Zusammenfügen', gap: 'Lücke […]',
  conflict: 'Überschneidung mit einer übernommenen Lesart. Zuerst diese Position überspringen',
  preview: 'Entwurfsvorschau', insert: 'Entwurf einfügen', discard: 'Auswahl für diesen Entwurf verwerfen?',
  hint: 'Nur übernommene Lesarten werden am Cursor oder nach der Auswahl eingefügt. Fehlenden Text ergänzen und die Zeile separat bestätigen.',
};
export const draftCopy = (locale: string) => locale === 'hu' ? hu : locale === 'de' ? de : en;
