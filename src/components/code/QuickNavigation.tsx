import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { SourceUnit } from '../../editor/codeDocument';
import { navigationCopy } from '../../i18n/codeNavigation';
import { searchCopy } from '../../i18n/sourceSearch';
import { CheckSession } from './checks/workerSession';
import { withinBudget } from './checks/project';
import { choices, lineOffset, type Choice, type Mode, type Outline } from './navigation';

type Props = {
  lang: string; files: SourceUnit[]; initial: Mode; close: () => void;
  open: (id: string, selection?: { from: number; to: number }) => void;
};

export function QuickNavigation({ lang, files, initial, close, open }: Props) {
  const copy = navigationCopy(lang);
  const search = searchCopy(lang);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const selected = useRef<HTMLLIElement>(null);
  const list = useId();
  const [mode, setMode] = useState(initial);
  const [query, filter] = useState('');
  const [invalid, warn] = useState(false);
  const [active, select] = useState(0);
  const scope = useMemo(() => mode === 'local' ? files.slice(0, 1) : files, [mode, files]);
  const available = mode === 'files' || withinBudget(scope);
  const [index, publish] = useState<{ scope: SourceUnit[]; result?: Outline }>();
  const ready = index?.scope === scope;
  const outline = ready && mode !== 'files' ? index.result : undefined;
  const rows = useMemo(() => mode === 'files' || outline ? choices(scope, outline, query) : [],
    [mode, scope, outline, query]);
  const count = Math.min(rows.length, 100);

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    input.current?.focus();
    return () => modal.close();
  }, []);
  useLayoutEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }); }, [active, rows]);
  useEffect(() => {
    if (mode === 'files' || !available) return;
    const controller = new AbortController();
    const session = new CheckSession(false);
    session.outline(scope.map(({ name, source, language }) => ({ name, source, language })), controller.signal)
      .then(result => {
        if (!controller.signal.aborted) publish({ scope, result });
        session.dispose();
      });
    return () => { controller.abort(); session.dispose(); };
  }, [scope, mode, available]);

  // Close the nested modal before restoring editor focus. While it is open
  // the browser treats both CodeMirror panes as inert.
  function dismiss() {
    dialog.current?.close();
    close();
  }
  function choose({ index, line, column, item }: Choice) {
    const file = scope[index]!;
    let selection;
    if (item) selection = { from: item.from, to: item.to };
    else if (line !== undefined) {
      const pos = lineOffset(file.source, line, column ?? 1);
      if (pos === undefined) return warn(true);
      selection = { from: pos, to: pos };
    }
    dialog.current?.close();
    open(file.id, selection);
  }
  function change(value: string) {
    filter(value);
    warn(false);
    select(0);
  }
  const status = !available ? search.size : mode !== 'files' && !ready ? search.loading :
    mode !== 'files' && !outline ? search.failed : !count ? copy.empty : search.matches + ' · ' + rows.length;
  return <dialog className="code-quick" ref={dialog} aria-label={copy.title}
    onCancel={event => { event.stopPropagation(); event.preventDefault(); dismiss(); }}
    onKeyDown={event => event.stopPropagation()}>
    <header>
      {(['files', 'local', 'project'] as const).map(key =>
        <button type="button" key={key} aria-pressed={key === mode} onClick={() => {
          change(''); setMode(key); input.current?.focus();
        }}>{copy[key]}</button>)}
      <button type="button" aria-label={search.close} onClick={dismiss}><X size={16} /></button>
    </header>
    <input ref={input} role="combobox" aria-controls={list} aria-expanded={true} aria-autocomplete="list"
      aria-activedescendant={active < count ? list + active : undefined} aria-label={copy.query}
      placeholder={mode === 'files' ? copy.path : copy.symbol} value={query} autoComplete="off" spellCheck={false}
      maxLength={256} onChange={event => change(event.target.value)} onKeyDown={event => {
        if (event.nativeEvent.isComposing || !count) return;
        if (event.key === 'Enter' && rows[active]) { event.preventDefault(); choose(rows[active]); }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          warn(false);
          select((active + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
        }
      }} />
    <div role="status">{invalid ? copy.invalid : status} {outline?.partial && copy.partial} {rows.length > count && copy.more}</div>
    <ul role="listbox" aria-label={copy[mode]} id={list}>
      {rows.slice(0, count).map((row, i) => <li key={i} id={list + i} role="option" aria-selected={active === i}
        ref={active === i ? selected : undefined} onClick={() => choose(row)}>
        <strong>{row.item?.owner && row.item.owner + '.'}{row.title}</strong>
        {row.item ? <span>{copy[row.item.kind]} · {scope[row.index]!.name}:{row.item.line}</span> :
          row.line !== undefined && <span>{row.line}:{row.column}</span>}
      </li>)}
    </ul>
    {mode !== 'files' && <footer>{copy.support}</footer>}
  </dialog>;
}
