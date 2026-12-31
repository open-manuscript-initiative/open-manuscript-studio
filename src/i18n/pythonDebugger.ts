import { languageNames } from './codeLanguages';
import type { CodeLanguage } from '../model/codeFiles';
const en = {
  watches: 'Watch expressions', watch: 'Watch', remove: 'Remove watch', missing: 'Unavailable',
  watchHelp: 'Up to 12 local names or arithmetic expressions, separated by commas. Values come from the selected frame.',
  watchError: 'Check the names and arithmetic operators. Function calls and property access are unavailable.',
  changed: 'Changed since the previous stop',
  locals: 'Locals', globals: 'Globals', entry: 'Entry', breakpoint: 'Breakpoint', step: 'Step', unavailable: 'Connect an updated local bridge and image to start.',
  title: 'Interactive Python debugger', short: 'Debug', start: 'Start Python', stop: 'Stop', hide: 'Hide',
  hint: 'Select dependencies in Local tools. Set line breakpoints in the gutter. With no breakpoints, execution stops on entry.',
  files: 'Launch snapshot', points: 'Breakpoints', apply: 'Apply gutter breakpoints', stale: 'Source changed. Restart to use new code and line numbers.',
  limit: 'Use up to 128 valid line breakpoints.', unverified: 'Unverified', configure: 'Local tools',
  continue: 'Continue', pause: 'Pause', next: 'Step over', stepIn: 'Step into', stepOut: 'Step out',
  stack: 'Call stack', variables: 'Variables', output: 'Output', truncated: 'Partial results', outside: 'No selected source frame.',
  starting: 'Starting…', running: 'Running', stopped: 'Paused', closed: 'Finished', failed: 'Session unavailable or expired. Check the local bridge and image.',
};
const hu: typeof en = {
  watches: 'Figyelt kifejezések', watch: 'Figyelés', remove: 'Figyelés törlése', missing: 'Nem érhető el',
  watchHelp: 'Legfeljebb 12 helyi változónevet vagy számtani kifejezést adhatsz meg, vesszővel elválasztva. Az értékek a kijelölt híváshoz tartoznak.',
  watchError: 'Ellenőrizd a neveket és a műveleti jeleket. Függvényhívás és tulajdonságolvasás nem használható.',
  changed: 'Az előző megállás óta megváltozott',
  locals: 'Helyi', globals: 'Globális', entry: 'Programkezdet', breakpoint: 'Töréspont', step: 'Lépés', unavailable: 'Indításhoz csatlakoztasd a frissített helyi hidat és konténerképet.',
  title: 'Interaktív Python-hibakereső', short: 'Hibakeresés', start: 'Python indítása', stop: 'Leállítás', hide: 'Elrejtés',
  hint: 'A függőségeket a Helyi eszközökben jelöld ki. A sorszám mellett állíthatsz be töréspontokat. Töréspont nélkül a program az elején megáll.',
  files: 'Indításkori fájlok', points: 'Töréspontok', apply: 'Jelölt töréspontok alkalmazása', stale: 'A forrás megváltozott. Az új kódhoz és sorszámokhoz indítsd újra a hibakeresést.',
  limit: 'Legfeljebb 128 érvényes sor adható meg.', unverified: 'Nem igazolt', configure: 'Helyi eszközök',
  continue: 'Folytatás', pause: 'Szünet', next: 'Átlépés', stepIn: 'Belépés', stepOut: 'Kilépés a függvényből',
  stack: 'Hívási verem', variables: 'Változók', output: 'Kimenet', truncated: 'Részleges eredmény', outside: 'A veremben nincs kijelölt forrásfájl.',
  starting: 'Indítás…', running: 'Fut', stopped: 'Szünetel', closed: 'Befejeződött', failed: 'A munkamenet nem érhető el vagy lejárt. Ellenőrizd a helyi hidat és a konténerképet.',
};
const de: typeof en = {
  watches: 'Überwachte Ausdrücke', watch: 'Überwachen', remove: 'Überwachung entfernen', missing: 'Nicht verfügbar',
  watchHelp: 'Bis zu 12 lokale Namen oder Rechenausdrücke mit Komma trennen. Werte stammen aus dem ausgewählten Stapelrahmen.',
  watchError: 'Namen und Rechenzeichen prüfen. Funktionsaufrufe und Eigenschaftszugriffe sind nicht verfügbar.',
  changed: 'Seit dem letzten Halt geändert',
  locals: 'Lokal', globals: 'Global', entry: 'Einstieg', breakpoint: 'Haltepunkt', step: 'Schritt', unavailable: 'Zum Start aktualisierte lokale Brücke und Image verbinden.',
  title: 'Interaktiver Python-Debugger', short: 'Debuggen', start: 'Python starten', stop: 'Beenden', hide: 'Ausblenden',
  hint: 'Abhängigkeiten in den lokalen Werkzeugen auswählen. Haltepunkte am Zeilenrand setzen. Ohne Haltepunkte hält das Programm beim Einstieg.',
  files: 'Dateien beim Start', points: 'Haltepunkte', apply: 'Markierte Haltepunkte übernehmen', stale: 'Quelltext geändert. Für neuen Code und neue Zeilennummern neu starten.',
  limit: 'Bis zu 128 gültige Zeilen angeben.', unverified: 'Unbestätigt', configure: 'Lokale Werkzeuge',
  continue: 'Fortsetzen', pause: 'Pausieren', next: 'Prozedurschritt', stepIn: 'Einzelschritt', stepOut: 'Herausspringen',
  stack: 'Aufrufliste', variables: 'Variablen', output: 'Ausgabe', truncated: 'Teilergebnis', outside: 'Keine ausgewählte Quelldatei im Stapel.',
  starting: 'Startet…', running: 'Läuft', stopped: 'Angehalten', closed: 'Beendet', failed: 'Sitzung nicht verfügbar oder abgelaufen. Lokale Brücke und Image prüfen.',
};
export function debuggerCopy(lang: string, language: CodeLanguage = 'python') {
  const copy = lang === 'hu' ? hu : lang === 'de' ? de : en;
  if (language === 'python') return copy;
  const name = languageNames[language];
  const hint = language === 'sql'
    ? lang === 'hu' ? 'SQLite-utasításonként léphetsz. Az előző eredmény utolsó sorát láthatod.'
      : lang === 'de' ? 'SQLite-Anweisungen einzeln ausführen. Die letzte Ergebniszeile wird angezeigt.'
      : 'Step through SQLite statements and inspect the last result row.'
    : lang === 'hu' ? 'A megállás utasításhatáron történik. A verem és az egyszerű változók nézete részleges. A hibakereső használja a szabványos bemenetet.'
      : lang === 'de' ? 'Stopps an Anweisungen. Stapel und einfache Variablen sind unvollständig. Der Debugger belegt die Standardeingabe.'
      : 'Stops at statement boundaries. Stack and scalar variables are partial. The debugger uses standard input.';
  return { ...copy, title: copy.title.replace('Python', name), start: copy.start.replace('Python', name), hint: copy.hint + ' ' + hint };
}
