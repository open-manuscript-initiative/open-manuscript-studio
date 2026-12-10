import { useState } from 'react';
import { useTranslation } from '../i18n';
import { appendRunningHeaderToken, RUNNING_HEADER_TOKENS, type RunningHeaderToken } from '../model/publicationRunningShortcodes';
import { emptyRunningFooter, runningPositions, type RunningPosition, type ArticleOpeningFooter } from '../model/runningPageFields';
import type { PublicationStyle } from '../services/publicationStyleExport';

const labels = {
  hu: { size: 'Betűméret (pt)', sample: 'A Szemle mintájának beillesztése (CC BY 4.0)', opening: 'Cikk nyitóoldalának lábléce', useOpening: 'Külön lábléc a cikk első oldalán', statement: 'Ide írható a folyóirat nyílt hozzáférési nyilatkozata. A DOI a mezőlistából illeszthető be.', title: 'Futó fej- és lábléc', side: 'Oldal', even: 'Bal oldal (páros)', odd: 'Jobb oldal (páratlan)', band: 'Terület', header: 'Fejléc', footer: 'Lábléc',
    positions: ['Balra', 'Középen', 'Jobbra'], enable: 'Lábléc megjelenítése', first: 'Lábléc a nyitóoldalon is', token: 'Beszúrható mező', insert: 'Mező hozzáfűzése',
    tokens: ['Oldalszám', 'Cikk DOI-ja', 'Cikk teljes címe', 'Cikk rövid címe', 'Cikk szerzői', 'Szakaszcím', 'Rövid szakaszcím', 'Folyóirat címe', 'Évfolyam', 'Lapszám', 'Év', 'Évfolyam római számmal', 'Lapszám DOI-ja'],
    article: 'Cikk', short: 'Rövid cím a fej- és lábléchez', auto: 'Automatikus rövidítés' },
  en: { size: 'Font size (pt)', sample: 'Insert Szemle example (CC BY 4.0)', opening: 'Article opening footer', useOpening: 'Use a separate footer on the first page of each article', statement: 'Enter the journal’s open access statement here. Insert the article DOI from the field list.', title: 'Running headers and footers', side: 'Page', even: 'Left page (even)', odd: 'Right page (odd)', band: 'Area', header: 'Header', footer: 'Footer',
    positions: ['Left', 'Centre', 'Right'], enable: 'Show footer', first: 'Show footer on opening page', token: 'Field', insert: 'Append field',
    tokens: ['Page number', 'Article DOI', 'Full article title', 'Short article title', 'Article authors', 'Section title', 'Short section title', 'Journal title', 'Volume', 'Issue number', 'Year', 'Volume in Roman numerals', 'Issue DOI'],
    article: 'Article', short: 'Short title for headers and footers', auto: 'Automatic shortening' },
  de: { size: 'Schriftgröße (pt)', sample: 'Szemle-Beispiel einfügen (CC BY 4.0)', opening: 'Fußzeile der Artikelanfangsseite', useOpening: 'Eigene Fußzeile auf der ersten Seite jedes Artikels', statement: 'Hier kann die Open-Access-Erklärung der Zeitschrift stehen. Die Artikel-DOI lässt sich aus der Feldliste einfügen.', title: 'Kopf- und Fußzeilen', side: 'Seite', even: 'Linke Seite (gerade)', odd: 'Rechte Seite (ungerade)', band: 'Bereich', header: 'Kopfzeile', footer: 'Fußzeile',
    positions: ['Links', 'Mitte', 'Rechts'], enable: 'Fußzeile anzeigen', first: 'Fußzeile auch auf der Anfangsseite', token: 'Feld', insert: 'Feld anhängen',
    tokens: ['Seitenzahl', 'Artikel-DOI', 'Vollständiger Artikeltitel', 'Kurzer Artikeltitel', 'Autoren', 'Abschnittstitel', 'Kurzer Abschnittstitel', 'Zeitschrift', 'Band', 'Ausgabe', 'Jahr', 'Band in römischen Zahlen', 'DOI der Ausgabe'],
    article: 'Artikel', short: 'Kurztitel für Kopf- und Fußzeilen', auto: 'Automatisch kürzen' },
};

