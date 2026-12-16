import { useEffect, useState } from 'react';
import { Check, CircleHelp, PencilLine, X } from 'lucide-react';
import { previewDraft, type AdaptiveDraft, type Fragment } from './adaptiveReadings';
import type { Copy } from './copy';
import { lineCopy } from './lineCopy';
import type { Mode } from './lineParts';
import { MAX_LINE_LENGTH, type Reading } from './model';
import { partsCopy } from './partsCopy';

export interface PreviewInput {
  fragments: Fragment[];
  readings: Reading[];
  page: string;
  hand: string;
  pairs: Map<string, number>;
  rtl: boolean;
  mode: Mode;
}

interface Props {
  input: PreviewInput;
  c: Copy;
  active: number;
  disabled: boolean;
  empty: boolean;
  select(index: number): void;
  treat(treatment: Fragment['treatment']): void;
  insert(text: string): void;
}

export function AdaptivePreview({ input, c, active, select, treat, insert, disabled, empty }: Props) {
  const t = partsCopy(c.locale);
  const [result, setResult] = useState<{ input: PreviewInput; draft?: AdaptiveDraft }>();
  useEffect(() => {
    const controller = new AbortController();
    const { fragments, readings, page, hand, pairs, rtl, mode } = input;
    void previewDraft(fragments, readings, page, hand, pairs, rtl, mode, controller.signal).then(draft => {
      if (!controller.signal.aborted) setResult({ input, draft });
    }).catch(() => { if (!controller.signal.aborted) setResult({ input }); });
    return () => controller.abort();
  }, [input]);

  // A stale preview must never be applied after editing the division or a key.
  if (result?.input !== input) return <small role="status">{c.busy}</small>;
  if (!result.draft) return <small role="alert">{c.failed}</small>;
  const { parts, proposed, text } = result.draft;
  const current = parts.find(p => p.index === active)!;
  const long = text.length > MAX_LINE_LENGTH;
  const canInsert = proposed > 0 || parts.some(part => part.verified);
  return <section className="paleo-adaptive" aria-label={t.adaptive}>
    <div className="paleo-row">
      <strong role="status">{t.proposed} · {proposed}/{parts.length}</strong>
      <small>{t.reviewHint}</small>
    </div>
    <div className="paleo-row" dir={input.rtl ? 'rtl' : 'ltr'}>
      {parts.map(({ index, text: literal, verified, ignored, suggestion }, i) => {
        const predicted = suggestion && !input.fragments[index].treatment;
        const state = verified ? t.checked : ignored ? t.nonText : predicted ? t.proposed : t.unresolved;
        return <button type="button" key={index} aria-pressed={index === active} title={state}
          aria-label={t.part + ' ' + (i + 1) + ' · ' + state + (ignored ? '' : ' · ' + literal)}
          className={verified ? 'verified' : predicted ? 'suggested' : 'uncertain'} onClick={() => select(index)}>
          {ignored ? <X size={14}/> : verified ? <Check size={14}/> : predicted ? <PencilLine size={14}/> : <CircleHelp size={14}/>}
          <bdi>{ignored ? i + 1 : literal}</bdi>
        </button>;
      })}
    </div>
    {!current.verified && <div className="paleo-row">
      {current.suggestion && !current.ignored && <label><input type="checkbox" checked={input.fragments[active].treatment === 'gap'}
        onChange={e => treat(e.target.checked ? 'gap' : undefined)}/>{t.omit}</label>}
      <label><input type="checkbox" checked={current.ignored}
        onChange={e => treat(e.target.checked ? 'ignore' : undefined)}/>{t.nonText}</label>
    </div>}
    {!current.verified && !current.ignored && !current.suggestion && <small>{current.choices.length ? t.ambiguous : t.unknown}</small>}
    {long ? <small role="alert">{lineCopy(c.locale).tooLong}</small> : <p dir="auto">{text}</p>}
    {!empty ? <small>{t.preserve}</small> : <button type="button" className="paleo-primary" disabled={disabled || long || !canInsert}
      onClick={() => insert(text)}>{t.insertDraft}</button>}
  </section>;
}
