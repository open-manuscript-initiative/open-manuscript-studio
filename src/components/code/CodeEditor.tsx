import { debugShortcut } from './runtime/debugInspection';
import { debugFile, debugModes } from '../../../scripts/code-tools/debug-modes.mjs';
import { DebuggerPanel, useDebugger } from './InteractiveDebugger';
import { debuggerCopy } from '../../i18n/pythonDebugger';
import { TerminalPanel, useTerminal } from './InteractiveTerminal';
import { terminalCopy } from '../../i18n/interactiveTerminal';
import { ToolchainPanel, type LocalNavigation } from './ToolchainPanel';
import { codeTools } from '../../i18n/codeTools';
import { compiledLanguages, type Pairing, type Toolchain } from './runtime/toolchain';
import { BookmarkPanel, bookmarkGutter } from './BookmarkPanel';
import { toggleBookmark, type Bookmark, type BookmarkSession } from './bookmarks';
import { runRecord } from '../../model/runRecord';
import { development } from '../../i18n/development';
import { computation } from '../../i18n/computation';
import { Workbook, type CellCommands } from './Workbook';
import { DataImport } from './DataImport';
import { CommandPalette, editingCommands, type Palette, type PaletteItem } from './CommandPalette';
import { editorCommands } from '../../i18n/editorCommands';
import { navigationCopy } from '../../i18n/codeNavigation';
import { SnippetPanel } from './SnippetPanel';
import { builtins, expansion, loadTemplates } from './snippets';
import { FileHistory } from './FileHistory';
import { RunConsole, consoleFile } from './RunConsole';
import { toolCopy } from './localTools';
import { canFix } from './checks/editingModes';
import { ActionPanel, actionCopy, type Selection } from './checks/ActionPanel';
import { editedSource, type Plan } from './checks/actionProtocol';
import { Recovery, useRecoveryStore } from './Recovery';
import type { Backup } from './draftStorage';
import { QuickNavigation } from './QuickNavigation';
import { emptyTrail, mapTrail, remember, type Direction, type Mode, type Trail } from './navigation';
import { SplitEditor } from './SplitEditor';
import { debugGutter, highlightLiveStop } from './checks/debugGutter';
import { newSession, forgetFile, type DebugSession } from './checks/breakpoints';
import { canFormat, formatSources, type FormatJob } from './checks/format';
import { SymbolRenamePanel, type RenameLookup } from './checks/SymbolRenamePanel';
import { SourceTabs } from './SourceTabs';
import { editorTools } from '../../i18n/editorTools';
import { searchCopy } from '../../i18n/sourceSearch';
import { SourceSearch, type Lookup } from './checks/SourceSearch';
import { scripts, type ProjectFile } from './checks/project';
import { runtimeHints, setRuntimeHint } from './checks/runtimeCompletion';
import { completions } from './checks/complete';
import { isLatexSource, latexText, projectFileName, validProjectPath } from '../../model/codeFiles';
import { projectTools } from '../../i18n/projectTools';
import { lazy, Suspense, type CSSProperties, useId, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { FunctionPlotEditor } from '../FunctionPlotEditor';
import { plotCopy } from '../../i18n/functionPlot';
import { plotSource } from './plotSource';
import { Cable, Bookmark as BookmarkIcon, PanelTopClose, PanelTopOpen, SlidersHorizontal, Minus, Plus, ChartSpline, BookOpen, FileSpreadsheet, ListFilter, Braces, History, Terminal, Bug, SquareTerminal, Lightbulb, Columns2, CodeXml, FilePlus2, Files, FolderOpen, ListTree, MapPin, PencilLine, AlignLeft, WandSparkles, Redo2, Save, Search, Undo2, WrapText, X } from 'lucide-react';
import { Compartment, EditorState, Text, type ChangeDesc } from '@codemirror/state';
import { crosshairCursor, rectangularSelection, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyField, historyKeymap, isolateHistory, indentWithTab, redo, undo } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { snippet, closeCompletion, closeBrackets, closeBracketsKeymap, startCompletion } from '@codemirror/autocomplete';
import { lintGutter, nextDiagnostic, previousDiagnostic } from '@codemirror/lint';
import { RenameReview } from './checks/RenameReview';
import type { TestHistory } from './checks/ProjectTests';
import { useCodeChecks } from './checks/useCodeChecks';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { linkedSource, compareResult, entryFirst, matchesRunSources, type SourceUnit, projectFiles, runDigest, sourceDigest, sourceLanguage, codeFileName, codeLanguages, codeLimit, languageForFile, languages, readCodeFile, type CodeLanguage, type CodeOutput } from '../../editor/codeDocument';
import { codeEditorCopy, searchPhrases } from '../../i18n/codeEditor';
import { saveExportText } from '../../services/exportFileDelivery';
import { languageNames, syntax } from './codeLanguages';
import type { CheckFocus, CodeTarget } from './useCodeEditor';
import { ResultLinks } from './ResultLinks';
import { useLocalRun } from './useLocalRun';
import { canRun } from './runtime/protocol';
import './CodeEditor.css';
import { useStudioStore } from '../../app/useStudioStore';
import { latexCopy } from '../../i18n/latex';
import { archivedSources, codeChanges, codeInput, textChange, type CodeImport, type LatexPane } from './latex/workspace';
import type { SourceChange } from '../../model/projectSearch';

const LatexManuscript = lazy(() => import('./latex/LatexManuscript'));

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
  latex?: LatexPane;
  startLatex?: boolean;
  target: CodeTarget;
  locale: string;
  onClose: () => void;
  checksFocus?: CheckFocus;
  onNavigate: (target: CodeTarget, focus: CheckFocus) => void;
}

export type BufferState = {
  target: NonNullable<CodeTarget>;
  file: ReturnType<typeof sourceFile>; language: CodeLanguage; name: string; saved: Text; doc: Text;
  indent: string; autoFormat: boolean; wrap: boolean; draft: boolean; invalid: boolean; unit: SourceUnit;
  snapshot: ReturnType<EditorState['toJSON']>; scroll: number; left: number;
};
type Tabs = { secondary?: string; order: string[]; parked: Map<string, BufferState> };
const stable = () => true;
const idle = () => () => {};

export default function CodeEditor(props: Props) {
  const target = props.target;
  const [owner] = useState(() => useStudioStore.getState().manuscript.id);
  if (!props.latex && (target?.block?.attrs.omiLatexMap ||
      (target?.workspace && target.sourceId && archivedSources(target.workspace.doc).has(target.sourceId)))) {
    return <Suspense fallback={null}><LatexManuscript id={owner} lang={props.locale} close={props.onClose}
      startExpanded={!props.startLatex} /></Suspense>;
  }
  return <CodeSession {...props} />;
}

function CodeSession(props: Props) {
  const id = props.target?.sourceId;
  const store = useRecoveryStore(props.latex ? (props.latex.linked ? 'latex.manuscript' : 'latex.files') : !props.target ? 'standalone' : props.target.newSource ? 'new' :
    props.target.project && id ? 'project' : 'block.' + (id ?? 'new'));
  const embedded = !!props.latex;
  useEffect(() => {
    if (embedded) return () => { try { store?.save([]); } catch { /* Local storage can be disabled. */ } };
  }, [embedded, store]);
  const [tabs, setTabs] = useState<Tabs>(() => ({ order: id ? [id] : [], parked: new Map() }));
  const [trail, setTrail] = useState(emptyTrail);
  const [automatic, setAutomatic] = useState(true);
  const [textSize, setTextSize] = useState(15);
  const [pairing, pair] = useState<Pairing>();
  const owner = useStudioStore(state => state.hasOpenDocument ? state.manuscript.id : null);
  const python = useDebugger(pairing, owner);
  const terminal = useTerminal(props.latex ? props.latex.pairing : pairing, owner);
  const [preferences, showPreferences] = useState(false);
  const [compact, setCompact] = useState(false);
  const [marks, setMarks] = useState<Bookmark[]>([]);
  const bookmarks = useMemo<BookmarkSession>(() => [marks, setMarks], [marks]);
  const [markers, setMarkers] = useState(newSession);
  const testHistory: TestHistory = {
    failures: useState(() => new Set<string>()),
    watch: useState<ProjectFile[]>(),
  };
  const debug = useMemo<DebugSession>(() => [markers, setMarkers], [markers]);
  return <EditorBuffer python={python} terminal={terminal} key={id ?? props.target?.newSource?.id} {...props} trail={trail} setTrail={setTrail}
    textSize={textSize} setTextSize={setTextSize} preferences={preferences} showPreferences={showPreferences}
    compact={compact} setCompact={setCompact} store={store} onClose={() => { if (!embedded) store?.close(); props.onClose(); }}
    pairing={props.latex ? props.latex.pairing : pairing} pair={props.latex?.pair ?? pair} testHistory={testHistory} bookmarks={bookmarks} automatic={automatic} setAutomatic={setAutomatic} debug={debug} tabs={tabs} setTabs={setTabs} />;
}

