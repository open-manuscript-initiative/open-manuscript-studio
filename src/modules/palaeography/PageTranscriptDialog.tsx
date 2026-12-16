import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft, ChevronRight, FileText, X } from 'lucide-react';
import { newWorkspaceId } from '../disciplineWorkspace';
import type { Copy } from './copy';
import { draftCopy } from './draftCopy';
import { lineCopy } from './lineCopy';
import { singleLine } from './lineDraft';
import type { InkPage } from './matching';
import { MAX_LINE_LENGTH, type PageInfo, type Project, type TranscriptLine } from './model';
import { pageCopy } from './pageCopy';
import { locked, meaningful, nextReview, reviewedLines, rowEdit, transcribePage,
  type PageOptions, type PageReview, type ReviewEdit, type ReviewEdits } from './pageTranscription';
import { sourceLabel } from './pdfPage';
import { locateRows, type Scan } from './recognition';
import { Detail } from './ScanBoard';
import { StraightenedDetail } from './StraightenedDetail';
import './pageTranscript.css';

interface Props {
  project: Project; page: PageInfo; scan: Scan; ink: InkPage; hand: string; c: Copy;
  close(): void; apply(lines: TranscriptLine[], focus: string): void;
}

export function PageTranscriptDialog({ project, page, scan, ink, hand, c, close, apply }: Props) {
  const t = pageCopy(c.locale), l = lineCopy(c.locale), title = useId(), list = useId();
  const dialog = useRef<HTMLDialogElement>(null), field = useRef<HTMLTextAreaElement>(null);
  const task = useRef<AbortController | null>(null);
  const count = page.lines?.length ?? 0;
  const keys = useMemo(() => project.readings.filter(r => r.status === 'verified' && r.sample &&
    !r.literal.includes('[…]') && (r.kind === 'word' || r.kind === 'group')), [project.readings]);
  const [settings, setSettings] = useState<PageOptions>(() => {
    const has = (kind: 'group' | 'word') => keys.some(r => r.hand === hand && r.kind === kind);
    return { detect: !count, hand, rtl: false, mode: has('group') && !has('word') ? 'group' : 'word' };
  });
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [notice, setNotice] = useState('');
  const [review, setReview] = useState<PageReview>();
  const [edits, setEdits] = useState<ReviewEdits>({});
  const [active, setActive] = useState(0), [zoom, setZoom] = useState(1);
  const rows = review?.rows ?? [], current = rows[active], line = current?.line;
  const entry = current && rowEdit(current, edits);
  const pending = rows.filter(r => !locked(r) && !rowEdit(r, edits).excluded && !rowEdit(r, edits).verified).length;
  const next = nextReview(rows, edits, active), gap = nextReview(rows, edits, active, true);
  const examples = useMemo(() => {
    const targets = new Set((page.lines ?? []).filter(line => !line.text && !line.verified)
      .map(line => [line.parts?.mode ?? settings.mode, line.hand.trim()].join('/')));
    if (settings.detect) targets.add(settings.mode + '/' + settings.hand.trim());
    return keys.filter(r => targets.has(r.kind + '/' + r.hand));
  }, [page.lines, settings, keys]);
  const strip = line?.strip?.rotation === (page.rotation ?? 0) ? line.strip : undefined;
  const disabled = !current || locked(current) || !!entry.excluded;
  useLayoutEffect(() => {
    const target = dialog.current!;
    target.showModal();
    return () => { task.current?.abort(); target.close(); };
  }, []);
  useLayoutEffect(() => {
    dialog.current?.querySelector('.paleo-page-list [aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
    const pane = dialog.current?.querySelector('.paleo-page-image');
    if (pane) pane.scrollLeft = settings.rtl ? pane.scrollWidth : 0;
  }, [active, review, settings.rtl, zoom]);

  function stop() {
    task.current?.abort(); task.current = null; setProgress(undefined); setNotice(t.stopped);
  }
  function discard() { return !Object.keys(edits).length || window.confirm(t.discard); }
  function exit() { if (discard()) { task.current?.abort(); close(); } }
  async function run() {
    if (task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setNotice(''); setProgress({ done: 0, total: 0 });
    try {
      const result = await transcribePage(project, page, ink, settings, controller.signal, locateRows, newWorkspaceId,
        (done, total) => { if (!controller.signal.aborted) setProgress({ done, total }); });
      if (controller.signal.aborted) return;
      if (!result.rows.length) { setNotice(result.limited ? t.limit : l.noRows); return; }
      setActive(Math.max(0, nextReview(result.rows, {}, -1))); setReview(result);
    } catch { if (!controller.signal.aborted) setNotice(c.failed); }
    finally { if (task.current === controller) { task.current = null; setProgress(undefined); } }
  }
  function edit(patch: Partial<ReviewEdit>) {
    const updated = { ...edits, [line.id]: { text: entry.text, verified: entry.verified, excluded: entry.excluded, ...patch } };
    setEdits(updated);
    return updated;
  }
  function verify() {
    if (disabled || entry.verified || !meaningful(entry.text)) return;
    const index = nextReview(rows, edit({ verified: true }), active);
    if (index >= 0) { setActive(index); requestAnimationFrame(() => field.current?.focus()); }
  }
  function accept() {
    const lines = reviewedLines(rows, edits);
    const first = nextReview(rows, edits, -1);
    const focus = first >= 0 ? rows[first].line.id : lines.find(r => r.id === line.id)?.id ?? lines[0]?.id;
    apply(lines, focus ?? '');
  }

  return createPortal(<dialog className="paleo-dialog paleo-page" ref={dialog} aria-labelledby={title}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); exit(); }}>
    <header className="paleo-row"><h2 id={title}><FileText size={18}/>{t.title}</h2>
      <span>{sourceLabel(page)}</span>
      <button type="button" className="paleo-push" aria-label={c.close} onClick={exit}><X size={16}/></button>
    </header>
    {progress ? <div className="paleo-page-setup">
      <strong role="status">{t.running} · {progress.done}/{progress.total || '…'}</strong>
      <progress aria-label={t.running} value={progress.total ? progress.done : undefined} max={progress.total || 1}/>
      <button type="button" onClick={stop}>{t.stop}</button>
    </div> : !review ? <div className="paleo-page-setup">
      <p>{t.intro}</p>
      <div className="paleo-row"><strong>{t.frames} · {count}</strong>
        <label><input type="checkbox" checked={settings.detect} disabled={!count}
          onChange={e => setSettings({ ...settings, detect: e.target.checked })}/>{t.detect}</label>
      </div>
      {settings.detect && <label>{t.hand}<input list={list} maxLength={120} value={settings.hand}
        onChange={e => setSettings({ ...settings, hand: e.target.value })}/></label>}
      <datalist id={list}>{[...new Set(keys.map(r => r.hand))].map(h => <option key={h} value={h}/>)}</datalist>
      <div className="paleo-row">
        <label>{t.mode}<select value={settings.mode} onChange={e => setSettings({ ...settings,
          mode: e.target.value === 'word' ? 'word' : 'group' })}>
          <option value="word">{c.word}</option><option value="group">{c.group}</option>
        </select></label>
        <label><input type="checkbox" checked={settings.rtl} onChange={e => setSettings({ ...settings, rtl: e.target.checked })}/>
          {draftCopy(c.locale).rtl}</label>
      </div>
      <strong>{t.keys} · {examples.length}</strong>
      {!examples.length && (settings.detect || page.lines?.some(line => !line.text)) && <small className="uncertain">{t.teach}</small>}
      <small>{t.guide}</small>
      {notice && <p role="status">{notice}</p>}
      <div className="paleo-row"><button type="button" onClick={exit}>{c.cancel}</button>
        <button type="button" className="paleo-primary" disabled={settings.detect && !settings.hand.trim()}
          onClick={() => void run()}>{t.start}</button></div>
    </div> : <>
      <div className="paleo-row paleo-tools"><strong role="status">{t.remaining} · {pending}/{rows.length}</strong>
        <button type="button" disabled={next < 0 || next === active} onClick={() => setActive(next)}>{t.next}</button>
        <button type="button" disabled={gap < 0 || gap === active} onClick={() => setActive(gap)}>{t.gaps}</button>
        <button type="button" className="paleo-push" onClick={() => {
          if (discard()) { setReview(undefined); setEdits({}); setZoom(1); }
        }}>{t.back}</button>
      </div>
      {review.limited && <small role="alert" className="paleo-notice">{t.limit}</small>}
      <div className="paleo-page-work">
        <section>
          <div className="paleo-row"><strong>{l.line} {active + 1}/{rows.length}</strong><bdi>{line.hand}</bdi>
            <label className="paleo-push">{c.zoom}<select value={zoom} onChange={e => setZoom(+e.target.value)}>
              {[1, 2, 4, 8].map(n => <option key={n} value={n}>{n === 1 ? c.fit : n * 100 + '%'}</option>)}
            </select></label>
          </div>
          <div className="paleo-page-image" dir="ltr">
            <div style={{ width: zoom * 100 + '%' }}>
              {strip ? <StraightenedDetail scan={scan} box={line.box} strip={strip} label={c.excerpt}/> :
                <Detail scan={scan} box={line.box} label={c.excerpt}/>}
              {current.gaps.map(({ left, right }) => <i key={left} aria-hidden="true"
                style={{ left: 100 * left / line.box.width + '%', width: 100 * (right - left) / line.box.width + '%' }}/>)}
            </div>
          </div>
          <small>{current.state === 'draft' ? t.draft + ' · ' + current.matched + '/' + current.total :
            current.state === 'tooLong' ? l.tooLong : current.state === 'hand' ? l.missingHand : t[current.state]}
            {!!current.gaps.length && ' · ' + t.highlight}</small>
          <textarea aria-label={t.review} rows={3} ref={field} dir={settings.rtl ? 'rtl' : 'auto'} spellCheck={false}
            readOnly={disabled || entry.verified} value={entry.text} maxLength={MAX_LINE_LENGTH}
            onChange={e => edit({ text: singleLine(e.target.value), verified: false })}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault(); if (e.ctrlKey || e.metaKey) verify();
              }
            }}/>
          <div className="paleo-row">
            <button type="button" aria-label={l.previous} disabled={!active} onClick={() => setActive(active - 1)}><ChevronLeft size={16}/></button>
            <button type="button" aria-label={l.next} disabled={active + 1 >= rows.length} onClick={() => setActive(active + 1)}><ChevronRight size={16}/></button>
            {!disabled && (entry.verified ? <button type="button" onClick={() => edit({ verified: false })}>{l.reopen}</button> :
              <button type="button" className="paleo-primary" disabled={!meaningful(entry.text)}
                onClick={verify}><Check size={16}/>{l.verify}</button>)}
          </div>
          {!locked(current) && <div className="paleo-row">
            <button type="button" disabled={entry.verified} onClick={() => edit({ excluded: !entry.excluded })}>
              {entry.excluded ? t.restore : t.remove}</button>
            <button type="button" disabled={!Object.hasOwn(edits, line.id) || entry.verified} onClick={() => {
              const next = { ...edits }; delete next[line.id]; setEdits(next);
            }}>{t.reset}</button>
          </div>}
        </section>
        <nav className="paleo-page-list" aria-label={l.lines}>
          {rows.map((row, i) => {
            const item = rowEdit(row, edits);
            const state = item.excluded ? t.excluded : item.verified ? l.done : locked(row) ? t.protected : l.draft;
            return <button key={row.line.id} type="button" aria-current={i === active} onClick={() => setActive(i)}>
              <b>{i + 1}</b><bdi>{item.text || l.empty}</bdi><small className={item.verified ? 'verified' : 'uncertain'}>{state}</small>
            </button>;
          })}
        </nav>
      </div>
      <footer className="paleo-row"><small>{t.save}</small>
        <button type="button" onClick={exit}>{c.cancel}</button>
        <button type="button" className="paleo-primary" onClick={accept}>{t.apply}</button>
      </footer>
    </>}
  </dialog>, document.body);
}
