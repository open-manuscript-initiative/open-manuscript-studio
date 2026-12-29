import { useEffect, useMemo, useRef, useState } from 'react';
import { packagePlan, readExtensions, readTasks, validCommand } from '../../../scripts/code-tools/workspace-plan.mjs';
import { diagnoseTools, sources, workspaceTools, type ProjectDiagnostic, type Toolchain, type WorkspaceRequest } from './runtime/toolchain';
import { notebookCopy, readNotebook } from './notebook';
import type { ProjectFile } from './checks/project';

const en = {
  title: 'Isolated workspace', help: 'Only the checked files enter a new offline Linux container. No host terminal access. Files and processes disappear after each request; output is preview only.',
  terminal: 'Command terminal', command: 'Shell command', run: 'Execute command', stop: 'Stop', packages: 'Offline npm packages',
  pin: 'Use exact dependencies from package.json and selected vendor/npm/<name>/<version>/ sources. No downloads or install scripts.',
  check: 'Check dependency plan', install: 'Stage local packages before running', tasks: 'Build and run tasks',
  taskHelp: 'Select omi.tasks.json (version: 1, tasks: [{id, commands, packages}]). Review commands before executing.',
  taskMissing: 'No task selected or invalid task file.', runTask: 'Run selected task', debug: 'Python DAP debugger',
  debugHelp: 'A new debugpy session stops at a line and records the requested step-over snapshots. No attach or persistent session.',
  line: 'Breakpoint line', steps: 'Step-over count', debugRun: 'Debug in container', lsp: 'Project LSP diagnostics',
  lspHelp: 'Opt in to reanalyse the explicitly selected sources after edits while this panel is open. Selection changes cancel permission.',
  auto: 'Refresh project diagnostics on edits', analyse: 'Check selected files', waiting: 'Working…', failed: 'Unavailable or invalid response',
  incomplete: 'Partial diagnostics (missing or truncated reports)', received: 'Reported files', results: 'Output', noOutput: 'No output',
};
const hu: typeof en = {
  title: 'Elkülönített fejlesztői környezet', help: 'Csak a kijelölt fájlok kerülnek egy új, hálózat nélküli Linux-konténerbe. Nincs gazdarendszer-terminál. A fájlok és folyamatok eltűnnek a kérés végén; a kimenet előnézet.',
  terminal: 'Parancsterminál', command: 'Shell-parancs', run: 'Parancs végrehajtása', stop: 'Leállítás', packages: 'Offline npm-csomagok',
  pin: 'A package.json pontos verziói és a kijelölt vendor/npm/<név>/<verzió>/ források használhatók. Nincs letöltés vagy telepítési szkript.',
  check: 'Függőségi terv ellenőrzése', install: 'Helyi csomagok előkészítése futtatás előtt', tasks: 'Fordítási és futtatási feladatok',
  taskHelp: 'Jelöld ki az omi.tasks.json fájlt (version: 1, tasks: [{id, commands, packages}]). Futtatás előtt ellenőrizd a parancsokat.',
  taskMissing: 'Nincs kijelölt feladat vagy hibás a feladatfájl.', runTask: 'Kijelölt feladat futtatása', debug: 'Python DAP-hibakereső',
  debugHelp: 'Új debugpy munkamenet megáll a megadott sorban, majd rögzíti a kért átlépések állapotát. Nincs csatlakozás futó folyamathoz vagy tartós munkamenet.',
  line: 'Töréspont sora', steps: 'Átlépések száma', debugRun: 'Hibakeresés a konténerben', lsp: 'Projekt LSP-diagnosztika',
  lspHelp: 'Engedélyezés után a kijelölt források szerkesztéskor újraellenőrződnek, amíg a panel nyitva van. A kijelölés módosítása megszünteti az engedélyt.',
  auto: 'Projektdiagnosztika frissítése szerkesztéskor', analyse: 'Kijelölt fájlok ellenőrzése', waiting: 'Folyamatban…', failed: 'Nem érhető el vagy érvénytelen válasz',
  incomplete: 'Részleges diagnosztika (hiányzó vagy rövidített jelentések)', received: 'Ellenőrzött fájlok', results: 'Kimenet', noOutput: 'Nincs kimenet',
};
const de: typeof en = {
  title: 'Isolierte Entwicklungsumgebung', help: 'Nur ausgewählte Dateien gelangen in einen neuen Offline-Linux-Container. Kein Host-Terminal. Dateien und Prozesse enden mit jeder Anfrage; die Ausgabe ist eine Vorschau.',
  terminal: 'Befehlsterminal', command: 'Shell-Befehl', run: 'Befehl ausführen', stop: 'Stoppen', packages: 'Offline-npm-Pakete',
  pin: 'Exakte Versionen aus package.json und ausgewählte vendor/npm/<Name>/<Version>/ Quellen. Keine Downloads oder Installationsskripte.',
  check: 'Abhängigkeitsplan prüfen', install: 'Lokale Pakete vor der Ausführung bereitstellen', tasks: 'Build- und Startaufgaben',
  taskHelp: 'omi.tasks.json auswählen (version: 1, tasks: [{id, commands, packages}]). Befehle vor dem Start prüfen.',
  taskMissing: 'Keine Aufgabe ausgewählt oder ungültige Aufgabendatei.', runTask: 'Ausgewählte Aufgabe ausführen', debug: 'Python-DAP-Debugger',
  debugHelp: 'Eine neue debugpy-Sitzung hält an der Zeile und erfasst die angeforderten Schritte. Kein Attach oder dauerhafter Prozess.',
  line: 'Haltepunktzeile', steps: 'Anzahl der Überspring-Schritte', debugRun: 'Im Container debuggen', lsp: 'Projekt-LSP-Diagnostik',
  lspHelp: 'Nach Zustimmung ausgewählte Quellen bei Änderungen prüfen, solange der Bereich offen ist. Eine neue Auswahl widerruft die Zustimmung.',
  auto: 'Diagnostik bei Änderungen aktualisieren', analyse: 'Ausgewählte Dateien prüfen', waiting: 'Läuft…', failed: 'Nicht verfügbar oder ungültige Antwort',
  incomplete: 'Teilweise Diagnostik (fehlende oder gekürzte Berichte)', received: 'Geprüfte Dateien', results: 'Ausgabe', noOutput: 'Keine Ausgabe',
};

