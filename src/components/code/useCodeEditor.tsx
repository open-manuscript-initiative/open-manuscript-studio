import { lazy, Suspense, useState } from 'react';
import { useStudioStore } from '../../app/useStudioStore';
import { isExplicitAcceptanceMutationBlocked } from '../../editor/publicationEditorActivity';
import { useFormattingStore } from '../../editor/useFormattingEditor';
import { codeAtSelection, codeTransaction, type CodeLanguage } from '../../editor/codeDocument';
import { codeEditorCopy } from '../../i18n/codeEditor';

const CodeEditor = lazy(() => import('./CodeEditor'));

function captureTarget() {
  const { hasOpenDocument, manuscript } = useStudioStore.getState();
  const target = useFormattingStore.getState().target;
  if (!target || !hasOpenDocument) return null;
  const { editor } = target;
  const id = manuscript.id;
  const available = () => {
    const current = useFormattingStore.getState().target;
    const state = useStudioStore.getState();
    return state.hasOpenDocument && state.manuscript.id === id && !isExplicitAcceptanceMutationBlocked(id)
      && current?.editor === editor && current.canEditCode?.() && !editor.isDestroyed && editor.isEditable
      && editor.view.dom.isConnected && !editor.view.dom.closest('[hidden], [inert]');
  };
  if (!available()) return null;
  const snapshot = editor.state;
  const block = codeAtSelection(snapshot);
  const { $from, $to } = snapshot.selection;
  if (!$from.depth || !$to.depth) return null;
  return {
    block,
    apply(text: string, language: CodeLanguage) {
      if (!available() || !snapshot.doc.eq(editor.state.doc)) return false;
      const tr = codeTransaction(snapshot, text, language);
      if (!tr) return false;
      editor.view.dispatch(tr);
      const result = codeAtSelection(editor.state);
      return editor.state.doc.eq(tr.doc) || (result?.textContent === text && result.attrs.language === language);
    },
    focus() { if (available()) editor.commands.focus(); },
  };
}

export type CodeTarget = ReturnType<typeof captureTarget>;

export function useCodeEditor(locale: string) {
  const [session, setSession] = useState<{ target: CodeTarget }>();
  const label = codeEditorCopy(locale).title;
  return {
    label,
    openCode: () => setSession({ target: captureTarget() }),
    dialog: session && (
      <Suspense fallback={<span role="status">{label}…</span>}>
        <CodeEditor target={session.target} locale={locale} onClose={() => {
          setSession(undefined);
          requestAnimationFrame(() => session.target?.focus());
        }} />
      </Suspense>
    ),
  };
}
