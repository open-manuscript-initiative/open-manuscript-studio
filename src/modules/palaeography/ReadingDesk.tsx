import { sourceLabel } from './pdfPage';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Check, ScanText, Search, X, BookOpen, Library, ListOrdered, FileSearch } from 'lucide-react';
import { newWorkspaceId } from '../disciplineWorkspace';
import { confirmedKeys, mapBox, searchExamples, specimenKinds, type SpecimenKind, type Box, type PageInfo, type Project, type Reading } from './model';
import { orientedSize, toSource, toView, viewScan, withRotation } from './orientation';
import { sampleInk, type Hit, type InkPage } from './matching';
import { prepareInk, searchReading, type Scan } from './recognition';
import { PdfSearchDialog, type PdfSearchState } from './PdfSearchDialog';
import { pdfMatchCopy } from './pdfMatchCopy';
import { sameSearch, type PdfMatch, type PdfReview } from './pdfMatches';
import type { PdfSource } from './pdfSource';
import { Coordinates, Detail, ScanBoard } from './ScanBoard';
import { LineDesk } from './LineDesk';
import { lineCopy } from './lineCopy';
import { SpecimenLibrary } from './SpecimenLibrary';
import type { SourceFile } from './specimenImages';
import { TraceSelection } from './TraceSelection';
import type { Copy } from './copy';

type Entry = Pick<Reading, 'kind' | 'variant' | 'literal' | 'expanded' | 'modern' | 'alternative' | 'note'>;
type Selection = { box: Box; fields: Entry; saved?: Reading; proposal?: Reading['proposal']; hit?: Hit };
const blank: Entry = { kind: 'word', variant: '', literal: '', expanded: '', modern: '', alternative: '', note: '' };
const suggested = (p: NonNullable<Reading['proposal']>): Entry =>
  ({ ...blank, literal: p.text, kind: p.kind, variant: p.variant ?? '' });
const fields = (r: Reading): Entry => ({ kind: r.kind, variant: r.variant ?? '', literal: r.literal, expanded: r.expanded, modern: r.modern, alternative: r.alternative, note: r.note });

function corrected(fields: Entry, proposal: NonNullable<Reading['proposal']>) {
  return fields.literal.trim() !== proposal.text || fields.kind !== proposal.kind ||
    (fields.variant?.trim() || undefined) !== proposal.variant;
}

function selectionOf(r: Reading): Selection {
  return { saved: r, box: r.box, fields: fields(r), proposal: r.proposal };
}

function proposedSelection(key: Reading, hit: Hit): Selection {
  const proposal = { key: key.id, text: key.literal, similarity: hit.similarity, kind: key.kind, variant: key.variant };
  return { hit, box: hit.box, proposal, fields: suggested(proposal) };
}

