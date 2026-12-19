import { activeSharedResults } from './beforePublication';
import { sharedWritable } from './sharedResults';
import { createContext, lazy, Suspense, useState } from 'react';
import { useStudioStore } from '../../app/useStudioStore';
import { isExplicitAcceptanceMutationBlocked } from '../../editor/publicationEditorActivity';
import { useFormattingStore } from '../../editor/useFormattingEditor';
import { codeAtSelection, codeTransaction, refreshTargets, selectedSourceId, selectedVisual, type CodeInsertion } from '../../editor/codeDocument';
import { codeEditorCopy } from '../../i18n/codeEditor';

export const ReviewCodeContext = createContext<((resultId: string) => void) | null>(null);

const CodeEditor = lazy(() => import('./CodeEditor'));

export type CodeTarget = null | {
  block: ReturnType<typeof codeAtSelection>;
  canInsertVisual: boolean;
  project: boolean;
  sourceId?: string;
  preferredId?: string;
  targets: ReturnType<typeof refreshTargets>;
  recapture: () => CodeTarget;
  apply: (insertion: CodeInsertion) => boolean;
  focus: () => void;
};

function captureTarget(append = false): CodeTarget {
  const { hasOpenDocument, manuscript } = useStudioStore.getState();
  const target = useFormattingStore.getState().target;
  if (!target || !hasOpenDocument) return null;
  const { editor } = target;
  const id = manuscript.id;
  const shared = activeSharedResults(id);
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
  const project = manuscript.documentStructure?.kind === 'project';
  if (append && !project) return null;
  const block = append ? null : codeAtSelection(snapshot);
  const { $from, $to } = snapshot.selection;
  if (!append && (!$from.depth || !$to.depth) && !selectedVisual(snapshot)) return null;
  return {
    block, project, sourceId: append ? undefined : selectedSourceId(snapshot), canInsertVisual: canInsertVisual(),
    targets: !append && canInsertVisual() ? refreshTargets(snapshot) : [],
    recapture: () => available() ? captureTarget(append) : null,
    apply(insertion: CodeInsertion) {
      if (!available() || !snapshot.doc.eq(editor.state.doc)) return false;
      const visual = insertion.kind === 'link' || ('output' in insertion && typeof insertion.output !== 'string');
      if (visual && !canInsertVisual()) return false;
      if (visual && (shared !== activeSharedResults(id) || (shared && !sharedWritable(shared)))) return false;
      const tr = codeTransaction(snapshot, insertion, shared?.actor, append);
      if (!tr) return false;
      if (insertion.kind === 'link' || insertion.kind === 'visibility') {
        editor.view.dispatch(tr);
        return tr.doc.eq(editor.state.doc);
      }
      const visualPos = tr.selection.from;
      // A result-only edit must leave an open source block available for
      // further changes, even when the result is elsewhere in the document.
      if (visual && block && insertion.kind === 'output') {
        tr.setSelection(snapshot.selection.map(tr.doc, tr.mapping));
      }
      editor.view.dispatch(tr);
      // Appended structural transactions can add IDs and a trailing paragraph.
      if (visual) {
        const expected = tr.doc.nodeAt(visualPos);
        const actual = editor.state.doc.nodeAt(visualPos);
        if (!snapshot.doc.eq(tr.doc) && snapshot.doc.eq(editor.state.doc)) return false;
        return !!expected && !!actual && expected.eq(actual);
      }
      const expected = tr.selection.$from.parent;
      const result = codeAtSelection(editor.state);
      return editor.state.doc.eq(tr.doc) || (!snapshot.doc.eq(editor.state.doc)
        && result?.textContent === expected.textContent && result.attrs.language === expected.attrs.language);
    },
    focus() { if (available()) editor.commands.focus(); },
  };
}

export function useCodeEditor(locale: string) {
  const [session, setSession] = useState<{ target: CodeTarget }>();
  const label = codeEditorCopy(locale).title;
  return {
    label,
    openCode: () => setSession({ target: captureTarget() }),
    appendSource: () => {
      const target = captureTarget(true);
      if (target) setSession({ target });
    },
    openResult: (resultId: string) => {
      const target = captureTarget();
      if (target?.targets.some(item => item.linked && item.id === resultId)) {
        setSession({ target: { ...target, preferredId: resultId } });
      }
    },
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
