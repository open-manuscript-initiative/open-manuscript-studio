import { useEffect, useRef, useState } from 'react';
import { publicationPaginationCopy } from '../i18n/publicationPagination';
import { layoutIssueSeverity, summarizeLayoutIssues, type LayoutIssueSeverity, type PublicationLayoutIssue } from '../model/publicationLayoutDiagnostics';
import type { OmiManuscript } from '../types/omi';
import { createLocalFontCoverageSession, requestLocalFontInventory, collectPublicationCharacters, summarizeFontScripts, fontScriptGroup, type FontCoverageResult, type FontScriptGroup } from '../services/publicationFontCoverage';

const FONT_COPY: Record<string, readonly string[]> = {
  en: ['Check installed font coverage', 'Reading local fonts…', 'No missing Unicode mapping found in the inspected local fonts.', 'No mapping found in the inspected local font inventory', 'Coverage uncertain: some font files could not be read.', 'Local font inspection unavailable or not permitted.', 'Local inventory only; shaping, web fonts and PDF-server fonts are not verified.', 'More occurrences are not shown.'],
  hu: ['Telepített betűtípusok karakterlefedettségének ellenőrzése', 'Helyi betűtípusok vizsgálata…', 'A vizsgált helyi betűtípusokban nem találtunk hiányzó Unicode-leképezést.', 'Nincs leképezés a vizsgált helyi betűtípusokban', 'Bizonytalan lefedettség: néhány betűfájl nem olvasható.', 'A helyi betűtípusok vizsgálata nem érhető el vagy nincs engedélyezve.', 'Csak helyi betűkészlet: a karakteralakítás, webfontok és a PDF-szerver betűtípusai nincsenek ellenőrizve.', 'További előfordulások nincsenek megjelenítve.'],
  de: ['Zeichenabdeckung installierter Schriften prüfen', 'Lokale Schriften werden geprüft…', 'Keine fehlende Unicode-Zuordnung in den geprüften lokalen Schriften gefunden.', 'Keine Zuordnung in den geprüften lokalen Schriften', 'Abdeckung ungewiss: Einige Schriftdateien konnten nicht gelesen werden.', 'Lokale Schriftprüfung nicht verfügbar oder nicht erlaubt.', 'Nur lokale Schriften; Zeichenformung, Webfonts und PDF-Server nicht geprüft.', 'Weitere Vorkommen werden nicht angezeigt.'],
  fr: ['Vérifier la couverture des polices installées', 'Analyse des polices locales…', 'Aucune correspondance Unicode manquante dans les polices examinées.', 'Aucune correspondance dans les polices locales examinées', 'Couverture incertaine : fichiers de police illisibles.', 'Inspection locale indisponible ou non autorisée.', 'Polices locales uniquement ; mise en forme, webfonts et serveur PDF non vérifiés.', 'Autres occurrences non affichées.'],
  it: ['Verifica copertura dei caratteri installati', 'Analisi dei caratteri locali…', 'Nessuna mappatura Unicode mancante nei caratteri esaminati.', 'Nessuna mappatura nei caratteri locali esaminati', 'Copertura incerta: alcuni file non leggibili.', 'Analisi locale non disponibile o non autorizzata.', 'Solo caratteri locali; shaping, webfont e server PDF non verificati.', 'Altre occorrenze non visualizzate.'],
  es: ['Comprobar cobertura de fuentes instaladas', 'Analizando fuentes locales…', 'No faltan asignaciones Unicode en las fuentes examinadas.', 'Sin asignación en las fuentes locales examinadas', 'Cobertura incierta: algunos archivos no se pudieron leer.', 'Inspección local no disponible o no autorizada.', 'Solo fuentes locales; composición, fuentes web y servidor PDF no verificados.', 'Otras apariciones no se muestran.'],
  nl: ['Tekenbereik van geïnstalleerde lettertypen controleren', 'Lokale lettertypen onderzoeken…', 'Geen ontbrekende Unicode-toewijzing gevonden.', 'Geen toewijzing in onderzochte lokale lettertypen', 'Dekking onzeker: sommige bestanden zijn onleesbaar.', 'Lokale inspectie niet beschikbaar of niet toegestaan.', 'Alleen lokale lettertypen; shaping, webfonts en PDF-server niet gecontroleerd.', 'Meer vindplaatsen worden niet getoond.'],
  pl: ['Sprawdź pokrycie znaków w zainstalowanych czcionkach', 'Sprawdzanie lokalnych czcionek…', 'Nie znaleziono brakujących mapowań Unicode.', 'Brak mapowania w sprawdzonych lokalnych czcionkach', 'Pokrycie niepewne: niektóre pliki są nieczytelne.', 'Sprawdzanie lokalne niedostępne lub niedozwolone.', 'Tylko lokalne czcionki; kształtowanie, fonty webowe i serwer PDF niesprawdzone.', 'Pozostałe wystąpienia nie są wyświetlane.'],
};

