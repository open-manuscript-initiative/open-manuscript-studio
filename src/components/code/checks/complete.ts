import { standardImports } from './standardImports';
import { runtimeCompletion } from './runtimeCompletion';
import { canFix } from './editingModes';
import { completeTools, type Toolchain } from '../runtime/toolchain';
import type { DataQuery, DataSymbol } from './dataSymbols';
import { runBoundedLocalWorker, type LocalWorkerPort } from '../../../services/boundedLocalWorker';
import { isolateHistory } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { functionHelp } from './functionHelp';
import { autocompletion, completeAnyWord, type Completion, type CompletionSource } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import type { CodeLanguage } from '../../../model/codeFiles';
import { scripts, withinBudget, type ProjectFile } from './project';
import { CheckSession } from './workerSession';

// Replace the full typed name, including verb-noun commands and dotted R names.
export function lspPrefix(language: CodeLanguage) {
  switch (language) {
    case 'powershell': return /[\p{ID_Continue}$-]*$/u;
    case 'r': return /[\p{ID_Continue}.]*$/u;
    case 'ruby': return /[\p{ID_Continue}@]*[?!]?$/u;
    case 'julia': return /[\p{ID_Continue}]*!?$/u;
    default: return /[\p{ID_Continue}$]*$/u;
  }
}

