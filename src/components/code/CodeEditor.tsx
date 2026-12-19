import { searchCopy } from '../../i18n/sourceSearch';
import { SourceSearch, type Lookup } from './checks/SourceSearch';
import { scripts } from './checks/project';
import { completions } from './checks/complete';
import { projectFileName, validProjectPath } from '../../model/codeFiles';
import { projectTools } from '../../i18n/projectTools';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CodeXml, FilePlus2, Files, FolderOpen, ListTree, MapPin, WandSparkles, Redo2, Save, Search, Undo2, WrapText, X } from 'lucide-react';
import { Compartment, EditorState, Text } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap, startCompletion } from '@codemirror/autocomplete';
import { lintGutter, nextDiagnostic, previousDiagnostic } from '@codemirror/lint';
import { RenameReview } from './checks/RenameReview';
import { useCodeChecks } from './checks/useCodeChecks';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { compareResult, entryFirst, matchesRunSources, type SourceUnit, projectFiles, runDigest, sourceDigest, sourceLanguage, codeFileName, codeLanguages, codeLimit, languageForFile, languages, readCodeFile, type CodeLanguage, type CodeOutput } from '../../editor/codeDocument';
import { codeEditorCopy, searchPhrases } from '../../i18n/codeEditor';
import { saveExportText } from '../../services/exportFileDelivery';
import { languageNames, syntax } from './codeLanguages';
import type { CheckFocus, CodeTarget } from './useCodeEditor';
import { ResultLinks } from './ResultLinks';
import { useLocalRun } from './useLocalRun';
import { canRun } from './runtime/protocol';
import './CodeEditor.css';

function sourceFile(name: string, text = '', bom = false, eol = '\n') {
  return { name, doc: Text.of(text.split('\n')), bom, eol };
}

function initialSource(target: CodeTarget) {
  const suggested = target?.newSource?.name;
  if (suggested) return { language: languageForFile(suggested), file: sourceFile(suggested) };
  const language = sourceLanguage(target?.block?.attrs.language);
  const name = target?.project && target.block?.attrs.omiSourceName;
  return { language, file: sourceFile(projectFileName(typeof name === 'string' ? name : 'source', language), target?.block?.textContent) };
}

interface Props {
  target: CodeTarget;
  locale: string;
  onClose: () => void;
  checksFocus?: CheckFocus;
  onNavigate: (target: CodeTarget, focus: CheckFocus) => void;
}

