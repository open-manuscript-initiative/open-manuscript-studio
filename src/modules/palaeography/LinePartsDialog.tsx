import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft, ChevronRight, Combine, Scissors, Undo2, X } from 'lucide-react';
import { newWorkspaceId } from '../disciplineWorkspace';
import { AdaptivePreview, type PreviewInput } from './AdaptivePreview';
import { readPart, wordPairs, type Fragment } from './adaptiveReadings';
import type { Copy } from './copy';
import { draftCopy } from './draftCopy';
import { singleLine } from './lineDraft';
import { lineCopy } from './lineCopy';
import { partAnalysis, partSpans, type Mode } from './lineParts';
import type { InkPage } from './matching';
import { MAX_LINE_LENGTH, MAX_PARTS, MAX_READINGS, specimenKinds,
  type LineParts, type PageInfo, type Project, type Reading, type SpecimenKind, type TranscriptLine } from './model';
import { partsCopy } from './partsCopy';
import { sourceLabel } from './pdfPage';
import type { Scan } from './recognition';
import { Detail } from './ScanBoard';
import { StraightenedDetail } from './StraightenedDetail';
import { sameBox } from './transcription';
import './lineParts.css';

interface Props {
  project: Project; page: PageInfo; line: TranscriptLine; scan: Scan; ink: InkPage; c: Copy;
  close(): void; apply(parts: LineParts, readings: Reading[], text?: string): void;
}
interface Entry {
  literal: string; variant: string; kind: SpecimenKind; proposal?: Reading['proposal']; verified?: Reading;
  treatment?: Fragment['treatment'];
}
interface Layout { cuts: number[]; mode: Mode; gap: number; entries: Record<string, Entry> }

