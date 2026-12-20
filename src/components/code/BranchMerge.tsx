import { useState } from 'react';
import { githubCopy } from '../../i18n/projectGitHub';
import { assembled, type Answers, type Conflict } from '../../integrations/github/threeWay';
import type { BranchPlan } from '../../integrations/github/client';

export function BranchMerge({ plan, locale, cancel, save }: {
  plan: BranchPlan; locale: string; cancel: () => void; save: (answers: Answers, message: string) => void;
}) {
  const copy = githubCopy(locale);
  const [answers, setAnswers] = useState<Answers>(new Map());
  const [message, setMessage] = useState('');
  const [approved, approve] = useState(false);
  const conflicts = plan.files.flatMap(file => file.parts.filter((part): part is Conflict => typeof part !== 'string'));
  const remaining = conflicts.filter(part => !answers.has(part)).length;
  function choose(part: Conflict, answer?: string | null) {
    approve(false);
    const next = new Map(answers);
    if (answer === undefined) next.delete(part);
    else next.set(part, answer);
    setAnswers(next);
  }
  const show = (text: string | null) => text === null ? <em>{copy.deleted}</em>
    : text === '' ? <em>{copy.emptyText}</em> : <pre>{text}</pre>;
  return <section className="github-merge">
    <strong>{copy.mergeTitle} · {plan.incoming} → {plan.listing.branch}</strong>
    <p>{copy.mergeHint}</p>
    <p>{copy.ancestor} · <code>{plan.ancestor.slice(0, 10)}</code></p>
    <p>{plan.listing.branch} · {plan.listing.head.slice(0, 10)} + {plan.incoming} · {plan.head.slice(0, 10)}</p>
    <p>{copy.unresolved} · {remaining} / {conflicts.length}</p>
    {!plan.files.length && <p>{copy.noDelta}</p>}
    {plan.files.map(file => {
      const result = assembled(file, answers);
      return <section key={file.path}>
        <strong>{file.path}</strong> · {result === undefined ? copy.unresolved :
          result === null ? copy.deleted : result === file.ours ? copy.same : copy.changed}
        {file.parts.map((part, i) => {
          if (typeof part === 'string') return null;
          const answer = answers.get(part);
          return <section key={i} className="github-conflict">
            <div className="diff">
              <div>{plan.listing.branch}{show(part.ours)}</div>
              <div>{copy.ancestor}{show(part.ancestor)}</div>
              <div>{plan.incoming}{show(part.theirs)}</div>
            </div>
            <div className="row">
              <button type="button" aria-pressed={answer === part.ours} onClick={() => choose(part, part.ours)}>
                {copy.take} · {plan.listing.branch}</button>
              <button type="button" aria-pressed={answer === part.theirs} onClick={() => choose(part, part.theirs)}>
                {copy.take} · {plan.incoming}</button>
              {answer !== undefined && <button type="button" onClick={() => choose(part)}>{copy.cancelEdit}</button>}
            </div>
            {answer === null ? <strong>{copy.deleted}</strong> :
              <label>{copy.manual} · {file.path}
                <textarea spellCheck={false} rows={5} value={answer ?? ''}
                  onChange={event => choose(part, event.target.value)} />
              </label>}
          </section>;
        })}
        <details><summary>{copy.previewMerge}</summary>
          <div className="diff">
            <div>{plan.listing.branch}{show(file.ours)}</div>
            <div>{copy.resolution}{result === undefined ? copy.unresolved : show(result)}</div>
          </div>
        </details>
      </section>;
    })}
    <label>{copy.message}<input value={message} maxLength={200} onChange={event => {
      setMessage(event.target.value); approve(false);
    }} /></label>
    <label className="choice"><input type="checkbox" checked={approved} disabled={!!remaining}
      onChange={event => approve(event.target.checked)} />{copy.mergeApproval} · {plan.listing.branch}</label>
    <div className="row">
      <button type="button" onClick={cancel}>{copy.back}</button>
      <button type="button" className="primary" disabled={!approved || !!remaining || !message.trim()}
        onClick={() => save(answers, message)}>{copy.writeMerge} · {plan.listing.branch}</button>
    </div>
  </section>;
}
