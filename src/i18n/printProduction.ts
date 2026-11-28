const en = {
  title: 'Press output and inks', format: 'Finished page format', custom: 'Current / custom size', width: 'Trim width (mm)', height: 'Trim height (mm)',
  standard: 'PDF/X target', condition: 'Printing condition / ICC', intent: 'Rendering intent',
  relative: 'Relative colorimetric', perceptual: 'Perceptual', absolute: 'Absolute colorimetric', saturation: 'Saturation',
  coated: 'FOGRA51 — PSO Coated v3', uncoated: 'FOGRA52 — PSO Uncoated v3', legacy: 'FOGRA39 — ISO Coated v2', printer: 'Printer CMYK profile',
  bleed: 'Bleed (mm)', marks: 'Crop marks outside bleed', bpc: 'Black point compensation', black: 'Keep pure black vectors on the K plate',
  overprint: 'Overprint', preserve: 'Preserve source and named-ink settings', knockout: 'Knock out all colors', limit: 'Process swatch ink limit (%)',
  inks: 'Vector color → print ink', add: 'Add ink', remove: 'Remove', name: 'Ink name', source: 'Source RGB color',
  process: 'CMYK process', spot: 'Spot ink', kind: 'Ink type', inkOverprint: 'Overprint this ink', preview: 'Approximate screen preview',
  help: 'Vector RGB samples are replaced with exact CMYK or named spot inks. Images use the installed ICC profile. Screen previews are not color proofs.',
  validation: 'The delivery contains the PDF, a print report and provenance. Independent PDF/X validation, image ink coverage, image resolution and trapping still require printer preflight.',
  export: 'Create press package', preparing: 'Preparing press package…', ready: 'Press package prepared.', invalid: 'Check the print settings: ink names and RGB selectors must be unique, white must knock out, and process inks must stay within the ink limit.',
};
const hu: typeof en = {
  title: 'Nyomdai kimenet és festékkezelés', format: 'Vágott oldalformátum', custom: 'Jelenlegi / egyéni méret', width: 'Vágott szélesség (mm)', height: 'Vágott magasság (mm)',
  standard: 'PDF/X célformátum', condition: 'Nyomtatási feltétel / ICC', intent: 'Színleképezés',
  relative: 'Relatív kolorimetrikus', perceptual: 'Érzékleti', absolute: 'Abszolút kolorimetrikus', saturation: 'Telítettség',
  coated: 'FOGRA51 — PSO Coated v3, mázolt papír', uncoated: 'FOGRA52 — PSO Uncoated v3, mázolatlan papír', legacy: 'FOGRA39 — ISO Coated v2', printer: 'A nyomda saját CMYK-profilja',
  bleed: 'Kifutó (mm)', marks: 'Vágójelek a kifutón kívül', bpc: 'Feketepont-kompenzáció', black: 'A tiszta fekete vektorszín maradjon a K-lemezen',
  overprint: 'Felülnyomás', preserve: 'Forrás- és festékbeállítások megtartása', knockout: 'Minden szín kiütése', limit: 'CMYK-színminták festékterhelési határa (%)',
  inks: 'Vektorszín → nyomdai festék', add: 'Festék hozzáadása', remove: 'Eltávolítás', name: 'Festék neve', source: 'Forrás RGB-szín',
  process: 'CMYK alapszínek', spot: 'Direktfesték', kind: 'Festéktípus', inkOverprint: 'A festék felülnyomása', preview: 'Közelítő képernyőszín',
  help: 'A vektoros RGB-színminták helyére pontos CMYK-érték vagy név szerinti direktfesték kerül. A képeket a telepített ICC-profil konvertálja. A képernyőszín nem színhelyes próbanyomat.',
  validation: 'A csomag PDF-et, nyomdai jelentést és eredetigazolást tartalmaz. A független PDF/X-validálás, a képek festékterhelése és felbontása, valamint a túltöltés ellenőrzése nyomdai előellenőrzést igényel.',
  export: 'Nyomdai csomag készítése', preparing: 'Nyomdai csomag előkészítése…', ready: 'A nyomdai csomag elkészült.', invalid: 'Ellenőrizd a beállításokat: a festéknevek és RGB-színminták legyenek egyediek, a fehér nem nyomhat felül, a CMYK-festékterhelés nem lépheti túl a határt.',
};
const de: typeof en = {
  title: 'Druckausgabe und Druckfarben', format: 'Endformat', custom: 'Aktuelles / benutzerdefiniertes Format', width: 'Beschnittbreite (mm)', height: 'Beschnitthöhe (mm)',
  standard: 'PDF/X-Zielformat', condition: 'Druckbedingung / ICC', intent: 'Rendering Intent', relative: 'Relativ farbmetrisch', perceptual: 'Perzeptiv', absolute: 'Absolut farbmetrisch', saturation: 'Sättigung',
  coated: 'FOGRA51 — PSO Coated v3', uncoated: 'FOGRA52 — PSO Uncoated v3', legacy: 'FOGRA39 — ISO Coated v2', printer: 'CMYK-Profil der Druckerei',
  bleed: 'Beschnittzugabe (mm)', marks: 'Schnittmarken außerhalb des Anschnitts', bpc: 'Tiefenkompensierung', black: 'Reinschwarze Vektoren auf der K-Platte erhalten',
  overprint: 'Überdrucken', preserve: 'Quell- und Druckfarbeneinstellungen erhalten', knockout: 'Alle Farben aussparen', limit: 'Farbauftrag der CMYK-Farbfelder (%)',
  inks: 'Vektorfarbe → Druckfarbe', add: 'Druckfarbe hinzufügen', remove: 'Entfernen', name: 'Farbname', source: 'RGB-Quellfarbe', process: 'CMYK-Prozessfarbe', spot: 'Sonderfarbe', kind: 'Farbtyp', inkOverprint: 'Diese Druckfarbe überdrucken', preview: 'Ungefähre Bildschirmvorschau',
  help: 'Vektor-RGB-Farben werden durch genaue CMYK-Werte oder benannte Sonderfarben ersetzt. Bilder werden mit dem installierten ICC-Profil konvertiert. Die Bildschirmvorschau ist kein Farbproof.',
  validation: 'Das Paket enthält PDF, Druckbericht und Herkunftsnachweis. Unabhängige PDF/X-Prüfung, Bildfarbauftrag, Bildauflösung und Überfüllung erfordern weiterhin eine Druckvorstufenprüfung.',
  export: 'Druckpaket erstellen', preparing: 'Druckpaket wird erstellt…', ready: 'Druckpaket ist bereit.', invalid: 'Druckeinstellungen prüfen: eindeutige Farbnamen und RGB-Muster, kein Überdrucken von Weiß, CMYK-Farbauftrag innerhalb des Grenzwerts.',
};
export function printProductionCopy(locale: string): typeof en { return locale.startsWith('hu') ? hu : locale.startsWith('de') ? de : en; }
