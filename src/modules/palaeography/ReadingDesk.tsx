import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Check, ScanText, Search, X, BookOpen } from 'lucide-react';
import { newWorkspaceId } from '../disciplineWorkspace';
import { confirmedKeys, exclusions, mapBox, searchExamples, type Box, type PageInfo, type Project, type Reading } from './model';
import { sampleInk, type Hit, type InkPage } from './matching';
import { prepareInk, searchPage, type Scan } from './recognition';
import { Coordinates, Detail, ScanBoard } from './ScanBoard';
import { TraceSelection } from './TraceSelection';
import type { Copy } from './copy';

type Entry = Pick<Reading, 'literal' | 'expanded' | 'modern' | 'alternative' | 'note'>;
type Selection = { box: Box; fields: Entry; saved?: Reading; proposal?: Reading['proposal']; hit?: Hit };
const blank: Entry = { literal: '', expanded: '', modern: '', alternative: '', note: '' };
const fields = (r: Reading): Entry => ({ literal: r.literal, expanded: r.expanded, modern: r.modern, alternative: r.alternative, note: r.note });

interface Props {
  c: Copy; page?: PageInfo; scan?: Scan; project: Project; hand: string;
  onHand(name: string): void; disabled: boolean; attach: ReactNode;
  commit(project: Project): boolean; dirty: RefObject<boolean>;
}
export function ReadingDesk({ c, page, scan, project, commit, hand, onHand, disabled, dirty, attach }: Props) {
  const [source, setSource] = useState(page?.source ?? '');
  const [selected, setSelected] = useState<Selection>();
  const [contrast, setContrast] = useState(18);
  const [ink, setInk] = useState<InkPage>();
  const [error, setError] = useState('');
  const [hits, setHits] = useState<Hit[]>();
  const [keyId, setKeyId] = useState('');
  const [working, setWorking] = useState(false);
  const search = useRef<AbortController | null>(null);
  const inspector = useRef<HTMLElement>(null), hands = useId();
  const keys = confirmedKeys(project, hand.trim());
  const key = keys.find(item => item.id === keyId) ?? keys.at(-1);
  const pageReadings = project.readings.filter(r => r.page === page?.sha256);
  const names = new Set([c.firstHand, ...project.readings.map(r => r.hand)]);
  const blocked = working || disabled;
  const sourceChanged = !!page && source !== page.source;
  const initialBox = selected?.saved?.box ?? selected?.hit?.box;
  const changed = !!selected && (JSON.stringify(selected.fields) !== JSON.stringify(selected.saved ? fields(selected.saved) :
    { ...blank, literal: selected.proposal?.text ?? '' }) || (selected.saved && hand.trim() !== selected.saved.hand) ||
    (initialBox && JSON.stringify(selected.box) !== JSON.stringify(initialBox)));
  useEffect(() => { dirty.current = !!(sourceChanged || changed); }, [sourceChanged, changed, dirty]);
  useEffect(() => {
    const controller = new AbortController();
    setInk(undefined); setHits(undefined); setError('');
    const timer = setTimeout(() => {
      if (scan) void prepareInk(scan, contrast, controller.signal).then(result => {
        if (!controller.signal.aborted) setInk(result);
      }).catch(() => { if (!controller.signal.aborted) setError(c.failed); });
    }, 140);
    return () => { controller.abort(); clearTimeout(timer); search.current?.abort(); };
  }, [scan, contrast, c]);
  const sources = useMemo(() => new Map(project.pages.map(p => [p.sha256, p.source])), [project.pages]);

  function reset() { setSelected(undefined); setError(''); }
  function select(selection?: Selection) {
    if (changed && !window.confirm(c.warning)) return;
    setError(''); setSelected(selection);
    if (selection?.saved) {
      if (selection.saved.hand !== hand) { setHits(undefined); onHand(selection.saved.hand); }
      if (selection.saved.status === 'verified') {
        if (selection.saved.id !== key?.id) setHits(undefined);
        setKeyId(selection.saved.id);
      }
    }
    if (inspector.current) inspector.current.scrollTop = 0;
  }
  function edit(r: Reading) {
    select({ saved: r, box: r.box, fields: fields(r), proposal: r.proposal });
  }
  function review(hit: Hit) {
    if (!key || !hit) return;
    select({ hit, box: hit.box, proposal: { key: key.id, text: key.literal, similarity: hit.similarity },
      fields: { ...blank, literal: key.literal } });
  }
  function updateSource(next: Project): Project {
    return { ...next, pages: next.pages.map(p => p === page ? { ...p, source: source.trim() } : p) };
  }
  function save(status: Reading['status']) {
    if (!page || !selected || !hand.trim() || !source.trim()) return;
    if (selected.hit && (!key || key.id !== selected.proposal?.key || key.literal !== selected.proposal.text)) return;
    const { saved, box, proposal, hit } = selected;
    const sample = status === 'verified' && ink ? sampleInk(ink, mapBox(box, page, ink)) : undefined;
    if (status === 'verified' && !sample) { setError(c.small); return; }
    const record: Reading = { id: saved?.id ?? newWorkspaceId(), hand: hand.trim(), page: page.sha256, box, status,
      ...(status === 'rejected' ? blank : selected.fields), sample, proposal, updated: new Date().toISOString() };
    const readings = saved ? project.readings.map(r => r.id === saved.id ? record : r) : [...project.readings, record];
    if (!commit(updateSource({ ...project, readings }))) return;
    setSource(source.trim());
    if (hit && key && proposal?.key === key.id) {
      setKeyId(key.id); setHits(hits?.filter(h => h !== hit));
    } else {
      setHits(undefined); if (status === 'verified') setKeyId(record.id);
    }
    reset();
  }
  function cancel() {
    search.current?.abort(); search.current = null; setWorking(false);
  }
  async function find() {
    if (!page || !key || !ink || blocked || (changed && !window.confirm(c.warning))) return;
    reset(); setHits(undefined); setWorking(true);
    const controller = new AbortController();
    search.current = controller;
    try {
      const result = await searchPage({ page: ink, samples: searchExamples(project, key),
        exclude: exclusions(project, page, key).map(box => mapBox(box, page, ink)) }, controller.signal);
      if (!controller.signal.aborted) setHits(result.map(h => ({ ...h, box: mapBox(h.box, ink, page) })));
    } catch { if (!controller.signal.aborted) setError(c.failed); }
    finally { if (search.current === controller) cancel(); }
  }

  const s = selected;
  return <div className="paleo-desk">
    {scan ? <ScanBoard c={c} scan={scan} ink={ink} box={s?.box} readings={pageReadings} hits={hits?.map(h => h.box) ?? []}
      contrast={contrast} reviewing={!!s?.hit} onContrast={n => { setContrast(n); setInk(undefined); setHits(undefined); }}
      onSelect={box => select({ box, fields: blank })} onReading={edit} onHit={i => review(hits![i])}
      disabled={blocked} focusId={s?.saved?.id ?? (s?.hit ? JSON.stringify(s.hit) : '')} />
      : <section className="paleo-empty">
        <BookOpen size={35} aria-hidden="true" />
        <h3>{page?.source ?? c.title}</h3>
        <p>{page ? c.noImage : c.intro}</p>
        {page && attach}
        <small>{c.formats}</small>
      </section>}
    <aside ref={inspector} className="paleo-inspector">
      {page && <fieldset disabled={blocked}>
        <legend>{c.pageLabel}</legend>
        <div className="paleo-row"><label style={{ flex: 1 }}>{c.source}<input value={source} maxLength={1000}
          onChange={e => setSource(e.target.value)} /></label>
          {sourceChanged && <button type="button" disabled={!source.trim()} title={c.update} aria-label={c.update}
            onClick={() => { if (commit(updateSource(project))) setSource(source.trim()); }}><Check size={16}/></button>}
        </div>
        <small title={page.sha256}>{page.name} · SHA-256 {page.sha256.slice(0, 12)}…</small>
        <label>{c.hand}<input list={hands} disabled={!!s?.proposal} maxLength={120} value={hand} onChange={e => {
          onHand(e.target.value); setHits(undefined); setKeyId('');
        }} /></label>
        <datalist id={hands}>{[...names].map(name => <option key={name}>{name}</option>)}</datalist>
      </fieldset>}
      {error && <p role="alert">{error}</p>}
      {s && page ? <fieldset disabled={blocked}>
        <legend>{s.proposal ? c.review : c.active}</legend>
        {scan && <Detail scan={scan} box={s.box} label={c.excerpt} />}
        {scan && <TraceSelection key={[s.box.x, s.box.y, s.box.width, s.box.height].join(',')}
          c={c} scan={scan} box={s.box} contrast={contrast} />}
        {s.proposal && <p className="paleo-proposal">{c.proposal} · <strong>{s.proposal.text}</strong> · {c.score} {s.proposal.similarity}/100</p>}
        <Coordinates c={c} box={s.box} page={page} change={box => setSelected({ ...s, box })} />
        <label>{c.literal}<input value={s.fields.literal} maxLength={2000}
          onChange={e => setSelected({ ...s, fields: { ...s.fields, literal: e.target.value } })} /></label>
        <label>{c.expanded}<input value={s.fields.expanded} maxLength={2000}
          onChange={e => setSelected({ ...s, fields: { ...s.fields, expanded: e.target.value } })} /></label>
        <details open={s.saved?.status === 'uncertain' || undefined}><summary>{c.details}</summary>
          {(['modern', 'alternative', 'note'] as const).map(field => <label key={field}>{c[field]}
            <textarea rows={2} maxLength={field === 'note' ? 4000 : 2000} value={s.fields[field]}
              onChange={e => setSelected({ ...s, fields: { ...s.fields, [field]: e.target.value } })} /></label>)}
        </details>
        <button type="button" className="paleo-primary" disabled={!ink || !s.fields.literal.trim() || !hand.trim() || !source.trim()}
          onClick={() => save('verified')}><Check size={15}/>{s.proposal && s.fields.literal.trim() !== s.proposal.text ? c.change : c.save}</button>
        <div className="paleo-row">
          <button type="button" disabled={!scan || !hand.trim() || !source.trim() || !(s.fields.literal.trim() || s.fields.note.trim() || s.fields.alternative.trim())}
            onClick={() => save('uncertain')}>{c.maybe}</button>
          {s.hit && <button type="button" disabled={!hand.trim() || !source.trim()} onClick={() => save('rejected')}><X size={14}/>{c.reject}</button>}
          {s.saved && <button type="button" onClick={() => {
            if (window.confirm(c.deletePrompt) && commit({ ...project, readings: project.readings.filter(r => r.id !== s.saved!.id) })) {
              reset(); setHits(undefined);
            }
          }}>{c.deleted}</button>}
          <button type="button" onClick={() => select()}>{c.cancel}</button>
        </div>
      </fieldset> : scan && <p className="paleo-instruction"><ScanText size={17} />{c.method}</p>}
      {page && <fieldset disabled={disabled}>
        <legend>{c.matchLabel}</legend>
        {key ? <>
          <label>{c.keys}<select value={key.id} disabled={working || !!s?.hit} onChange={e => { setKeyId(e.target.value); setHits(undefined); }}>
            {keys.map(r => <option key={r.id} value={r.id}>{r.literal} · {sources.get(r.page)} · {r.box.x},{r.box.y}</option>)}
          </select></label>
          <div className="paleo-row">
            <button type="button" className="paleo-primary" disabled={!ink || working} onClick={() => void find()}>
              <Search size={15} />{c.match}</button>
            {working && <button type="button" onClick={cancel}>{c.cancel}</button>}
          </div>
          {working && <span role="status">{c.busy}</span>}
          {hits && <><strong role="status">{hits.length ? c.results + ' · ' + hits.length : c.empty}</strong>
            <small>{c.scoreHint}</small>
            <div className="paleo-list">{hits.map((h, i) => <button key={i} type="button" aria-pressed={s?.hit === h}
              aria-label={c.results + ' ' + (i + 1)} onClick={() => review(h)}>
              {scan && <Detail scan={scan} box={h.box} label={c.excerpt} />}<strong>{key.literal}</strong><span>{h.similarity}/100</span>
            </button>)}</div></>}
        </> : <small>{c.none}</small>}
      </fieldset>}
      {page && <fieldset disabled={blocked}>
        <legend>{c.decisions} · {pageReadings.length}</legend>
        {!pageReadings.length && <small>{c.noReadings}</small>}
        <div className="paleo-list">{pageReadings.map(r => <button key={r.id} type="button" aria-pressed={s?.saved?.id === r.id} onClick={() => edit(r)}>
          <span className={r.status}>{c[r.status]}</span><strong>{r.literal || r.alternative || r.proposal?.text || '…'}</strong>
          <small>{r.hand} · {r.proposal ? (r.status === 'verified' ? (r.proposal.text === r.literal ? c.accepted : c.corrected) : c.proposal) : c.manual}</small>
        </button>)}</div>
      </fieldset>}
      <fieldset><legend>{c.project}</legend><small>{c.privacy}</small><small>{c.format}</small></fieldset>
    </aside>
  </div>;
}
