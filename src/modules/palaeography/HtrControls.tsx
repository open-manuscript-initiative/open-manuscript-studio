import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { htrCopy } from './htrCopy';
import type { HtrModel } from './htrModel';

interface Entry {
  model: HtrModel;
  prior?: HtrModel;
  result?: { exact: number; used: number; skipped: number };
}
interface Session {
  entries: Map<string, Entry>;
  change(key: string, value?: Entry): void;
}
const Context = createContext<Session | null>(null);

// This provider belongs to one open research workspace. Closing the workspace
// releases both the checkpoints and undo copies. Project JSON stays unchanged.
export function HtrSession({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState(new Map<string, Entry>());
  function change(key: string, value?: Entry) {
    setEntries(current => {
      const next = new Map(current);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
  }
  return <Context.Provider value={{ entries, change }}>{children}</Context.Provider>;
}

export function useHtr(hand: string, rtl: boolean) {
  const { entries, change } = useContext(Context)!;
  const key = JSON.stringify([hand, rtl]);
  return { rtl, entry: entries.get(key), hands: [...entries.values()].map(e => e.model.hand),
    update: (value?: Entry) => change(key, value) };
}

interface Props {
  locale: string; count: number; current: number; hand: string;
  session: ReturnType<typeof useHtr>;
  autoInk: boolean; setAutoInk(value: boolean): void;
  run(action: 'latin' | 'train' | 'save' | 'evaluate' | File): void;
}
export function HtrControls({ locale, count, current, hand, session: { rtl, entry, update }, run, autoInk, setAutoInk }: Props) {
  const t = htrCopy(locale), file = useRef<HTMLInputElement>(null);
  const model = entry?.model, result = entry?.result;
  return <section className="paleo-htr">
    <small>{t.guide}</small>
    {!rtl && !model && <div className="paleo-row">
      <button type="button" disabled={!hand} onClick={() => run('latin')}>{t.startLatin}</button>
      <small>{t.latinHint}</small>
    </div>}
    {model?.version === 2 && <>
      <strong>{t.latin}</strong>
      <small>{t.latinHint} · HTRomance / BnF · CC BY 4.0</small>
      <label><input type="checkbox" checked={autoInk} onChange={e => setAutoInk(e.target.checked)}/>{t.autoInk}</label>
    </>}
    <div className="paleo-row"><strong>{t.count} · {count}</strong>
      <button type="button" disabled={!count} onClick={() => run('train')}>{model ? t.more : t.train}</button>
      {entry?.prior && <button type="button" onClick={() => update({ model: entry.prior! })}>{t.undo}</button>}
    </div>
    {model && <div role="status">
      <bdi>{model.hand}</bdi> · {t.round} · {model.rounds} · {t.symbols} · {model.alphabet.length}
      {result && <div>{t.exact} · {result.exact}/{result.used} · {t.skipped} · {result.skipped}</div>}
    </div>}
    <div className="paleo-row">
      <input ref={file} type="file" hidden accept=".json,application/json" aria-label={t.load} onChange={e => {
        const input = e.target.files?.[0]; e.target.value = '';
        if (input && (!model || window.confirm(t.replace))) run(input);
      }}/>
      <button type="button" disabled={!hand} onClick={() => file.current?.click()}>{t.load}</button>
      {model && <>
        <button type="button" onClick={() => run('save')}>{t.save}</button>
        <button type="button" onClick={() => { if (window.confirm(t.confirm)) update(); }}>{t.forget}</button>
      </>}
    </div>
    <small>{t.memory}</small>
    {model && current > 0 && <div className="paleo-row">
      <button type="button" onClick={() => run('evaluate')}>{t.evaluate} · {current}</button>
      <small>{t.caution}</small>
    </div>}
  </section>;
}
