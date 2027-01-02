import { useState } from 'react';
import { syncCopy } from '../../i18n/terminalSync';
import type { Answers, Conflict, MergeFile } from '../../integrations/github/threeWay';
import { maxSource } from './runtime/protocol';
import { mergePreview } from './runtime/terminalChanges';

// The plan is tied to one reviewed snapshot. Only the editor draft can be
// updated here. Sending that draft to Bash is a separate, explicit action.
export function TerminalMerge({ plan, lang, disabled, apply }: {
  plan: MergeFile; lang: string; disabled: boolean; apply: (text: string) => void;
}) {
  const t = syncCopy(lang);
  const [answers, setAnswers] = useState<Answers>(new Map());
  const { result, valid } = mergePreview(plan, answers);
  return <section className="terminal-merge" aria-label={t.merge}>
    <strong>{t.merge}</strong>
    <ConflictEditor plan={plan} lang={lang} disabled={disabled} answers={answers} setAnswers={setAnswers} />
    {typeof result === 'string' && <>
      <div>{t.preview}<pre dir="ltr" data-testid="terminal-merged">{result || <em>{t.empty}</em>}</pre></div>
      {!valid && <p role="alert">{t.invalid}</p>}
    </>}
    <div className="code-tools">
      <button type="button" disabled={disabled || !valid} onClick={() => valid && apply(result)}>{t.accept}</button>
    </div>
  </section>;
}

export function ConflictEditor({ plan, lang, disabled, answers, setAnswers }: {
  plan: MergeFile; lang: string; disabled: boolean; answers: Answers; setAnswers: (answers: Answers) => void;
}) {
  const t = syncCopy(lang);
  const [index, select] = useState(0);
  const conflicts = plan.parts.filter((part): part is Conflict => typeof part !== 'string');
  const current = conflicts[index];
  const answer = current && answers.get(current);
  const remaining = conflicts.length - answers.size;
  const otherLength = [...answers].reduce((sum, [part, text]) => sum + (part === current ? 0 : text?.length ?? 0), 0);

  function choose(text?: string | null) {
    if (!current) return;
    const next = new Map(answers);
    if (text == null) next.delete(current);
    else next.set(current, text);
    setAnswers(next);
  }
  return current && <>
    <div className="code-tools">
      <button type="button" disabled={!index} onClick={() => select(index - 1)}>{t.previous}</button>
      <span>{index + 1} / {conflicts.length}</span>
      <button type="button" disabled={index + 1 >= conflicts.length} onClick={() => select(index + 1)}>{t.next}</button>
      <span>{t.remaining} · {remaining}</span>
    </div>
    <div className="terminal-versions">
      <div>{t.project}<pre dir="ltr">{current.ours || <em>{t.empty}</em>}</pre></div>
      <div>{t.terminal}<pre dir="ltr">{current.theirs || <em>{t.empty}</em>}</pre></div>
    </div>
    <details><summary>{t.common}</summary><pre dir="ltr">{current.ancestor || <em>{t.empty}</em>}</pre></details>
    <div className="code-tools">
      <button type="button" aria-pressed={answer === current.ours} disabled={disabled}
        onClick={() => choose(current.ours)}>{t.projectLines}</button>
      <button type="button" aria-pressed={answer === current.theirs} disabled={disabled}
        onClick={() => choose(current.theirs)}>{t.terminalLines}</button>
      <button type="button" disabled={disabled || answer === undefined} onClick={() => choose()}>{t.reset}</button>
    </div>
    <label>{t.edit}
      <textarea key={index} rows={3} dir="ltr" spellCheck={false} disabled={disabled} maxLength={Math.max(0, maxSource - otherLength)}
        value={answer ?? current.ours ?? ''} onChange={event => choose(event.target.value)} />
    </label>
  </>;
}
