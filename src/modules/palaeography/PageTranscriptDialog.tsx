import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft, ChevronRight, FileText, X } from 'lucide-react';
import { newWorkspaceId } from '../disciplineWorkspace';
import type { Copy } from './copy';
import { saveExportBlob } from '../../services/exportFileDelivery';
import { HtrControls, useHtr } from './HtrControls';
import { evaluateLocal, startPretrained, trainLocal } from './htrClient';
import { MODEL_LIMIT, profiles, profileOf, teachingText, validateModel } from './htrModel';
import { htrCopy } from './htrCopy';
import { draftCopy } from './draftCopy';
import { lineCopy } from './lineCopy';
import { letterKey, type LetterMatch } from './letterRecognition';
import { singleLine } from './lineDraft';
import type { InkPage } from './matching';
import { MAX_LINE_LENGTH, type PageInfo, type Project, type TranscriptLine } from './model';
import { orientedSize, toSource, viewScan } from './orientation';
import { pageCopy } from './pageCopy';
import { locked, meaningful, nextReview, reviewedLines, rowEdit, transcribePage,
  type PageOptions, type PageReview, type ReviewEdit, type ReviewEdits } from './pageTranscription';
import { sourceLabel } from './pdfPage';
import type { SourceFile } from './specimenImages';
import { locateRows, openScan, prepareInk, type Scan } from './recognition';
import { Detail } from './ScanBoard';
import { StraightenedDetail } from './StraightenedDetail';
import './pageTranscript.css';

interface Props {
  project: Project; page: PageInfo; scan: Scan; ink: InkPage; hand: string; c: Copy;
  sourceFile: SourceFile; contrast: number;
  close(): void; apply(lines: TranscriptLine[], focus: string): void;
}

