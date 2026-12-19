import { syntaxTree } from '@codemirror/language';
import { functionHelp } from './functionHelp';
import { autocompletion, completeAnyWord, type CompletionSource } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import type { CodeLanguage } from '../../../model/codeFiles';
import { scripts, withinBudget, type ProjectFile } from './project';
import { CheckSession } from './workerSession';

export function completions(language: CodeLanguage, siblings: ProjectFile[] | (() => ProjectFile[]), name: string, automatic: boolean) {
  const script = scripts.includes(language) || language === 'python';
  const filesFor = (state: EditorState): ProjectFile[] => [{ language, name, source: state.doc.toString() }, ...(typeof siblings === 'function' ? siblings() : siblings)];
  const suggest: CompletionSource = async context => {
    if (!context.explicit) {
      if (!automatic || !context.matchBefore(/(?:[\p{ID_Continue}$]{2,}|\.[\p{ID_Continue}$]*)$/u)) return null;
      const token = syntaxTree(context.state).resolveInner(context.pos, -1);
      if (/Comment|String|Number/.test(token.name)) return null;
    }
    if (!script) return completeAnyWord(context);
    const files = filesFor(context.state);
    if (!withinBudget(files)) return null;
    const session = new CheckSession(true);
    const controller = new AbortController();
    context.addEventListener('abort', () => controller.abort(), { onDocChange: true });
    try {
      const result = await session.symbols({ files, position: context.pos, mode: 'complete' }, controller.signal);
      if (!result || !('names' in result) || !result.names.length) return null;
      const from = context.matchBefore(/[\p{ID_Continue}$]*$/u)?.from ?? context.pos;
      return { from, options: result.names.map(label => ({ label, type: 'variable' })) };
    } finally { session.dispose(); }
  };
  return [autocompletion({ activateOnTyping: automatic, activateOnTypingDelay: 230 }),
    EditorState.languageData.of(() => [{ autocomplete: suggest }]), script ? functionHelp(filesFor, automatic) : []];
}