export function completions(language: CodeLanguage, siblings: ProjectFile[] | (() => ProjectFile[]), name: string, automatic: boolean, local?: () => Toolchain | undefined, measured = 'Runtime', lang = 'en') {
  const data = language === 'sql' || language === 'r';
  const script = scripts.includes(language) || language === 'python';
  const runnable = canFix(language);
  const filesFor = (state: EditorState): ProjectFile[] => [{ language, name, source: state.doc.toString() }, ...(typeof siblings === 'function' ? siblings() : siblings)];
  function unchanged(state: EditorState, files: ProjectFile[]) {
    const current = filesFor(state);
    return current.length === files.length && current.every((file, i) => file.source === files[i]?.source &&
      file.name === files[i]?.name && file.language === files[i]?.language);
  }
  const web: CompletionSource = async context => {
    if (!context.explicit && language === 'latex' && !context.matchBefore(/[\\{,\p{ID_Continue}:.@-]$/u)) return null;
    if (!context.explicit && language !== 'latex' && !context.matchBefore(/[\p{ID_Continue}./#-]$/u)) return null;
    const files = filesFor(context.state);
    if (!withinBudget(files)) return null;
    const controller = new AbortController();
    context.addEventListener('abort', () => controller.abort(), { onDocChange: true });
    const session = new CheckSession(false);
    try {
      const result = await session.webCompletion({ files, position: context.pos, mode: 'complete' }, controller.signal);
      if (context.aborted) return null;
      if (!result) return base(context);
      const { from, to } = result;
      const tools = language === 'latex' && context.explicit ? local?.() : undefined;
      // Only explicit requests can leave the browser. Keep the token range
      // from our parser and accept no edits or snippets from a language server.
      const extra = tools?.lsp && tools.pairing.servers.includes('latex') &&
        tools.files[0]?.source === files[0]?.source
        ? await completeTools(tools, context.pos, controller.signal).catch(() => []) : [];
      if (context.aborted || (tools && local?.() !== tools)) return null;
      const detail = new Map<string, string>();
      const known = new Set(result.options.map(option => option.label));
      for (const item of extra) {
        const label = item.apply.startsWith('\\') ? item.apply.slice(1) : item.apply;
        if (known.has(label) || !/^[\p{L}\p{M}\p{N}_:./*+@-]{1,200}$/u.test(label)) continue;
        detail.set(label, 'TexLab · ' + item.detail);
        known.add(label);
        result.options.push({ label, index: 0 });
      }
      if (!result.options.length) return null;
      const options: Completion[] = result.options.map(({ label, index }) => ({
        label, detail: detail.get(label) ?? files[index]!.name, boost: 30, type: 'text',
        apply(view) {
          if (view.state.doc !== context.state.doc || !unchanged(view.state, files) || (tools && local?.() !== tools)) return;
          view.dispatch({ changes: { from, to, insert: label }, selection: { anchor: from + label.length },
            annotations: isolateHistory.of('full'), userEvent: 'input.complete' });
        },
      }));
      return { from, options };
    } finally { session.dispose(); }
  };
  const base: CompletionSource = async context => {
    if (!context.explicit) {
      if (!automatic) return null;
      const field = language === 'r' && context.matchBefore(/\$[\p{ID_Continue}.]*$/u);
      if (!field && !context.matchBefore(/(?:[\p{ID_Continue}$]{2,}|\.[\p{ID_Continue}$]*)$/u)) return null;
      const token = syntaxTree(context.state).resolveInner(context.pos, -1);
      if (/Comment|String|Number/.test(token.name)) return null;
    }
    // Explicit invocation only. A keystroke or an opened manuscript must
    // never start a container or forward buffers to the local bridge.
    const tools = context.explicit && local?.();
    if (tools && tools.lsp && tools.pairing.servers.includes(language) &&
        tools.files[0]?.source === context.state.doc.toString()) {
      const controller = new AbortController();
      context.addEventListener('abort', () => controller.abort(), { onDocChange: true });
      const options = await completeTools(tools, context.pos, controller.signal).catch(() => []);
      if (controller.signal.aborted || local?.() !== tools) return null;
      if (options.length) {
        const from = context.matchBefore(lspPrefix(language))?.from ?? context.pos;
        return { from, options };
      }
    }
    if (!script && !data) return completeAnyWord(context);
    if (data && /comment|string/i.test(syntaxTree(context.state).resolveInner(context.pos, -1).name)) return null;
    const files = filesFor(context.state);
    if (!withinBudget(files)) return null;

    const controller = new AbortController();
    context.addEventListener('abort', () => controller.abort(), { onDocChange: true });
    if (data) {
      const outcome = await runBoundedLocalWorker(() =>
        new Worker(new URL('./dataSymbols.worker.ts', import.meta.url), { type: 'module', name: 'omi-data-symbols' }) as unknown as LocalWorkerPort<DataQuery>,
      { files, position: context.pos }, (value): DataSymbol[] | undefined =>
        Array.isArray(value) && value.length <= 512 && value.every(item => item && typeof item.label === 'string' &&
          typeof item.detail === 'string' && (item.apply === undefined || typeof item.apply === 'string')) ? value : undefined,
      1800, controller.signal).catch(() => undefined);
      if (controller.signal.aborted) return null;
      const from = context.matchBefore(language === 'r' ? /[\p{ID_Continue}.]*$/u : /[\p{ID_Continue}]*$/u)?.from ?? context.pos;
      if (outcome?.status === 'completed' && outcome.value.length) return { from, options: outcome.value };
      return completeAnyWord(context);
    }
    const session = new CheckSession(true);
    try {
      const result = await session.symbols({ files, position: context.pos, mode: 'complete' }, controller.signal);
      if (!result || !('names' in result)) return null;
      const from = context.matchBefore(/[\p{ID_Continue}$]*$/u)?.from ?? context.pos;
      const options: Completion[] = result.names.map(label => ({ label, type: 'variable' }));
      return options.length ? { from, options } : null;
    } finally { session.dispose(); }
  };
  const suggest: CompletionSource = async context => {
    if (!automatic && !context.explicit) return null;
    if (language === 'html' || language === 'css' || language === 'latex') return web(context);
    const runtime = runtimeCompletion(context, language, measured);
    let result = await base(context);
    if (context.aborted) return null;
    const prefix = runnable && context.matchBefore(lspPrefix(language));
    if (prefix && prefix.text.length >= 2 && (language === 'r' || !context.matchBefore(/\.[\p{ID_Continue}$]*$/u))) {
      const files = filesFor(context.state);
      const from = prefix.from;
      const possible = files.length > 1 || (language === 'sql' && context.state.sliceDoc(context.pos, context.pos + 1) === '.') ||
        standardImports[language]?.some(item => item.name.startsWith(prefix.text));
      if (possible && withinBudget(files)) {
        const imports = new CheckSession(false);
        const controller = new AbortController();
        context.addEventListener('abort', () => controller.abort(), { onDocChange: true });
        try {
          const plans = await imports.actions({ files, action: 'suggest', from, to: context.pos }, controller.signal);
          if (context.aborted || controller.signal.aborted) return null;
          const options: Completion[] = [];
          for (const { title, edits, detail, provider } of plans ?? []) {
            // Reusing an existing module alias only replaces the typed word.
            const header = edits.length === 2 ? edits[0] : undefined, token = edits.at(-1);
            if (provider !== undefined || edits.length > 2 || (!header && !detail) ||
                (header && (header.index || header.from !== header.to || header.to > from)) ||
                !token || token.index || token.from !== from || token.to !== context.pos ||
                (script && result?.options.some(item => item.label === title))) continue;
            options.push({ label: title, type: 'function', detail: detail ?? header?.insert.trim(), apply(view) {
              if (view.state.doc !== context.state.doc || !unchanged(view.state, files)) return;
              view.dispatch({ changes: edits, selection: { anchor: from + (header?.insert.length ?? 0) + token.insert.length },
                annotations: isolateHistory.of('full'), userEvent: 'input.complete' });
            } });
          }
          if (options.length) {
            if (result?.from === from) options.push(...result.options);
            result = { from, options };
          }
        } finally { imports.dispose(); }
      }
    }
    if (!runtime) return result;
    if (!result || result.from !== runtime.from) return runtime;
    const labels = new Set(runtime.options.map(option => option.label));
    return { ...runtime, options: [...runtime.options, ...result.options.filter(item => !labels.has(item.label))] };
  };
  return [autocompletion({ activateOnTyping: automatic, activateOnTypingDelay: 230 }),
    EditorState.languageData.of(() => [{ autocomplete: suggest }]),
    runnable ? functionHelp(filesFor, automatic, language, lang) : []];
}
