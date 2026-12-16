import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpenText, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import type { Copy } from './copy';
import { draftCopy } from './draftCopy';
import { DraftReview } from './DraftReview';
import { startDraft } from './lineDraft';
import { lineKeys, matchLine, MAX_LINE_KEYS } from './lineMatching';
import type { InkPage } from './matching';
import type { PageInfo, Project, TranscriptLine } from './model';
import { sourceLabel } from './pdfPage';
import { searchPage, type Scan } from './recognition';
import { Detail } from './ScanBoard';
import type { SourceFile } from './specimenImages';

interface Props {
  project: Project; page: PageInfo; line: TranscriptLine; scan: Scan; ink: InkPage;
  c: Copy; preferred: string; sourceFile: SourceFile; close(): void; insert(text: string): void;
}

const batch = 24;
export function LineDraftDialog({ project, page, line, scan, ink, c, preferred, sourceFile, close, insert }: Props) {
  const title = useId(), t = draftCopy(c.locale);
  const dialog = useRef<HTMLDialogElement>(null), task = useRef<AbortController | null>(null);
  const pages = useMemo(() => new Map(project.pages.map(p => [p.sha256, p])), [project.pages]);
  const keys = useMemo(() => lineKeys(project, line.hand, preferred), [project, line.hand, preferred]);
  const [selected, setSelected] = useState(() => (keys.length > MAX_LINE_KEYS ? keys.slice(0, 1) : keys).map(k => k.id));
  const [filter, setFilter] = useState(''), [offset, setOffset] = useState(0);
  const [rtl, setRtl] = useState(false), [progress, setProgress] = useState<number>();
  const [message, setMessage] = useState(''), [draft, setDraft] = useState<ReturnType<typeof startDraft>>();
  const [dirty, setDirty] = useState(false);
  const busy = progress !== undefined;
  const chosen = keys.filter(k => selected.includes(k.id));
  const fold = (s: string) => s.normalize('NFC').toLocaleLowerCase(c.locale);
  const needle = fold(filter.trim());
  const filtered = !needle ? keys : keys.filter(k =>
    [k.literal, k.expanded, k.variant, c[k.kind ?? 'unclassified'], sourceLabel(pages.get(k.page)!)]
      .some(value => value && fold(value).includes(needle)));

  useLayoutEffect(() => {
    const target = dialog.current!;
    target.showModal();
    return () => { task.current?.abort(); target.close(); };
  }, []);
  function leave(back = false) {
    if (dirty && !window.confirm(t.discard)) return;
    if (back) { setDirty(false); setDraft(undefined); }
    else close();
  }
  async function run() {
    if (busy || !selected.length) return;
    const controller = new AbortController();
    task.current = controller;
    setProgress(0); setMessage('');
    try {
      const positions = await matchLine(project, page, line, ink, chosen,
        controller.signal, searchPage, setProgress);
      if (controller.signal.aborted) return;
      if (positions.length) setDraft(startDraft(positions, rtl));
      else setMessage(c.empty);
    } catch { if (!controller.signal.aborted) setMessage(c.failed); }
    finally { if (!controller.signal.aborted) setProgress(undefined); }
  }

  const active = draft?.choices[draft.current].candidate.box;
  const b = line.box;
  return createPortal(<dialog className="paleo-dialog paleo-draft" ref={dialog} aria-labelledby={title}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); leave(); }}>
    <header className="paleo-row"><h2 id={title}><BookOpenText size={19}/>{t.title}</h2>
      <span>{sourceLabel(page)} · {line.hand}</span>
      {draft && <button className="paleo-push" type="button" onClick={() => leave(true)}>{t.again}</button>}
      <button className={draft ? '' : 'paleo-push'} type="button" aria-label={c.close} onClick={() => leave()}><X size={17}/></button>
    </header>
    <div className="paleo-draft-scan">
      <div style={{ width: 110 * b.width / b.height }}>
        <Detail scan={scan} box={b} label={c.original}/>
        {active && <span className="paleo-mark active" style={{ left: (active.x - b.x) * 100 / b.width + '%',
          top: (active.y - b.y) * 100 / b.height + '%', width: active.width * 100 / b.width + '%',
          height: active.height * 100 / b.height + '%' }}/>}
      </div>
    </div>
    {draft ? <DraftReview draft={draft} pages={pages} scan={scan} c={c} line={line} sourceFile={sourceFile}
      insert={insert} change={(update, edited) => { setDraft(update); if (edited) setDirty(true); }}/> : <>
      <div className="paleo-tools paleo-row">
        <label>{c.filter}<input type="search" value={filter} disabled={busy} placeholder={c.filterHint}
          onChange={e => { setFilter(e.target.value); setOffset(0); }}/></label>
        <label><input type="checkbox" checked={rtl} disabled={busy} onChange={e => setRtl(e.target.checked)}/>{t.rtl}</label>
        {filtered.length > batch && <div className="paleo-row paleo-push">
          <button type="button" disabled={!offset} aria-label={c.previous} onClick={() => setOffset(offset - batch)}><ChevronLeft size={15}/></button>
          {offset + 1}–{Math.min(filtered.length, offset + batch)} / {filtered.length}
          <button type="button" disabled={offset + batch >= filtered.length} aria-label={c.next} onClick={() => setOffset(offset + batch)}><ChevronRight size={15}/></button>
        </div>}
      </div>
      <p className="paleo-draft-note">{t.choose}</p>
      {!!chosen.length && (needle || keys.length > batch) && <div className="paleo-row paleo-draft-chosen">
        <small>{c.keys}</small>
        {chosen.map(k => <button key={k.id} type="button" disabled={busy}
          aria-label={[t.unselect, k.literal, c[k.kind ?? 'unclassified'], k.variant].join(' ')}
          onClick={() => setSelected(selected.filter(id => id !== k.id))}>
          <b dir="auto">{k.literal}</b>{k.variant}<X size={12}/></button>)}
      </div>}
      <div className="paleo-draft-keys" key={offset}>
        {!filtered.length && <small>{c.noExamples}</small>}
        {filtered.slice(offset, offset + batch).map(key => {
          const checked = selected.includes(key.id);
          return <label key={key.id}><input type="checkbox" checked={checked}
            disabled={busy || (!checked && selected.length >= MAX_LINE_KEYS)}
            onChange={() => setSelected(checked ? selected.filter(id => id !== key.id) : [...selected, key.id])}/>
            <span><b dir="auto">{key.literal}</b>
              <small>{c[key.kind ?? 'unclassified']} {key.variant} · {sourceLabel(pages.get(key.page)!)}</small></span>
          </label>;
        })}
      </div>
      <footer className="paleo-row">
        <strong>{c.keys} · {selected.length}/{MAX_LINE_KEYS}</strong>
        <button type="button" disabled={busy || !selected.length} onClick={() => setSelected([])}>{t.clear}</button>
        <span role={message === c.failed ? 'alert' : 'status'}>{busy ? c.busy + ' ' + progress + '/' + selected.length : message}</span>
        {busy ? <button className="paleo-push" type="button" onClick={() => {
          task.current?.abort(); setProgress(undefined);
        }}>{c.cancel}</button> :
          <button className="paleo-push paleo-primary" disabled={!selected.length} type="button" onClick={() => void run()}>
            <Search size={15}/>{t.run}</button>}
      </footer>
    </>}
  </dialog>, document.body);
}
