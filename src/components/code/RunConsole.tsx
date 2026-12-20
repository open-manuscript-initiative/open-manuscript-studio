import { useLayoutEffect, useRef, useState } from 'react';
import { codeEditorCopy } from '../../i18n/codeEditor';
import type { SourceUnit } from '../../editor/codeDocument';
import { readProfiles, toolCopy, type Profile } from './localTools';
import { canAsk, maxInput, maxLine, validInput, type Question } from './runtime/consoleInput';
import { canRun } from './runtime/protocol';
import { liveRun } from './runtime/liveRun';
import type { LocalOutcome } from './runtime/localRun';

export const consoleFile = (file: SourceUnit) => canRun(file.language) && file.language !== 'sql' && file.language !== 'r';
type Props = { storage: string; files: SourceUnit[]; lang: string; busy: boolean; initial: string };

export function RunConsole({ storage, files, lang, busy, initial }: Props) {
  const copy = toolCopy(lang);
  const code = codeEditorCopy(lang);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [error, fail] = useState('');
  const [preset, select] = useState('');
  const options = files.filter(consoleFile);
  const first = options.find(f => f.id === initial) ?? options[0]!;
  const blank = (): Profile => ({ title: '', entry: first.id, language: first.language,
    stdin: '', args: [], interactive: canAsk(first.language) });
  const [form, set] = useState(blank);
  const entry = options.find(f => f.id === form.entry && f.language === form.language);
  const [status, report] = useState<LocalOutcome['status'] | 'running' | 'stopped'>();
  const [output, show] = useState('');
  const [question, wait] = useState<Question>();
  const [reply, type] = useState('');
  const line = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const running = status === 'running';
  const interactive = !!entry && canAsk(entry.language);
  const ready = entry && !!entry.source && validInput(form) && (!form.interactive || interactive);
  const name = form.title.trim();
  const duplicate = name !== preset && profiles.some(p => p.title === name);
  function clear() {
    show(''); wait(undefined); type(''); report(undefined);
  }
  useLayoutEffect(() => {
    try { setProfiles(readProfiles(localStorage.getItem(storage) ?? '[]')); }
    catch { fail(copy.storage); }
  }, [storage, copy]);
  useLayoutEffect(() => {
    clear();
    return () => { active.current?.abort(); active.current = null; };
  }, [files]);
  useLayoutEffect(() => { if (question) line.current?.focus(); }, [question]);
  function change(patch: Partial<Profile>) {
    clear();
    set({ ...form, ...patch });
  }
  function load(title: string) {
    clear();
    select(title);
    set(profiles.find(p => p.title === title) ?? blank());
  }
  function persist(remove: boolean) {
    try {
      const current = readProfiles(localStorage.getItem(storage) ?? '[]');
      if (JSON.stringify(current) !== JSON.stringify(profiles)) return fail(copy.conflict);
      const next = profiles.filter(p => p.title !== (remove ? preset : name));
      if (!remove) next.push({ ...form, title: name });
      if (next.length) localStorage.setItem(storage, JSON.stringify(next));
      else localStorage.removeItem(storage);
      setProfiles(next);
      fail('');
      if (remove) load('');
      else select(name);
    } catch { fail(copy.storage); }
  }
  async function run() {
    if (busy || !entry || !ready || active.current) return;
    clear();
    const controller = new AbortController();
    active.current = controller;
    report('running');
    try {
      const ordered = [entry, ...files.filter(f => f !== entry)];
      const { stdin, args, interactive } = form;
      const result = await liveRun(ordered, { stops: [], watches: [] }, controller.signal,
        () => controller.abort(), { stdin, args, interactive }, q => { show(q.output); wait(q); });
      if (controller.signal.aborted) return;
      show('output' in result ? result.output : '');
      report(result.status);
    } catch { if (!controller.signal.aborted) report('unavailable'); }
    finally {
      if (active.current === controller) { active.current = null; wait(undefined); }
    }
  }
  function answer(value: string | null) {
    question?.answer(value);
    wait(undefined);
    type('');
  }
  return <section className="code-local" aria-label={copy.profiles}>
    <p>{copy.help}</p>
    <fieldset disabled={busy || running}>
      <label>{copy.preset}<select value={preset} onChange={event => load(event.target.value)}>
        <option value="">{copy.fresh}</option>
        {profiles.map(p => <option key={p.title}>{p.title}</option>)}
      </select></label>
      <label>{copy.title}<input maxLength={64} value={form.title} onChange={e => set({ ...form, title: e.target.value })} /></label>
      <label>{copy.start}<select value={entry?.id ?? '__missing'} onChange={event => {
        const target = options.find(f => f.id === event.target.value)!;
        change({ entry: target.id, language: target.language, interactive: canAsk(target.language) && form.interactive });
      }}>
        {!entry && <option disabled value="__missing">—</option>}
        {options.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
      </select></label>
      <label>{copy.params}<textarea rows={2} maxLength={maxInput} value={form.args.join('\n')}
        onChange={e => change({ args: e.target.value ? e.target.value.split('\n') : [] })} /></label>
      <label>{copy.input}<textarea rows={2} maxLength={maxInput} value={form.stdin}
        onChange={e => change({ stdin: e.target.value })} /></label>
      <label><input type="checkbox" checked={form.interactive} disabled={!interactive && !form.interactive}
        onChange={e => change({ interactive: e.target.checked })} />{copy.ask}</label>
      <button type="button" disabled={!ready || !name || duplicate || (preset !== name && profiles.length >= 16)}
        onClick={() => persist(false)}>{copy.save}</button>
      <button type="button" disabled={!preset} onClick={() => persist(true)}>{copy.remove}</button>
    </fieldset>
    {entry && !interactive && <p>{copy.unsupported}</p>}
    {!ready && <p>{copy.limit}</p>}
    {error && <p role="alert">{error}</p>}
    {running ? <button type="button" onClick={() => {
      active.current?.abort(); active.current = null; wait(undefined); type(''); report('stopped');
    }}>{code.stop}</button> :
      <button type="button" disabled={busy || !ready} onClick={run}>{copy.run}</button>}
    {status && <span role="status">{code[status]}</span>}
    {status && !running && <button type="button" onClick={clear}>{copy.reset}</button>}
    {(status || question) && <pre aria-label={copy.output}>{output}{question?.prompt}</pre>}
    {question && <div>
      <label>{copy.answer}<input ref={line} value={reply} autoComplete="off" maxLength={maxLine}
        onChange={e => type(e.target.value)} onKeyDown={e => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); answer(reply); }
        }} /></label>
      <button type="button" onClick={() => answer(reply)}>{copy.send}</button>
      <button type="button" onClick={() => answer(null)}>{copy.end}</button>
    </div>}
  </section>;
}