export function PublicationLayoutChecker({ locale, enabled, onEnabled, issues, onNavigate, manuscript, minImageDpi = null }: {
  locale: string; enabled: boolean; onEnabled: (enabled: boolean) => void;
  issues: readonly PublicationLayoutIssue[]; onNavigate: (issue: PublicationLayoutIssue) => void;
  manuscript: OmiManuscript;
  minImageDpi?: number | null;
}) {
  const copy = publicationPaginationCopy(locale);
  const fontCopy = FONT_COPY[locale.split(/[-_]/)[0]!] ?? FONT_COPY.en!;
  const [filter, setFilter] = useState<'all' | LayoutIssueSeverity>('all');
  const counts = summarizeLayoutIssues(issues);
  const filtered = filter === 'all' ? issues : issues.filter(issue => layoutIssueSeverity(issue) === filter);
  const severityLabels = { error: copy.errors, warning: copy.warnings, info: copy.information };
  const [snapshot, setSnapshot] = useState<{ source: OmiManuscript; result: FontCoverageResult; scripts: ReturnType<typeof summarizeFontScripts> } | null>(null);
  const [automatic, setAutomatic] = useState<{ manuscriptId: string; scan: ReturnType<typeof createLocalFontCoverageSession> } | null>(null);
  const [scanning, setScanning] = useState(false);
  const request = useRef<AbortController | null>(null);
  const coverage = snapshot?.source === manuscript ? snapshot.result : null;
  const scripts = snapshot?.source === manuscript ? snapshot.scripts : [];
  const autoActive = enabled && automatic?.manuscriptId === manuscript.id;
  const scriptLabels: Record<FontScriptGroup, string> = {
    latin: copy.fontLatin, greek: copy.fontGreek, hebrew: copy.fontHebrew, cyrillic: copy.fontCyrillic,
    arabic: copy.fontArabic, historical: copy.fontHistorical, combining: copy.fontCombining,
    math: copy.fontMath, other: copy.fontOther,
  };
  // Clear stale results immediately by source identity, and cancel outstanding
  // work on edit or unmount. Inventory permission is never requested here.
  useEffect(() => {
    setSnapshot(null); setScanning(false);
    return () => { request.current?.abort(); request.current = null; };
  }, [manuscript, enabled]);
  useEffect(() => {
    if (!enabled || automatic?.manuscriptId !== manuscript.id) setAutomatic(null);
  }, [enabled, manuscript.id, automatic]);
  useEffect(() => {
    if (!enabled || !automatic || automatic.manuscriptId !== manuscript.id) return;
    const controller = new AbortController();
    setScanning(true);
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const occurrences = collectPublicationCharacters(manuscript);
          const result = await automatic.scan(occurrences, controller.signal);
          if (!controller.signal.aborted) setSnapshot({ source: manuscript, result, scripts: summarizeFontScripts(occurrences, result) });
        } catch {
          if (!controller.signal.aborted) setSnapshot({ source: manuscript, result: { status: 'unavailable', missing: [], checked: 0, unreadable: 0, total: 0 }, scripts: [] });
        } finally { if (!controller.signal.aborted) setScanning(false); }
      })();
    }, 650);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [automatic, manuscript, enabled]);

  async function scan(auto: boolean) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setAutomatic(null); setScanning(true); setSnapshot(null);
    try {
      // Called only by an explicit click, preserving browser permission consent.
      const faces = await requestLocalFontInventory();
      if (controller.signal.aborted) return;
      const inspect = createLocalFontCoverageSession(faces);
      if (auto && faces.length) {
        setAutomatic({ manuscriptId: manuscript.id, scan: inspect });
        return;
      }
      const occurrences = collectPublicationCharacters(manuscript);
      const result = await inspect(occurrences, controller.signal);
      if (!controller.signal.aborted) setSnapshot({ source: manuscript, result, scripts: summarizeFontScripts(occurrences, result) });
    } catch {
      if (!controller.signal.aborted) setSnapshot({ source: manuscript, result: { status: 'unavailable', missing: [], checked: 0, unreadable: 0, total: 0 }, scripts: [] });
    } finally {
      if (!controller.signal.aborted) setScanning(false);
    }
  }
  return <fieldset className="publication-layout-checker"><legend>{copy.checker}</legend>
    <label className="publication-style-toggle"><input type="checkbox" checked={enabled} onChange={(event) => onEnabled(event.target.checked)} /><span>{copy.enableChecker}</span></label>
    {enabled ? <>
      <strong>{copy.livePreflight}</strong>
      <small>{copy.preflightScope}</small>
      <small>{minImageDpi === null ? copy.imageDpiNotConfigured : copy.imageDpiConfigured.replace('{min}', String(minImageDpi))}</small>
      <p className="publication-preflight-counts" role="status">
        {copy.errors}: {counts.error} · {copy.warnings}: {counts.warning} · {copy.information}: {counts.info}
      </p>
      <label>{copy.allFindings}
        <select value={filter} onChange={event => setFilter(event.target.value as 'all' | LayoutIssueSeverity)}>
          <option value="all">{copy.allFindings} ({issues.length})</option>
          <option value="error">{copy.errors} ({counts.error})</option>
          <option value="warning">{copy.warnings} ({counts.warning})</option>
          <option value="info">{copy.information} ({counts.info})</option>
        </select>
      </label>
      {filtered.length ? <ul>{filtered.map(issue => {
        const severity = layoutIssueSeverity(issue);
        const location = [issue.source === 'body' ? copy.bodyLayout : issue.source === 'frame' ? copy.frameLayout : '',
          issue.pageIndex !== undefined ? copy.physicalPreviewPage + ' ' + (issue.pageIndex + 1) : ''].filter(Boolean).join(' · ');
        return <li key={issue.id} data-layout-severity={severity}>
          <button type="button" data-layout-issue={issue.id} onClick={() => onNavigate(issue)}>
            <span className="publication-preflight-severity">{severityLabels[severity]}: </span>{issue.message}
            {location ? <small className="publication-preflight-location">{location}</small> : null}
          </button>
        </li>;
      })}</ul> : <p>{issues.length ? copy.noFilteredFindings : copy.noIssues}</p>}
      <button type="button" onClick={() => void scan(false)} disabled={scanning || autoActive}>{scanning ? fontCopy[1] : fontCopy[0]}</button>
      {autoActive
        ? <button type="button" onClick={() => { setAutomatic(null); setScanning(false); setSnapshot(null); }}>{copy.fontAutoStop}</button>
        : <button type="button" disabled={scanning} onClick={() => void scan(true)}>{copy.fontAutoStart}</button>}
      <small>{copy.fontAutoScope}</small>
      <small>{fontCopy[6]}</small>
      {!coverage && !scanning ? <p>{copy.fontNotChecked}</p> : null}
      {scanning ? <p role="status">{fontCopy[1]}</p> : null}
      {coverage ? <div aria-live="polite">
        <p>{coverage.status === 'unavailable' ? fontCopy[5] : coverage.status === 'partial' ? fontCopy[4] : coverage.missing.length ? fontCopy[3] : fontCopy[2]}</p>
        {scripts.length > 0 ? <ul className="publication-font-script-summary">{scripts.map(script => <li key={script.group}>
          {scriptLabels[script.group]}: {script.total} · {copy.fontUnmapped}: {script.unmapped ?? '—'}
        </li>)}</ul> : null}
        {coverage.missing.length > 0 ? <ul>{coverage.missing.slice(0, 100).map((occurrence, index) => {
          const message = `${coverage.status === 'partial' ? '?' : '⚠'} ${occurrence.character} (U+${occurrence.codePoint.toString(16).toUpperCase().padStart(4, '0')}) · ${scriptLabels[fontScriptGroup(occurrence.character)]}`;
          return <li key={index}>{occurrence.blockId || occurrence.sectionId || occurrence.storyId
            ? <button type="button" onClick={() => onNavigate({ id: 'font-coverage-' + index, message, blockId: occurrence.blockId, sectionId: occurrence.sectionId, storyId: occurrence.storyId })}>{message}</button>
            : <span>{message}</span>}</li>;
        })}</ul> : null}
        {coverage.missing.length > 100 ? <p>{fontCopy[7]} ({coverage.missing.length - 100})</p> : null}
      </div> : null}
    </> : null}
  </fieldset>;
}
