import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SourceUnit } from '../../editor/codeDocument';
import { connectTools, type Pairing } from './runtime/toolchain';
import { memberLanguages, memberTarget } from './apiMembers';
import { inspectApi, observationFile, observationMarkdown, readObservations, type Inspection } from './apiInspection';
import { docSymbols, documentationSources, uniqueFile } from './documentation';

const labels = {
  hu: {
    target: 'Kiválasztott név',
    title: 'Szemantikus API-vizsgálat',
    file: 'Vizsgált fájl',
    cursor: 'Helyezd a kurzort egy névre a forrásban.',
    extra: 'További bemenetek',
    editor: 'Vizsgálat a böngészőben',
    server: 'Helyi nyelvi kiszolgáló lekérdezése',
    range: 'Vizsgálat helye',
    single: 'Kurzor',
    batch: 'Deklarációk',
    project: 'Az összes kijelölt fájl deklarációi',
    key: 'Helyi párosítási kulcs',
    pair: 'Párosítás',
    disconnect: 'Leválasztás',
    help: 'Az elemzés nem futtatja a forrást. A WASM-próba helyben fut. A helyi eszközök a vizsgált fájlt és a kijelölt bemeneteket kapják meg. Csak megbízható kódot futtass. A megfigyelés egyetlen futásra érvényes.',
    types: 'Futtatás a kurzornál lévő változó típusának vizsgálatához',
    imports: 'Futtatás a dinamikus importok vizsgálatához',
    stale: 'A korábbi megfigyelések elavultak. Mentéskor új jegyzőkönyv készül.',
    append: 'Korábbi érvényes megfigyelések megtartása',
    fail: 'A vizsgálat nem végezhető el. Ellenőrizd a kijelölést, a fájlokat és a helyi eszközöket.',
    members: 'Futtatás a kurzornál lévő modulváltozó tagjainak lekérdezéséhez (WASM)',
    cancel: 'Vizsgálat megszakítása',
    busy: 'Vizsgálat folyamatban…',
  },
  en: {
    target: 'Selected name',
    title: 'Semantic API inspection',
    file: 'Entry file',
    cursor: 'Place the cursor on a name in the source.',
    extra: 'Additional inputs',
    editor: 'Inspect in browser',
    server: 'Query local language server',
    range: 'Inspect at',
    single: 'Cursor',
    batch: 'Declarations',
    project: 'Declarations in all selected files',
    key: 'Local pairing key',
    pair: 'Pair',
    disconnect: 'Disconnect',
    help: 'Browser inspection only analyses code. Local tools receive the entry and checked inputs. Run only trusted code. Observations describe a single run.',
    types: 'Run to observe variable types at cursor',
    imports: 'Run to observe dynamic imports',
    stale: 'Previous observations are stale. Saving will start a new report.',
    append: 'Keep earlier current observations',
    fail: 'Inspection unavailable. Check the selection, inputs and local tools.',
    members: 'Run to inspect members of module variable at cursor (WASM)',
    cancel: 'Cancel inspection',
    busy: 'Inspecting…',
  },
  de: {
    target: 'Ausgewählter Name',
    title: 'Semantische API-Analyse',
    file: 'Einstiegsdatei',
    cursor: 'Cursor auf einen Namen im Quelltext setzen.',
    extra: 'Weitere Eingaben',
    editor: 'Im Browser analysieren',
    server: 'Lokalen Sprachserver abfragen',
    range: 'Position',
    single: 'Cursor',
    batch: 'Deklarationen',
    project: 'Deklarationen aller ausgewählten Dateien',
    key: 'Lokaler Kopplungsschlüssel',
    pair: 'Koppeln',
    disconnect: 'Trennen',
    help: 'Der Browser analysiert den Quelltext. Lokale Werkzeuge erhalten die Einstiegsdatei und ausgewählte Eingaben. Nur vertrauenswürdigen Code ausführen. Beobachtungen gelten für einen Lauf.',
    types: 'Zur Typbeobachtung am Cursor ausführen',
    imports: 'Zur Beobachtung dynamischer Importe ausführen',
    stale: 'Frühere Beobachtungen sind veraltet. Beim Speichern wird ein neuer Bericht erstellt.',
    append: 'Gültige Beobachtungen behalten',
    fail: 'Analyse nicht verfügbar. Auswahl, Eingaben und lokale Werkzeuge prüfen.',
    members: 'Mitgliedernamen der Modulvariable am Cursor ermitteln (WASM ausführen)',
    cancel: 'Analyse abbrechen',
    busy: 'Analyse läuft…',
  },
};
type Props = {
  files: SourceUnit[];
  locale: string;
  initial?: string;
  check: () => void;
  propose: (name: string, text: string) => void;
};
// Textareas normalize CRLF, while the language tools take source UTF-16 offsets.
function sourceOffset(source: string, pos: number) {
  if (!source.includes('\r')) return pos;
  let i = 0;
  for (let n = 0; n < pos && i < source.length; n++) i += source.startsWith('\r\n', i) ? 2 : 1;
  return i;
}