export function WorkspaceTools({ tools, lang, busy, go }: { tools: Toolchain; lang: string; busy: boolean;
  go: (file: ProjectFile, offset: number) => void }) {
  const t = lang === 'hu' ? hu : lang === 'de' ? de : en;
  const [command, setCommand] = useState('');
  const [install, setInstall] = useState(false);
  const [task, setTask] = useState('');
  const [contribution, setContribution] = useState('');
  const nb = notebookCopy(lang);
  const extensionLabel = lang === 'hu' ? 'Fejlesztői bővítmények (SDK v1)' : lang === 'de' ? 'Entwickler-Erweiterungen (SDK v1)' : 'Developer extensions (SDK v1)';
  const extensionHelp = lang === 'hu' ? 'Kijelölt deklaratív extensions/<id>/omi.extension.json fájlok. Csak áttekintett feladatok; nincs automatikus aktiválás.' :
    lang === 'de' ? 'Ausgewählte deklarative extensions/<id>/omi.extension.json-Dateien. Nur geprüfte Aufgaben, keine automatische Aktivierung.' :
      'Selected declarative extensions/<id>/omi.extension.json files. Reviewed tasks only, no automatic activation.';
  const [line, setLine] = useState(1);
  const [steps, setSteps] = useState(0);
  const [result, setResult] = useState<{ snapshot: Toolchain; status: string; output: string }>();
  const [running, setRunning] = useState<Toolchain>();
  const active = useRef<AbortController | null>(null);
  const [permission, setPermission] = useState<string>();
  const [report, setReport] = useState<{ snapshot: Toolchain; rows?: ProjectDiagnostic[]; failed?: boolean }>();
  const [manual, setManual] = useState<{ snapshot: Toolchain }>();
  const scope = JSON.stringify([tools.pairing.imageId, tools.files.map(f => [f.name, f.language])]);
  const auto = permission === scope;
  const available = !!sources(tools.files);
  const canAnalyse = available && tools.pairing.servers.includes(tools.files[0]!.language);
  const tasks = useMemo(() => {
    try { return readTasks(tools.files.find(f => f.name === 'omi.tasks.json')?.source ?? ''); }
    catch { return []; }
  }, [tools]);
  const chosen = tasks.find(item => item.id === task);
  const extensions = useMemo(() => {
    try { return readExtensions(tools.files).flatMap(extension => extension.tasks.map(task => ({ extension, task, key: extension.id + ':' + task.id }))); }
    catch { return undefined; }
  }, [tools]);
  const selectedContribution = extensions?.find(item => item.key === contribution);
  const notebook = useMemo(() => {
    if (!tools.files[0]?.name.endsWith('.ipynb')) return;
    try { return readNotebook(tools.files[0].source); }
    catch { return null; }
  }, [tools]);
  const pins = useMemo(() => {
    try { return packagePlan(tools.files).pins.map(pin => pin.name + '@' + pin.version); }
    catch { return undefined; }
  }, [tools]);
  // New selection/connection requires new explicit consent; source changes
  // abort pending requests and suppress old results immediately.
  useEffect(() => { setPermission(undefined); }, [scope, tools.pairing]);
  useEffect(() => () => { active.current?.abort(); active.current = null; }, [tools]);
  useEffect(() => {
    if ((!auto && manual?.snapshot !== tools) || !canAnalyse || busy || running === tools) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void diagnoseTools(tools, controller.signal).then(rows => {
        if (!controller.signal.aborted) setReport({ snapshot: tools, rows });
      }).catch(() => {
        if (!controller.signal.aborted) setReport({ snapshot: tools, failed: true });
      });
    }, auto ? 1200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [auto, manual, tools, canAnalyse, busy, running]);
  async function execute(job: WorkspaceRequest) {
    if (busy || active.current || !available) return;
    const controller = new AbortController();
    active.current = controller;
    setRunning(tools);
    setManual(undefined);
    setResult(undefined);
    try {
      const response = await workspaceTools(tools, job, controller.signal);
      if (!controller.signal.aborted) setResult({ snapshot: tools, ...response });
    } catch { if (!controller.signal.aborted) setResult({ snapshot: tools, status: 'failed', output: t.failed }); }
    finally { if (active.current === controller) { active.current = null; setRunning(undefined); } }
  }
  const disabled = busy || !available || running === tools;
  const rows = report?.snapshot === tools ? report.rows : undefined;
  const reported = rows?.filter(row => row.received).length ?? 0;
  const partial = reported < tools.files.length || rows?.some(row => row.truncated);
  return <details onToggle={event => { if (!event.currentTarget.open) { setPermission(undefined); setManual(undefined); active.current?.abort(); active.current = null; setRunning(undefined); } }}>
    <summary>{t.title}</summary>
    <p>{t.help}</p>
    <fieldset disabled={disabled}>
      <legend>{t.packages}</legend>
      <p>{t.pin}</p>
      {pins?.length ? <pre>{pins.join('\n')}</pre> : null}
      <button type="button" disabled={!pins} onClick={() => void execute({ action: 'packages' })}>{t.check}</button>
      <label><input type="checkbox" checked={install} onChange={event => setInstall(event.target.checked)} />{t.install}</label>
    </fieldset>
    <fieldset disabled={disabled}>
      <legend>{t.terminal}</legend>
      <label>{t.command}<textarea rows={3} maxLength={2048} value={command} onChange={event => setCommand(event.target.value)} /></label>
      <button type="button" disabled={!validCommand(command) || (install && !pins)}
        onClick={() => void execute({ action: 'terminal', command, packages: install })}>{t.run}</button>
    </fieldset>
    <fieldset disabled={disabled}>
      <legend>{t.tasks}</legend>
      <p>{t.taskHelp}</p>
      <select aria-label={t.tasks} value={chosen?.id ?? ''} onChange={event => setTask(event.target.value)}>
        <option value="">{t.taskMissing}</option>
        {tasks.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}
      </select>
      {chosen && <pre>{chosen.commands.join('\n')}</pre>}
      <button type="button" disabled={!chosen || (chosen.packages && !pins)}
        onClick={() => chosen && void execute({ action: 'task', task: chosen.id })}>{t.runTask}</button>
    </fieldset>
    {tools.pairing.extensionTools && <fieldset disabled={disabled}>
      <legend>{extensionLabel}</legend><p>{extensionHelp}</p>
      <select aria-label={extensionLabel} value={selectedContribution?.key ?? ''} onChange={event => setContribution(event.target.value)}>
        <option value="">{t.taskMissing}</option>
        {extensions?.map(item => <option key={item.key} value={item.key}>{item.extension.title} {item.extension.version} · {item.task.id}</option>)}
      </select>
      {selectedContribution && <pre>{selectedContribution.task.commands.join('\n')}</pre>}
      <button type="button" disabled={!selectedContribution || (selectedContribution.task.packages && !pins)}
        onClick={() => selectedContribution && void execute({ action: 'extension', extension: selectedContribution.extension.id, task: selectedContribution.task.id })}>{t.runTask}</button>
    </fieldset>}
    {tools.pairing.notebookTools && notebook !== undefined && <fieldset disabled={disabled}>
      <legend>Jupyter</legend><p>{nb.kernel}</p>
      {notebook ? <p>{nb.cells}: {notebook.length} · Python: {notebook.filter(cell => cell.cell_type === 'code').length}</p> : <p role="alert">{nb.error}</p>}
      <button type="button" disabled={!notebook?.some(cell => cell.cell_type === 'code')} onClick={() => void execute({ action: 'notebook' })}>{nb.run}</button>
    </fieldset>}
    {!tools.pairing.interactivePython && tools.files[0]?.language === 'python' && <fieldset disabled={disabled}>
      <legend>{t.debug}</legend><p>{t.debugHelp}</p>
      <label>{t.line}<input type="number" min={1} max={tools.files[0].source.split('\n').length} value={line} onChange={event => setLine(Number(event.target.value))} /></label>
      <label>{t.steps}<input type="number" min={0} max={5} value={steps} onChange={event => setSteps(Number(event.target.value))} /></label>
      <button type="button" disabled={!Number.isInteger(line) || line < 1 || line > tools.files[0].source.split('\n').length || !Number.isInteger(steps) || steps < 0 || steps > 5}
        onClick={() => void execute({ action: 'debug', line, steps })}>{t.debugRun}</button>
    </fieldset>}
    {running === tools && <><span role="status">{t.waiting}</span><button type="button" onClick={() => {
      active.current?.abort(); active.current = null; setRunning(undefined);
    }}>{t.stop}</button></>}
    {result?.snapshot === tools && <div role="status"><strong>{t.results} · {result.status}</strong><pre>{result.output || t.noOutput}</pre></div>}
    {canAnalyse && <fieldset disabled={busy || running === tools}>
      <legend>{t.lsp}</legend><p>{t.lspHelp}</p>
      <label><input type="checkbox" checked={auto} onChange={event => {
        setManual(undefined); setPermission(event.target.checked ? scope : undefined); setReport(undefined);
      }} />{t.auto}</label>
      <button type="button" onClick={() => { setReport(undefined); setManual({ snapshot: tools }); }}>{t.analyse}</button>
      {report?.snapshot === tools && report.failed && <p role="alert">{t.failed}</p>}
      {rows && <div role="status">
        <p>{t.received}: {reported}/{tools.files.length} {partial && ' · ' + t.incomplete}</p>
        {rows.flatMap(row => row.findings.map((item, index) => <button key={row.index + ':' + index} type="button"
          onClick={() => go(tools.files[row.index]!, item.offset)}>{tools.files[row.index]!.name}:{item.line} · {item.message}</button>))}
      </div>}
    </fieldset>}
  </details>;
}
