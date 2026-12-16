const ENGLISH = {
  title: 'Tone histogram', channel: 'Histogram channel', luma: 'Brightness (luma)', red: 'Red', green: 'Green', blue: 'Blue',
  source: 'Before adjustments', edited: 'After adjustments', black: 'Pure black', white: 'Pure white',
  channelLow: 'Any RGB channel at 0', channelHigh: 'Any RGB channel at 255',
  preparing: 'Measuring preview…', failed: 'Histogram unavailable. Close and reopen the histogram to retry.',
  empty: 'No visible pixels', samples: 'Sampled pixels',
  hint: 'Same crop, geometry and preview size on both sides. Fully transparent pixels are excluded. Compare endpoint percentages for possible clipping; natural blacks and whites also count.',
  preview: 'Based on the preview, not a full-resolution measurement.',
};
const HUNGARIAN: typeof ENGLISH = {
  title: 'Tónushisztogram', channel: 'Hisztogramcsatorna', luma: 'Világosság (luma)', red: 'Vörös', green: 'Zöld', blue: 'Kék',
  source: 'Korrekció előtt', edited: 'Korrekció után', black: 'Tiszta fekete', white: 'Tiszta fehér',
  channelLow: 'Bármely RGB-csatorna 0-n', channelHigh: 'Bármely RGB-csatorna 255-ön',
  preparing: 'Az előnézet mérése…', failed: 'A hisztogram nem érhető el. Zárd be és nyisd meg újra a hisztogramot.',
  empty: 'Nincs látható képpont', samples: 'Mért képpontok',
  hint: 'Mindkét mérés azonos kivágáson, geometrián és előnézeti méreten alapul. A teljesen átlátszó képpontok kimaradnak. A végértékek arányának változása jelezheti a részletvesztést; a természetes fekete és fehér is beleszámít.',
  preview: 'Az előnézeten alapuló mérés, nem teljes felbontású vizsgálat.',
};
const GERMAN: typeof ENGLISH = {
  title: 'Tonwerthistogramm', channel: 'Histogrammkanal', luma: 'Helligkeit (Luma)', red: 'Rot', green: 'Grün', blue: 'Blau',
  source: 'Vor der Korrektur', edited: 'Nach der Korrektur', black: 'Reines Schwarz', white: 'Reines Weiß',
  channelLow: 'Beliebiger RGB-Kanal bei 0', channelHigh: 'Beliebiger RGB-Kanal bei 255',
  preparing: 'Vorschau wird ausgewertet…', failed: 'Histogramm nicht verfügbar. Histogramm schließen und erneut öffnen.',
  empty: 'Keine sichtbaren Pixel', samples: 'Ausgewertete Pixel',
  hint: 'Beide Messungen verwenden denselben Ausschnitt, dieselbe Geometrie und Vorschaugröße. Vollständig transparente Pixel zählen nicht. Änderungen der Randwerte können auf Detailverlust hinweisen; natürliches Schwarz und Weiß zählen ebenfalls.',
  preview: 'Messung der Vorschau, keine Prüfung in voller Auflösung.',
};

export function rasterHistogramCopy(locale: string) {
  const language = locale.toLowerCase().split(/[-_]/)[0];
  return language === 'hu' ? HUNGARIAN : language === 'de' ? GERMAN : ENGLISH;
}
