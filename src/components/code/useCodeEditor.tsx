import { isLatexSource } from '../../model/codeFiles';
import type { SearchVisit } from '../../model/projectSearchNavigation';
import type { LinkedPublication } from './linkedPublication';
import { activeSharedResults, hasLocalResultsOwner, subscribeResultsOwner } from './beforePublication';
import { sharedWritable } from './sharedResults';
import { createContext, lazy, Suspense, useState } from 'react';
import { useStudioStore } from '../../app/useStudioStore';
import { isExplicitAcceptanceMutationBlocked } from '../../editor/publicationEditorActivity';
import { useFormattingStore } from '../../editor/useFormattingEditor';
import { linkedSource, codeAtSelection, codeTransaction, refreshTargets, selectedSourceId, selectedVisual, type CodeInsertion } from '../../editor/codeDocument';
import { codeEditorCopy } from '../../i18n/codeEditor';

export const ReviewCodeContext = createContext<((resultId: string) => void) | null>(null);

const CodeEditor = lazy(() => import('./CodeEditor'));

export type CheckFocus = { pythonTypes?: boolean; tab?: boolean; find?: SearchVisit; open?: boolean; from: number; to: number; auto: boolean; typed: boolean; js: boolean };
export type CodeTarget = null | {
  block: ReturnType<typeof codeAtSelection>;
  canInsertVisual: boolean;
  project: boolean;
  sourceId?: string;
  preferredId?: string;
  publication?: LinkedPublication;
  // A new Project file needs an identity for preview checks before it is stored.
  newSource?: { id: string; name?: string; entryId?: string };
  // Transient output carried across an explicit editor navigation, never serialized.
  reviewedRun?: { output: string; inputs: string[] };
  workspace?: {
    doc: import('@tiptap/pm/model').Node;
    results?: ReturnType<typeof refreshTargets>;
    subscribe: (notify: () => void) => () => void;
    current: () => boolean;
    canRecover: () => boolean;
    select: (id: string) => CodeTarget;
    addDependency: (name: string, entryId: string) => CodeTarget;
  };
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
  const results = canInsertVisual() ? refreshTargets(snapshot) : undefined;
  const sourceId = append ? undefined : selectedSourceId(snapshot);
  // A replaced owner or remote update can precede the editor transaction.
  // Expire the open review immediately, including while a save dialog is up.
  let expired = false;
  return {
    block, project, sourceId, canInsertVisual: results !== undefined,
    publication: sourceId && results?.some(item => item.linked) ? {
      manuscriptId: id, sourceId,
      current: () => !expired && available() === true && canInsertVisual() && editor.state.doc === snapshot.doc &&
        (shared ? activeSharedResults(id) === shared && sharedWritable(shared) &&
          !shared.provider.hasUnsyncedChanges : hasLocalResultsOwner(id)),
      subscribe(notify) {
        const expire = () => { expired = true; notify(); };
        const unsubscribe = [useStudioStore.subscribe(notify), useFormattingStore.subscribe(notify), subscribeResultsOwner(expire)];
        editor.on('transaction', notify);
        editor.on('destroy', notify);
        shared?.document.on('update', expire);
        return () => {
          unsubscribe.forEach(stop => stop());
          editor.off('transaction', notify);
          editor.off('destroy', notify);
          shared?.document.off('update', expire);
        };
      },
    } : undefined,
    newSource: append ? { id: crypto.randomUUID() } : undefined,
    workspace: project && block?.attrs.language !== 'output' ? {
      doc: snapshot.doc, results,
      subscribe(notify) {
        editor.on('transaction', notify);
        editor.on('destroy', notify);
        return () => { editor.off('transaction', notify); editor.off('destroy', notify); };
      },
      canRecover: () => available() === true,
      current: () => !editor.isDestroyed && snapshot.doc.eq(editor.state.doc),
      addDependency(name, entryId) {
        if (append || !available() || !snapshot.doc.eq(editor.state.doc) || !linkedSource(snapshot.doc, entryId)) return null;
        const next = captureTarget(true);
        return next?.newSource ? { ...next, newSource: { ...next.newSource, name, entryId } } : null;
      },
      select(sourceId) {
        if (!available() || !snapshot.doc.eq(editor.state.doc)) return null;
        const source = linkedSource(snapshot.doc, sourceId);
        if (!source || !editor.commands.setTextSelection(source.pos + 1)) return null;
        const next = captureTarget();
        return next?.sourceId === sourceId ? next : null;
      },
    } : undefined,
    targets: append ? [] : results ?? [],
    recapture: () => available() ? captureTarget(append) : null,
    apply(insertion: CodeInsertion) {
      if (!available() || !snapshot.doc.eq(editor.state.doc)) return false;
      const visual = insertion.kind === 'link' || ('output' in insertion && typeof insertion.output !== 'string');
      if (visual && !canInsertVisual()) return false;
      const batch = insertion.kind === 'rename' || insertion.kind === 'replaceSources' || insertion.kind === 'tabs';
      if (batch && !project) return false;
      if ((visual || batch) && (shared !== activeSharedResults(id) || (shared && !sharedWritable(shared)))) return false;
      const tr = codeTransaction(snapshot, insertion, shared?.actor, append);
      if (!tr) return false;
      if (insertion.kind === 'link' || insertion.kind === 'visibility' || batch) {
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
  const [session, setSession] = useState<{ target: CodeTarget; checks?: CheckFocus; latex?: boolean }>();
  const label = codeEditorCopy(locale).title;
  return {
    label,
    openCode: () => setSession({ target: captureTarget() }),
    openLatexSource() {
      const target = captureTarget();
      if (!target?.workspace || !isLatexSource(target.block?.attrs.language, target.block?.attrs.omiSourceName)) return false;
      setSession({ target, latex: true });
      return true;
    },
    checkProject: () => setSession({ target: captureTarget(), checks: { from: 0, to: 0, auto: true, typed: true, js: false } }),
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
        <CodeEditor target={session.target} locale={locale} checksFocus={session.checks} startLatex={session.latex}
          onNavigate={(target, checks) => setSession({ target, checks })} onClose={() => {
          setSession(undefined);
          requestAnimationFrame(() => session.target?.focus());
        }} />
      </Suspense>
    ),
  };
}
