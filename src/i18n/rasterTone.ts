const ENGLISH = {
  title: 'Advanced tone', levels: 'Input levels', black: 'Black point', white: 'White point', gamma: 'Midtone gamma',
  balance: 'White balance (RGB gains)', red: 'Red gain', green: 'Green gain', blue: 'Blue gain',
  curve: 'Tone curve', shadows: 'Curve shadows (64)', midtones: 'Curve midtones (128)', highlights: 'Curve highlights (192)',
  reset: 'Reset advanced tone', hint: 'Gamma above 1 brightens midtones. The curve is monotone and applied to each display RGB channel.',
  vectorHint: 'Reset advanced tone before tracing or opening the handwriting vectorizer. These nonlinear controls are raster-only.',
};
const HUNGARIAN: typeof ENGLISH = {
  title: 'Speciális tónuskorrekció', levels: 'Bemeneti szintek', black: 'Feketepont', white: 'Fehérpont', gamma: 'Középtónus-gamma',
  balance: 'Fehéregyensúly (RGB-erősítés)', red: 'Vörös erősítése', green: 'Zöld erősítése', blue: 'Kék erősítése',
  curve: 'Tónusgörbe', shadows: 'Árnyékok (64)', midtones: 'Középtónusok (128)', highlights: 'Csúcsfények (192)',
  reset: 'Speciális tónus visszaállítása', hint: 'Az 1 fölötti gamma világosítja a középtónusokat. A monoton görbe mindhárom megjelenítési RGB-csatornára érvényes.',
  vectorHint: 'A vektorizálás vagy a kézírás-vektorizáló megnyitása előtt állítsd vissza a speciális tónust. Ezek a nemlineáris korrekciók csak raszterképen használhatók.',
};
const GERMAN: typeof ENGLISH = {
  title: 'Erweiterte Tonwertkorrektur', levels: 'Eingangspegel', black: 'Schwarzpunkt', white: 'Weißpunkt', gamma: 'Mitteltongamma',
  balance: 'Weißabgleich (RGB-Verstärkung)', red: 'Rotverstärkung', green: 'Grünverstärkung', blue: 'Blauverstärkung',
  curve: 'Tonwertkurve', shadows: 'Tiefen (64)', midtones: 'Mitteltöne (128)', highlights: 'Lichter (192)',
  reset: 'Erweiterte Tonwerte zurücksetzen', hint: 'Gamma über 1 hellt Mitteltöne auf. Die monotone Kurve gilt für alle RGB-Anzeigekanäle.',
  vectorHint: 'Vor der Vektorisierung oder Handschriftvektorisierung die erweiterten Tonwerte zurücksetzen. Diese nichtlinearen Korrekturen gelten nur für Rasterbilder.',
};

export function rasterToneCopy(locale: string) {
  const language = locale.toLowerCase().split(/[-_]/)[0];
  return language === 'hu' ? HUNGARIAN : language === 'de' ? GERMAN : ENGLISH;
}