export default function CodeEditor({ target, locale, onClose, checksFocus, onNavigate }: Props) {
  const lang = locale.toLowerCase().split('-')[0] ?? 'en';
  const copy = codeEditorCopy(lang);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [settings] = useState(() => new Compartment());
  const [initial] = useState(() => initialSource(target));
  const [file, setFile] = useState(initial.file);
  const [name, setName] = useState(file.name);
  const [language, setLanguage] = useState(initial.language);
  const [indent, setIndent] = useState('  ');
  const [wrap, setWrap] = useState(false);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [doc, setDoc] = useState(file.doc);
  const [saved, setSaved] = useState(file.doc);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [exported, setExported] = useState(false);
  const [notice, setNotice] = useState('');
  const [destination, setDestination] = useState(target);
  const [hideOnInsert, setHideOnInsert] = useState(false);
  const hideFromPublication = destination?.block ? destination.block.attrs.omiHideFromPublication === true : hideOnInsert;
  const invalidPath = destination?.project && name.includes('/') && !validProjectPath(name);
  const sourceName = destination?.project ? projectFileName(name, language) : undefined;
  const workspace = destination?.workspace;
  const sourceId = destination?.sourceId;
  const appendId = destination?.newSource?.id;
  const project = useMemo(() => workspace && sourceName ? [
    { id: sourceId ?? appendId ?? '', name: sourceName, source: doc.toString(), language },
    ...projectFiles(workspace.doc).filter(file => file.id !== sourceId),
  ] : undefined, [doc, language, workspace, sourceName, sourceId, appendId]);
  const [lookup, explore] = useState<Lookup | undefined>(() => checksFocus?.find ?
    { mode: 'find', options: checksFocus.find } : undefined);
  const [revision, advance] = useState(0);
  const labels = searchCopy(lang);
  const searchEnabled = !!(sourceId && project && workspace && destination);
  const symbolsEnabled = searchEnabled && scripts.includes(language);
  const suggests = useMemo(() => completions(language, workspace ?
    projectFiles(workspace.doc).filter(file => file.id !== sourceId) : [], sourceName ?? 'source'),
    [workspace, sourceId, sourceName, language]);
  function inspect(mode: Lookup['mode']) {
    const state = view.current?.state;
    if (!state || !project || !searchEnabled || busy) return;
    const { from, to } = state.selection.main;
    if (mode === 'find') {
      const selection = to - from <= 256 ? state.sliceDoc(from, to) : '';
      explore({ mode, options: { query: selection.includes('\n') ? '' : selection, exact: false, word: false } });
    } else if (symbolsEnabled) explore({ mode, position: from, files: project });
    advance(value => value + 1);
  }
  const hasLinks = destination?.targets.some(item => item.linked);
  const digest = useMemo(() => hasLinks ? sourceDigest(language, doc.toString()) : undefined, [doc, language, hasLinks]);
  const preview = useMemo(() => {
    if (!destination || !digest) return destination;
    const targets = destination.targets.map(item => item.linked
      ? { ...item, status: compareResult(item.data, runDigest(digest, item.data.sourceCodeInputs, project)) } : item);
    const preferredId = targets.find(item => item.linked && item.id === target?.preferredId)?.id
      ?? targets.find(item => item.status === 'outdated')?.id
      ?? targets.find(item => item.status === 'unverified')?.id;
    return { ...destination, targets, preferredId };
  }, [destination, digest, target, project]);
  const outdated = preview?.targets.filter(item => item.status === 'outdated').length ?? 0;
  const dirty = !doc.eq(saved);
  const updatedMetadata = destination?.block && (language !== initial.language ||
    (destination.project && sourceName !== initial.file.name));

  // Exporting a file to disk does not update the Project copy.
  const draft = !!updatedMetadata || !doc.eq(initial.file.doc);
  const execution = useLocalRun(doc, language, copy, locale, destination && !busy && !invalidPath ? insertOutput : undefined,
    preview, outdated > 0, project, (sourceId || appendId) && doc.length ? {
      label: appendId ? copy.addAndReview : draft ? copy.applyAndReview : copy.openAndReview,
      open: reviewAtEntry,
    } : undefined);

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  useLayoutEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      doc: file.doc,
      extensions: [
        lineNumbers(), highlightActiveLineGutter(), drawSelection(), highlightActiveLine(),
        history(), foldGutter(), indentOnInput(), bracketMatching(), closeBrackets(),
        syntaxHighlighting(defaultHighlightStyle), search({ top: true }), settings.of([]),
        keymap.of([{ key: 'F8', run: nextDiagnostic, shift: previousDiagnostic }, ...closeBracketsKeymap, indentWithTab, ...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap]),
        EditorView.updateListener.of(({ state, docChanged, selectionSet }) => {
          if (docChanged) { setDoc(state.doc); setNotice(''); }
          if (selectionSet || docChanged) {
            const head = state.selection.main.head;
            const line = state.doc.lineAt(head);
            setCursor({ line: line.number, column: head - line.from + 1 });
          }
        }),
      ],
    });
    view.current = editor;
    editor.focus();
    return () => { editor.destroy(); view.current = null; };
  }, [file, settings]);

  useLayoutEffect(() => {
    view.current?.dispatch({ effects: settings.reconfigure([
      EditorState.phrases.of(lang === 'hu' || lang === 'de' ? searchPhrases[lang] : {}),
      EditorView.contentAttributes.of({ 'aria-label': copy.title, spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
      language === 'text' ? [] : lintGutter(), syntax(language), suggests, indentUnit.of(indent), EditorState.tabSize.of(indent === '\t' ? 4 : indent.length),
      wrap ? EditorView.lineWrapping : [],
    ]) });
  }, [file, settings, language, indent, wrap, lang, copy.title, suggests]);

  useEffect(() => {
    if (!dirty && !updatedMetadata) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, updatedMetadata]);

  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor || !checksFocus || file !== initial.file || checksFocus.to > editor.state.doc.length) return;
    editor.dispatch({ selection: { anchor: checksFocus.from, head: checksFocus.to },
      effects: EditorView.scrollIntoView(checksFocus.from, { y: 'center' }) });
  }, [checksFocus, file, initial]);

  const checks = useCodeChecks(view, doc, language, lang, {
    workspace: destination?.workspace, sourceId: destination?.sourceId, name: sourceName,
    draft, focus: checksFocus, busy, targets: workspace?.results,
    entryId: execution.entryId, selectEntry: execution.selectEntry,
    create(name, entryId, focus) {
      if (busy || draft || !sourceId) return;
      const next = workspace?.addDependency(name, entryId);
      if (next) onNavigate(next, focus);
      else setError(copy.stale);
    },
    navigate(id, focus) {
      const next = destination?.workspace?.select(id);
      if (next) onNavigate(next, focus);
      else setError(copy.stale);
    },
  });

  const canDiscard = () => !busy && ((!dirty && !updatedMetadata) || window.confirm(copy.confirm));
  const close = () => { if (canDiscard()) onClose(); };
  const reset = (next: typeof file) => {
    setNotice('');
    execution.resetEntry();
    setFile(next);
    setDoc(next.doc);
    setSaved(next.doc);
    setName(next.name);
    setLanguage(languageForFile(next.name));
    setCursor({ line: 1, column: 1 });
    setError('');
    setExported(false);
  };

  async function load(selected: File) {
    setBusy(true);
    try {
      if (selected.size > codeLimit) throw new Error('size');
      const { text, eol, bom } = readCodeFile(await selected.arrayBuffer());
      if ((!updatedMetadata && view.current?.state.doc.eq(saved)) || window.confirm(copy.confirm)) {
        reset(sourceFile(selected.name, text, bom, eol));
      }
    } catch { setError(copy.invalid); }
    finally { setBusy(false); }
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const content = (file.bom ? '\uFEFF' : '') + doc.sliceString(0, doc.length, file.eol);
      const result = await saveExportText(content, codeFileName(name, language), 'text/plain;charset=utf-8');
      if (result.saved) { setSaved(doc); setExported(true); }
    } catch { setError(copy.saveFailed); }
    finally { setBusy(false); }
  }

  function insertOutput(output: CodeOutput, includeSource: boolean, refreshId?: string, linkSource?: boolean, inputs?: string[]) {
    const run = { inputs, runDigest: runDigest(digest ?? sourceDigest(language, doc.toString()), inputs, project) };
    if (!destination?.apply(includeSource
      ? { kind: 'both', ...run, output, refreshId, linkSource, sourceName, hideFromPublication, text: doc.toString(), language }
      : { kind: 'output', ...run, output, refreshId, linkSource })) {
      setError(copy.stale);
      return;
    }
    // Output-only insertion must never implicitly discard unsaved code.
    if (!includeSource && (dirty || updatedMetadata)) {
      setError('');
      execution.clear();
      setNotice(refreshId ? copy.refreshed : copy.insertedOutput);
      setDestination(typeof output === 'string' ? null : destination.recapture());
    } else onClose();
  }

  function changeVisibility(hidden: boolean) {
    if (!destination?.block) {
      setHideOnInsert(hidden);
      return;
    }
    // Toggle the stored attribute without saving a draft or rerunning the code.
    if (!destination.apply({ kind: 'visibility', hidden })) {
      setError(copy.stale);
      return;
    }
    setError('');
    setNotice('');
    setDestination(destination.recapture());
  }

  function changeLink(targetId: string, enabled: boolean) {
    if (!destination?.apply({ kind: 'link', targetId, enabled })) {
      setError(copy.stale);
      return;
    }
    setError('');
    setNotice(enabled ? copy.linkAdded : copy.linkRemoved);
    setDestination(destination.recapture());
  }

  function applySource() {
    if (invalidPath) return false;
    return destination?.apply({ kind: 'source', appendId, text: doc.toString(), language, sourceName, hideFromPublication });
  }

  function reviewAtEntry(sources: SourceUnit[], output: string, inputs: string[]) {
    if (busy || !destination || !workspace?.current() || (!sourceId && !appendId) || !doc.length) return setError(copy.stale);
    const entryId = sources[0]!.id;
    const applyDraft = draft || !!appendId;
    if (applyDraft && !applySource()) return setError(copy.stale);
    const current = applyDraft ? destination.recapture() : destination;
    const files = current?.workspace && entryFirst(projectFiles(current.workspace.doc), entryId);
    if (!files || !matchesRunSources(sources, files)) {
      setError(applyDraft ? copy.appliedOnly : copy.stale);
      return;
    }
    const next = current?.workspace?.select(entryId);
    if (!next?.workspace || !next.workspace.current() || !current?.workspace?.current()) {
      setError(applyDraft ? copy.appliedOnly : copy.stale);
      return;
    }
    onNavigate({ ...next, reviewedRun: { output, inputs } }, { ...checks.settings, from: 0, to: 0 });
  }

  function apply() {
    if (applySource()) onClose();
    else setError(copy.stale);
  }

  return createPortal(
    <dialog className="omi-code-editor" ref={dialog} aria-label={copy.title}
      onCancel={event => { event.preventDefault(); close(); }}
      onKeyDownCapture={event => {
        if (!event.nativeEvent.isComposing && !event.altKey && searchEnabled) {
          const find = (event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'f';
          if (find || (symbolsEnabled && event.key === 'F12' && host.current?.contains(event.target as Node))) {
            event.preventDefault();
            event.stopPropagation();
            inspect(find ? 'find' : event.shiftKey ? 'references' : 'definition');
            return;
          }
        }
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing
            && !event.altKey && !event.shiftKey && host.current?.contains(event.target as Node)) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) void execution.run();
        }
      }}
      onKeyDown={event => {
        event.stopPropagation();
        if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
        const key = event.key.toLowerCase();
        if (key === 's' || key === 'o') {
          event.preventDefault();
          if (key === 's') void save();
          else if (!busy) input.current?.click();
        }
      }}>
      <div className="code-title">
        <CodeXml aria-hidden="true" /><strong>{copy.title}</strong>
        <span>{project && project.length > 1 && (execution.preview || canRun(language)) ? copy.projectRun : destination ? destination.block ? copy.edit : copy.ready : copy.standalone}</span>
        <button type="button" aria-label={copy.close} title={copy.close} onClick={close} disabled={busy}><X /></button>
      </div>
      <div className="code-tools">
        <input ref={input} hidden type="file" onChange={event => {
          const selected = event.target.files?.[0];
          event.target.value = '';
          if (selected) void load(selected);
        }} />
        <button type="button" aria-label={copy.newFile} title={copy.newFile} disabled={busy}
          onClick={() => { if (canDiscard()) reset(sourceFile('source.txt')); }}><FilePlus2 /></button>
        <button type="button" aria-label={copy.open} title={copy.open} disabled={busy}
          onClick={() => input.current?.click()}><FolderOpen /><span>{copy.open}</span></button>
        <input className="code-name" aria-invalid={!!invalidPath} title={destination?.project ? projectTools(lang).path : undefined} aria-label={copy.filename} value={name} onChange={event => {
          const next = event.target.value;
          setName(next);
          if (languageForFile(next) !== 'text' || next.endsWith('.txt')) setLanguage(languageForFile(next));
        }} />
        <select aria-label={copy.language} value={language} onChange={event => {
          const next = event.target.value as CodeLanguage;
          setLanguage(next);
          if (file.name === initial.file.name && name === codeFileName('source', language)) {
            setName('source.' + languages[next][0]);
          } else if (destination?.project && name.endsWith('.' + languages[language][0])) {
            setName(name.slice(0, name.lastIndexOf('.') + 1) + languages[next][0]);
          }
        }}>
          {codeLanguages.map(id => <option key={id} value={id}>{id === 'text' ? copy.text : languageNames[id]}{canRun(id) ? ' ▶' : ''}</option>)}
        </select>
        <button type="button" aria-label={copy.save} title={copy.save} disabled={busy}
          onClick={() => void save()}><Save /><span>{copy.save}</span></button>
      </div>
      <div className="code-tools code-options">
        {([[copy.undo, undo, Undo2], [copy.redo, redo, Redo2], [copy.search, openSearchPanel, Search]] as const)
          .map(([title, action, Icon]) => <button key={title} type="button" title={title} aria-label={title}
            onClick={() => { if (view.current) { view.current.focus(); action(view.current); } }}><Icon /></button>)}
        <button type="button" aria-label={labels.complete} title={labels.complete + ' (Ctrl+Space)'}
          onClick={() => { if (view.current) { view.current.focus(); startCompletion(view.current); } }}><WandSparkles /></button>
        {searchEnabled && <button type="button" title={labels.search + ' (Ctrl+Shift+F)'} aria-label={labels.search}
          aria-pressed={lookup?.mode === 'find'} onClick={() => lookup?.mode === 'find' ? explore(undefined) : inspect('find')}><Files /></button>}
        {symbolsEnabled && <>
          <button type="button" title={labels.definition + ' (F12)'} aria-label={labels.definition}
            onClick={() => inspect('definition')}><MapPin /></button>
          <button type="button" title={labels.references + ' (Shift+F12)'} aria-label={labels.references}
            onClick={() => inspect('references')}><ListTree /></button>
        </>}
        <select aria-label={copy.indent} value={indent} onChange={event => setIndent(event.target.value)}>
          <option value="  ">2 {copy.spaces}</option><option value="    ">4 {copy.spaces}</option>
          <option value={'\t'}>{copy.tab}</option>
        </select>
        <button type="button" title={copy.wrap} aria-label={copy.wrap} aria-pressed={wrap}
          onClick={() => setWrap(!wrap)}><WrapText /><span>{copy.wrap}</span></button>
        {destination && destination.block?.attrs.language !== 'output' &&
          <label className="code-publication" title={copy.hideHint}>
            <input type="checkbox" checked={hideFromPublication} disabled={busy}
              onChange={event => changeVisibility(event.target.checked)} />
            {copy.hideCode}
          </label>}
        {checks.control}
        {execution.selector}
        {execution.control}
      </div>
      {invalidPath && <p role="alert">{projectTools(lang).path}</p>}
      {!invalidPath && workspace && project && sourceId && sourceName && sourceName !== initial.file.name &&
        language === initial.language && doc.length > 0 &&
        <RenameReview files={project} previous={initial.file.name} lang={lang} workspace={workspace} busy={busy}
          apply={edits => {
            if (destination.apply({ kind: 'rename', id: sourceId, previous: initial.file.name, name: sourceName,
              text: doc.toString(), edits })) onClose();
            else setError(copy.stale);
          }} />}
      {outdated > 0 && <div className="code-outdated" role="status">{copy.changedCode} ({outdated})</div>}
      {preview?.sourceId && preview.targets.length > 0 &&
        <ResultLinks locale={locale} targets={preview.targets} onChange={changeLink} busy={busy} />}
      {searchEnabled && lookup && <SourceSearch key={revision} files={project} lang={lang} workspace={workspace}
        lookup={lookup} busy={busy} draft={draft} close={() => { explore(undefined); view.current?.focus(); }}
        jump={({ index, from, to }, find) => {
          if (!index) {
            view.current?.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
            view.current?.focus();
          } else if (!draft) {
            const next = workspace.select(project[index]!.id);
            if (next) onNavigate(next, { ...checks.settings, open: false, from, to, find });
            else setError(copy.stale);
          }
        }}
        apply={changes => {
          if (!draft && destination.apply({ kind: 'replaceSources', changes })) onClose();
          else setError(copy.stale);
        }} />}
      <div className="code-surface" ref={host} />
      {checks.panel}
      {execution.panel}
      {notice && <div className="code-inserted" role="status">{notice}</div>}
      {error && <div className="code-error" role="alert">{error}</div>}
      <div className="code-status">
        <span>{copy.line} {cursor.line} · {copy.column} {cursor.column}</span>
        <span>UTF-8 · {file.eol === '\r\n' ? 'CRLF' : file.eol === '\r' ? 'CR' : 'LF'}</span>
        <span role="status">{dirty || updatedMetadata ? copy.unsaved : exported ? copy.saved : ''}</span>
        {destination && <button className="code-apply" type="button" disabled={!doc.length || busy || invalidPath}
          onClick={apply}>{destination.block ? copy.update : copy.insert}</button>}
      </div>
    </dialog>, document.body);
}
