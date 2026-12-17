import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { htrCopy } from './htrCopy';
import { profiles, profileOf, regressed } from './htrModel';
import { loadModels, storeModels, handKey, type Choice, type Entry, type Models, type HandModels } from './htrStorage';

interface Session {
  entries: Models;
  loading: boolean; saving: boolean; remember: boolean; failed: boolean;
  toggle(on: boolean): void;
  change(key: string, value: HandModels): void;
}
const Context = createContext<Session | null>(null);

export function HtrSession({ storageKey, children }: { storageKey: string; children: ReactNode }) {
  const [entries, setEntries] = useState<Models>(new Map());
  const [loading, setLoading] = useState(true), [remember, setRemember] = useState(false);
  const [saving, setSaving] = useState(false), [failed, setFailed] = useState(false);
  const revision = useRef<string | undefined>(undefined);
  const queue = useRef(Promise.resolve());
  useEffect(() => {
    let closed = false;
    void loadModels(storageKey).then(saved => {
      if (!closed && saved) {
        revision.current = saved.revision;
        setEntries(saved.entries);
        setRemember(true);
      }
    }).catch(() => { if (!closed) setFailed(true); })
      .finally(() => { if (!closed) setLoading(false); });
    return () => { closed = true; };
  }, [storageKey]);

  function persist(next?: Models) {
    setSaving(true);
    // Keep rapid training / undo / forget actions in order even if the dialog closes.
    const write = queue.current.then(async () => {
      revision.current = await storeModels(storageKey, revision.current, next);
      setFailed(false);
    }).catch(() => {
      setFailed(true);
      setRemember(!!revision.current);
    }).finally(() => { if (queue.current === write) setSaving(false); });
    queue.current = write;
  }
  function toggle(on: boolean) {
    if (loading || saving) return;
    setRemember(on);
    persist(on ? entries : undefined);
  }
  function change(key: string, value: HandModels) {
    if (loading) return;
    const next = new Map(entries);
    if (value.slots.size || value.selected !== 'medieval') next.set(key, value);
    else next.delete(key);
    setEntries(next);
    if (remember) persist(next);
  }
  return <Context.Provider value={{ entries, change, loading, saving, remember, failed, toggle }}>{children}</Context.Provider>;
}

export function useModelStorage() { return useContext(Context)!; }

export function HtrStorageControl({ locale, compact = false }: { locale: string; compact?: boolean }) {
  const { loading, saving, remember, failed, toggle } = useModelStorage();
  const t = htrCopy(locale);
  if (compact && !remember && !failed && !saving) return null;
  return <div>
    <label><input type="checkbox" checked={remember} disabled={loading || saving}
      onChange={event => {
        if (event.target.checked || window.confirm(t.erase)) toggle(event.target.checked);
      }} />{t.remember}</label>
    {failed ? <small role="alert">{t.storageFailed}</small> :
      (!compact || saving) && <small>{loading || saving ? t.wait : remember ? t.local : t.memory}</small>}
  </div>;
}

export function useHtr(hand: string, rtl: boolean) {
  const { entries, change, loading } = useModelStorage();
  const key = handKey(hand, rtl);
  const state = entries.get(key);
  const slots = state?.slots ?? new Map<Choice, Entry>();
  const selected: Choice = state?.selected ?? (rtl ? 'own' : 'medieval');
  return {
    loading, rtl, selected, slots, entry: slots.get(selected),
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
  locale: string; testedPage?: string; count: number; current: number; hand: string;
  session: ReturnType<typeof useHtr>;
  autoInk: boolean; setAutoInk(value: boolean): void;
  run(action: 'start' | 'compare' | 'train' | 'save' | 'evaluate' | File): void;
}
export function HtrControls({ locale, testedPage, count, current, hand, session: { rtl, entry, update, selected, select, slots }, run, autoInk, setAutoInk }: Props) {
  const t = htrCopy(locale), file = useRef<HTMLInputElement>(null);
  const model = entry?.model, result = entry?.result, check = entry?.check;
  const rate = (errors: number, characters: number) => (errors / characters).toLocaleString(locale,
    { style: 'percent', maximumFractionDigits: 2 }) + ' (' + errors + '/' + characters + ')';
  return <section className="paleo-htr">
    <small>{t.guide}</small>
    <small>{t.dataBoundary}</small>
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
      {check && <>
        <div>{check.source === 'held-out' ? t.heldOut : t.inSample} · {check.lines}{testedPage && <> · <bdi>{testedPage}</bdi></>}</div>
        <div>{t.errorRate} · {check.before !== undefined && <>{rate(check.before, check.characters)} → </>}
          {rate(check.after, check.characters)} · {t.unread} · {check.unread}</div>
      </>}
    </div>}
    {check?.source === 'unavailable' && <strong role="alert">{t.noTest}</strong>}
    {check && regressed(check) && <strong role="alert">{t.worse}</strong>}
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
    <HtrStorageControl locale={locale}/>
    {current > 0 && (model || selected !== 'own') && <div className="paleo-row">
      {selected !== 'own' && <button type="button" onClick={() => run('compare')}>{t.compare} · {current}</button>}
      {model && <button type="button" onClick={() => run('evaluate')}>{t.evaluate} · {current}</button>}
      <small>{t.caution}</small>
    </div>}
  </section>;
}