export function ApiInspectionPanel({ files, locale, initial, check, propose }: Props) {
  const copy = locale.startsWith('hu') ? labels.hu : locale.startsWith('de') ? labels.de : labels.en;
  const inputs = useMemo(() => documentationSources(files), [files]);
  const rows = useMemo(() => {
    const previous = uniqueFile(files, observationFile);
    try {
      return previous ? readObservations(inputs, previous.source) : [];
    } catch {
      return undefined;
    }
  }, [files, inputs]);
  const choices = inputs.filter(f => !['text', 'markdown', 'json', 'yaml', 'xml'].includes(f.language));
  const [name, choose] = useState(initial);
  const file = choices.find(f => f.name === name) ?? choices[0];
  const [selected, include] = useState<string[]>([]);
  const [position, setPosition] = useState(0);
  const [start, selectRange] = useState(-1);
  const [pairing, pair] = useState<Pairing>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [append, setAppend] = useState(true);
  const cursor = useRef<HTMLTextAreaElement>(null),
    key = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    include([]);
    setPosition(cursor.current?.selectionStart ?? 0);
    selectRange(-1);
    setError(false);
    setAppend(true);
    return () => {
      active.current?.abort();
    };
  }, [files]);
  if (!file) return null;
  const entry = file;
  const target = memberTarget(entry, sourceOffset(entry.source, position));
  const symbols = docSymbols(file);
  const offsets = symbols.partial ? [] : [...new Set(symbols.entries.map(row => row.offset))];
  async function run(mode: Inspection | 'pair') {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError(false);
    try {
      check();
      if (mode === 'pair') {
        const value = key.current!.value;
        key.current!.value = '';
        const result = await connectTools(value, controller.signal);
        check();
        controller.signal.throwIfAborted();
        pair(result);
      } else {
        const pos = cursor.current!.selectionStart;
        const offset = sourceOffset(entry.source, pos);
        if (mode === 'members' && (!target || target !== memberTarget(entry, offset))) throw Error('Target changed');
        const positions =
          start < 0 || mode === 'imports' || mode === 'types' ? [offset] : offsets.slice(start, start + 64);
        const project = [entry, ...inputs.filter(f => f !== entry && selected.includes(f.name))];
        const facts: string[] = [];
        if (start === -2 && (mode === 'editor' || mode === 'server')) {
          for (const current of project.filter(unit => choices.includes(unit))) {
            const report = docSymbols(current);
            if (report.partial) throw Error('Partial index');
            const batch = [...new Set(report.entries.map(row => row.offset))];
            if (mode === 'server' && !pairing?.servers.includes(current.language)) {
              facts.push(current.name + ' · unsupported by paired server');
              continue;
            }
            if (!batch.length) facts.push(current.name + ' · no indexed declarations');
            for (let i = 0; i < batch.length; i += 64) {
              check();
              controller.signal.throwIfAborted();
              const ordered = [current, ...project.filter(f => f !== current)];
              facts.push(...(await inspectApi(ordered, mode, batch.slice(i, i + 64), controller.signal, pairing)));
              if (facts.length > 1024) throw Error('API report limit');
            }
          }
        } else facts.push(...(await inspectApi(project, mode, positions, controller.signal, pairing)));
        check();
        controller.signal.throwIfAborted();
        propose(observationFile, observationMarkdown(inputs, [...(append && rows ? rows : []), ...facts]));
      }
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      active.current = null;
      setPending(false);
    }
  }
  return (
    <details className="api-inspection">
      <summary>{copy.title}</summary>
      <p>{copy.help}</p>
      <fieldset disabled={pending}>
        <label>
          {copy.file}
          <select
            value={entry.name}
            onChange={e => {
              choose(e.target.value);
              setPosition(0);
              selectRange(-1);
              include([]);
            }}
          >
            {choices.map(f => (
              <option key={f.id}>{f.name}</option>
            ))}
          </select>
        </label>
        <label>
          {copy.cursor}
          <textarea
            key={entry.id}
            rows={7}
            ref={cursor}
            spellCheck={false}
            readOnly
            value={entry.source}
            onSelect={event => setPosition(event.currentTarget.selectionStart)}
            onClick={event => setPosition(event.currentTarget.selectionStart)}
            onKeyDown={event => {
              // Chromium does not move a read-only caret with unmodified arrows.
              if (event.altKey || event.shiftKey || event.nativeEvent.isComposing) return;
              const el = event.currentTarget;
              const { selectionStart: left, selectionEnd: right, value } = el;
              const whole = event.ctrlKey || event.metaKey;
              let next: number;
              if (event.key === 'Home') next = whole || left === 0 ? 0 : value.lastIndexOf('\n', left - 1) + 1;
              else if (event.key === 'End') {
                const end = value.indexOf('\n', right);
                next = whole || end < 0 ? value.length : end;
              } else if (!whole && event.key === 'ArrowRight') {
                next = left !== right ? right : right + ((value.codePointAt(right) ?? 0) > 0xffff ? 2 : 1);
              } else if (!whole && event.key === 'ArrowLeft') {
                next = left !== right ? left : left - (/[\uDC00-\uDFFF]/.test(value.charAt(left - 1)) ? 2 : 1);
              } else return;
              event.preventDefault();
              next = Math.max(0, Math.min(next, value.length));
              el.setSelectionRange(next, next);
              setPosition(next);
            }}
          />
        </label>
        <details>
          <summary>
            {copy.extra} ({selected.length})
          </summary>
          {inputs
            .filter(f => f !== entry)
            .map(f => (
              <label key={f.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(f.name)}
                  onChange={e => include(e.target.checked ? [...selected, f.name] : selected.filter(n => n !== f.name))}
                />
                {f.name}
              </label>
            ))}
        </details>
        <label>
          {copy.range}
          <select value={start} onChange={e => selectRange(Number(e.target.value))}>
            <option value={-1}>{copy.single}</option>
            <option value={-2}>{copy.project}</option>
            {offsets.map(
              (_, i) =>
                i % 64 === 0 && (
                  <option key={i} value={i}>
                    {copy.batch} {i + 1}–{Math.min(i + 64, offsets.length)}
                  </option>
                )
            )}
          </select>
        </label>
        {!rows && <p className="notice">{copy.stale}</p>}
        {!!rows?.length && (
          <label>
            <input type="checkbox" checked={append} onChange={e => setAppend(e.target.checked)} />
            {copy.append}
          </label>
        )}
        <button type="button" onClick={() => run('editor')}>
          {copy.editor}
        </button>
        {memberLanguages.some(id => id === entry.language) && (
          <>
            {start === -1 && (
              <span aria-live="polite">
                {copy.target} · {target ?? '—'}
              </span>
            )}
            <button type="button" disabled={start !== -1 || !target} onClick={() => run('members')}>
              {copy.members}
            </button>
          </>
        )}
        {!pairing ? (
          <div className="row">
            <label>
              {copy.key}
              <input type="password" ref={key} maxLength={64} autoComplete="off" />
            </label>
            <button type="button" onClick={() => run('pair')}>
              {copy.pair}
            </button>
          </div>
        ) : (
          <>
            <p>{pairing.imageId}</p>
            <div className="row">
              <button type="button" onClick={() => pair(undefined)}>
                {copy.disconnect}
              </button>
              <button
                type="button"
                disabled={start !== -2 && !pairing.servers.includes(entry.language)}
                onClick={() => run('server')}
              >
                {copy.server}
              </button>
              {pairing.observationServers?.includes(entry.language) && (
                <button type="button" disabled={start !== -1} onClick={() => run('types')}>
                  {copy.types}
                </button>
              )}
              {pairing.importLanguages?.includes(entry.language) && (
                <button type="button" disabled={start !== -1} onClick={() => run('imports')}>
                  {copy.imports}
                </button>
              )}
            </div>
          </>
        )}
      </fieldset>
      {pending && (
        <>
          <p role="status">{copy.busy}</p>
          <button type="button" onClick={() => active.current?.abort()}>
            {copy.cancel}
          </button>
        </>
      )}
      {error && <p role="alert">{copy.fail}</p>}
    </details>
  );
}
