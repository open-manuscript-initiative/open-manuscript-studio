import { useEffect, useRef, useState } from 'react';
import { Check, Minus } from 'lucide-react';
import type { Copy } from './copy';
import { draftCopy } from './draftCopy';
import { lineCopy } from './lineCopy';
import { composeLine, conflict, propose, singleLine, type Choice, type startDraft } from './lineDraft';
import { MAX_LINE_LENGTH, type PageInfo, type Reading, type TranscriptLine } from './model';
import { sourceLabel } from './pdfPage';
import type { Scan } from './recognition';
import { Detail } from './ScanBoard';
import { renderSpecimens, type Preview, type SourceFile } from './specimenImages';

type Draft = ReturnType<typeof startDraft>;
interface Props {
  draft: Draft; pages: Map<string, PageInfo>; line: TranscriptLine; scan: Scan; c: Copy; sourceFile: SourceFile;
  insert(text: string): void; change(draft: Draft, edited: boolean): void;
}

function Reference({ reading, sourceFile, pages, c }: Pick<Props, 'sourceFile' | 'pages' | 'c'> & { reading: Reading }) {
  const [preview, setPreview] = useState<Preview>();
  useEffect(() => {
    const controller = new AbortController();
    void renderSpecimens([reading], pages, sourceFile, controller.signal, crops => setPreview(crops.get(reading.id)));
    return () => controller.abort();
  }, [reading, pages, sourceFile]);
  if (!preview) return <small>{c.busy}</small>;
  return 'error' in preview ? <small>{c[preview.error]}</small> : <img alt={c.reference} src={preview.url}/>;
}

export function DraftReview({ draft, pages, scan, line, c, sourceFile, insert, change }: Props) {
  const t = draftCopy(c.locale), l = lineCopy(c.locale);
  const { ordered, choices, current } = draft;
  const choice = choices[current], { key, box } = choice.candidate;
  const blocked = conflict(choices, current);
  const text = composeLine(choices);
  const full = line.text.length + text.length > MAX_LINE_LENGTH;
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => { selected.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [current]);

  function update(patch: Partial<Choice>, advance = false) {
    const next = choices.map((item, index) => index === current ? { ...item, status: 'pending' as const, ...patch } : item);
    const pending = advance ? next.findIndex((item, i) => i > current && item.status === 'pending') : -1;
    change({ ordered, choices: next, current: pending < 0 ? current : pending }, true);
  }
  return <>
    <div className="paleo-row paleo-tools">
      <strong aria-live="polite">{t.position} {current + 1}/{ordered.length}</strong>
      <div className="paleo-positions">
        {choices.map(({ status }, i) => <button key={i} type="button" aria-pressed={i === current}
          ref={i === current ? selected : undefined} onClick={() => change({ ...draft, current: i }, false)}
          aria-label={t.position + ' ' + (i + 1) + (status === 'include' ? ' · ' + c.accepted : status === 'skip' ? ' · ' + t.skip : '')}>
          {status === 'include' ? <Check size={14} className="verified"/> : status === 'skip' ? <Minus size={14}/> : null}{i + 1}
        </button>)}
      </div>
    </div>
    <div className="paleo-draft-body">
      <div className="paleo-draft-pair">
        <div><small>{c.excerpt}</small><Detail scan={scan} box={box} label={c.excerpt}/></div>
        <div><small>{c.reference} · {sourceLabel(pages.get(key.page)!)}</small>
          {key.page === scan.page.sha256 ? <Detail scan={scan} box={key.box} label={c.reference}/> :
            <Reference key={key.id} reading={key} c={c} pages={pages} sourceFile={sourceFile}/>}</div>
      </div>
      <div className="paleo-row paleo-alternatives">
        {ordered[current].alternatives.map(item => <button key={item.key.id} type="button"
          aria-pressed={choice.candidate === item} onClick={() => { if (choice.candidate !== item) update(propose(item)); }}>
          <b dir="auto">{item.key.literal}</b>
          <small>{c[item.key.kind ?? 'unclassified']} {item.key.variant}</small>
          {item.similarity === undefined ? <span className="verified">{c.verified}</span> : <span>{item.similarity}/100</span>}
        </button>)}
      </div>
      <small>{c.scoreHint}</small>
      <div className="paleo-row paleo-draft-edit">
        <label>{c.literal}<input dir="auto" spellCheck={false} value={choice.text} maxLength={MAX_LINE_LENGTH}
          onChange={e => update({ text: singleLine(e.target.value) })}/></label>
        <label>{t.before}<select value={choice.before} onChange={e => update({ before: e.target.value as Choice['before'] })}>
          <option value="space">{t.space}</option><option value="join">{t.join}</option><option value="gap">{t.gap}</option>
        </select></label>
        <button type="button" onClick={() => update({ status: 'skip' }, true)}>{t.skip}</button>
        <button type="button" className="paleo-primary" disabled={blocked >= 0 || !choice.text.trim() || choice.status === 'include'}
          onClick={() => update({ status: 'include' }, true)}><Check size={15}/>{t.use}</button>
      </div>
      {blocked >= 0 && <p role="alert">{t.conflict} · {blocked + 1}</p>}
    </div>
    <footer>
      <div className="paleo-row"><strong>{t.preview} · {choices.filter(x => x.status === 'include').length}/{choices.length}</strong>
        <button type="button" className="paleo-primary paleo-push" disabled={!text || full} onClick={() => insert(text)}>{t.insert}</button>
      </div>
      <output dir="auto" aria-label={t.preview}>{text}</output>
      {full ? <p role="alert">{l.tooLong}</p> : <small>{t.hint}</small>}
    </footer>
  </>;
}
