import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { htrCopy } from './htrCopy';
import { profiles, profileOf, type HtrModel, type HtrProfile } from './htrModel';

interface Entry {
  model: HtrModel;
  prior?: HtrModel;
  result?: { exact: number; used: number; skipped: number };
}
type Choice = HtrProfile | 'own';
interface HandModels {
  selected: Choice;
  slots: Map<Choice, Entry>;
}
interface Session {
  entries: Map<string, HandModels>;
  change(key: string, value: HandModels): void;
}
const Context = createContext<Session | null>(null);

// This provider belongs to one open research workspace. Closing the workspace
// releases both the checkpoints and undo copies. Project JSON stays unchanged.
export function HtrSession({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState(new Map<string, HandModels>());
  function change(key: string, value: HandModels) {
    setEntries(current => {
      const next = new Map(current);
      if (value.slots.size || value.selected !== 'medieval') next.set(key, value);
      else next.delete(key);
      return next;
    });
  }
  return <Context.Provider value={{ entries, change }}>{children}</Context.Provider>;
}

export function useHtr(hand: string, rtl: boolean) {
  const { entries, change } = useContext(Context)!;
  const key = JSON.stringify([hand, rtl]);
  const state = entries.get(key);
  const slots = state?.slots ?? new Map<Choice, Entry>();
  const selected: Choice = state?.selected ?? (rtl ? 'own' : 'medieval');
  return {
    rtl, selected, slots, entry: slots.get(selected),
    hands: [...entries.values()].flatMap(e => [...e.slots.values()].map(item => item.model.hand)),
    select: (choice: Choice) => change(key, { selected: choice, slots }),
    update(value?: Entry) {
      // Switching readers never discards another reader's corrections or undo copy.
      const target = value ? profileOf(value.model) ?? 'own' : selected;
      const next = new Map(slots);
      if (value) next.set(target, value);
      else next.delete(target);
      change(key, { selected: target, slots: next });
    },
  };
}

interface Props {
  locale: string; count: number; current: number; hand: string;
  session: ReturnType<typeof useHtr>;
  autoInk: boolean; setAutoInk(value: boolean): void;
  run(action: 'start' | 'compare' | 'train' | 'save' | 'evaluate' | File): void;
}
export function HtrControls({ locale, count, current, hand, session: { rtl, entry, update, selected, select, slots }, run, autoInk, setAutoInk }: Props) {
  const t = htrCopy(locale), file = useRef<HTMLInputElement>(null);
  const model = entry?.model, result = entry?.result;
  return <section className="paleo-htr">
    <small>{t.guide}</small>
    {!rtl && <label>{t.reader}
      <select value={selected} disabled={!hand} onChange={event => select(event.target.value as Choice)}>
        {([...profiles, 'own'] as const).map(key => {
          const saved = slots.get(key);
          return <option key={key} value={key}>{t.names[key]}{saved ? ' · ' + t.round + ' ' + saved.model.rounds : ''}</option>;
        })}
      </select>
    </label>}
    {selected !== 'own' && <>
      <small>{t.hints[selected]}</small>
      {!model && <div className="paleo-row">
        <button type="button" disabled={!hand} onClick={() => run('start')}>{t.start[selected]}</button>
      </div>}
    </>}
    {!rtl && selected !== 'own' && <label>
      <input type="checkbox" checked={autoInk} onChange={e => setAutoInk(e.target.checked)}/>{t.autoInk}
    </label>}
    <div className="paleo-row"><strong>{t.count} · {count}</strong>
      {(model || selected === 'own') &&
        <button type="button" disabled={!count} onClick={() => run('train')}>{model ? t.more : t.train}</button>}
      {entry?.prior && <button type="button" onClick={() => update({ model: entry.prior! })}>{t.undo}</button>}
    </div>
    {model && <div role="status">
      <bdi>{model.hand}</bdi> · {t.round} · {model.rounds} · {t.symbols} · {model.alphabet.length}
      {result && <div>{t.exact} · {result.exact}/{result.used} · {t.skipped} · {result.skipped}</div>}
    </div>}
    <div className="paleo-row">
      <input ref={file} type="file" hidden accept=".json,application/json" aria-label={t.load} onChange={e => {
        const input = e.target.files?.[0]; e.target.value = '';
        if (input) run(input);
      }}/>
      <button type="button" disabled={!hand} onClick={() => file.current?.click()}>{t.load}</button>
      {model && <>
        <button type="button" onClick={() => run('save')}>{t.save}</button>
        <button type="button" onClick={() => { if (window.confirm(t.confirm)) update(); }}>{t.forget}</button>
      </>}
    </div>
    <small>{t.memory}</small>
    {current > 0 && (model || selected !== 'own') && <div className="paleo-row">
      {selected !== 'own' && <button type="button" onClick={() => run('compare')}>{t.compare} · {current}</button>}
      {model && <button type="button" onClick={() => run('evaluate')}>{t.evaluate} · {current}</button>}
      <small>{t.caution}</small>
    </div>}
  </section>;
}
