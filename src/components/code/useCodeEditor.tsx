import { lazy, Suspense, useState } from 'react';
import { useStudioStore } from '../../app/useStudioStore';
import { isExplicitAcceptanceMutationBlocked } from '../../editor/publicationEditorActivity';
import { useFormattingStore } from '../../editor/useFormattingEditor';
import { codeAtSelection, codeTransaction, type CodeInsertion } from '../../editor/codeDocument';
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
  const canInsertVisual = () => useFormattingStore.getState().target?.canEditVisualBlocks?.() === true;
  const snapshot = editor.state;
  const block = codeAtSelection(snapshot);
  const { $from, $to } = snapshot.selection;
  if (!$from.depth || !$to.depth) return null;
  return {
    block, canInsertVisual: canInsertVisual(),
    apply(insertion: CodeInsertion) {
      if (!available() || !snapshot.doc.eq(editor.state.doc)) return false;
      const visual = insertion.kind !== 'source' && typeof insertion.output !== 'string';
      if (visual && !canInsertVisual()) return false;
      const tr = codeTransaction(snapshot, insertion);
      if (!tr) return false;
      editor.view.dispatch(tr);
      // Appended structural transactions can add IDs and a trailing paragraph.
      if (visual) {
        const expected = tr.doc.nodeAt(tr.selection.from);
        const actual = editor.state.doc.nodeAt(tr.selection.from);
        return !!expected && !!actual && actual.type === expected.type
          && actual.attrs.omiBlockId === expected.attrs.omiBlockId && actual.attrs.omiBlockType === expected.attrs.omiBlockType
          && !snapshot.doc.eq(editor.state.doc);
      }
      const expected = tr.selection.$from.parent;
      const result = codeAtSelection(editor.state);
      return editor.state.doc.eq(tr.doc) || (!snapshot.doc.eq(editor.state.doc)
        && result?.textContent === expected.textContent && result.attrs.language === expected.attrs.language);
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
