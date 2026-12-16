import { sourceLabel } from './pdfPage';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, ChevronLeft, ChevronRight, MapPin, Pin, PinOff, Search, X } from 'lucide-react';
import type { Copy } from './copy';
import { specimenKinds, type PageInfo, type Project, type Reading } from './model';
import { specimenGroups, type KindFilter } from './specimens';
import { renderSpecimens, type Preview, type SourceFile } from './specimenImages';

const perPage = 12;
interface Props {
  project: Project; page: PageInfo; c: Copy; hand: string; keyReading?: Reading; canSearch: boolean;
  sourceFile: SourceFile; close(): void; jump(r: Reading): void; search(r: Reading): void;
}

export function SpecimenLibrary({ project, page, c, hand, keyReading, canSearch, sourceFile, close, jump, search }: Props) {
  const title = useId(), dialog = useRef<HTMLDialogElement>(null);
  const hands = useMemo(() => [...new Set(project.readings.filter(r => r.status === 'verified').map(r => r.hand))]
    .sort(new Intl.Collator(c.locale, { numeric: true }).compare), [project, c]);
  const [scribe, setScribe] = useState(hands.includes(hand) ? hand : hands[0] ?? hand);
  const [kind, setKind] = useState<KindFilter>('all'), [query, setQuery] = useState('');
  const [active, setActive] = useState(keyReading?.id);
  const [pinned, setPinned] = useState<Reading>();
  const [images, setImages] = useState(new Map<string, Preview>());
  const pages = useMemo(() => new Map(project.pages.map(p => [p.sha256, p])), [project]);
  const groups = useMemo(() => specimenGroups(project, scribe, kind, query, c.locale), [project, scribe, kind, query, c]);
  const current = groups.find(g => g.examples.some(r => r.id === active)) ?? groups[0];
  const [offset, setOffset] = useState(() => {
    const index = current?.examples.findIndex(r => r.id === active) ?? -1;
    return index > 0 ? Math.floor(index / perPage) * perPage : 0;
  });
  const visible = useMemo(() => {
    const items = current?.examples.slice(offset, offset + perPage) ?? [];
    return pinned ? [pinned, ...items.filter(r => r.id !== pinned.id)] : items;
  }, [current, offset, pinned]);
  function reset() { setOffset(0); setActive(undefined); }
  useLayoutEffect(() => {
    const target = dialog.current!;
    target.showModal();
    return () => target.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setImages(new Map());
    const timer = setTimeout(() => {
      void renderSpecimens(visible, pages, sourceFile, controller.signal,
        batch => setImages(previous => new Map([...previous, ...batch])));
    }, 120);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [visible, pages, sourceFile]);

  return createPortal(<dialog ref={dialog} aria-labelledby={title} className="paleo-dialog paleo-library"
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}>
    <header className="paleo-row">
      <h2 id={title}><BookOpen size={19} />{c.library}</h2>
      <span>{c.examples} · {groups.reduce((n, g) => n + g.examples.length, 0)}</span>
      <button type="button" className="paleo-push" aria-label={c.close} onClick={close}><X size={18}/></button>
    </header>
    <div className="paleo-row paleo-tools">
      <label>{c.hand}<select value={scribe} onChange={e => { setScribe(e.target.value); reset(); }}>
        {hands.map(name => <option key={name}>{name}</option>)}
      </select></label>
      <label>{c.kind}<select value={kind} onChange={e => { setKind(e.target.value as KindFilter); reset(); }}>
        {(['all', ...specimenKinds, 'unclassified'] as const).map(value =>
          <option value={value} key={value}>{c[value]}</option>)}
      </select></label>
      <label>{c.filter}<input type="search" value={query} placeholder={c.filterHint} maxLength={2000}
        onChange={e => { setQuery(e.target.value); reset(); }} /></label>
    </div>
    <div className="paleo-catalog">
      <nav aria-label={c.groupCount}>
        <strong>{c.groupCount} · {groups.length}</strong>
        {groups.map(g => <button key={g.id} type="button" aria-pressed={g === current}
          onClick={() => { setActive(g.examples[0].id); setOffset(0); }}>
          <b dir="auto">{g.literal}</b><small>{c[g.kind]}</small><span>{g.examples.length}</span>
        </button>)}
      </nav>
      <section>
        <div className="paleo-row paleo-catalog-head">
          {current && <h3 dir="auto">{current.literal} · {c[current.kind]} · {current.examples.length}</h3>}
          {current && current.examples.length > perPage && <div className="paleo-row">
            <button type="button" disabled={!offset} aria-label={c.previous} onClick={() => setOffset(offset - perPage)}>
              <ChevronLeft size={16}/></button>
            <span>{offset + 1}–{Math.min(current.examples.length, offset + perPage)}</span>
            <button type="button" disabled={offset + perPage >= current.examples.length} aria-label={c.next}
              onClick={() => setOffset(offset + perPage)}><ChevronRight size={16}/></button>
          </div>}
          <small className="paleo-push">{c.target} · {sourceLabel(page)}</small>
        </div>
        {!current && <p role="status">{c.noExamples}</p>}
        <div className="paleo-cards">
          {visible.map(r => {
            const preview = images.get(r.id), pin = pinned === r, source = sourceLabel(pages.get(r.page)!);
            const Icon = pin ? PinOff : Pin;
            return <article key={r.id} className={pin ? 'paleo-pinned' : ''}>
              <div className="paleo-row">
                <strong dir="auto">{r.literal}</strong><small>{c[r.kind ?? 'unclassified']}</small>
                <button type="button" className="paleo-push" title={pin ? c.unpin : c.pin} aria-label={pin ? c.unpin : c.pin}
                  onClick={() => setPinned(pin ? undefined : r)}><Icon size={15}/></button>
              </div>
              <div className="paleo-crop">
                {preview && 'url' in preview ? <img alt={r.literal + ' · ' + source} src={preview.url} /> :
                  <small>{preview ? c[preview.error] : c.busy}</small>}
              </div>
              <div className="paleo-card-meta">
                {pin && <b>{c.reference}</b>}
                <span>{r.hand}{r.variant && ' · ' + r.variant}</span>
                {r.expanded && <span>{c.expanded} · {r.expanded}</span>}
                <small>{source} · {r.box.x}, {r.box.y}</small>
              </div>
              <div className="paleo-row">
                <button type="button" onClick={() => jump(r)}><MapPin size={14}/>{c.openSource}</button>
                <button type="button" className="paleo-primary" disabled={!canSearch} onClick={() => search(r)}>
                  <Search size={14}/>{c.matchHere}</button>
              </div>
            </article>;
          })}
        </div>
      </section>
    </div>
  </dialog>, document.body);
}
