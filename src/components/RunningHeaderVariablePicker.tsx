import { useState } from 'react';
import { useTranslation } from '../i18n';
import { appendRunningHeaderToken, RUNNING_HEADER_TOKENS, type RunningHeaderToken } from '../model/publicationRunningShortcodes';
import type { PublicationStyle } from '../services/publicationStyleExport';

const labels: Record<string, readonly string[]> = {
 en: ['Insert running header variable', 'Page number', 'Article DOI', 'Article title', 'Short article title', 'Article authors', 'Section title', 'Short section title', 'Journal', 'Volume', 'Issue number', 'Year', 'Even left', 'Even right', 'Odd left', 'Odd right', 'Append variable', 'Select a variable and the header position. Values are resolved when the document is rendered.'],
 hu: ['Élőfejváltozó beszúrása', 'Oldalszám', 'Tanulmány DOI', 'Tanulmány címe', 'Rövid tanulmánycím', 'Tanulmány szerzői', 'Szakaszcím', 'Rövid szakaszcím', 'Folyóirat', 'Évfolyam', 'Lapszám', 'Év', 'Páros bal', 'Páros jobb', 'Páratlan bal', 'Páratlan jobb', 'Változó hozzáfűzése', 'Válaszd ki a változót és az élőfej helyét. Az értékek a dokumentum megjelenítésekor oldódnak fel.'],
 de: ['Kolumnentitelvariable einfügen', 'Seitenzahl', 'Artikel-DOI', 'Artikeltitel', 'Kurzer Artikeltitel', 'Autoren', 'Abschnittstitel', 'Kurzer Abschnittstitel', 'Zeitschrift', 'Band', 'Ausgabe', 'Jahr', 'Gerade links', 'Gerade rechts', 'Ungerade links', 'Ungerade rechts', 'Variable anhängen', 'Variable und Position auswählen. Werte werden bei der Darstellung des Dokuments aufgelöst.'],
};
const positions = ['even:left', 'even:right', 'odd:left', 'odd:right'] as const;
export function RunningHeaderVariablePicker({ header, onChange }: { header: PublicationStyle['runningHeaders']; onChange: (value: PublicationStyle['runningHeaders']) => void }) {
  const { locale } = useTranslation();
  const c = labels[locale] ?? labels.en!;
  const [token, setToken] = useState<RunningHeaderToken>('page-number');
  const [position, setPosition] = useState<typeof positions[number]>('odd:right');
  const [side, edge] = position.split(':') as ['even' | 'odd', 'left' | 'right'];
  const next = appendRunningHeaderToken(header[side][edge], token);
  return <fieldset className="publication-running-variable-picker">
    <legend>{c[0]}</legend>
    <div className="publication-style-grid">
      <select aria-label={c[0]} value={token} onChange={event => {
        if (Object.hasOwn(RUNNING_HEADER_TOKENS, event.target.value)) setToken(event.target.value as RunningHeaderToken);
      }}>{(Object.keys(RUNNING_HEADER_TOKENS) as RunningHeaderToken[]).map((key, index) => <option key={key} value={key}>{c[index + 1]}</option>)}</select>
      <select aria-label={c[16]} value={position} onChange={event => {
        const value = positions.find(item => item === event.target.value);
        if (value) setPosition(value);
      }}>{positions.map((key, index) => <option key={key} value={key}>{c[index + 12]}</option>)}</select>
    </div>
    <button type="button" disabled={next === undefined} onClick={() => { if (next !== undefined) onChange({ ...header, [side]: { ...header[side], [edge]: next } }); }}>{c[16]}</button>
    <small>{c[17]}</small>
  </fieldset>;
}
