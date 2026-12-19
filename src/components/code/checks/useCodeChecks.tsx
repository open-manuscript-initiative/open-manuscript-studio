import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { CircleAlert, CircleOff, ListChecks, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import type { Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { diagnosticCount, setDiagnostics } from '@codemirror/lint';
import type { CodeLanguage } from '../../../model/codeFiles';
import { checkCopy } from '../../../i18n/codeChecks';
import { languageNames } from '../../../i18n/codeLanguages';
import { checkLimit, readReport, severity, supportsSyntax, type Issue, type Report } from './protocol';
import './codeChecks.css';

type Result = Report | 'limit' | 'unavailable';
const delay = 450;
const deadline = 5000;

export function useCodeChecks(view: RefObject<EditorView | null>, doc: Text, language: CodeLanguage, lang: string) {
  const copy = checkCopy(lang);
  const [open, expand] = useState(false);
  const [auto, toggle] = useState(true);
  const worker = useRef<Worker | null>(null);
  const revision = useMemo(() => ({ doc, language, auto }), [doc, language, auto]);
  const [request, check] = useState<{ revision: typeof revision }>();
  const manual = request?.revision === revision ? request : undefined;
  const [last, publish] = useState<{ revision: typeof revision; manual?: typeof manual; value: Result }>();
  const result = last?.revision === revision && last.manual === manual ? last.value : undefined;
  const empty = !doc.length || language === 'text';
  const oversized = doc.length > checkLimit;
  const active = !empty && !oversized && (auto || !!manual);
  const issues = typeof result === 'object' ? result.issues : [];
  const errors = issues.filter(item => severity(item.rule) === 'error').length;
  const warnings = issues.length - errors;
  const basic = !supportsSyntax(language);
  const summary = empty ? copy.empty : oversized || result === 'limit' ? copy.limit : !active ? copy.off
    : !result ? copy.checking : result === 'unavailable' ? copy.unavailable : copy.ready;

  useLayoutEffect(() => () => {
    worker.current?.terminate();
    worker.current = null;
  }, [language, auto]);

  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor) return;
    if (diagnosticCount(editor.state)) editor.dispatch(setDiagnostics(editor.state, []));
    if (!active) return;

    // Reuse a warm parser after success. An edit during parsing terminates
    // that worker so a late reply can never be mistaken for a newer check.
    let pending: Worker | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let disposed = false;
    const finish = (value: Result) => {
      if (disposed) return;
      clearTimeout(timer);
      if (pending) {
        pending.onmessage = pending.onerror = pending.onmessageerror = null;
        if (value === 'unavailable') {
          pending.terminate();
          worker.current = null;
        }
        pending = undefined;
      }
      if (editor !== view.current || editor.state.doc !== doc) return;
      if (typeof value === 'object') {
        editor.dispatch(setDiagnostics(editor.state, value.issues.map(({ rule, from, to }) => ({
          from, to, severity: severity(rule), message: copy.rules[rule],
        }))));
      }
      publish({ revision, manual, value });
    };
    timer = setTimeout(() => {
      const source = doc.toString();
      if (new TextEncoder().encode(source).length > checkLimit) return finish('limit');
      if (!source.trim()) return finish({ issues: [], truncated: false });
      try {
        pending = worker.current ?? new Worker(new URL('./check.worker.ts', import.meta.url),
          { type: 'module', name: 'omi-code-check' });
        worker.current = pending;
        timer = setTimeout(() => finish('unavailable'), deadline);
        pending.onmessage = event => finish(readReport(event.data, doc.length) ?? 'unavailable');
        pending.onerror = event => { event.preventDefault(); finish('unavailable'); };
        pending.onmessageerror = () => finish('unavailable');
        pending.postMessage({ source, language });
      } catch { finish('unavailable'); }
    }, manual ? 0 : delay);
    return () => {
      disposed = true;
      clearTimeout(timer);
      if (pending) {
        pending.terminate();
        worker.current = null;
      }
    };
  }, [view, doc, language, copy, revision, active, manual]);

  function jump({ from, to }: Issue) {
    const editor = view.current;
    if (!editor || editor.state.doc !== doc) return;
    editor.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
    editor.focus();
  }

  const unavailable = oversized || result === 'limit' || result === 'unavailable';
  const CheckIcon = unavailable ? CircleAlert : !auto && !manual ? CircleOff : active && !result ? LoaderCircle : ListChecks;
  const counts = <>{!!errors && <b className="code-check-error"><CircleAlert aria-hidden />{errors}</b>}
    {!!warnings && <b className="code-check-warning"><TriangleAlert aria-hidden />{warnings}</b>}</>;
  const label = copy.title + ' · ' + (issues.length ? [copy.errors, errors, copy.warnings, warnings].join(' ') : summary);
  return {
    control: language !== 'text' && <button className="code-check-button" type="button" aria-expanded={open}
      aria-label={label} title={label} onClick={() => expand(!open)}>
      {issues.length ? counts : <CheckIcon className={unavailable ? 'code-check-warning' : undefined} aria-hidden />}
      <span>{basic ? copy.basic : copy.title}</span>
    </button>,
    panel: language !== 'text' && open && <section className="code-checks" aria-label={copy.title}>
      <div>
        <strong>{copy.title} · {languageNames[language]}</strong>
        <label><input type="checkbox" checked={auto} onChange={event => toggle(event.target.checked)} />{copy.auto}</label>
        <button type="button" disabled={empty || oversized} onClick={() => check({ revision })}>{copy.run}</button>
        <button type="button" aria-label={copy.close} title={copy.close} onClick={() => expand(false)}><X aria-hidden /></button>
      </div>
      <p>{basic ? copy.basicHint : copy.hint} {language === 'lua' ? copy.lua : language === 'sql' ? copy.sql : ''}</p>
      <div aria-live="polite">{issues.length ? <>
        {copy.errors} {errors} · {copy.warnings} {warnings}
        {typeof result === 'object' && result.truncated && <strong>{copy.truncated}</strong>}
      </> : summary}</div>
      {issues.length > 0 && <ol>{issues.map((item, index) => {
        const { from, rule } = item;
        const line = doc.lineAt(from);
        const error = severity(rule) === 'error';
        return <li key={index}><button type="button" onClick={() => jump(item)}>
          <b className={error ? 'code-check-error' : 'code-check-warning'}>{error ? copy.error : copy.warning}</b>
          <code>{line.number}:{from - line.from + 1}</code>
          {copy.rules[rule]}
        </button></li>;
      })}</ol>}
    </section>,
  };
}