export function runningPageLabels(locale: string) { return labels[locale as keyof typeof labels] ?? labels.en; }

export function RunningHeaderVariablePicker({ header, onChange, opening, onOpeningChange }: { opening?: ArticleOpeningFooter; onOpeningChange?: (footer: ArticleOpeningFooter) => void; header: PublicationStyle['runningHeaders']; onChange: (value: PublicationStyle['runningHeaders']) => void }) {
  const { locale } = useTranslation();
  const c = runningPageLabels(locale);
  const [side, setSide] = useState<'even' | 'odd'>('even');
  const [area, setArea] = useState('header');
  const footerSelected = area === 'footer';
  const first = opening ?? { enabled: false, fields: { left: '', right: '' } };
  const [position, setPosition] = useState<RunningPosition>('left');
  const [token, setToken] = useState<RunningHeaderToken>('page-number');
  const footer = header.footer ?? emptyRunningFooter();
  const band = footerSelected ? footer : header;
  const fields = area === 'opening' ? first.fields : band[side];
  function setText(pos: RunningPosition, value: string) {
    const row = { ...fields, [pos]: value };
    if (area === 'opening') { onOpeningChange?.({ ...first, fields: row }); return; }
    onChange(footerSelected ? { ...header, footer: { ...footer, [side]: row } } : { ...header, [side]: row });
  }
  const next = appendRunningHeaderToken(fields[position] ?? '', token);
  return <fieldset className="publication-running-variable-picker">
    <legend>{c.title}</legend>
    <div className="publication-style-grid">
      <label>{c.side}<select disabled={area === 'opening'} value={side} onChange={e => setSide(e.target.value === 'even' ? 'even' : 'odd')}><option value="even">{c.even}</option><option value="odd">{c.odd}</option></select></label>
      <label>{c.band}<select value={area} onChange={e => setArea(e.target.value)}><option value="header">{c.header}</option><option value="footer">{c.footer}</option>{onOpeningChange && <option value="opening">{c.opening}</option>}</select></label>
    </div>
    {area === 'opening' && <>
      <label><input type="checkbox" checked={first.enabled} onChange={e => onOpeningChange?.({ ...first, enabled: e.target.checked })} />{c.useOpening}</label>
      <label>{c.size}<input type="number" min={1} max={100} step={0.5} value={first.fontSize ?? header.fontSize}
        onChange={e => { const size = e.target.valueAsNumber; if (size >= 1 && size <= 100) onOpeningChange?.({ ...first, fontSize: size }); }} /></label>
      <small>{c.statement}</small>
      <button type="button" disabled={Object.values(first.fields).some(Boolean)} onClick={() => onOpeningChange?.({ enabled: true, fontSize: 7, fields: {
        left: 'DOI: [omi:article-doi]\nCopyright © [omi:year] [omi:article-authors]\nThis work is licensed under a Creative Commons Attribution 4.0 International License.', right: '',
      } })}>{c.sample}</button>
    </>}
    {footerSelected && <>
      <label><input type="checkbox" checked={footer.enabled} onChange={e => onChange({ ...header, footer: { ...footer, enabled: e.target.checked } })} />{c.enable}</label>
      <label><input type="checkbox" checked={footer.showFirstPage} onChange={e => onChange({ ...header, footer: { ...footer, showFirstPage: e.target.checked } })} />{c.first}</label>
    </>}
    {runningPositions.map((pos, i) => <label key={pos}>{c.positions[i]}<textarea rows={area === 'opening' ? 3 : 1} maxLength={1000} value={fields[pos] ?? ''} onFocus={() => setPosition(pos)} onChange={e => setText(pos, e.target.value)} /></label>)}
    <div className="publication-style-grid">
      <label>{c.token}<select value={token} onChange={e => setToken(e.target.value as RunningHeaderToken)}>{(Object.keys(RUNNING_HEADER_TOKENS) as RunningHeaderToken[]).map((key, i) => <option key={key} value={key}>{c.tokens[i]}</option>)}</select></label>
      <button type="button" disabled={next === undefined} onClick={() => { if (next !== undefined) setText(position, next); }}>{c.insert} · {c.positions[runningPositions.indexOf(position)]}</button>
    </div>
  </fieldset>;
}