export function PageTranscriptDialog({ project, page, scan, ink, hand, c, sourceFile, contrast, close, apply }: Props) {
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
  const [neural, setNeural] = useState(false);
  const h = htrCopy(c.locale), selectedHand = settings.hand.trim();
  const session = useHtr(selectedHand, settings.rtl);
  const model = session.entry?.model;
  const tested = project.pages.find(p => p.sha256 === session.entry?.check?.pageId);
  const [autoInk, setAutoInk] = useState(true);
  const [operation, setOperation] = useState('');
  const [teacher, setTeacher] = useState('');
  const references = useMemo(() => project.pages.filter(p => p.sha256 !== page.sha256 &&
    p.lines?.some(r => r.verified)), [project.pages, page.sha256]);
  const reference = neural || settings.spell ? references.find(p => p.sha256 === teacher) : undefined;
  const eligible = (source?: PageInfo) => source?.lines?.filter(r => teachingText(r, source, selectedHand)).length ?? 0;
  const currentCount = neural ? eligible(page) : 0;
  const [testId, setTestId] = useState<string>();
  const testPages = useMemo(() => neural ? references.filter(p => p !== reference &&
    p.lines?.some(line => teachingText(line, p, selectedHand))) : [], [neural, references, reference, selectedHand]);
  const validation = testId === '' ? undefined : testPages.find(p => p.sha256 === testId) ?? testPages[0];
  const [selected, setSelected] = useState<LetterMatch>();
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
  const teaching = useMemo(() => {
    const hands = new Set((page.lines ?? []).filter(r => !r.text).map(r => r.hand.trim()));
    if (settings.detect) hands.add(settings.hand.trim());
    return project.readings.filter(r => hands.has(r.hand) && (letterKey(r) ||
      r.status === 'verified' && r.kind === 'word' && r.page === page.sha256)).length +
      [...(page.lines ?? []), ...(reference?.lines ?? [])].filter(r => r.verified && hands.has(r.hand.trim())).length;
  }, [page, settings, project.readings, reference]);
  const angle = page.rotation ?? 0;
  const sourceBox = selected && (selected.source.page === page.sha256
    ? toSource(selected.source.box, orientedSize(page, angle), angle) : selected.source.box);
  const strip = line?.strip?.rotation === (page.rotation ?? 0) ? line.strip : undefined;
  const disabled = !current || locked(current) || !!entry.excluded;
  useLayoutEffect(() => {
    const target = dialog.current!;
    target.showModal();
    return () => { task.current?.abort(); target.close(); };
  }, []);
  useLayoutEffect(() => {
    setSelected(undefined);
    dialog.current?.querySelector('.paleo-page-list [aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
    const pane = dialog.current?.querySelector('.paleo-page-image');
    if (pane) pane.scrollLeft = settings.rtl ? pane.scrollWidth : 0;
  }, [active, review, settings.rtl, zoom]);

  function inspect(match: LetterMatch) {
    setSelected(match === selected ? undefined : match);
    const pane = dialog.current?.querySelector('.paleo-page-image');
    if (pane) pane.scrollLeft = pane.scrollWidth * (match.left + match.right) / (2 * line.box.width) - pane.clientWidth / 2;
  }
  async function loadTeachingPage(source: PageInfo, automatic: boolean, signal: AbortSignal) {
    const file = await sourceFile(source, signal);
    signal.throwIfAborted();
    if (!file) return;
    // The local source resolver already authenticates PDF rasters.
    const original = await openScan(file, signal);
    if ((!source.pdf && original.page.sha256 !== source.sha256) ||
        original.page.width !== source.width || original.page.height !== source.height) return;
    const image = source.rotation ? viewScan(original, source.rotation) : original;
    return { page: source, ink: await prepareInk(image, automatic ? 'auto' : contrast, signal) };
  }
  function stop() {
    task.current?.abort(); task.current = null; setProgress(undefined); setNotice(t.stopped);
  }
  function discard() { return !Object.keys(edits).length || window.confirm(t.discard); }
  function exit() { if (discard()) { task.current?.abort(); close(); } }
  async function run(action: 'draft' | 'compare' | 'start' | 'train' | 'save' | 'evaluate' | File = 'draft') {
    if (task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setOperation(action === 'train' ? h.running : action === 'compare' ? h.compare : '');
    setNotice(''); setProgress({ done: 0, total: 0 });
    try {
      const { signal } = controller;
      if (action instanceof File) {
        if (action.size > MODEL_LIMIT) throw new RangeError('Oversized model');
        const imported = validateModel(JSON.parse(await action.text()), selectedHand, settings.rtl);
        signal.throwIfAborted();
        if (!session.slots.has(profileOf(imported) ?? 'own') || window.confirm(h.replace))
          session.update({ model: imported });
        return;
      }
      if (action === 'start') {
        if (settings.rtl || model || !selectedHand || session.selected === 'own') return;
        const base = await startPretrained(selectedHand, session.selected, signal);
        signal.throwIfAborted();
        session.update({ model: base });
        return;
      }
      if (action === 'save' && model) {
        await saveExportBlob(new Blob([JSON.stringify(model)], { type: 'application/json' }),
          (model.version === 2 ? 'omi-htr-' + session.selected + '-' : 'omi-htr-') + model.rounds + '.json', () => signal.throwIfAborted());
        return;
      }
      const automatic = neural && (model?.version === 2 || action === 'compare') && autoInk;
      const workingInk = automatic ? await prepareInk(scan, 'auto', signal) : ink;
      signal.throwIfAborted();
      const score = ({ errors, characters, lines, unread }: Awaited<ReturnType<typeof evaluateLocal>>) => {
        const rate = (errors / characters).toLocaleString(c.locale, { style: 'percent', maximumFractionDigits: 2 });
        return rate + ' (' + errors + '/' + characters + ') · ' + h.unread + ' · ' + unread + '/' + lines;
      };
      if (action === 'compare') {
        // Use exactly the same verified lines, contrast and direction for every
        // unmodified base. No imported or adapted head participates or changes.
        const results: string[] = [];
        for (const profile of profiles) {
          setProgress({ done: results.length, total: profiles.length });
          const measured = await evaluateLocal({ action: 'benchmark', hand: selectedHand, profile, page, ink: workingInk }, signal);
          signal.throwIfAborted();
          results.push(h.names[profile] + ' · ' + score(measured));
        }
        setNotice([h.compare + ' · ' + h.errorRate + ' (CER)', ...results].join('\n'));
        return;
      }
      if (action === 'evaluate' && model) {
        const measured = await evaluateLocal({ action, model, page, ink: workingInk }, signal);
        signal.throwIfAborted();
        const prior = session.entry?.prior;
        if (prior) {
          const previous = await evaluateLocal({ action, model: prior, page, ink: workingInk }, signal);
          signal.throwIfAborted();
          setNotice([h.errorRate + ' (CER)', h.before + ' · ' + score(previous), h.after + ' · ' + score(measured)].join('\n'));
        } else setNotice(h.errorRate + ' (CER) · ' + score(measured));
        return;
      }
      const options = { ...settings };
      if (reference && (!neural || action === 'train')) {
        try {
          options.reference = await loadTeachingPage(reference, automatic, signal);
          if (!options.reference) { setNotice(t.missing); return; }
        } catch { if (!signal.aborted) setNotice(t.missing); return; }
      }
      if (action === 'train') {
        const test = validation ? await loadTeachingPage(validation, automatic, signal).catch(() => undefined) : undefined;
        signal.throwIfAborted();
        const { model: next, check, ...result } = await trainLocal({ action: 'train', hand: selectedHand, validation: test,
          page, ink: workingInk, reference: options.reference, rtl: settings.rtl, previous: model }, signal);
        signal.throwIfAborted();
        if (next && check) session.update({ model: next, prior: model, result,
          check: validation && !test ? { ...check, source: 'unavailable' } : check });
        else setNotice(h.empty);
        return;
      }
      if (neural) {
        if (!model) return;
        options.neural = model;
      }
      const result = await transcribePage(project, page, workingInk, options, controller.signal, locateRows, newWorkspaceId,
        (done, total) => { if (!controller.signal.aborted) setProgress({ done, total }); });
      if (controller.signal.aborted) return;
      if (!result.rows.length) { setNotice(result.limited ? t.limit : l.noRows); return; }
      setActive(Math.max(0, nextReview(result.rows, {}, -1))); setReview(result);
    } catch {
      if (!controller.signal.aborted) setNotice(action instanceof File ? h.invalid :
        action === 'save' ? c.storage : neural ? h.failed : c.failed);
    }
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
      <strong role="status">{progress.total ? (operation || t.running) + ' · ' + progress.done + '/' + progress.total : operation || c.busy}</strong>
      <progress aria-label={operation || t.running} value={progress.total ? progress.done : undefined} max={progress.total || 1}/>
      <button type="button" onClick={stop}>{t.stop}</button>
    </div> : !review ? <div className="paleo-page-setup">
      <p>{t.intro}</p>
      <div className="paleo-row"><strong>{t.frames} · {count}</strong>
        <label><input type="checkbox" checked={settings.detect} disabled={!count}
          onChange={e => setSettings({ ...settings, detect: e.target.checked })}/>{t.detect}</label>
      </div>
      <label className="paleo-page-option"><input type="checkbox" checked={neural} disabled={session.loading}
        onChange={e => { setNeural(e.target.checked); setNotice(''); }}/>{h.option}</label>
      {(settings.detect || neural) && <label>{neural ? h.hand : t.hand}<input list={list} maxLength={120} value={settings.hand}
        onChange={e => { setSettings({ ...settings, hand: e.target.value }); setNotice(''); }}/></label>}
      <datalist id={list}>{[...new Set([...keys.map(r => r.hand), ...session.hands,
        ...project.pages.flatMap(p => p.lines?.map(r => r.hand.trim()) ?? [])])].map(name => <option key={name} value={name}/>)}</datalist>
      <div className="paleo-row">
        {!neural && <label>{t.mode}<select value={settings.mode} onChange={e => setSettings({ ...settings,
          mode: e.target.value === 'word' ? 'word' : 'group' })}>
          <option value="word">{c.word}</option><option value="group">{c.group}</option>
        </select></label>}
        <label><input type="checkbox" checked={settings.rtl} onChange={e => {
          setSettings({ ...settings, rtl: e.target.checked }); setNotice('');
        }}/>
          {draftCopy(c.locale).rtl}</label>
      </div>
      {!neural && <>
        <strong>{t.keys} · {examples.length}</strong>
        <label className="paleo-page-option"><input type="checkbox" checked={!!settings.spell}
          onChange={e => { setSettings({ ...settings, spell: e.target.checked }); setNotice(''); }}/>{t.spell}</label>
      </>}
      {(neural || settings.spell) && !!references.length && <label>{t.teacher}
        <select value={teacher} onChange={e => { setTeacher(e.target.value); setNotice(''); }}>
          <option value="">{t.none}</option>
          {references.map(p => <option key={p.sha256} value={p.sha256}>{sourceLabel(p)}</option>)}
        </select>
      </label>}
      {neural && testPages.length > 0 && <label>{h.validation}
        <select value={validation?.sha256 ?? ''} onChange={e => setTestId(e.target.value)}>
          {testPages.map(p => <option key={p.sha256} value={p.sha256}>{sourceLabel(p)}</option>)}
          <option value="">{h.trainingOnly}</option>
        </select>
      </label>}
      {neural && <HtrControls locale={c.locale} testedPage={tested && sourceLabel(tested)} autoInk={autoInk} setAutoInk={value => { setAutoInk(value); setNotice(''); }} hand={selectedHand} current={currentCount} count={currentCount + eligible(reference)}
        session={{ ...session, select: value => { session.select(value); setNotice(''); }, update: value => { session.update(value); setNotice(''); } }} run={action => void run(action)}/>}
      {!neural && settings.spell && <small>{t.method} <strong>{t.training} · {teaching}</strong></small>}
      {!neural && !examples.length && !(settings.spell && teaching) && (settings.detect || page.lines?.some(line => !line.text)) && <small className="uncertain">{t.teach}</small>}
      <small>{t.guide}</small>
      {notice && <p role="status">{notice}</p>}
      <div className="paleo-row"><button type="button" onClick={exit}>{c.cancel}</button>
        <button type="button" className="paleo-primary" disabled={neural ? !model : settings.detect && !selectedHand}
          onClick={() => void run()}>{t.start}</button></div>
    </div> : <>
      <div className="paleo-row paleo-tools"><strong role="status">{t.remaining} · {pending}/{rows.length}</strong>
        <button type="button" disabled={next < 0 || next === active} onClick={() => setActive(next)}>{t.next}</button>
        <button type="button" disabled={gap < 0 || gap === active} onClick={() => setActive(gap)}>{t.gaps}</button>
        <button type="button" className="paleo-push" onClick={() => {
          if (discard()) { setReview(undefined); setEdits({}); setZoom(1); }
        }}>{t.back}</button>
      </div>
      {review.neuralLimit && <small role="alert" className="paleo-notice">{h.limit}</small>}
      {review.letterLimit && <small role="alert" className="paleo-notice">{t.bounded}</small>}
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
              {selected && <i aria-hidden="true" className="paleo-letter-mark"
                style={{ left: 100 * selected.left / line.box.width + '%', width: 100 * (selected.right - selected.left) / line.box.width + '%' }}/>}
              {current.gaps.map(({ left, right }) => <i key={left} aria-hidden="true"
                style={{ left: 100 * left / line.box.width + '%', width: 100 * (right - left) / line.box.width + '%' }}/>)}
            </div>
          </div>
          <small>{current.state === 'neural' ? h.draft : current.state === 'otherHand' ? h.other :
            current.state === 'draft' ? (current.gaps.length && current.spellings?.length
            ? t.partial : t.draft + ' · ' + current.matched + '/' + current.total) :
            current.state === 'tooLong' ? l.tooLong : current.state === 'hand' ? l.missingHand : t[current.state]}
            {!!current.gaps.length && ' · ' + t.highlight}</small>
          {!!current.spellings?.length && <details key={line.id} className="paleo-letter-results"
            onToggle={e => { if (!e.currentTarget.open) setSelected(undefined); }}>
            <summary>{t.evidence} · <bdi>{current.spellings.map(s => s.text).join(' · ')}</bdi></summary>
            <small>{t.inspect}</small>
            {current.spellings.map(s => <div key={s.matches[0].left} className="paleo-row" dir={settings.rtl ? 'rtl' : 'ltr'}>
              <strong>{s.text}</strong>
              {s.matches.map(m => <button key={m.left} type="button" aria-pressed={selected === m}
                onClick={() => inspect(m)}><bdi>{m.text}</bdi> <small>{m.similarity}/100</small></button>)}
            </div>)}
            {selected && sourceBox && <div role="status">{selected.source.word
              ? <>{t.derived} · <bdi>{selected.source.word}</bdi></> : t.explicit}
              {' · '}{sourceLabel(project.pages.find(p => p.sha256 === selected.source.page)!)}
              {selected.source.line && ' · ' + l.line + ' ' + selected.source.line}
              {' · xywh=' + [sourceBox.x, sourceBox.y, sourceBox.width, sourceBox.height].join(',')}
            </div>}
          </details>}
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