interface Props {
  c: Copy; page?: PageInfo; scan?: Scan; project: Project; hand: string;
  onHand(name: string): void; disabled: boolean; attach(focus?: string): ReactNode;
  sourceFile: SourceFile; jumpTo(r: Reading): boolean; initialReading?: Reading;
  keyId: string; setKeyId(id: string): void;
  volume?: PdfSource; initialReview?: PdfReview; results?: PdfSearchState;
  setResults(state?: PdfSearchState): void; reviewMatch(state: PdfSearchState, match: PdfMatch): boolean;
  commit(project: Project): boolean; dirty: RefObject<boolean>;
}
export function ReadingDesk({ c, page, scan: original, project, commit, hand, onHand, disabled, dirty, attach,
  initialReading, jumpTo, sourceFile, keyId, setKeyId, volume, initialReview, results, setResults, reviewMatch }: Props) {
  const angle = page?.rotation ?? 0;
  const scan = useMemo(() => original && viewScan(original, angle), [original, angle]);
  const view = (box: Box) => page ? toView(box, page, angle) : box;
  const originalBox = (box: Box) => page ? toSource(box, page, angle) : box;
  const [source, setSource] = useState(page?.source ?? '');
  const [selected, setSelected] = useState<Selection | undefined>(() => initialReview
    ? proposedSelection(initialReview.key, initialReview.match) : initialReading && selectionOf(initialReading));
  const [contrast, setContrast] = useState(initialReview?.contrast ?? 18);
  const [searchingVolume, setSearchingVolume] = useState(false);
  const t = pdfMatchCopy(c.locale);
  const [ink, setInk] = useState<InkPage>();
  const [error, setError] = useState('');
  const [hits, setHits] = useState<Hit[]>();
  const [transcribing, setTranscribing] = useState(false);
  const [library, setLibrary] = useState(false);
  const variants = useId();
  const [working, setWorking] = useState(false);
  const search = useRef<AbortController | null>(null);
  const inspector = useRef<HTMLElement>(null), hands = useId();
  const keys = confirmedKeys(project, hand.trim());
  const key = keys.find(item => item.id === keyId) ?? keys.at(-1);
  const previous = volume && key && results && sameSearch(results.report, volume, key) ? results : undefined;
  const pageReadings = useMemo(() => project.readings.filter(r => r.page === page?.sha256), [project.readings, page]);
  const marks = useMemo(() => page && angle ? pageReadings.map(r => ({ ...r, box: toView(r.box, page, angle) })) :
    pageReadings, [pageReadings, page, angle]);
  const names = new Set([c.firstHand, ...project.readings.map(r => r.hand)]);
  const blocked = working || disabled;
  const sourceChanged = !!page && source !== page.source;
  const initialBox = selected?.saved?.box ?? selected?.hit?.box;
  const changed = !!selected && (JSON.stringify(selected.fields) !== JSON.stringify(selected.saved ? fields(selected.saved) :
    selected.proposal ? suggested(selected.proposal) : blank) || (selected.saved && hand.trim() !== selected.saved.hand) ||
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
  const sources = useMemo(() => new Map(project.pages.map(p => [p.sha256, sourceLabel(p)])), [project.pages]);

  function reset() { setSelected(undefined); setError(''); }
  function select(selection?: Selection) {
    if (changed && !window.confirm(c.warning)) return false;
    setError(''); setSelected(selection);
    if (selection?.saved) {
      if (selection.saved.hand !== hand) { setHits(undefined); onHand(selection.saved.hand); }
      if (selection.saved.status === 'verified') {
        if (selection.saved.id !== key?.id) setHits(undefined);
        setKeyId(selection.saved.id);
      }
    }
    if (inspector.current) inspector.current.scrollTop = 0;
    return true;
  }
  function edit(r: Reading) {
    return select(selectionOf(r));
  }
  function review(hit: Hit) {
    if (!key || !hit) return;
    select(proposedSelection(key, hit));
  }
  function updateSource(next: Project): Project {
    return { ...next, pages: next.pages.map(p => p === page ? { ...p, source: source.trim() } : p) };
  }
  function save(status: Reading['status']) {
    if (!page || !selected || !hand.trim() || !source.trim()) return;
    if (selected.hit && (!key || key.id !== selected.proposal?.key || key.literal !== selected.proposal.text)) return;
    const { saved, box, proposal, hit } = selected;
    const sample = status === 'verified' && ink ? sampleInk(ink, mapBox(view(box), orientedSize(page, angle), ink)) : undefined;
    if (status === 'verified' && !sample) { setError(c.small); return; }
    const record: Reading = { id: saved?.id ?? newWorkspaceId(), hand: hand.trim(), page: page.sha256, box, status,
      ...(status === 'rejected' ? { ...blank, kind: proposal?.kind, variant: proposal?.variant } :
        { ...selected.fields, variant: selected.fields.variant?.trim() || undefined }),
      sample, proposal, updated: new Date().toISOString() };
    const readings = saved ? project.readings.map(r => r.id === saved.id ? record : r) : [...project.readings, record];
    if (!commit(updateSource({ ...project, version: record.kind === 'group' ? 7 : project.version, readings }))) return;
    setSource(source.trim());
    if (hit && key && proposal?.key === key.id) {
      setKeyId(key.id); setHits(hits?.filter(h => h !== hit));
      if (previous && hit === initialReview?.match) {
        const { report } = previous;
        setResults({ ...previous, report: { ...report, matches: report.matches.filter(m => m !== hit) } });
      }
    } else {
      setHits(undefined); if (status === 'verified') setKeyId(record.id);
    }
    reset();
  }
  function commitView(next: Project) {
    if (!commit(next)) return false;
    if (next.readings !== project.readings) { setHits(undefined); setResults(undefined); }
    if (page && next.pages.find(p => p.sha256 === page.sha256)?.rotation !== page.rotation) {
      setInk(undefined); setHits(undefined); setResults(undefined);
    }
    return true;
  }
  function cancel() {
    search.current?.abort(); search.current = null; setWorking(false);
  }
  async function find(example = key) {
    if (!page || !example || !ink || blocked || (changed && !window.confirm(c.warning))) return;
    setLibrary(false); onHand(example.hand); setKeyId(example.id);
    reset(); setHits(undefined); setWorking(true);
    const controller = new AbortController();
    search.current = controller;
    try {
      const result = await searchReading(project, page, ink, example, searchExamples(project, example), controller.signal);
      if (!controller.signal.aborted) setHits(result);
    } catch { if (!controller.signal.aborted) setError(c.failed); }
    finally { if (search.current === controller) cancel(); }
  }

  const s = selected;
  const variantNames = new Set(keys.filter(r => r.kind === s?.fields.kind && r.variant).map(r => r.variant));
  return <div className="paleo-desk">
    {searchingVolume && volume && key && <PdfSearchDialog project={project} source={volume} example={key}
      contrast={contrast} c={c} sourceFile={sourceFile} first={page?.pdf?.sha256 === volume.sha256 ? page.pdf.number : 1}
      initial={previous} close={state => { if (state) setResults(state); setSearchingVolume(false); }}
      review={(state, match) => {
        if (reviewMatch(state, match)) setSearchingVolume(false);
      }} />}
    {transcribing && page && <LineDesk sourceFile={sourceFile} project={project} page={page} scan={original} c={c} hand={hand} preferred={key?.id}
      initialScan={scan} initialInk={ink} initialContrast={contrast} close={() => setTranscribing(false)} commit={commitView} />}
    {library && page && <SpecimenLibrary project={project} page={page} c={c} hand={hand.trim()} keyReading={key}
      canSearch={!!ink && !blocked} sourceFile={sourceFile} close={() => setLibrary(false)}
      jump={r => { if (r.page === page.sha256 ? edit(r) : jumpTo(r)) setLibrary(false); }} search={r => void find(r)} />}
    {scan && page ? <ScanBoard c={c} scan={scan} ink={ink} box={s && view(s.box)}
      readings={marks} hits={hits?.map(h => view(h.box)) ?? []}
      onRotate={next => commitView(withRotation(project, page, next))}
      contrast={contrast} reviewing={!!s?.hit} onContrast={n => { setContrast(n); setInk(undefined); setHits(undefined); }}
      onSelect={box => select({ box: originalBox(box), fields: blank })} onReading={r => edit({ ...r, box: originalBox(r.box) })} onHit={i => review(hits![i])}
      disabled={blocked} focusId={s?.saved?.id ?? (s?.hit ? JSON.stringify(s.hit.box) : '')} />
      : <section className="paleo-empty">
        <BookOpen size={35} aria-hidden="true" />
        <h3>{page?.source ?? c.title}</h3>
        <p>{page ? c.noImage : c.intro}</p>
        {page && attach(s?.saved?.id)}
        <small>{c.formats}</small>
      </section>}
    <aside ref={inspector} className="paleo-inspector">
      {page && <fieldset disabled={blocked}>
        <legend>{c.pageLabel}</legend>
        <button type="button" disabled={!scan && !page.lines?.length} onClick={() => setTranscribing(true)}>
          <ListOrdered size={16}/>{lineCopy(c.locale).title}</button>
        <button type="button" onClick={() => setLibrary(true)} disabled={!project.readings.some(r => r.status === 'verified')}>
          <Library size={16}/>{c.library}</button>
        <div className="paleo-row"><label style={{ flex: 1 }}>{c.source}<input value={source} maxLength={1000}
          onChange={e => setSource(e.target.value)} /></label>
          {sourceChanged && <button type="button" disabled={!source.trim()} title={c.update} aria-label={c.update}
            onClick={() => { if (commit(updateSource(project))) setSource(source.trim()); }}><Check size={16}/></button>}
        </div>
        <small title={page.pdf?.sha256 ?? page.sha256}>{sourceLabel({ ...page, source: page.name })} · SHA-256 {(page.pdf?.sha256 ?? page.sha256).slice(0, 12)}…</small>
        <label>{c.hand}<input list={hands} disabled={!!s?.proposal} maxLength={120} value={hand} onChange={e => {
          onHand(e.target.value); setHits(undefined); setKeyId('');
        }} /></label>
        <datalist id={hands}>{[...names].map(name => <option key={name}>{name}</option>)}</datalist>
      </fieldset>}
      {error && <p role="alert">{error}</p>}
      {s && page ? <fieldset disabled={blocked}>
        <legend>{s.proposal ? c.review : c.active}</legend>
        {scan && <Detail scan={scan} box={view(s.box)} label={c.excerpt} />}
        {scan && <TraceSelection key={[angle, s.box.x, s.box.y, s.box.width, s.box.height].join(',')}
          c={c} scan={scan} box={view(s.box)} contrast={contrast} />}
        {s.proposal && <p className="paleo-proposal">{c.proposal} · <strong>{s.proposal.text}</strong> · {c.score} {s.proposal.similarity}/100</p>}
        <Coordinates key={angle} c={c} box={view(s.box)} page={{ ...page, ...orientedSize(page, angle) }}
          change={box => setSelected({ ...s, box: originalBox(box) })} />
        <div className="paleo-classification">
          <label>{c.kind}<select value={s.fields.kind ?? 'unclassified'} onChange={e => setSelected({ ...s,
            fields: { ...s.fields, kind: e.target.value === 'unclassified' ? undefined : e.target.value as SpecimenKind } })}>
            <option value="unclassified">{c.unclassified}</option>
            {specimenKinds.map(kind => <option key={kind} value={kind}>{c[kind]}</option>)}
          </select></label>
          <label>{c.variant}<input list={variants} maxLength={80} value={s.fields.variant}
            onChange={e => setSelected({ ...s, fields: { ...s.fields, variant: e.target.value } })} /></label>
          <datalist id={variants}>{[...variantNames].map(name => <option key={name}>{name}</option>)}</datalist>
        </div>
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
          onClick={() => save('verified')}><Check size={15}/>{s.proposal && corrected(s.fields, s.proposal) ? c.change : c.save}</button>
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
      </fieldset> : scan && <p className="paleo-instruction"><ScanText size={17} />{c.method} {pageReadings.length > 0 && c.marksHint}</p>}
      {page && <fieldset disabled={disabled}>
        <legend>{c.matchLabel}</legend>
        {key ? <>
          <label>{c.keys}<select value={key.id} disabled={working || !!s?.hit} onChange={e => { setKeyId(e.target.value); setHits(undefined); }}>
            {keys.map(r => <option key={r.id} value={r.id}>{r.literal} · {c[r.kind ?? 'unclassified']}{r.variant && ' · ' + r.variant} · {sources.get(r.page)} · {r.box.x},{r.box.y}</option>)}
          </select></label>
          <div className="paleo-row">
            <button type="button" className="paleo-primary" disabled={!ink || working} onClick={() => void find()}>
              <Search size={15} />{c.match}</button>
            {volume && <button type="button" disabled={working} title={volume.name} onClick={() => setSearchingVolume(true)}>
              <FileSearch size={15}/>{previous ? t.back : t.title}</button>}
            {working && <button type="button" onClick={cancel}>{c.cancel}</button>}
          </div>
          {working && <span role="status">{c.busy}</span>}
          {hits && <><strong role="status">{hits.length ? c.results + ' · ' + hits.length : c.empty}</strong>
            <small>{c.scoreHint}</small>
            <div className="paleo-list">{hits.map((h, i) => <button key={i} type="button" aria-pressed={s?.hit === h}
              aria-label={c.results + ' ' + (i + 1)} onClick={() => review(h)}>
              {scan && <Detail scan={scan} box={view(h.box)} label={c.excerpt} />}<strong>{key.literal}</strong><span>{h.similarity}/100</span>
            </button>)}</div></>}
        </> : <small>{c.none}</small>}
      </fieldset>}
      {page && <fieldset disabled={blocked}>
        <legend>{c.decisions} · {pageReadings.length}</legend>
        {!pageReadings.length && <small>{c.noReadings}</small>}
        <div className="paleo-list">{pageReadings.map(r => <button key={r.id} type="button" aria-pressed={s?.saved?.id === r.id} onClick={() => edit(r)}>
          <span className={r.status}>{c[r.status]}</span><strong>{r.literal || r.alternative || r.proposal?.text || '…'}</strong>
          <small>{r.hand} · {c[r.kind ?? 'unclassified']} · {r.proposal ? (r.status === 'verified' ? (corrected(r, r.proposal) ? c.corrected : c.accepted) : c.proposal) : c.manual}</small>
        </button>)}</div>
      </fieldset>}
      <fieldset><legend>{c.project}</legend><small>{c.privacy}</small><small>{c.format}</small></fieldset>
    </aside>
  </div>;
}
