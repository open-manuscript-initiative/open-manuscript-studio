const en = {
  shapes: 'More shapes', kind: 'Shape type', add: 'Add shape', update: 'Update shape', edit: 'Shape settings',
  polygon: 'Regular polygon', star: 'Star', rounded: 'Rounded rectangle', ring: 'Ring', sector: 'Sector', arc: 'Arc',
  sides: 'Sides', tips: 'Star points', inner: 'Inner radius (%)', angle: 'Start angle (°)', sweep: 'Sweep (°)', corner: 'Roundness (%)',
  arrows: 'Arrowheads', start: 'Start marker', end: 'End marker', size: 'Size in stroke widths',
  keep: 'Keep existing', none: 'None', triangle: 'Filled arrow', open: 'Open arrow', diamond: 'Diamond', dot: 'Dot',
  apply: 'Apply arrowheads', stroke: 'Choose a solid RGB stroke for new markers.', remove: 'Remove both markers',
  simplify: 'Simplify path', tolerance: 'Maximum deviation', preview: 'Preview simplification', nodes: 'Nodes',
  confirm: 'Apply simplification', cancel: 'Discard preview', unchanged: 'No nodes can be removed at this tolerance.',
  unsupported: 'Check the tolerance and remove intermediate markers before simplifying.',
  caution: 'The dashed preview shows the new path. Check small gaps, corners and dashed strokes before applying.',
};
const hu: typeof en = {
  shapes: 'További alakzatok', kind: 'Alakzat típusa', add: 'Alakzat hozzáadása', update: 'Alakzat frissítése', edit: 'Alakzat beállításai',
  polygon: 'Szabályos sokszög', star: 'Csillag', rounded: 'Lekerekített téglalap', ring: 'Gyűrű', sector: 'Körcikk', arc: 'Körív',
  sides: 'Oldalak száma', tips: 'Csillag ágainak száma', inner: 'Belső sugár (%)', angle: 'Kezdőszög (°)', sweep: 'Ívszög (°)', corner: 'Lekerekítés (%)',
  arrows: 'Nyílhegyek', start: 'Kezdőpont jelölője', end: 'Végpont jelölője', size: 'Méret a vonalvastagság többszöröseként',
  keep: 'Meglévő megtartása', none: 'Nincs', triangle: 'Teli nyíl', open: 'Nyitott nyíl', diamond: 'Rombusz', dot: 'Pont',
  apply: 'Nyílhegyek alkalmazása', stroke: 'Az új jelölőkhöz válassz egyszínű RGB-körvonalat.', remove: 'Mindkét végjelölő eltávolítása',
  simplify: 'Útvonal egyszerűsítése', tolerance: 'Legnagyobb eltérés', preview: 'Egyszerűsítés előnézete', nodes: 'Csomópontok',
  confirm: 'Egyszerűsítés alkalmazása', cancel: 'Előnézet elvetése', unchanged: 'Ekkora eltérés mellett nem távolítható el csomópont.',
  unsupported: 'Ellenőrizd az eltérést, és az egyszerűsítés előtt távolítsd el a köztes jelölőket.',
  caution: 'A szaggatott előnézet mutatja az új útvonalat. Alkalmazás előtt ellenőrizd a kis hézagokat, a sarkokat és a szaggatott vonalakat.',
};
const de: typeof en = {
  shapes: 'Weitere Formen', kind: 'Formtyp', add: 'Form hinzufügen', update: 'Form aktualisieren', edit: 'Formeinstellungen',
  polygon: 'Regelmäßiges Vieleck', star: 'Stern', rounded: 'Abgerundetes Rechteck', ring: 'Ring', sector: 'Kreissektor', arc: 'Kreisbogen',
  sides: 'Seitenzahl', tips: 'Sternspitzen', inner: 'Innenradius (%)', angle: 'Anfangswinkel (°)', sweep: 'Öffnungswinkel (°)', corner: 'Abrundung (%)',
  arrows: 'Pfeilspitzen', start: 'Anfangsmarkierung', end: 'Endmarkierung', size: 'Größe in Strichbreiten',
  keep: 'Vorhandene behalten', none: 'Keine', triangle: 'Gefüllter Pfeil', open: 'Offener Pfeil', diamond: 'Raute', dot: 'Punkt',
  apply: 'Pfeilspitzen anwenden', stroke: 'Für neue Markierungen eine einfarbige RGB-Kontur wählen.', remove: 'Beide Markierungen entfernen',
  simplify: 'Pfad vereinfachen', tolerance: 'Maximale Abweichung', preview: 'Vereinfachung anzeigen', nodes: 'Knoten',
  confirm: 'Vereinfachung anwenden', cancel: 'Vorschau verwerfen', unchanged: 'Bei dieser Toleranz lassen sich keine Knoten entfernen.',
  unsupported: 'Toleranz prüfen und Zwischenmarkierungen vor der Vereinfachung entfernen.',
  caution: 'Die Vorschau zeigt den neuen Pfad gestrichelt. Vor dem Anwenden kleine Abstände, Ecken und Strichmuster prüfen.',
};
export const getVectorShapeCopy = (locale: string) => locale === 'hu' ? hu : locale === 'de' ? de : en;
