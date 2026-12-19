import { autocompletion, completeAnyWord, type CompletionSource } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import type { CodeLanguage } from '../../../model/codeFiles';
import { scripts, withinBudget, type ProjectFile } from './project';
import { CheckSession } from './workerSession';

export function completions(language: CodeLanguage, siblings: ProjectFile[], name: string) {
  const script = scripts.includes(language) || language === 'python';
  const suggest: CompletionSource = async context => {
    if (!context.explicit) return null;
    if (!script) return completeAnyWord(context);
    const files = [{ language, name, source: context.state.doc.toString() }, ...siblings];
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
  return [autocompletion({ activateOnTyping: false }), EditorState.languageData.of(() => [{ autocomplete: suggest }])];
}