export function LinePartsDialog({ c, project, page, line, scan, ink, close, apply }: Props) {
  const t = partsCopy(c.locale), d = draftCopy(c.locale), title = useId();
  const dialog = useRef<HTMLDialogElement>(null), paper = useRef<HTMLDivElement>(null);
  const width = line.box.width, hand = line.hand.trim(), rotation = page.rotation ?? 0;
  const analysis = useMemo(() => partAnalysis(ink, page, line), [ink, page, line]);
  const [layout, setLayout] = useState<Layout>(() => {
    const mode = line.parts?.mode ?? 'word', gap = analysis.minimum(mode);
    return { mode, gap, cuts: line.parts?.cuts ?? analysis.cuts(gap), entries: {} };
  });
  const { mode, gap, cuts, entries } = layout;
  const [past, setPast] = useState<Layout[]>([]);
  const [active, setActive] = useState(0), [placing, setPlacing] = useState(false);
  const [draft, setDraft] = useState(false), [rtl, setRtl] = useState(false), [zoom, setZoom] = useState(1);
  const [adaptive, setAdaptive] = useState(false);
  const [drag, setDrag] = useState<{ pointer: number; index: number; x: number }>();
  const spans = useMemo(() => partSpans(width, cuts), [width, cuts]);
  const samples = useMemo(() => spans.map(analysis.at), [analysis, spans]);
  const current = spans[active], sample = samples[active], step = rtl ? -1 : 1;
  const entry = entries[current.id] ?? { literal: '', variant: '', kind: mode };
  const existing = useMemo(() => {
    const known = project.readings.filter(r => r.status === 'verified' && r.hand === hand && r.page === page.sha256);
    return samples.map((s, i) => s && known.find(r => r.kind === (entries[spans[i].id]?.kind ?? mode) && sameBox(r.box, s.box)));
  }, [samples, spans, mode, entries, project, hand, page.sha256]);
  const additions = useMemo(() => spans.flatMap(s => entries[s.id]?.verified ?? []), [spans, entries]);
  const known = existing[active];
  const pairs = useMemo(() => wordPairs(project.pages, page.sha256, line.id, hand),
    [project.pages, page.sha256, line.id, hand]);
  const preview = useMemo<PreviewInput>(() => ({
    fragments: spans.map(({ id }, i) => ({
      sample: samples[i], kind: entries[id]?.kind ?? mode, treatment: entries[id]?.treatment,
      verified: existing[i] ?? entries[id]?.verified,
    })),
    readings: [...project.readings, ...additions], page: page.sha256, hand, pairs, rtl, mode,
  }), [spans, samples, entries, mode, existing, project.readings, additions, page.sha256, hand, pairs, rtl]);
  const suggestions = useMemo(() => readPart(preview.fragments, active, preview.readings, preview.page,
    preview.hand, preview.pairs, preview.rtl).choices, [preview, active]);
  const tokens = line.verified && mode === 'word' ? line.text.trim().split(/\s+/) : [];
  const token = tokens.length === spans.length && tokens.every(text => text.length <= 2000)
    ? tokens[rtl ? tokens.length - 1 - active : active] : undefined;
  const words = spans.map((s, i) => existing[i]?.literal ?? entries[s.id]?.verified?.literal);
  const text = (rtl ? [...words].reverse() : words).map(w => w ? singleLine(w) : '[…]').join(mode === 'word' ? ' ' : '');
  const canDraft = !line.text && words.some(Boolean);
  const pending = Object.values(entries).some(e => !e.verified && (e.literal.trim() || e.variant.trim()));
  const warning = pending ? t.pending : project.readings.length + additions.length > MAX_READINGS ? t.limit :
    draft && canDraft && text.length > MAX_LINE_LENGTH ? lineCopy(c.locale).tooLong : '';

  useLayoutEffect(() => {
    const target = dialog.current!;
    target.showModal();
    return () => target.close();
  }, []);
  function exit() {
    if ((!past.length && !additions.length && !pending) || window.confirm(t.discard)) close();
  }
  function change(patch: Partial<Entry>) {
    setLayout({ ...layout, entries: { ...entries, [current.id]: { ...entry, treatment: undefined, ...patch } } });
  }
  function select(index: number) {
    setActive(index);
    paper.current?.querySelectorAll('.paleo-part')[index]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function divide(next: number[], index: number, kind = mode, spacing = gap) {
    setPlacing(false);
    const keep: Record<string, Entry> = {};
    if (kind === mode) for (const { id } of partSpans(width, next)) if (entries[id]) keep[id] = entries[id];
    if (Object.entries(entries).some(([id, e]) => !keep[id] && (e.literal || e.variant)) && !window.confirm(t.changed)) return;
    setPast(old => [...old.slice(-29), layout]);
    setLayout({ cuts: next, mode: kind, gap: spacing, entries: keep });
    setActive(Math.min(index, next.length));
  }
  function detect(kind: Mode, spacing = analysis.minimum(kind)) {
    const next = analysis.cuts(spacing);
    divide(next, rtl ? next.length : 0, kind, spacing);
  }
  function undo() {
    const previous = past.at(-1);
    if (!previous) return;
    const restore = { ...previous.entries };
    const previousIds = new Set(partSpans(width, previous.cuts).map(s => s.id));
    const affected = Object.entries(entries).some(([id, e]) =>
      (mode !== previous.mode || !previousIds.has(id)) && (e.literal || e.variant));
    if (affected && !window.confirm(t.changed)) return;
    // Keep annotations made after a division on spans untouched by this undo.
    if (mode === previous.mode) for (const id of previousIds) if (entries[id]) restore[id] = entries[id];
    setLayout({ ...previous, entries: restore }); setPast(past.slice(0, -1));
    setActive(rtl ? previous.cuts.length : 0); setPlacing(false);
  }
  function move(i: number, x: number) {
    const at = Math.max((cuts[i - 1] ?? 0) + 1, Math.min((cuts[i + 1] ?? width) - 1, x));
    if (at !== cuts[i]) divide(cuts.map((n, j) => i === j ? at : n), i);
  }
  function position(clientX: number) {
    const bounds = paper.current!.getBoundingClientRect();
    return Math.round((clientX - bounds.left) / bounds.width * width);
  }
  function pointer(e: PointerEvent, i: number) {
    if (e.pointerId !== drag?.pointer || drag.index !== i) return;
    const x = Math.max((cuts[i - 1] ?? 0) + 1, Math.min((cuts[i + 1] ?? width) - 1, position(e.clientX)));
    if (e.type === 'pointerup') { setDrag(undefined); move(i, x); }
    else setDrag({ ...drag, x });
  }
  function verify() {
    if (!sample || !entry.literal.trim() || known || entry.verified) return;
    change({ verified: { id: newWorkspaceId(), page: page.sha256, hand, ...sample, status: 'verified',
      kind: entry.kind, literal: entry.literal.trim(), variant: entry.variant.trim() || undefined,
      expanded: '', modern: '', alternative: '', note: '', proposal: entry.proposal, updated: new Date().toISOString() } });
    if (spans[active + step]) select(active + step);
  }
  return createPortal(<dialog className="paleo-dialog paleo-parts" ref={dialog} aria-labelledby={title}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); exit(); }}>
    <header className="paleo-row"><h2 id={title}><Scissors size={18}/>{t.title}</h2><span>{hand}</span>
      <button type="button" className="paleo-push" aria-label={c.close} onClick={exit}><X size={16}/></button></header>
    <div className="paleo-row paleo-tools">
      <label>{t.mode}<select aria-label={t.mode} value={mode} onChange={e => detect(e.target.value as Mode)}>
        <option value="word">{c.word}</option><option value="group">{c.group}</option>
      </select></label>
      <label>{t.minimum}<input type="range" min={1} max={Math.max(12, analysis.minimum('word') * 3, gap)}
        value={gap} onChange={e => detect(mode, +e.target.value)}/><bdi>{gap} px</bdi></label>
      <button type="button" onClick={() => detect(mode)}>{t.reset}</button>
      <label><input type="checkbox" checked={rtl} onChange={e => { setRtl(e.target.checked); select(e.target.checked ? cuts.length : 0); }}/>{d.rtl}</label>
      <label className="paleo-push">{c.zoom}<select value={zoom} onChange={e => { setZoom(+e.target.value);
        requestAnimationFrame(() => select(active)); }}>
        {[1, 2, 4, 8].map(n => <option key={n} value={n}>{n === 1 ? c.fit : n * 100 + '%'}</option>)}
      </select></label>
    </div>
    <div className="paleo-part-scroll" dir="ltr">
      <div className="paleo-part-paper" ref={paper} style={{ width: zoom * 100 + '%',
        aspectRatio: width / (line.strip?.height ?? line.box.height) }}>
        {line.strip ? <StraightenedDetail scan={scan} box={line.box} strip={line.strip} label={c.excerpt}/> :
          <Detail scan={scan} box={line.box} label={c.excerpt}/>}
        {spans.map(({ left, right, id }, i) => <button key={id} type="button" className="paleo-part"
          aria-pressed={i === active} aria-label={t.part + ' ' + (rtl ? spans.length - i : i + 1)}
          style={{ left: 100 * left / width + '%', width: 100 * (right - left) / width + '%' }}
          onClick={e => {
            if (!placing) { select(i); return; }
            const x = e.detail ? position(e.clientX) : Math.round((left + right) / 2);
            if (x > left && x < right) divide([...cuts.slice(0, i), x, ...cuts.slice(i)], i);
          }}>{words[i] && <Check size={14}/>}</button>)}
        {cuts.map((x, i) => {
          const value = drag?.index === i ? drag.x : x;
          return <div key={i} className="paleo-part-divider" role="slider" tabIndex={0} aria-label={t.boundary + ' ' + (i + 1)}
            aria-valuenow={value} aria-valuemin={(cuts[i - 1] ?? 0) + 1} aria-valuemax={(cuts[i + 1] ?? width) - 1}
            style={{ left: 100 * value / width + '%' }}
            onPointerDown={e => { if (e.isPrimary && e.button === 0 && !placing) {
              e.currentTarget.setPointerCapture(e.pointerId); setDrag({ index: i, pointer: e.pointerId, x });
            } }} onPointerMove={e => pointer(e, i)} onPointerUp={e => pointer(e, i)}
            onLostPointerCapture={() => setDrag(undefined)}
            onKeyDown={e => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault(); move(i, x + (e.shiftKey ? 10 : 1) * (e.key === 'ArrowLeft' ? -1 : 1));
              }
            }}/>;
        })}
      </div>
    </div>
    <div className="paleo-row paleo-tools">
      <button type="button" aria-label={t.previous} disabled={!spans[active - step]} onClick={() => select(active - step)}>
        <ChevronLeft size={16}/></button>
      <strong>{t.part} {rtl ? spans.length - active : active + 1}/{spans.length}</strong>
      <button type="button" aria-label={t.next} disabled={!spans[active + step]} onClick={() => select(active + step)}>
        <ChevronRight size={16}/></button>
      <button type="button" aria-pressed={placing} onClick={() => setPlacing(!placing)} disabled={spans.length >= Math.min(width, MAX_PARTS)}>
        <Scissors size={15}/>{t.split}</button>
      <button type="button" disabled={!spans[active + step]} onClick={() => {
        const i = Math.min(active, active + step); divide(cuts.filter((_, j) => i !== j), i);
      }}><Combine size={15}/>{t.merge}</button>
      <button type="button" disabled={!past.length} aria-label={t.undo} title={t.undo}
        onClick={undo}><Undo2 size={16}/></button>
      <small aria-live="polite">{placing ? t.place : t.hint}</small>
    </div>
    <div className="paleo-part-review">
      <section>
        <div className="paleo-part-detail">
          {!sample ? <small>{t.small}</small> : line.strip
            ? <StraightenedDetail scan={scan} box={line.box} strip={line.strip} range={current} label={t.part}/>
            : <Detail scan={scan} box={sample.box} label={t.part}/>}
        </div>
        {line.text && <p dir="auto">{line.text}</p>}
      </section>
      <section>
        <div className="paleo-row">
          <label>{c.kind}<select value={entry.kind} disabled={!!entry.verified}
            onChange={e => {
              const kind = e.target.value as SpecimenKind;
              if (sample && (entry.literal || entry.variant) && project.readings.some(r => r.status === 'verified' &&
                r.page === page.sha256 && r.hand === hand && r.kind === kind && sameBox(r.box, sample.box))) {
                if (window.confirm(t.changed)) change({ kind, proposal: undefined, literal: '', variant: '' });
              } else change({ kind, proposal: undefined });
            }}>
            {specimenKinds.map(k => <option key={k} value={k}>{c[k]}</option>)}
          </select></label>
          <label>{c.variant}<input maxLength={80} disabled={!!entry.verified || !!known}
            value={known?.variant ?? entry.variant} onChange={e => change({ variant: e.target.value })}/></label>
        </div>
        <label>{c.literal}<input value={known?.literal ?? entry.literal} dir="auto" maxLength={2000}
          disabled={!!known || !!entry.verified} onChange={e => change({ literal: e.target.value })}/></label>
        {known ? <strong className="verified">{t.existing}</strong> : entry.verified ?
          <button type="button" onClick={() => change({ verified: undefined })}>{t.revoke}</button> :
          <>
            {token && <button type="button" onClick={() => change({ literal: token, proposal: undefined })}>{t.useText} · {token}</button>}
            {!!suggestions.length && <div className="paleo-row"><small>{t.hints}</small>
              {suggestions.map(({ key, similarity }) => <button key={key.id} type="button" title={c.scoreHint} onClick={() => change({
                literal: singleLine(key.literal), variant: key.variant ?? '',
                proposal: { key: key.id, text: key.literal, similarity, kind: key.kind, variant: key.variant },
              })}>{key.literal} {key.variant} · {similarity}/100</button>)}
            </div>}
            {!!suggestions.length && <details className="paleo-evidence">
              <summary>{t.evidence}</summary><small>{t.ranking}</small>
              {suggestions.map(({ key, examples, corrections, pairs }) => {
                const leaf = project.pages.find(p => p.sha256 === key.page);
                return <div key={key.id}><bdi>{key.literal} {key.variant}</bdi> · {leaf && sourceLabel(leaf)}
                  <small>{t.examples} · {examples} / {t.corrections} · {corrections} / {t.pairs} · {pairs}</small>
                </div>;
              })}
            </details>}
            <div className="paleo-row">
              <button type="button" disabled={!sample || !entry.literal.trim()} onClick={verify}><Check size={15}/>{t.verify}</button>
              <button type="button" onClick={() => change({ literal: '', variant: '', proposal: undefined })}>{t.skip}</button>
            </div>
          </>}
      </section>
    </div>
    <footer>
      <label><input type="checkbox" checked={adaptive}
        onChange={e => { setAdaptive(e.target.checked); setDraft(false); }}/>{t.adaptive}</label>
      {adaptive && !pending && <AdaptivePreview input={preview} c={c} active={active} select={select}
        disabled={!!warning || !!drag || placing} empty={!line.text} treat={treatment => change({ treatment })}
        insert={value => {
          if (!line.text && value.length <= MAX_LINE_LENGTH && !warning) apply({ mode, cuts, rotation }, additions, value);
        }}/>}
      {canDraft && !adaptive && <label><input type="checkbox" checked={draft} onChange={e => setDraft(e.target.checked)}/>{t.draft}</label>}
      {canDraft && draft && <p dir="auto">{text}</p>}
      {warning && <small role="alert">{warning}</small>}
      <div className="paleo-row">
        <strong role="status">{t.staged} · {additions.length}</strong><small>{t.save}</small>
        <button type="button" className="paleo-push" onClick={exit}>{c.cancel}</button>
        <button type="button" className={adaptive && !line.text ? '' : 'paleo-primary'} disabled={!!warning || !!drag || placing}
          onClick={() => apply({ mode, cuts, rotation }, additions, canDraft && draft ? text : undefined)}>
          {adaptive && !line.text ? t.applyOnly : t.apply}</button>
      </div>
    </footer>
  </dialog>, document.body);
}
