import { development } from '../../../i18n/development';
import { literalRepair } from './literalRepair';
import type { DebugSession } from './breakpoints';
import { useLayoutEffect, useMemo, useState, useSyncExternalStore, type RefObject } from 'react';
import { CircleAlert, CircleOff, ListChecks, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import type { Text } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import type { Repair } from './referenceEdit';
import { EditorView } from '@codemirror/view';
import { diagnosticCount, setDiagnostics } from '@codemirror/lint';
import type { CodeLanguage } from '../../../model/codeFiles';
import { checkCopy } from '../../../i18n/codeChecks';
import { languageNames } from '../../../i18n/codeLanguages';
import { checkLimit, combineReports, severity, supportsSyntax, type Issue, type Report } from './protocol';
import { ResultImpact } from './ResultImpact';
import { TrialRun } from './TrialRun';
import { SqlPlan } from './SqlPlan';
import { TracePanel } from './TracePanel';
import { PackageList } from './PackageList';
import { ProjectGuidePanel } from './ProjectGuidePanel';
import { ProjectTests, type TestHistory } from './ProjectTests';
import { CheckSession } from './workerSession';
import { inspectProject, message, ProjectReview, siblings, type Review } from './projectReview';
import { withinBudget, type ProjectFile, type ProjectReport } from './project';
import './codeChecks.css';

type Result = (Report & {
  typeStatus?: 'typePending' | 'typeFailed' | 'typeSkipped' | 'incomplete';
  project?: { files: Exclude<ReturnType<typeof siblings>, string | undefined>; reports: ProjectReport };
}) | 'limit' | 'unavailable' | 'projectLimit';

const subscribeNone = () => () => {};
const current = () => true;
const delay = 450;

export function useCodeChecks(view: RefObject<EditorView | null>, doc: Text, language: CodeLanguage, lang: string, debug: DebugSession, testHistory: TestHistory, review: Review) {
  const copy = checkCopy(lang);
  const { workspace, sourceId, name, focus } = review;
  const stale = !useSyncExternalStore(workspace?.subscribe ?? subscribeNone, workspace?.current ?? current);
  const others = useMemo(() => siblings(workspace, sourceId, review.openFiles), [workspace, sourceId, review.openFiles]);
  const [open, expand] = useState(focus?.open ?? !!focus);
  function showChecks(value: boolean) {
    if (!value) testHistory.watch[1](undefined);
    expand(value);
  }
  const [auto, toggle] = useState(focus?.auto ?? true);
  const [syntaxSession] = useState(() => new CheckSession(false));
  const [typeSession] = useState(() => new CheckSession(true));
  const [typed, setTyped] = useState(focus?.typed ?? true);
  const [js, setJs] = useState(focus?.js ?? false);
  const [pythonTypes, setPythonTypes] = useState(focus?.pythonTypes ?? true);
  const isTS = language === 'typescript' || language === 'tsx';
  const isJS = language === 'javascript' || language === 'jsx';
  const types = isTS ? typed : isJS && js;
  const revision = useMemo(() => ({ doc, language, auto, types, others, name, stale, typed, js, pythonTypes }),
    [doc, language, auto, types, others, name, stale, typed, js, pythonTypes]);
  const [request, check] = useState<{ revision: typeof revision }>();
  const manual = request?.revision === revision ? request : undefined;
  const [last, publish] = useState<{ revision: typeof revision; manual?: typeof manual; value: Result }>();
  const result = last?.revision === revision && last.manual === manual ? last.value : undefined;
  const visible = !!workspace || language !== 'text';
  const empty = !workspace && (!doc.length || !visible);
  const oversized = !workspace && doc.length > checkLimit;
  const active = !stale && !empty && !oversized && (auto || !!manual);
  const project = typeof result === 'object' ? result.project : undefined;
  const sqlFiles = useMemo<ProjectFile[] | undefined>(() => language === 'sql' && !workspace
    ? [{ name: 'query.sql', language, source: doc.toString() }] : project?.files, [language, workspace, doc, project]);
  const issues = project ? project.reports.flatMap(report => report.issues) : typeof result === 'object' ? result.issues : [];
  const typeStatus = typeof result === 'object' && result.typeStatus;
  const errors = issues.filter(item => severity(item.rule) === 'error').length;
  const warnings = issues.length - errors;
  const basic = !workspace && !supportsSyntax(language);
  const summary = stale ? copy.stale : result === 'projectLimit' ? copy.projectLimit : empty ? copy.empty : oversized || result === 'limit' ? copy.limit : !active ? copy.off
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
      if (others && name) {
        if (others === 'projectLimit') return show(others);
        const files = [{ id: sourceId ?? '', name, language, source }, ...others];
        if (!withinBudget(files)) return show('projectLimit');
        const display = (reports: ProjectReport, pending = false) => show({
          ...reports[0]!, project: { files, reports },
          typeStatus: pending ? 'typePending' : reports.some(report => report.status) ? 'incomplete' : undefined,
        });
        const reports = await inspectProject({ files, typed, js, pythonTypes }, syntaxSession, typeSession, signal,
          partial => display(partial, true));
        return reports ? display(reports) : show('unavailable');
      }
      if (new TextEncoder().encode(source).length > checkLimit) return show('limit');
      if (!source.trim()) return show({ issues: [], truncated: false });
      const syntax = await syntaxSession.run({ source, language, pythonTypes }, signal);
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
  }, [view, doc, language, copy, revision, active, manual, types, syntaxSession, typeSession, others, name, sourceId, typed, js, pythonTypes]);

  function navigateProject(index: number, pos: Pick<Issue, 'from' | 'to'>) {
    if (!project || review.busy || !workspace?.current()) return;
    if (!index) jump(pos);
    else review.navigate(project.files[index]!.id, { ...pos, auto, typed, js, pythonTypes, open: true });
  }
  function jump({ from, to }: Pick<Issue, 'from' | 'to'>) {
    const editor = view.current;
    if (!editor || editor.state.doc !== doc) return;
    editor.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
    editor.focus();
  }

  function repair(item: Pick<Issue, 'from' | 'to'>, choice: Repair) {
    const editor = view.current;
    const { from, to } = item;
    if (!editor || review.busy || (workspace && !workspace.current()) || editor.state.doc !== doc ||
        doc.sliceString(from, to) !== choice.before) return;
    editor.dispatch({
      changes: { from, to, insert: choice.after },
      selection: { anchor: from, head: from + choice.after.length },
      annotations: isolateHistory.of('full'),
      userEvent: 'input.replace',
      scrollIntoView: true,
    });
    editor.focus();
  }

  const unavailable = stale || result === 'projectLimit' || typeStatus === 'incomplete' || typeStatus === 'typeFailed' || oversized || result === 'limit' || result === 'unavailable';
  const CheckIcon = unavailable ? CircleAlert : !auto && !manual ? CircleOff : active && (!result || typeStatus === 'typePending') ? LoaderCircle : ListChecks;
  const counts = <>{!!errors && <b className="code-check-error"><CircleAlert aria-hidden />{errors}</b>}
    {!!warnings && <b className="code-check-warning"><TriangleAlert aria-hidden />{warnings}</b>}</>;
  const label = copy.title + ' · ' + (issues.length ? [copy.errors, errors, copy.warnings, warnings, typeStatus ? copy[typeStatus] : ''].join(' ').trim() : summary);
  return {
    settings: { auto, typed, js, pythonTypes, open },
    control: visible && <button className="code-check-button" type="button" aria-expanded={open}
      aria-label={label} title={label} onClick={() => showChecks(!open)}>
      {issues.length ? counts : <CheckIcon className={unavailable ? 'code-check-warning' : undefined} aria-hidden />}
      <span>{basic ? copy.basic : copy.title}</span>
    </button>,
    panel: visible && open && <section className="code-checks" aria-label={copy.title}>
      <div>
        <strong>{copy.title} · {languageNames[language]}</strong>
        <label><input type="checkbox" checked={auto} onChange={event => {
          if (!event.target.checked) testHistory.watch[1](undefined);
          toggle(event.target.checked);
        }} />{copy.auto}</label>
        {(language === 'python' || review.openFiles?.some(f => f.language === 'python')) &&
          <label><input type="checkbox" checked={pythonTypes} onChange={event => setPythonTypes(event.target.checked)} />{copy.types} · Python</label>}
        {workspace ? <>
          <label><input type="checkbox" checked={typed} onChange={event => setTyped(event.target.checked)} />{copy.types} · TS/TSX</label>
          <label><input type="checkbox" checked={js} onChange={event => setJs(event.target.checked)} />{copy.types} · JS/JSX</label>
        </> : (isTS || isJS) && <label><input type="checkbox" checked={types}
          onChange={event => (isTS ? setTyped : setJs)(event.target.checked)} />{copy.types}</label>}
        <button type="button" disabled={empty || oversized || stale} onClick={() => check({ revision })}>{copy.run}</button>
        <button type="button" aria-label={copy.close} title={copy.close} onClick={() => showChecks(false)}><X aria-hidden /></button>
      </div>
      <p>{workspace ? copy.projectHint : basic ? copy.basicHint : copy.hint} {!workspace && types && copy.typeHint} {language === 'lua' ? copy.lua : language === 'sql' ? copy.sql : language === 'r' ? development(lang).r : ''}</p>
      <div aria-live="polite">{issues.length ? <>
        {copy.errors} {errors} · {copy.warnings} {warnings} {typeStatus && copy[typeStatus]}
        {!project && typeof result === 'object' && result.truncated && <strong>{copy.truncated}</strong>}
      </> : summary}</div>
      {language === 'sql' && sqlFiles && <SqlPlan files={sqlFiles} busy={review.busy || stale} lang={lang} />}
      {project && <TrialRun {...project} review={review} lang={lang} />}
      {project && <TracePanel debug={debug} view={view} {...project} lang={lang} busy={review.busy} jump={jump} />}
      {project && <PackageList files={project.files} lang={lang} busy={review.busy} open={index => {
        if (!review.busy && workspace?.current()) review.navigate(project.files[index]!.id,
          { from: 0, to: 0, auto, typed, js, pythonTypes, open: true });
      }} change={(field, version) => repair(field, { name: version, before: field.before, after: JSON.stringify(version) })} />}
      {project && <ProjectGuidePanel {...project} lang={lang} busy={review.busy || stale}
        go={navigateProject} />}
      {project && <ProjectTests {...project} view={view} lang={lang} busy={review.busy} history={testHistory} ready={auto && !unavailable && typeStatus !== 'typePending'}
        go={navigateProject} />}
      <ResultImpact files={project?.files} review={review} lang={lang} />
      {project ? <ProjectReview {...project} copy={copy} review={review} jump={jump} repair={repair} settings={{ auto, typed, js, pythonTypes }} />
        : issues.length > 0 && <ol>{issues.map((item, index) => {
        const fix = item.rule.startsWith('py') && literalRepair(doc.toString(), item);
        const { from, rule } = item;
        const line = doc.lineAt(from);
        const error = severity(rule) === 'error';
        return <li key={index}><button type="button" onClick={() => jump(item)}>
          <b className={error ? 'code-check-error' : 'code-check-warning'}>{error ? copy.error : copy.warning}</b>
          <code>{line.number}:{from - line.from + 1}</code>
          {message(copy, item)}
        </button>{fix && <button type="button" disabled={review.busy} onClick={() => repair(item, fix)}>{fix.name}</button>}</li>;
      })}</ol>}
    </section>,
  };
}
