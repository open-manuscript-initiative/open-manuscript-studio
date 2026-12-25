import { runtimeCompletion } from './runtimeCompletion';
import { compiledLanguages, completeTools, type Toolchain } from '../runtime/toolchain';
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
  const filesFor = (state: EditorState): ProjectFile[] => [{ language, name, source: state.doc.toString() }, ...(typeof siblings === 'function' ? siblings() : siblings)];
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
      if (files.length > 1 && context.pos - from >= 2 && !context.matchBefore(/\.[\p{ID_Continue}$]*$/u)) {
        const imports = new CheckSession(false);
        try {
          const plans = await imports.actions({ files, action: 'suggest', from, to: context.pos }, controller.signal);
          for (const { title, edits } of plans ?? []) {
            if (result.names.includes(title) || edits.length !== 2 || edits[1]!.from !== from || edits[1]!.to !== context.pos) continue;
            options.push({ label: title, type: 'function', detail: edits[0]!.insert.trim(), apply(view) {
              const current = filesFor(view.state);
              if (view.state.doc !== context.state.doc || current.length !== files.length ||
                  current.some((file, i) => file.source !== files[i]?.source || file.name !== files[i]?.name ||
                    file.language !== files[i]?.language)) return;
              view.dispatch({ changes: edits, selection: { anchor: from + edits[0]!.insert.length + title.length },
                annotations: isolateHistory.of('full'), userEvent: 'input.complete' });
            } });
          }
        } finally { imports.dispose(); }
      }
      return options.length ? { from, options } : null;
    } finally { session.dispose(); }
  };
  const suggest: CompletionSource = async context => {
    if (!automatic && !context.explicit) return null;
    const runtime = runtimeCompletion(context, language, measured);
    const result = await base(context);
    if (context.aborted) return null;
    if (!runtime) return result;
    if (!result || result.from !== runtime.from) return runtime;
    const labels = new Set(runtime.options.map(option => option.label));
    return { ...runtime, options: [...runtime.options, ...result.options.filter(item => !labels.has(item.label))] };
  };
  return [autocompletion({ activateOnTyping: automatic, activateOnTypingDelay: 230 }),
    EditorState.languageData.of(() => [{ autocomplete: suggest }]),
    script || data || language === 'lua' || compiledLanguages.includes(language) ? functionHelp(filesFor, automatic, language, lang) : []];
}
