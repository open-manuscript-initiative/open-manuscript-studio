import { useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import { CircleAlert, CircleOff, ListChecks, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import type { Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { diagnosticCount, setDiagnostics } from '@codemirror/lint';
import type { CodeLanguage } from '../../../model/codeFiles';
import { checkCopy } from '../../../i18n/codeChecks';
import { languageNames } from '../../../i18n/codeLanguages';
import { checkLimit, combineReports, severity, supportsSyntax, type Issue, type Report } from './protocol';
import { CheckSession } from './workerSession';
import './codeChecks.css';

type Result = (Report & { typeStatus?: 'typePending' | 'typeFailed' | 'typeSkipped' }) | 'limit' | 'unavailable';

function message(copy: ReturnType<typeof checkCopy>, item: Issue) {
  return copy.rules[item.rule] + (item.code ? ' TS' + item.code + ' · ' + item.detail : '');
}

const delay = 450;

export function useCodeChecks(view: RefObject<EditorView | null>, doc: Text, language: CodeLanguage, lang: string) {
  const copy = checkCopy(lang);
  const [open, expand] = useState(false);
  const [auto, toggle] = useState(true);
  const [syntaxSession] = useState(() => new CheckSession(false));
  const [typeSession] = useState(() => new CheckSession(true));
  const [typed, setTyped] = useState(true);
  const [js, setJs] = useState(false);
  const isTS = language === 'typescript' || language === 'tsx';
  const isJS = language === 'javascript' || language === 'jsx';
  const types = isTS ? typed : isJS && js;
  const revision = useMemo(() => ({ doc, language, auto, types }), [doc, language, auto, types]);
  const [request, check] = useState<{ revision: typeof revision }>();
  const manual = request?.revision === revision ? request : undefined;
  const [last, publish] = useState<{ revision: typeof revision; manual?: typeof manual; value: Result }>();
  const result = last?.revision === revision && last.manual === manual ? last.value : undefined;
  const empty = !doc.length || language === 'text';
  const oversized = doc.length > checkLimit;
  const active = !empty && !oversized && (auto || !!manual);
  const issues = typeof result === 'object' ? result.issues : [];
  const typeStatus = typeof result === 'object' && result.typeStatus;
  const errors = issues.filter(item => severity(item.rule) === 'error').length;
  const warnings = issues.length - errors;
  const basic = !supportsSyntax(language);
  const summary = empty ? copy.empty : oversized || result === 'limit' ? copy.limit : !active ? copy.off
    : typeStatus ? copy[typeStatus] : !result ? copy.checking : result === 'unavailable' ? copy.unavailable : copy.ready;

  useLayoutEffect(() => () => {
    syntaxSession.dispose();
    typeSession.dispose();
  }, [syntaxSession, typeSession, language, auto, types]);

  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor) return;
    if (diagnosticCount(editor.state)) editor.dispatch(setDiagnostics(editor.state, []));
    if (!active) return;

    const controller = new AbortController();
    const { signal } = controller;
    const show = (value: Result) => {
      if (signal.aborted || editor !== view.current || editor.state.doc !== doc) return;
      if (typeof value === 'object') {
        editor.dispatch(setDiagnostics(editor.state, value.issues.map(item => ({
          from: item.from, to: item.to, severity: severity(item.rule), message: message(copy, item),
        }))));
      }
      publish({ revision, manual, value });
    };
    const timer = setTimeout(async () => {
      const source = doc.toString();
      if (new TextEncoder().encode(source).length > checkLimit) return show('limit');
      if (!source.trim()) return show({ issues: [], truncated: false });
      const syntax = await syntaxSession.run({ source, language }, signal);
      if (!syntax) return show('unavailable');
      if (!types || signal.aborted) return show(syntax);
      if (syntax.issues.some(item => severity(item.rule) === 'error')) {
        return show({ ...syntax, typeStatus: 'typeSkipped' });
      }
      show({ ...syntax, typeStatus: 'typePending' });
      const semantic = await typeSession.run({ source, language }, signal);
      show(semantic ? combineReports(syntax, semantic) : { ...syntax, typeStatus: 'typeFailed' });
    }, manual ? 0 : delay);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [view, doc, language, copy, revision, active, manual, types, syntaxSession, typeSession]);

  function jump({ from, to }: Issue) {
    const editor = view.current;
    if (!editor || editor.state.doc !== doc) return;
    editor.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
    editor.focus();
  }

  const unavailable = typeStatus === 'typeFailed' || oversized || result === 'limit' || result === 'unavailable';
  const CheckIcon = unavailable ? CircleAlert : !auto && !manual ? CircleOff : active && (!result || typeStatus === 'typePending') ? LoaderCircle : ListChecks;
  const counts = <>{!!errors && <b className="code-check-error"><CircleAlert aria-hidden />{errors}</b>}
    {!!warnings && <b className="code-check-warning"><TriangleAlert aria-hidden />{warnings}</b>}</>;
  const label = copy.title + ' · ' + (issues.length ? [copy.errors, errors, copy.warnings, warnings, typeStatus ? copy[typeStatus] : ''].join(' ').trim() : summary);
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
        {(isTS || isJS) && <label><input type="checkbox" checked={types}
          onChange={event => (isTS ? setTyped : setJs)(event.target.checked)} />{copy.types}</label>}
        <button type="button" disabled={empty || oversized} onClick={() => check({ revision })}>{copy.run}</button>
        <button type="button" aria-label={copy.close} title={copy.close} onClick={() => expand(false)}><X aria-hidden /></button>
      </div>
      <p>{basic ? copy.basicHint : copy.hint} {types && copy.typeHint} {language === 'lua' ? copy.lua : language === 'sql' ? copy.sql : ''}</p>
      <div aria-live="polite">{issues.length ? <>
        {copy.errors} {errors} · {copy.warnings} {warnings} {typeStatus && copy[typeStatus]}
        {typeof result === 'object' && result.truncated && <strong>{copy.truncated}</strong>}
      </> : summary}</div>
      {issues.length > 0 && <ol>{issues.map((item, index) => {
        const { from, rule } = item;
        const line = doc.lineAt(from);
        const error = severity(rule) === 'error';
        return <li key={index}><button type="button" onClick={() => jump(item)}>
          <b className={error ? 'code-check-error' : 'code-check-warning'}>{error ? copy.error : copy.warning}</b>
          <code>{line.number}:{from - line.from + 1}</code>
          {message(copy, item)}
        </button></li>;
      })}</ol>}
    </section>,
  };
}
