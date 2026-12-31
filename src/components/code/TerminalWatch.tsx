import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { syncCopy } from '../../i18n/terminalSync';
import { watchedChanges, type Draft } from './runtime/terminalChanges';
import type { FileSync } from './runtime/terminalFiles';

export function useTerminalWatch(sync: FileSync, files: Draft[], paused: boolean) {
  const { watch } = sync;
  const latest = useRef(files);
  useLayoutEffect(() => { latest.current = files; }, [files]);
  const [enabled, setEnabled] = useState(watch?.enabled ?? false);
  const [result, update] = useState<ReturnType<typeof watchedChanges> | 'failed'>();
  useEffect(() => {
    if (!enabled || !watch || paused) return;
    const poll = watch.poll;
    let timer: ReturnType<typeof setTimeout>;
    let disposed = false, checking = false;
    function schedule() {
      clearTimeout(timer);
      if (document.hidden || disposed || checking) return;
      void check();
    }
    async function check() {
      checking = true;
      try {
        const observed = await poll();
        if (observed && !disposed && !document.hidden) update(watchedChanges(sync, latest.current, observed));
      } catch {
        if (!disposed) update('failed');
      } finally {
        checking = false;
        if (!disposed && !document.hidden) timer = setTimeout(schedule, 5000);
      }
    }
    document.addEventListener('visibilitychange', schedule);
    schedule();
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [enabled, watch, paused, sync]);
  function toggle() {
    if (!watch) return;
    watch.enabled = !enabled;
    setEnabled(watch.enabled);
    update(undefined);
  }
  return { result, enabled, toggle };
}

export function TerminalWatch({ status, lang, disabled, compare }: {
  status: ReturnType<typeof useTerminalWatch>; lang: string; disabled: boolean; compare: (path: string) => void;
}) {
  const t = syncCopy(lang);
  const { result, enabled, toggle } = status;
  return <section className="terminal-watch">
    <label><input type="checkbox" checked={enabled} onChange={toggle} /> {t.watch}</label>
    {enabled && <small>{t.watchHint}</small>}
    {enabled && <div role="status">{!result ? t.checking : result === 'failed' ? t.watchFailed :
      result.differences.length ? t.changes + ' · ' + result.differences.length : t.noChanges}</div>}
    {enabled && result && result !== 'failed' && <>
      {result.truncated && <p>{t.partial}</p>}
      {result.differences.length > 0 && <div className="terminal-changes">
        {result.differences.map(({ name, kind }) => <div key={name} className="code-tools">
          <button type="button" disabled={disabled || kind === 'unavailable'} onClick={() => compare(name)} dir="ltr">{name}</button>
          <span>{t[kind]}</span>
        </div>)}
      </div>}
    </>}
  </section>;
}