function EditorBuffer({ python, terminal, latex, startLatex, pairing, pair, target, store, bookmarks, testHistory, locale, onClose, checksFocus, onNavigate: navigate, tabs, setTabs, trail, setTrail, debug,
  automatic, setAutomatic, textSize, setTextSize, preferences, showPreferences, compact, setCompact }:
  Props & {
    python: ReturnType<typeof useDebugger>;
    terminal: ReturnType<typeof useTerminal>;
    store: ReturnType<typeof useRecoveryStore>;
    pairing?: Pairing; pair: (value?: Pairing) => void;
    testHistory: TestHistory; bookmarks: BookmarkSession;
    trail: Trail; setTrail: React.Dispatch<React.SetStateAction<Trail>>;
    textSize: number; setTextSize: (value: number) => void;
    preferences: boolean; showPreferences: (value: boolean) => void;
    compact: boolean; setCompact: (value: boolean) => void;
    automatic: boolean; setAutomatic: (value: boolean) => void; debug: DebugSession;
    tabs: Tabs; setTabs: React.Dispatch<React.SetStateAction<Tabs>>;
  }) {
  const [, setMarkers] = debug;
  const [, setMarks] = bookmarks;
  const bufferId = target?.sourceId;
  const [restored] = useState(() => target?.sourceId ? tabs.parked.get(target.sourceId) : undefined);
  const [palette, showPalette] = useState<Palette>();
  const lastPane = useRef<EditorView | null>(null);
  const [quick, showQuick] = useState<Mode>();
  const [expanded, expand] = useState(false);
  const lang = locale.toLowerCase().split('-')[0] ?? 'en';
  const copy = codeEditorCopy(lang);
  const tools = editorTools(lang);
  const shellCopy = terminalCopy(lang);
  const commands = editorCommands(lang);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const side = useRef<EditorView | null>(null);
  const view = useRef<EditorView | null>(null);
  const pane = useRef(latex);
  const [settings] = useState(() => new Compartment());
  const [initial] = useState(() => initialSource(target));
  const [file, setFile] = useState(restored?.file ?? initial.file);
  const [name, setName] = useState(restored?.name ?? file.name);
  const [language, setLanguage] = useState(restored?.language ?? initial.language);
  const dapCopy = debuggerCopy(lang, python.run?.files[0]?.language ?? language);
  const [indent, setIndent] = useState(restored?.indent ?? '  ');
  const [autoFormat, setAutoFormat] = useState(restored?.autoFormat ?? false);
  const [wrap, setWrap] = useState(restored?.wrap ?? !!latex);
  const [cursor, setCursor] = useState({ line: 1, column: 1, count: 1 });
  const [doc, setDoc] = useState(restored?.doc ?? file.doc);
  const [saved, setSaved] = useState(restored?.saved ?? file.doc);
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
  const openFiles = useMemo(() => workspace && projectFiles(workspace.doc).filter(f => !archivedSources(workspace.doc).has(f.id)).map(file => {
    const buffer = tabs.parked.get(file.id);
    return file.id !== sourceId && buffer?.draft ? buffer.unit : file;
  }), [workspace, tabs, sourceId]);
  const pending = new Set([...tabs.parked].filter(([id, tab]) => id !== sourceId && tab.draft).map(([id]) => id));
  const otherDrafts = pending.size > 0;
  const project = useMemo(() => workspace && sourceName ? [
    { id: sourceId ?? appendId ?? '', name: sourceName, source: doc.toString(), language },
    ...openFiles!.filter(file => file.id !== sourceId),
  ] : undefined, [doc, language, workspace, sourceName, sourceId, appendId, openFiles]);
  const searchStep = useRef<((backwards: boolean) => void) | null>(null);
  const [lookup, explore] = useState<Lookup | RenameLookup | undefined>(() => checksFocus?.find ?
    { mode: 'find', options: checksFocus.find.options, visit: checksFocus.find } : undefined);
  // Checks and symbol lookups use entry-first indices. Keep text searches in
  // document order so switching buffers cannot reorder or truncate other hits.
  const searchFiles = useMemo(() => lookup?.mode === 'find' && project && openFiles && sourceId
    ? openFiles.map(file => file.id === sourceId ? project[0]! : file) : project,
  [lookup?.mode, project, openFiles, sourceId]);
  const [selection, setSelection] = useState<Selection>();
  const actionFiles = useMemo(() => project ?? [{ id: '', name, language, source: doc.toString() }],
    [project, name, language, doc]);
  const markId = actionFiles[0]!.id;
  const [included, include] = useState(() => new Set<string>());
  const [localLsp, localEnable] = useState(false);
  const lsp = latex?.lsp ?? localLsp;
  const enableLsp = latex?.enable ?? localEnable;
  const manuscriptId = useStudioStore(state => state.hasOpenDocument ? state.manuscript.id : null);
  const [semantic, setSemantic] = useState<{ id: string; seed?: CodeImport }>();
  const external = useMemo<Toolchain | undefined>(() => {
    if (!pairing) return;
    const main = actionFiles[0]!;
    const entry = project || languageForFile(main.name) === language ? main :
      { ...main, name: codeFileName('source', language) };
    return { pairing, lsp, files: [entry, ...actionFiles.slice(1).filter(file => included.has(file.id))] };
  }, [pairing, actionFiles, included, language, lsp, project]);
  const activeTools = useRef(external);
  useLayoutEffect(() => { activeTools.current = external; }, [external]);
  const calc = computation(lang);
  const cellCommands = useRef<CellCommands>(null);
  const [tool, chooseTool] = useState<'plot' | 'data' | 'book' | 'console' | 'versions' | 'snippets' | 'bookmarks' | 'tools'>();
  const rail = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const optionsId = useId();
  const current = useSyncExternalStore(workspace?.subscribe ?? idle, workspace?.current ?? stable);
  const local = toolCopy(lang);
  const consoleKey = store?.localKey('profiles', project ? '' : JSON.stringify([name, language]));
  const snippetKey = store?.snippetKey(language);
  const versionKey = store?.localKey('versions', sourceId || appendId || JSON.stringify([name, language]));
  const consoleEnabled = current && consoleKey && actionFiles.some(consoleFile);
  const canPlot = language === 'javascript' || language === 'typescript' || language === 'python';
  const plotLabel = plotCopy(lang).plot;
  const panels = [
    { id: 'data', Icon: FileSpreadsheet, label: calc.data, available: appendId },
    { id: 'plot', Icon: ChartSpline, label: plotLabel, available: canPlot },
    { id: 'book', Icon: BookOpen, label: calc.book, available: canRun(language) },
    { id: 'snippets', Icon: Braces, label: projectTools(lang).snippets, available: snippetKey },
    { id: 'tools', Icon: Cable, label: codeTools(lang).title, available: true },
    { id: 'bookmarks', Icon: BookmarkIcon, label: development(lang).bookmarks, available: true },
    { id: 'versions', Icon: History, label: local.history, available: versionKey },
    { id: 'console', Icon: Terminal, label: local.profiles, available: consoleEnabled },
  ] as const;
  const availablePanels = panels.filter(panel => panel.available);
  const activePanel = availablePanels.find(panel => panel.id === tool);
  function closePanel() {
    chooseTool(undefined);
    const trigger = rail.current?.querySelector<HTMLButtonElement>('button[aria-pressed=true][aria-controls]');
    if (!compact && trigger && !trigger.disabled) trigger.focus();
    else view.current?.focus();
  }
  const toggleLabel = compact ? copy.workspace.showTools : copy.workspace.hideTools;
  const canAct = canFix(language);
  function actions() {
    if (!canAct || busy || !view.current) return;
    const { from, to } = view.current.state.selection.main;
    explore(undefined);
    setSelection({ from, to, files: actionFiles });
    advance(value => value + 1);
  }
  function applyPlan(plan: Plan) {
    const editor = view.current;
    if (!editor || busy || selection?.files !== actionFiles || !editor.state.doc.eq(doc) ||
        (workspace && !workspace.current())) return setError(copy.stale);
    if (plan.edits.some(edit => edit.index !== 0)) {
      if (!searchEnabled || draft || otherDrafts) return setError(copy.stale);
      const changes = actionFiles.flatMap(({ id, source }, i) => {
        const edits = plan.edits.filter(edit => edit.index === i);
        return edits.length ? [{ id, before: source, after: editedSource(source, edits) }] : [];
      });
      if (!replaceSources(changes)) setError(copy.stale);
      return;
    }
    editor.dispatch({ changes: plan.edits, annotations: isolateHistory.of('full'), scrollIntoView: true });
    setSelection(undefined);
    editor.focus();
  }
  const [revision, advance] = useState(0);
  const labels = searchCopy(lang);
  const searchEnabled = !!(sourceId && project && workspace && destination);
  const codeSymbols = searchEnabled && (scripts.includes(language) || language === 'python');
  const symbolsEnabled = codeSymbols || (searchEnabled && (language === 'html' || language === 'css' || language === 'latex'));
  const navigation = useRef<LocalNavigation>(null);
  const localNavigation = !symbolsEnabled && !!external?.pairing.servers.includes(language);
  const canRename = codeSymbols || (searchEnabled && external?.pairing.renameServers?.includes(language));
  const canDefine = symbolsEnabled || localNavigation;
  const canReference = symbolsEnabled || (localNavigation && external?.pairing.references);
  function navigateSymbol(mode: 'definition' | 'references') {
    if (symbolsEnabled) return inspect(mode);
    if (!localNavigation || busy || !current) return;
    if (tool !== 'tools') flushSync(() => chooseTool('tools'));
    navigation.current?.(mode);
  }
  const suggests = useMemo(() => completions(language, openFiles ?
    openFiles.filter(file => file.id !== sourceId) : [], sourceName ?? file.name, automatic, () => activeTools.current, codeTools(lang).measured, lang),
    [openFiles, sourceId, sourceName, language, file.name, automatic, lang]);
  function inspect(mode: Lookup['mode'] | 'rename') {
    const state = view.current?.state;
    if (!state || !project || !searchEnabled || busy) return;
    setSelection(undefined);
    const { from, to } = state.selection.main;
    if (mode === 'find') {
      const selection = to - from <= 256 ? state.sliceDoc(from, to) : '';
      explore({ mode, options: { query: selection, exact: false, word: false } });
    } else if (mode === 'rename' && canRename) {
      explore({ mode, position: from, files: project, local: !symbolsEnabled });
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
  const execution = useLocalRun(doc, language, copy, locale, destination && !busy && !invalidPath && !otherDrafts ? insertOutput : undefined,
    preview, outdated > 0, project, !otherDrafts && (sourceId || appendId) && doc.length ? {
      label: appendId ? copy.addAndReview : draft ? copy.applyAndReview : copy.openAndReview,
      open: reviewAtEntry,
    } : undefined, !busy && !invalidPath && !otherDrafts, external, () => chooseTool('tools'));

  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    modal.showModal();
    return () => modal.close();
  }, []);

  useLayoutEffect(() => {
    const extensions = [
        runtimeHints, lineNumbers(), highlightActiveLineGutter(), drawSelection(), highlightActiveLine(),
        EditorState.allowMultipleSelections.of(true), rectangularSelection(), crosshairCursor(), history(), foldGutter(), indentOnInput(), bracketMatching(), closeBrackets(),
        syntaxHighlighting(defaultHighlightStyle), search({ top: true }), settings.of([]),
        keymap.of([{ key: 'F8', run: nextDiagnostic, shift: previousDiagnostic }, ...closeBracketsKeymap, indentWithTab, ...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap]),
        EditorView.updateListener.of(({ state, docChanged, selectionSet, changes }) => {
          if (docChanged && bufferId) setTrail(prev => mapTrail(prev, bufferId, changes));
          if (docChanged) { setDoc(state.doc); setNotice(''); }
          if (selectionSet || docChanged) {
            const head = state.selection.main.head;
            const line = state.doc.lineAt(head);
            setCursor({ line: line.number, column: head - line.from + 1, count: state.selection.ranges.length });
          }
        }),
    ];
    const tab = file === restored?.file ? restored : undefined;
    const state = tab ? EditorState.fromJSON(tab.snapshot, { extensions }, { history: historyField })
      : EditorState.create({ doc: file.doc, extensions });
    const editor = new EditorView({ parent: host.current!, state });
    if (tab) {
      // fromJSON recreates Text. Checks and navigation guard against stale
      // results by comparing identity with the mounted editor's document.
      setDoc(state.doc);
      const head = state.selection.main.head;
      const line = state.doc.lineAt(head);
      setCursor({ line: line.number, column: head - line.from + 1, count: state.selection.ranges.length });
      editor.scrollDOM.scrollTop = tab.scroll;
      editor.scrollDOM.scrollLeft = tab.left;
    }
    view.current = editor;
    if (!pane.current) editor.focus();
    return () => { editor.destroy(); view.current = null; };
  }, [file, settings, restored, bufferId, setTrail]);

  useLayoutEffect(() => {
    pane.current = latex;
    if (latex && view.current) latex.ready(view.current, switchTab);
  });
  useLayoutEffect(() => () => pane.current?.ready(null), []);
  useLayoutEffect(() => {
    pane.current?.changed(actionFiles);
  }, [actionFiles]);
  const editorLabel = latex?.label ?? copy.title;

  // Keep the receiver's type while typing after its assignment, but never
  // carry facts to a different file, pairing or selection of dependencies.
  useLayoutEffect(() => {
    const editor = view.current;
    if (editor?.state.field(runtimeHints).length) {
      closeCompletion(editor);
      editor.dispatch({ effects: setRuntimeHint.of(undefined) });
    }
  }, [pairing, name, language, included, openFiles, sourceId]);

  useLayoutEffect(() => {
    view.current?.dispatch({ effects: settings.reconfigure([
      EditorState.phrases.of(lang === 'hu' || lang === 'de' ? searchPhrases[lang] : {}),
      EditorView.contentAttributes.of({ 'aria-label': editorLabel, 'data-empty-hint': copy.workspace.emptyHint, spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
      language === 'text' ? [] : lintGutter(), syntax(language), suggests, indentUnit.of(indent), EditorState.tabSize.of(indent === '\t' ? 4 : indent.length),
      bookmarkGutter(markId, bookmarks, development(lang).bookmarks),
      debugModes.includes(language) ? debugGutter(sourceId ?? markId, debug, projectTools(lang).toggleStop) : [],
      wrap ? EditorView.lineWrapping : [],
    ]) });
  }, [file, settings, language, indent, wrap, lang, editorLabel, copy.workspace.emptyHint, suggests, sourceId, debug, bookmarks, markId]);

  useEffect(() => {
    if (!dirty && !updatedMetadata && !otherDrafts && !(sourceId && draft)) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, updatedMetadata, otherDrafts, draft, sourceId]);

  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor || !checksFocus || checksFocus.tab || (file !== initial.file && file !== restored?.file) || checksFocus.to > editor.state.doc.length) return;
    editor.dispatch({ selection: { anchor: checksFocus.from, head: checksFocus.to },
      effects: EditorView.scrollIntoView(checksFocus.from, { y: 'center' }) });
  }, [checksFocus, file, initial, restored]);

  const checks = useCodeChecks(view, doc, language, lang, debug, testHistory, {
    workspace: destination?.workspace, sourceId: destination?.sourceId, name: sourceName,
    openFiles, draft: draft || otherDrafts, focus: checksFocus, busy, targets: workspace?.results,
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

  const secondary = tabs.secondary ? tabs.parked.get(tabs.secondary) : undefined;
  const paused = python.display?.state?.status === 'stopped' ? python.display.state : undefined;
  const frame = python.visible && paused ? paused.frames[paused.selected] : undefined;
  const stoppedFile = frame && python.run?.files.find(item => item.name === frame.file);
  const stoppedLine = frame?.line;
  function runToCursor() {
    if (!paused || !python.run || python.display?.busy || busy || !current || invalidPath) return;
    const split = !!secondary && !!side.current && lastPane.current === side.current;
    const editor = split ? side.current : view.current;
    const id = split ? secondary!.unit.id : markId;
    const snapshot = python.run.files.find(file => file.id === id);
    const stale = python.run.files.some(file => !actionFiles.some(source =>
      source.id === file.id && source.source === file.source && source.language === file.language &&
      (!file.id || source.name === file.name)));
    if (!editor || !snapshot || stale || editor.state.doc.toString() !== snapshot.source ||
        !debugFile(python.run.files[0]!.language, snapshot.name)) {
      python.toCursor();
      return;
    }
    const line = editor.state.doc.lineAt(editor.state.selection.main.head).number;
    python.toCursor({ file: snapshot.name, line });
  }
  useLayoutEffect(() => {
    if (!stoppedFile || !stoppedLine || !current) return;
    const editor = stoppedFile.id === markId ? view.current : stoppedFile.id === secondary?.unit.id ? side.current : null;
    const source = actionFiles.find(file => file.id === stoppedFile.id);
    if (!editor || !source || source.language !== stoppedFile.language || (source.id && source.name !== stoppedFile.name) ||
        editor.state.doc.toString() !== stoppedFile.source || stoppedLine > editor.state.doc.lines) return;
    const pos = editor.state.doc.line(stoppedLine).from;
    editor.dispatch({ effects: [highlightLiveStop.of(stoppedLine), EditorView.scrollIntoView(pos, { y: 'nearest' })] });
    return () => {
      if (editor.dom.isConnected) editor.dispatch({ effects: highlightLiveStop.of(0) });
    };
  }, [stoppedFile, stoppedLine, markId, secondary?.unit.id, current, actionFiles]);
  const changeSide = useCallback((id: string, doc: Text, changes: ChangeDesc) => {
    setTrail(prev => mapTrail(prev, id, changes));
    setTabs(prev => {
      const current = prev.parked.get(id);
      if (!current || prev.secondary !== id) return prev;
      const original = initialSource(current.target);
      const draft = !doc.eq(original.file.doc) || original.language !== current.language ||
        original.file.name !== current.unit.name;
      const parked = new Map(prev.parked);
      parked.set(id, { ...current, doc, draft, unit: { ...current.unit, source: doc.toString() } });
      return { ...prev, parked };
    });
  }, [setTabs, setTrail]);
  function snapshotTabs() {
    const parked = new Map(tabs.parked);
    const editor = side.current;
    if (editor && secondary) {
      parked.set(secondary.unit.id, { ...secondary, snapshot: editor.state.toJSON({ history: historyField }),
        scroll: editor.scrollDOM.scrollTop, left: editor.scrollDOM.scrollLeft });
    }
    return parked;
  }
  function bufferFor(id: string): BufferState | undefined {
    if (!workspace || !destination || archivedSources(workspace.doc).has(id)) return;
    const block = linkedSource(workspace.doc, id)?.node;
    const unit = projectFiles(workspace.doc).find(item => item.id === id);
    if (!block || !unit || !workspace.current()) return;
    // Only workspace.select can promote this recovery snapshot for writing.
    const target = { ...destination, block, sourceId: id, apply: () => false, recapture: () => null };
    const file = sourceFile(unit.name, unit.source);
    const snapshot = EditorState.create({ doc: file.doc, extensions: [history()] }).toJSON({ history: historyField });
    return { target, unit, file, name: file.name, language: unit.language, saved: file.doc, doc: file.doc,
      draft: false, invalid: false, autoFormat: false, indent, wrap, snapshot, scroll: 0, left: 0 };
  }
  // Check all files against their expected versions before touching any.
  // Active, split and parked tabs retain independent undo histories.
  function writeTabs(changes: SourceChange[]) {
    if (!view.current || busy || (workspace && !workspace.current()) ||
        new Set(changes.map(item => item.id)).size !== changes.length) return false;
    const parked = snapshotTabs();
    const order = [...tabs.order];
    const live: Array<{ editor: EditorView; changes: ReturnType<typeof textChange> }> = [];
    for (const { id, before, after } of changes) {
      const editor = id === markId ? view.current : id === tabs.secondary ? side.current : undefined;
      if (editor) {
        if (editor.state.doc.toString() !== before) return false;
        live.push({ editor, changes: textChange(before, after) });
        continue;
      }
      const tab = parked.get(id) ?? bufferFor(id);
      if (!tab || tab.doc.toString() !== before) return false;
      const state = EditorState.fromJSON(tab.snapshot, { extensions: [history()] }, { history: historyField });
      if (!state.doc.eq(tab.doc)) return false;
      const next = state.update({ changes: textChange(before, after),
        annotations: isolateHistory.of('full') }).state;
      const original = initialSource(tab.target);
      parked.set(id, { ...tab, unit: { ...tab.unit, source: after }, doc: next.doc,
        draft: !next.doc.eq(original.file.doc) || original.language !== tab.language || original.file.name !== tab.name,
        snapshot: next.toJSON({ history: historyField }) });
      if (!order.includes(id)) order.push(id);
    }
    if (changes.length > live.length) setTabs({ ...tabs, order, parked });
    for (const { editor, changes } of live) editor.dispatch({ changes,
      annotations: isolateHistory.of('full') });
    return true;
  }
  const receive = useRef(writeTabs);
  useLayoutEffect(() => { receive.current = writeTabs; });
  function showLatex(id: string) {
    if (busy || !current || latex) return;
    setError('');
    if (!isLatexSource(language, name) || (!doc.length && !project)) return setSemantic({ id });
    const main = actionFiles[0]!;
    // An unsaved new file has no block to convert. Keep its import
    // independent of project siblings until it has a stable identity.
    const candidates = workspace && !sourceId ? [main] : actionFiles;
    const files = candidates.map(file => file === main && !latexText.test(file.name)
      ? { ...file, name: 'source.tex' } : file);
    const opened = codeInput(files);
    if (!opened) return setError(latexCopy(lang).projectError);
    if (workspace && sourceId) {
      if (!workspace.current() || [...pending].some(id => ![...opened.ids.values()].includes(id))) {
        return setError(copy.stale);
      }
      opened.input.single = false;
      opened.input.sourceIds = opened.ids;
    }
    let previous = opened.input.files;
    setSemantic({ id, seed: { ...opened, sync(files) {
      const changes = codeChanges(previous, files, opened.ids);
      if (!changes || !receive.current(changes)) return false;
      previous = files;
      return true;
    } } });
  }
  const autoOpen = useRef(startLatex);
  useEffect(() => {
    if (!autoOpen.current || !manuscriptId) return;
    autoOpen.current = false;
    showLatex(manuscriptId);
  });
  function replaceSources(changes: SourceChange[]) {
    if (latex) return writeTabs(changes);
    if (!destination?.apply({ kind: 'replaceSources', changes })) return false;
    onClose();
    return true;
  }
  function split(id?: string) {
    if (busy || !workspace || !destination || id === sourceId) return;
    const parked = snapshotTabs();
    if (id && !parked.has(id)) {
      const buffer = bufferFor(id);
      if (!buffer) return setError(copy.stale);
      parked.set(id, buffer);
    }
    setTabs({ parked, order: id && !tabs.order.includes(id) ? [...tabs.order, id] : tabs.order, secondary: id });
  }

  const originals = useMemo(() => workspace && sourceId ? projectFiles(workspace.doc).filter(f => !archivedSources(workspace.doc).has(f.id)) : [{
    id: sourceId ?? '', name: initial.file.name, language: initial.language, source: initial.file.doc.toString(),
  }], [initial, sourceId, workspace]);
  const drafts = useMemo(() => {
    const list: SourceUnit[] = [];
    if (destination ? draft : dirty) list.push({ id: sourceId ?? '', language, name, source: doc.toString() });
    for (const [id, tab] of tabs.parked) if (id !== sourceId && tab.draft) list.push({ ...tab.unit, name: tab.name });
    return list;
  }, [tabs, draft, destination, dirty, sourceId, language, name, doc]);

  function recover({ drafts: savedDrafts }: Backup) {
    if (drafts.length || !view.current || busy || (workspace && !workspace.current())) {
      setError(copy.stale);
      return false;
    }
    const parked = snapshotTabs();
    const order = [...tabs.order];
    const current = savedDrafts.find(unit => unit.id === (sourceId ?? ''));
    for (const unit of savedDrafts) {
      if (unit === current) continue;
      const buffer = bufferFor(unit.id);
      if (!buffer) return false;
      const state = EditorState.create({ doc: buffer.doc, extensions: [history()] })
        .update({ changes: { from: 0, to: buffer.doc.length, insert: unit.source } }).state;
      const { name, language } = unit;
      parked.set(unit.id, { ...buffer, unit: { id: unit.id, name: projectFileName(name, language), language, source: unit.source },
        name, language, draft: true, invalid: name.includes('/') && !validProjectPath(name), doc: state.doc,
        snapshot: state.toJSON({ history: historyField }) });
      if (!order.includes(unit.id)) order.push(unit.id);
    }
    if (current) {
      setName(current.name);
      setLanguage(current.language);
      view.current.dispatch({ changes: { from: 0, to: view.current.state.doc.length, insert: current.source },
        annotations: isolateHistory.of('full') });
    }
    setTabs({ parked, order });
    setMarks([]);
    setTrail(emptyTrail());
    return true;
  }
  const changed = new Set(pending);
  if (sourceId && draft) changed.add(sourceId);
  function record(direction?: Direction) {
    if (!sourceId || !view.current) return;
    const { from, to } = view.current.state.selection.main;
    setTrail(prev => remember(prev, { id: sourceId, from, to }, direction));
  }
  function jump(id: string, selection?: { from: number; to: number }, direction?: Direction, find?: CheckFocus['find']) {
    const editor = view.current;
    if (!editor || busy || !workspace || !sourceId) return;
    showQuick(undefined);
    expand(false);
    if (!workspace.current()) {
      editor.focus();
      return setError(copy.stale);
    }
    if (id === sourceId) {
      const current = editor.state.selection.main;
      if (selection && (direction || current.from !== selection.from || current.to !== selection.to)) {
        const { from, to } = selection;
        if (to > editor.state.doc.length) return setError(copy.stale);
        record(direction);
        editor.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
      }
      editor.focus();
      return;
    }
    const next = workspace.select(id);
    if (!next) return setError(copy.stale);
    if (!selection) record();
    const focus = selection ? { from: selection.from, to: selection.to, find } : { from: 0, to: 0, tab: true };
    onNavigate(next, { ...checks.settings, open: false, ...focus }, false, direction);
  }
  function revisit(direction: Direction) {
    const place = trail[direction].at(-1);
    if (place) jump(place.id, place, direction);
  }
  function onNavigate(next: CodeTarget, focus: CheckFocus, discard = false, direction?: Direction) {
    const id = next?.sourceId;
    const editor = view.current;
    if (id && sourceId && project && editor && destination &&
        (next.workspace?.doc.eq(workspace!.doc) || next === tabs.parked.get(id)?.target)) {
      if (!focus.tab) record(direction);
      const parked = snapshotTabs();
      const order = tabs.order.filter(item => !discard || item !== sourceId);
      if (discard) {
        parked.delete(sourceId);
        setTrail(prev => mapTrail(prev, sourceId));
        if (draft) setMarks(prev => prev.filter(mark => mark.id !== sourceId));
        setMarkers(prev => forgetFile(prev, sourceId));
      } else parked.set(sourceId, { target: destination, file, language, name, saved, doc, indent, autoFormat, wrap, draft, invalid: !!invalidPath,
        unit: project[0]!, snapshot: editor.state.toJSON({ history: historyField }),
        scroll: editor.scrollDOM.scrollTop, left: editor.scrollDOM.scrollLeft });
      if (!order.includes(id)) order.push(id);
      setTabs({ parked, order, secondary: id === tabs.secondary ? (discard ? undefined : sourceId) : tabs.secondary });
    } else {
      setTrail(emptyTrail());
      setMarks([]);
      setMarkers(newSession());
      setTabs({ order: id ? [id] : [], parked: new Map() });
    }
    navigate(next, focus);
  }
  function switchTab(id: string, discard = false) {
    if (busy) return;
    if (id === sourceId) { expand(false); view.current?.focus(); return; }
    // A concurrent edit invalidates all project writes. Keep already open
    // buffers accessible for copying and local export within this session.
    const next = workspace?.select(id) ?? (workspace?.canRecover() && !workspace.current() ?
      tabs.parked.get(id)?.target : undefined);
    if (!next) return setError(copy.stale);
    onNavigate(next, { ...checks.settings, from: 0, to: 0, tab: true }, discard);
  }
  function closeTab(id: string) {
    if (busy || (changed.has(id) && !window.confirm(tools.discard))) return;
    if (latex && id === sourceId && tabs.order.length === 1) {
      if (draft && view.current) view.current.dispatch({ changes: { from: 0, to: doc.length, insert: initial.file.doc } });
      return onClose();
    }
    const order = tabs.order.filter(item => item !== id);
    if (id === sourceId) {
      if (!order.length) onClose();
      else switchTab(order.at(-1)!, true);
      return;
    }
    const parked = new Map(tabs.parked);
    parked.delete(id);
    setTrail(prev => mapTrail(prev, id));
    if (changed.has(id)) setMarks(prev => prev.filter(mark => mark.id !== id));
    setMarkers(prev => forgetFile(prev, id));
    setTabs({ order, parked, secondary: id === tabs.secondary ? undefined : tabs.secondary });
  }
  // The formatter works on immutable copies. Reject the entire result when
  // typing, switching files or a remote edit invalidates its input.
  async function formatted(jobs: FormatJob[]) {
    const editor = view.current;
    const before = editor?.state.doc;
    const otherBefore = side.current?.state.doc;
    if (!before || !editor || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await formatSources(jobs);
      if (view.current !== editor || editor.state.doc !== before || side.current?.state.doc !== otherBefore || (workspace && !workspace.current())) {
        setError(tools.changed);
        return;
      }
      if (!result) setError(tools.failed);
      return result;
    } finally { setBusy(false); }
  }
  async function formatCurrent() {
    const result = await formatted([{ language, source: doc.toString(), name, indent }]);
    const editor = view.current;
    if (!result || !editor) return;
    const text = result[0]!;
    if (text !== editor.state.doc.toString()) {
      const head = editor.state.selection.main.head;
      const line = editor.state.doc.lineAt(head);
      const next = Text.of(text.split('\n'));
      const row = next.line(Math.min(line.number, next.lines));
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: next },
        selection: { anchor: Math.min(row.to, row.from + head - line.from) },
        annotations: isolateHistory.of('full'), scrollIntoView: true });
    }
    setNotice(tools.formatted);
    return editor.state.doc;
  }
  async function applyTabs() {
    if (!workspace?.current()) return setError(copy.stale);
    if (invalidPath || [...pending].some(id => tabs.parked.get(id)?.invalid)) return setError(tools.invalid);
    const files = project!.filter(item => changed.has(item.id));
    const jobs = files.flatMap(unit => {
      const prefs = unit.id === sourceId ? { autoFormat, indent } : tabs.parked.get(unit.id);
      return prefs?.autoFormat && canFormat(unit.language) ? [{ ...unit, indent: prefs.indent }] : [];
    });
    if (jobs.length) {
      const result = await formatted(jobs);
      if (!result) return;
      jobs.forEach((job, i) => {
        const index = files.findIndex(file => file.id === job.id);
        files[index] = { ...files[index]!, source: result[i]! };
      });
    }
    if (destination?.apply({ kind: 'tabs', files })) onClose();
    else setError(tools.invalid);
  }

  const canDiscard = () => !busy && ((!dirty && !updatedMetadata && !(searchEnabled && draft)) || window.confirm(copy.confirm));
  const close = () => { if (latex) return onClose(); if (!busy && (otherDrafts ? window.confirm(tools.confirm) : canDiscard())) onClose(); };
  const reset = (next: typeof file) => {
    include(new Set());
    enableLsp(false);
    setMarks(prev => prev.filter(mark => mark.id !== markId));
    if (sourceId) setTrail(prev => mapTrail(prev, sourceId));
    setNotice('');
    execution.resetEntry();
    if (sourceId) setMarkers(prev => forgetFile(prev, sourceId));
    setAutoFormat(false);
    setFile(next);
    setDoc(next.doc);
    setSaved(next.doc);
    setName(next.name);
    setLanguage(languageForFile(next.name));
    setCursor({ line: 1, column: 1, count: 1 });
    setError('');
    setExported(false);
  };

  async function load(selected: File) {
    setBusy(true);
    try {
      if (selected.size > codeLimit) throw new Error('size');
      const { text, eol, bom } = readCodeFile(await selected.arrayBuffer());
      if ((!updatedMetadata && !(searchEnabled && draft) && view.current?.state.doc.eq(saved)) || window.confirm(copy.confirm)) {
        reset(sourceFile(selected.name, text, bom, eol));
      }
    } catch { setError(copy.invalid); }
    finally { setBusy(false); }
  }

  async function editSide(exportFile: boolean) {
    const editor = side.current;
    if (busy || !editor || !secondary) return;
    const { unit, file, indent, autoFormat } = secondary;
    if ((!exportFile || autoFormat) && canFormat(unit.language)) {
      const result = await formatted([{ ...unit, indent }]);
      if (!result || side.current !== editor) return;
      if (result[0] !== unit.source) editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: result[0] },
        annotations: isolateHistory.of('full'), userEvent: 'input.replace',
      });
      setNotice(tools.formatted + ' · ' + unit.name);
    }
    if (!exportFile) return;
    setBusy(true);
    setError('');
    try {
      const current = editor.state.doc;
      const content = (file.bom ? '\uFEFF' : '') + current.sliceString(0, current.length, file.eol);
      const result = await saveExportText(content, codeFileName(secondary.name, unit.language), 'text/plain;charset=utf-8');
      if (result.saved) {
        setNotice(copy.saved + ' · ' + unit.name);
        setTabs(prev => {
          const tab = prev.parked.get(unit.id);
          if (!tab) return prev;
          const parked = new Map(prev.parked);
          parked.set(unit.id, { ...tab, saved: current });
          return { ...prev, parked };
        });
      }
    } catch { setError(copy.saveFailed); }
    finally { setBusy(false); }
  }

  async function save() {
    if (busy) return;
    if (latex) return latex.save();
    const saving = autoFormat && canFormat(language) ? await formatCurrent() : doc;
    if (!saving) return;
    setBusy(true);
    setError('');
    try {
      const content = (file.bom ? '\uFEFF' : '') + saving.sliceString(0, saving.length, file.eol);
      const result = await saveExportText(content, codeFileName(name, language), 'text/plain;charset=utf-8');
      if (result.saved) { setSaved(saving); setExported(true); }
    } catch { setError(copy.saveFailed); }
    finally { setBusy(false); }
  }

  function insertOutput(output: CodeOutput, includeSource: boolean, refreshId?: string, linkSource?: boolean, inputs?: string[], imageId?: string) {
    const base = digest ?? sourceDigest(language, doc.toString());
    const run = { inputs, runDigest: runDigest(base, inputs, project),
      runRecord: typeof output === 'string' ? undefined : runRecord(language, sourceName ?? name, base, inputs, project, imageId) };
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

  function applySource(text = doc.toString()) {
    if (invalidPath) return false;
    return destination?.apply({ kind: 'source', appendId, text, language, sourceName, hideFromPublication });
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

  async function apply() {
    if (busy) return;
    const saving = autoFormat && canFormat(language) ? await formatCurrent() : doc;
    if (!saving) return;
    if (applySource(saving.toString())) onClose();
    else setError(copy.stale);
  }

  function templatesFor(editor: EditorView) {
    const id = editor === side.current && secondary ? secondary.unit.language : language;
    const storage = store?.snippetKey(id);
    const custom = storage ? loadTemplates(storage, id)?.entries : undefined;
    return [...builtins(id), ...custom ?? []];
  }

  function insertSnippet(editor: EditorView | null, body?: string) {
    if (!editor || !snippetKey || busy || !current || (editor !== view.current && editor !== side.current)) return;
    if (editor.state.selection.ranges.length !== 1) return setNotice(commands.single + ' · Esc');
    let { from } = editor.state.selection.main;
    const { to } = editor.state.selection.main;
    if (body === undefined) {
      const match = from === to && expansion(editor.state.sliceDoc(Math.max(0, from - 68), from), templatesFor(editor));
      if (!match) return editor === side.current ? openPalette(editor) : chooseTool('snippets');
      from -= match.command.length;
      body = match.body;
    }
    closeCompletion(editor);
    editor.dispatch({ annotations: isolateHistory.of('full') });
    snippet(body)(editor, null, from, to);
    editor.dispatch({ annotations: isolateHistory.of('full') });
    editor.focus();
  }

  function markLine(editor: EditorView, id: string) {
    const line = editor.state.doc.lineAt(editor.state.selection.main.head).number;
    setMarks(prev => toggleBookmark(prev, id, line));
  }
  function visitMark(mark: Bookmark) {
    const editor = view.current;
    const target = actionFiles.find(file => file.id === mark.id);
    if (!editor || !target || !current || busy) return;
    const text = mark.id === markId ? editor.state.doc : Text.of(target.source.split('\n'));
    if (mark.line > text.lines) return;
    const from = text.line(mark.line).from;
    if (searchEnabled) jump(mark.id, { from, to: from });
    else {
      editor.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
      editor.focus();
    }
  }

  function toggleTerminal() {
    terminal.show(!terminal.visible);
    if (terminal.visible) view.current?.focus();
  }

  function openPalette(editor = lastPane.current && lastPane.current === side.current ? side.current : view.current) {
    if (!editor || busy || !current) return;
    closeCompletion(editor);
    expand(false);
    const second = editor === side.current ? secondary : undefined;
    const fileName = second ? second.unit.name : name;
    const fileLanguage = second ? second.unit.language : language;
    const items = editingCommands(editor, lang, setNotice);
    function add(label: string, run: () => void, key?: string) { items.push({ label, run, key }); }
    add(shellCopy.title, toggleTerminal, 'Ctrl+`');
    add(development(lang).toggleMark, () => markLine(editor, second?.unit.id ?? markId), 'Ctrl+F2');
    for (const mark of bookmarks[0]) {
      const target = actionFiles.find(file => file.id === mark.id);
      if (target) add(development(lang).bookmarks + ' · ' + mark.label + ' · ' + target.name + ':' + mark.line,
        () => visitMark(mark));
    }
    add(toggleLabel, () => setCompact(!compact));
    if (canFormat(fileLanguage) && editor.state.doc.length) {
      add(tools.format, () => void (second ? editSide(false) : formatCurrent()), 'Alt+Shift+F');
    }
    add(labels.complete, () => startCompletion(editor), 'Ctrl+Space');
    if (second) {
      add(tools.primary, () => switchTab(second.unit.id));
    } else {
      if (canAct) add(actionCopy(lang).title, actions, 'Ctrl+.');
      if (execution.runLabel) {
        add(execution.runLabel, () => void execution.run(), 'Ctrl+Enter');
        if (canRun(language)) add(development(lang).profile, () => void execution.run(true));
      }
      if (searchEnabled) {
        const nav = navigationCopy(lang);
        add(nav.files, () => showQuick('files'), 'Ctrl+P');
        add(nav.local, () => showQuick('local'), 'Ctrl+Shift+O');
        add(nav.project, () => showQuick('project'), 'Ctrl+Alt+O');
        add(labels.search, () => inspect('find'), 'Ctrl+Shift+F');
        if (lookup?.mode === 'find') {
          add(labels.nextHit, () => searchStep.current?.(false), 'F4');
          add(labels.previousHit, () => searchStep.current?.(true), 'Shift+F4');
        }
        if (canRename) add(tools.rename, () => inspect('rename'), 'F2');
        if (!secondary && project.length > 1) add(tools.split, () => split(project[1]!.id));
      }
      if (canDefine) add(labels.definition, () => navigateSymbol('definition'), 'F12');
      if (canReference) add(labels.references, () => navigateSymbol('references'), 'Shift+F12');
      for (const panel of availablePanels) add(panel.label, () => chooseTool(panel.id));
    }
    if (secondary) add(tools.unsplit, () => { split(); view.current?.focus(); });
    if (snippetKey && editor.state.selection.ranges.length === 1) {
      for (const t of templatesFor(editor)) add(commands.snippet + ' · ' + t.command, () => insertSnippet(editor, t.body));
    }
    showPalette({ editor, name: fileName, commands: items });
  }

  function closePalette(item?: PaletteItem) {
    showPalette(undefined);
    const editor = palette?.editor;
    if (!editor || (editor !== view.current && editor !== side.current)) return;
    editor.focus();
    if (!item || busy) return;
    if (!current || (workspace && !workspace.current())) return setError(copy.stale);
    setNotice('');
    item.run();
  }

  const Surface = latex ? 'div' : 'dialog';
  const content = <Surface className="omi-code-editor" ref={(el: HTMLElement | null) => { dialog.current = el instanceof HTMLDialogElement ? el : null; }}
      aria-label={copy.title}
      data-compact={compact} style={{ '--code-size': textSize + 'px' } as CSSProperties}
      onCancel={event => { event.preventDefault(); close(); }}
      onFocusCapture={event => {
        if (side.current?.dom.contains(event.target as Node)) lastPane.current = side.current;
        else if (host.current?.contains(event.target as Node)) lastPane.current = view.current;
      }}
      onKeyDownCapture={event => {
        if (quick || palette) return;
        if (event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && !event.nativeEvent.isComposing &&
            (event.code === 'Backquote' || event.key === '`')) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) toggleTerminal();
          return;
        }
        if ((event.target as Element).closest('.code-terminal')) {
          if (event.key === 'Escape') event.preventDefault();
          return;
        }
        if (python.visible && paused && event.key === 'F10' && event.ctrlKey && !event.shiftKey &&
            !event.metaKey && !event.altKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) runToCursor();
          return;
        }
        if (python.visible && python.run && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing) {
          const op = debugShortcut(event.key, event.shiftKey, python.run.files[0]?.language === 'sql');
          if (op) {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) {
              if (op === 'stop') python.stop();
              else if (paused && !python.display?.busy) python.run.send?.({ op });
            }
            return;
          }
        }
        if (event.key === 'F2' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
            !event.nativeEvent.isComposing && (host.current?.contains(event.target as Node) || side.current?.dom.contains(event.target as Node))) {
          event.preventDefault();
          event.stopPropagation();
          if (!busy && current && !event.repeat) {
            if (secondary && side.current?.dom.contains(event.target as Node)) markLine(side.current, secondary.unit.id);
            else if (view.current) markLine(view.current, markId);
          }
          return;
        }
        if (event.key === 'F4' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing &&
            lookup?.mode === 'find' && searchStep.current &&
            (host.current?.contains(event.target as Node) || (event.target as Element).closest('.code-search'))) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) searchStep.current(event.shiftKey);
          return;
        }
        if (cellCommands.current && event.shiftKey && event.key === 'Enter' && !event.ctrlKey && !event.altKey &&
            !event.metaKey && !event.nativeEvent.isComposing && view.current?.contentDOM.contains(event.target as Node)) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) cellCommands.current.runHere();
          return;
        }
        if (!event.nativeEvent.isComposing && !event.altKey && (event.ctrlKey || event.metaKey) &&
            event.shiftKey && event.key.toLowerCase() === 'p') {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) openPalette();
          return;
        }
        if (snippetKey && !event.nativeEvent.isComposing && (event.ctrlKey || event.metaKey) && event.altKey &&
            !event.shiftKey && event.code === 'Space' && (host.current?.contains(event.target as Node) ||
            side.current?.contentDOM.contains(event.target as Node))) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) insertSnippet(host.current?.contains(event.target as Node) ? view.current : side.current);
          return;
        }
        if (canAct && !event.nativeEvent.isComposing && (event.ctrlKey || event.metaKey) && event.key === '.' &&
            host.current?.contains(event.target as Node)) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) actions();
          return;
        }
        if (searchEnabled && !event.nativeEvent.isComposing && !event.getModifierState('AltGraph') && (event.ctrlKey || event.metaKey)) {
          const key = event.key.toLowerCase();
          const mode = key === 'p' && !event.altKey && !event.shiftKey ? 'files' :
            key === 'o' && event.altKey !== event.shiftKey ? (event.altKey ? 'project' : 'local') : undefined;
          const direction = event.altKey && !event.shiftKey &&
            (key === 'arrowleft' ? 'back' : key === 'arrowright' ? 'forward' : undefined);
          if (mode || direction) {
            event.preventDefault();
            event.stopPropagation();
            if (!busy && !event.repeat) {
              if (direction) revisit(direction);
              else { expand(false); showQuick(mode); }
            }
            return;
          }
        }
        if (side.current?.dom.contains(event.target as Node) && !event.nativeEvent.isComposing) {
          const save = (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 's';
          const format = event.altKey && event.shiftKey && event.key.toLowerCase() === 'f';
          if (save || format) {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) void editSide(save);
            return;
          }
          if (((event.ctrlKey || event.metaKey) && ['o', 'enter'].includes(event.key.toLowerCase())) ||
              ['F2', 'F12'].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            setNotice(tools.promoteHint);
            return;
          }
        }
        if (event.altKey && event.shiftKey && event.key.toLowerCase() === 'f' && canFormat(language) &&
            !event.nativeEvent.isComposing && host.current?.contains(event.target as Node)) {
          event.preventDefault();
          event.stopPropagation();
          if (!busy && !event.repeat) void formatCurrent();
          return;
        }
        if (!event.nativeEvent.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey &&
            event.key === 'F12' && (event.shiftKey ? canReference : canDefine) && host.current?.contains(event.target as Node)) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) navigateSymbol(event.shiftKey ? 'references' : 'definition');
          return;
        }
        if (!event.nativeEvent.isComposing && !event.altKey && searchEnabled) {
          const find = (event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'f';
          const symbolKey = canRename && event.key === 'F2';
          if (find || (symbolKey && host.current?.contains(event.target as Node))) {
            event.preventDefault();
            event.stopPropagation();
            inspect(find ? 'find' : 'rename');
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
          else if (!busy && latex) latex.open?.();
          else if (!busy) input.current?.click();
        }
      }}>
      <div className="code-title">
        <h2><CodeXml aria-hidden="true" />{copy.title}</h2>
        <span className="code-context">{project && project.length > 1 && (execution.preview || canRun(language) || compiledLanguages.includes(language)) ? copy.projectRun : destination ? destination.block ? copy.edit : copy.ready : copy.standalone}</span>
        <button type="button" className="code-palette-button" disabled={busy || !current} aria-label={commands.title}
          title={commands.title + ' (Ctrl+Shift+P)'}
          onClick={() => openPalette()}><ListFilter /><span>{commands.title}</span><kbd>Ctrl + Shift + P</kbd></button>
        <div className="code-execution">{checks.control}{execution.control}</div>
        <button type="button" className="code-collapse" title={toggleLabel} aria-label={toggleLabel}
          aria-expanded={!compact} onClick={() => setCompact(!compact)}>
          {compact ? <PanelTopOpen /> : <PanelTopClose />}
        </button>
        {!latex && <button type="button" aria-label={copy.close} title={copy.close} onClick={close} disabled={busy}><X /></button>}
      </div>
      {palette && <CommandPalette palette={palette} lang={lang} close={closePalette} />}
      {searchEnabled && quick && <QuickNavigation lang={lang} initial={quick} files={project} open={jump}
        close={() => { showQuick(undefined); view.current?.focus(); }} />}
      {searchEnabled && <SourceTabs lang={lang} trail={trail} revisit={revisit} quick={() => { expand(false); showQuick('files'); }} files={project} active={sourceId} changed={changed}
        order={tabs.order} expanded={expanded} toggle={() => expand(!expanded)} busy={busy} open={switchTab} close={closeTab} />}
      <div className="code-tools code-file-actions">
        {!latex && <><input ref={input} hidden type="file" onChange={event => {
          const selected = event.target.files?.[0];
          event.target.value = '';
          if (selected) void load(selected);
        }} />
        <button type="button" aria-label={copy.newFile} title={copy.newFile} disabled={busy}
          onClick={() => { if (canDiscard()) reset(sourceFile('source.txt')); }}><FilePlus2 /></button>
        <button type="button" aria-label={copy.open} title={copy.open} disabled={busy}
          onClick={() => input.current?.click()}><FolderOpen /><span>{copy.open}</span></button>
        <input disabled={busy} className="code-name" aria-invalid={!!invalidPath} title={destination?.project ? projectTools(lang).path : undefined} aria-label={copy.filename} value={name} onChange={event => {
          const next = event.target.value;
          setName(next);
          if (languageForFile(next) !== 'text' || next.endsWith('.txt')) setLanguage(languageForFile(next));
        }} />
        <select disabled={busy} aria-label={copy.language} value={language} onChange={event => {
          const next = event.target.value as CodeLanguage;
          setLanguage(next);
          if (file.name === initial.file.name && name === codeFileName('source', language)) {
            setName('source.' + languages[next][0]);
          } else if (destination?.project && name.endsWith('.' + languages[language][0])) {
            setName(name.slice(0, name.lastIndexOf('.') + 1) + languages[next][0]);
          }
        }}>
          {codeLanguages.map(id => <option key={id} value={id}>{id === 'text' ? copy.text : languageNames[id]}{canRun(id) || compiledLanguages.includes(id) ? ' ▶︎' : ''}</option>)}
        </select>
        <button type="button" aria-label={copy.save} title={copy.save} disabled={busy}
          onClick={() => void save()}><Save /><span>{copy.save}</span></button></>}
        {!latex && manuscriptId && <button type="button" disabled={busy || !current} onClick={() => showLatex(manuscriptId)}
          title={latexCopy(lang).title} aria-label={latexCopy(lang).title}><PencilLine /><span>{latexCopy(lang).title}</span></button>}
        {execution.selector}
      </div>
      <div className="code-tools code-options" data-expanded={preferences}>
        <div className="code-edit-actions">
          <div className="code-action-group">
            {([[copy.undo, undo, Undo2], [copy.redo, redo, Redo2], [copy.search, openSearchPanel, Search]] as const)
              .map(([title, action, Icon]) => <button key={title} type="button" title={title} aria-label={title}
                onClick={() => { if (view.current) { view.current.focus(); action(view.current); } }}><Icon /></button>)}
            {searchEnabled && project.length > 1 && <button type="button" disabled={busy} aria-label={tools.split}
              title={tools.split} aria-pressed={!!secondary} onClick={() => split(secondary ? undefined : project[1]!.id)}>
              <Columns2 /></button>}
          </div>
          <div className="code-action-group">
            <button type="button" aria-label={labels.complete} title={labels.complete + ' (Ctrl+Space)'}
              onClick={() => { if (view.current) { view.current.focus(); startCompletion(view.current); } }}><WandSparkles /></button>
            {canAct && <button type="button" aria-label={actionCopy(lang).title} title={actionCopy(lang).title + ' (Ctrl+.)'}
              disabled={busy} onClick={actions}><Lightbulb /></button>}
            {canFormat(language) && <button type="button" aria-label={tools.format} title={tools.format + ' (Alt+Shift+F)'}
              disabled={busy || !doc.length} onClick={() => void formatCurrent()}><AlignLeft /></button>}
            <button type="button" title={copy.wrap} aria-label={copy.wrap} aria-pressed={wrap}
              onClick={() => setWrap(!wrap)}><WrapText /><span>{copy.wrap}</span></button>
          </div>
          {searchEnabled && <div className="code-action-group">
            <button type="button" title={labels.search + ' (Ctrl+Shift+F)'} aria-label={labels.search}
              aria-pressed={lookup?.mode === 'find'} onClick={() => lookup?.mode === 'find' ? explore(undefined) : inspect('find')}><Files /></button>
            {canRename && <button type="button" title={tools.rename + ' (F2)'} aria-label={tools.rename}
                onClick={() => inspect('rename')}><PencilLine /></button>}
            {canDefine && <button type="button" title={labels.definition + ' (F12)'} aria-label={labels.definition}
                onClick={() => navigateSymbol('definition')}><MapPin /></button>}
            {canReference && <button type="button" title={labels.references + ' (Shift+F12)'} aria-label={labels.references}
                onClick={() => navigateSymbol('references')}><ListTree /></button>}
          </div>}
        </div>
        <button type="button" className="code-options-toggle" aria-label={copy.workspace.preferences}
          title={copy.workspace.preferences} aria-expanded={preferences} aria-controls={optionsId}
          onClick={() => showPreferences(!preferences)}><SlidersHorizontal /></button>
        <div id={optionsId} className="code-preferences">
          {store && <Recovery store={store} lang={lang} originals={originals} drafts={drafts} restore={recover} busy={busy} />}
          <label className="code-pref" onMouseDown={event => {
            // A pointer toggle should not move the caret past an auto-closed
            // bracket when the user requests parameter help immediately after it.
            if (view.current?.hasFocus || side.current?.hasFocus) event.preventDefault();
          }}><input type="checkbox" checked={automatic} onChange={event => setAutomatic(event.target.checked)} />{tools.suggest}</label>
          {canFormat(language) && <label className="code-pref"><input type="checkbox" checked={autoFormat} disabled={busy}
            onChange={event => setAutoFormat(event.target.checked)} />{tools.auto}</label>}
          <select disabled={busy} aria-label={copy.indent} value={indent} onChange={event => setIndent(event.target.value)}>
            <option value="  ">2 {copy.spaces}</option><option value="    ">4 {copy.spaces}</option>
            <option value={'\t'}>{copy.tab}</option>
          </select>
        </div>
      </div>
      <div className="code-workspace">
        {availablePanels.length > 0 && <div ref={rail} className="code-rail" role="group" aria-label={copy.workspace.toolbox}>
          <button type="button" aria-label={shellCopy.title} title={shellCopy.title + ' (Ctrl+`)'}
            aria-pressed={terminal.visible} data-running={terminal.phase === 'running'} onClick={toggleTerminal}>
            <SquareTerminal aria-hidden="true" /><span>{shellCopy.short}</span>
          </button>
          {!latex && (debugModes.includes(language) || python.run || python.visible) &&
            <button type="button" aria-label={dapCopy.title} title={dapCopy.title} aria-pressed={python.visible}
              data-running={!!python.run} onClick={() => python.show(!python.visible)}>
              <Bug aria-hidden="true" /><span>{dapCopy.short}</span>
            </button>}
          {availablePanels.map(({ id, label, Icon }) =>
            <button type="button" key={id} disabled={busy || !current} aria-label={label}
              title={label + (id === 'snippets' ? ' (Ctrl+Alt+Space)' : '')}
              aria-pressed={tool === id} aria-controls={tool === id ? panelId : undefined}
              onClick={() => chooseTool(tool === id ? undefined : id)}>
              <Icon aria-hidden="true" /><span>{id === 'bookmarks' || id === 'tools' ? label : copy.workspace[id]}</span>
            </button>)}
        </div>}
        {activePanel && <div className="code-dock" key={activePanel.id} id={panelId}
          onKeyDown={event => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented) return;
            event.preventDefault();
            event.stopPropagation();
            closePanel();
          }}>
          <div className="code-dock-title">
            <activePanel.Icon aria-hidden="true" /><strong>{activePanel.label}</strong>
            <button type="button" title={copy.workspace.closeTool} aria-label={copy.workspace.closeTool}
              onClick={closePanel}><X /></button>
          </div>
          {tool === 'tools' && <ToolchainPanel navigation={navigation} tools={external} files={actionFiles} selected={included} include={include}
            remember={hint => {
              const editor = view.current;
              if (editor && editor.state.doc === doc && external === activeTools.current) {
                closeCompletion(editor);
                editor.dispatch({ effects: setRuntimeHint.of(hint) });
              }
            }}
            lang={lang} busy={busy || !current} enable={enableLsp} pair={next => {
              pair(next); include(new Set()); enableLsp(false);
            }} cursor={() => view.current?.state.selection.main.head ?? 0}
            go={(file, offset, end = offset) => {
              const editor = view.current;
              if (!editor || busy || !current || editor.state.doc !== doc) return;
              if (file === external?.files[0]) {
                editor.dispatch({ selection: { anchor: offset, head: end }, effects: EditorView.scrollIntoView(offset, { y: 'center' }) });
                editor.focus();
              } else {
                const target = actionFiles.find(item => item === file);
                if (target && searchEnabled) jump(target.id, { from: offset, to: end });
              }
            }} />}
          {tool === 'bookmarks' && <BookmarkPanel lang={lang} session={bookmarks} files={actionFiles}
            busy={busy || !current} line={cursor.line} go={visitMark} />}
          {tool === 'data' && appendId && <DataImport lang={lang} busy={busy || !current}
            names={actionFiles.slice(1).map(f => f.name)} load={(path, text) => {
              if (!workspace?.current() || !canDiscard()) return;
              reset(sourceFile(path, text));
              setHideOnInsert(true);
              chooseTool(undefined);
              setNotice('Python · import omi · omi.data(' + JSON.stringify(path) + ')   JS / TS · import rows from ' + JSON.stringify('./' + path));
            }} />}
          {tool === 'plot' && canPlot && <FunctionPlotEditor locale={lang} code disabled={busy || !current} onApply={chart => {
            const editor = view.current;
            if (!editor || busy || !current) return;
            const line = editor.state.doc.lineAt(editor.state.selection.main.to);
            const insert = (line.length ? '\n' : '') + plotSource(chart, language === 'python');
            editor.dispatch({ changes: { from: line.to, insert }, selection: { anchor: line.to + insert.length },
              annotations: isolateHistory.of('full'), scrollIntoView: true });
            chooseTool(undefined);
            editor.focus();
          }} />}
          {tool === 'book' && canRun(language) && <Workbook lang={lang} files={actionFiles} view={view} controls={cellCommands}
            busy={busy || !current} insert={destination && !invalidPath && !otherDrafts ? output => insertOutput(output, true) : undefined} />}
          {tool === 'snippets' && snippetKey && <SnippetPanel key={snippetKey} storage={snippetKey} language={language}
            lang={lang} busy={busy || !current} insert={body => insertSnippet(view.current, body)} />}
          {tool === 'versions' && versionKey && <FileHistory key={versionKey} storage={versionKey} name={name}
            lang={lang} source={doc.toString()} busy={busy || !current} restore={value => {
              const editor = view.current;
              if (!editor || busy || editor.state.doc !== doc || (workspace && !workspace.current())) return setError(copy.stale);
              editor.dispatch({ changes: { from: 0, to: doc.length, insert: value }, selection: { anchor: 0 },
                annotations: isolateHistory.of('full'), scrollIntoView: true });
              editor.focus();
            }} />}
          {tool === 'console' && consoleEnabled && <RunConsole key={consoleKey} storage={consoleKey!} files={actionFiles}
            lang={lang} busy={busy} initial={execution.entryId} />}
        </div>}
        <div className="code-center">
          {invalidPath && <p role="alert">{projectTools(lang).path}</p>}
          {!otherDrafts && !invalidPath && workspace && project && sourceId && sourceName && sourceName !== initial.file.name &&
            language === initial.language && doc.length > 0 &&
            <RenameReview files={project} previous={initial.file.name} lang={lang} workspace={workspace} busy={busy}
              apply={edits => {
                if (destination.apply({ kind: 'rename', id: sourceId, previous: initial.file.name, name: sourceName,
                  text: doc.toString(), edits })) onClose();
                else setError(copy.stale);
              }} />}
          {outdated > 0 && <div className="code-outdated" role="status">{copy.changedCode} ({outdated})</div>}
          {preview?.sourceId && preview.targets.length > 0 &&
            <ResultLinks key={preview.sourceId} locale={locale} targets={preview.targets} onChange={changeLink} busy={busy}
              language={language} digest={digest} preferredId={target?.preferredId}
              publication={current && !busy && !draft && !otherDrafts && !invalidPath ? preview.publication : undefined} />}
          {selection && <ActionPanel key={revision} lang={lang} files={actionFiles} workspace={workspace} selection={selection}
            locate={(anchor, head) => {
              const editor = view.current;
              if (!editor || !editor.state.doc.eq(doc) || !current) return;
              setSelection(undefined);
              editor.dispatch({ selection: { anchor, head }, scrollIntoView: true });
              editor.focus();
            }}
            draft={draft || otherDrafts} busy={busy} apply={applyPlan} close={() => { setSelection(undefined); view.current?.focus(); }} />}
          {searchEnabled && lookup?.mode === 'rename' && <SymbolRenamePanel key={revision} files={project} lang={lang}
            tools={lookup.local ? external : undefined}
            workspace={workspace} lookup={lookup} busy={busy} draft={draft || otherDrafts}
            close={() => { explore(undefined); view.current?.focus(); }}
            apply={changes => {
              if (draft || otherDrafts || !replaceSources(changes)) setError(copy.stale);
            }} />}
          {searchEnabled && searchFiles && lookup && lookup.mode !== 'rename' && <SourceSearch key={revision}
            openIds={tabs.order} activeId={sourceId} files={searchFiles} lang={lang} steps={searchStep}
            storage={store?.localKey('searches', '')} workspace={workspace}
            lookup={lookup} busy={busy} draft={draft || otherDrafts} close={() => { explore(undefined); view.current?.focus(); }}
            jump={({ index, from, to }, find) => jump(searchFiles[index]!.id, { from, to }, undefined, find)}
            apply={changes => {
              if (draft || otherDrafts || !replaceSources(changes)) setError(copy.stale);
            }} />}
          <div className={secondary ? 'code-panes split' : 'code-panes'}>
            <section className="code-pane" aria-label={tools.firstPane}>
              {secondary && <div className="code-pane-title"><strong>{tools.firstPane}</strong> {sourceName}</div>}
              <div className="code-surface" ref={host} />
            </section>
            {secondary && project && <SplitEditor key={secondary.unit.id} tab={secondary} files={project} lang={lang}
              side={side} debug={debug} bookmarks={bookmarks} save={() => void editSide(true)} busy={busy} automatic={automatic} change={changeSide} open={split}
              promote={() => switchTab(secondary.unit.id)} />}
          </div>
          {python.visible && <DebuggerPanel session={python} lang={lang} tools={external} files={actionFiles} debug={debug} runToCursor={runToCursor}
            disabled={busy || !current || !!invalidPath} configure={() => chooseTool('tools')}
            go={(file, from) => {
              if (file.id && file.id !== markId) jump(file.id, { from, to: from });
              else if (view.current?.state.doc === doc && from <= doc.length) {
                view.current.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
                view.current.focus();
              }
            }} />}
          {terminal.visible && <TerminalPanel session={terminal} lang={lang} tools={external}
            projectSync={{
              files: !project && external?.files[0] ? [{ ...external.files[0], id: markId }] : actionFiles,
              pullMany: writeTabs,
              project: !!workspace && !!sourceId && !latex,
              create: workspace && sourceId && !latex && !draft && !otherDrafts ? (name, text) => {
                const next = workspace.addDependency(name, sourceId);
                if (!next?.newSource || !next.apply({ kind: 'source', appendId: next.newSource.id,
                  language: languageForFile(name), sourceName: name, text, hideFromPublication: true })) return false;
                const updated = next.recapture()?.workspace?.select(sourceId);
                if (!updated) return false;
                setDestination(updated);
                return true;
              } : undefined,
            }}
            disabled={busy || !current || !!invalidPath} configure={() => chooseTool('tools')} hide={toggleTerminal} />}
          {checks.panel}
          {execution.panel}
          {notice && <div className="code-inserted" role="status">{notice}</div>}
          {error && <div className="code-error" role="alert">{error}</div>}
          {otherDrafts && <div className="code-outdated">{tools.pending}</div>}
        </div>
      </div>
      <div className="code-status">
        <span>{copy.line} {cursor.line} · {copy.column} {cursor.column}{cursor.count > 1 && ' · ' + commands.cursors + ' ' + cursor.count}</span>
        <span>UTF-8 · {file.eol === '\r\n' ? 'CRLF' : file.eol === '\r' ? 'CR' : 'LF'}</span>
        <span role="status">{dirty || updatedMetadata ? copy.unsaved : exported ? copy.saved : ''}</span>
        <div className="code-zoom">
          <button type="button" aria-label={copy.workspace.smaller} title={copy.workspace.smaller}
            disabled={textSize <= 12} onClick={() => setTextSize(textSize - 1)}><Minus /></button>
          <button type="button" aria-label={copy.workspace.resetSize} title={copy.workspace.resetSize}
            onClick={() => setTextSize(15)}>{textSize} px</button>
          <button type="button" aria-label={copy.workspace.larger} title={copy.workspace.larger}
            disabled={textSize >= 28} onClick={() => setTextSize(textSize + 1)}><Plus /></button>
        </div>
        {!latex && destination && destination.block?.attrs.language !== 'output' &&
          <label className="code-publication" title={copy.hideHint}>
            <input type="checkbox" checked={hideFromPublication} disabled={busy}
              onChange={event => changeVisibility(event.target.checked)} />
            {copy.hideCode}
          </label>}
        {!latex && (otherDrafts ? <button className="code-apply" type="button" disabled={busy}
          onClick={applyTabs}>{tools.all} ({changed.size})</button> : destination && <button className="code-apply" type="button" disabled={!doc.length || busy || invalidPath}
          onClick={apply}>{destination.block ? copy.update : copy.insert}</button>)}
      </div>
    </Surface>;
  if (latex) return content;
  return createPortal(<>{content}
    {semantic && semantic.id === manuscriptId && <Suspense fallback={null}>
      <LatexManuscript id={semantic.id} lang={lang} seed={semantic.seed} startExpanded={!startLatex}
        close={() => { setSemantic(undefined); view.current?.focus(); }}
        applied={() => {
          setSemantic(undefined);
          if (semantic.seed || (!otherDrafts && !dirty && !updatedMetadata)) onClose();
          else setDestination(destination?.recapture() ?? null);
        }} />
    </Suspense>}
  </>, document.body);
}
