import { isHistoryTransaction } from '@tiptap/pm/history';
import { InsertedCrossReferences } from '../editor/insertedCrossReferences';
import { InsertedReferences } from '../editor/insertedReferences';
import { InsertedNotes } from '../editor/insertedNotes';
import { linkedSource, refreshTargets } from '../editor/codeDocument';
import { ProjectSources } from './code/ProjectSources';
import { ReviewCodeContext, useCodeEditor } from './code/useCodeEditor';
import { getCatalogSurface } from '../i18n/catalogSurface';
import {
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  EditorContent,
  type JSONContent,
  useEditor,
} from '@tiptap/react';
import { Extension, type Editor } from '@tiptap/core';
import { createVolumeHistoryActions, isExperimentalVolumeHistoryEnabled } from '../editor/volumeHistoryActions';
import { createVolumeHistoryObservationPlugin } from '../editor/volumeHistoryObservationPlugin';
import { createPortal } from 'react-dom';
import { useSharedStudySurface, useSharedStudySurfaceState } from '../workspace/sharedStudySurfaceContext';
import { TablePaginationContext } from './TablePaginationContext';
import { setContinuousPublicationPolicy } from '../editor/continuousPublicationPolicy';
import { usePublicationReaderActive } from '../editor/publicationEditorActivity';
import { synchronizeExternalEditorDocument } from '../editor/deferredEditorHistory';
import { collectChangedWorkspaceReferences } from '../editor/changedWorkspaceReferences';
import StarterKit from '@tiptap/starter-kit';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import type { HocuspocusProvider } from '@hocuspocus/provider';
import type * as Y from 'yjs';

import {
  reconcileCitationsAfterBlockEdit,
  stageCreateCitationCluster,
} from '../app/citationActions';
import {
  reconcileCrossReferencesAfterBlockEdit,
  stageCreateCrossReference,
} from '../app/crossReferenceActions';
import {
  reconcileNotesAfterBlockEdit,
  stageCreateNote,
} from '../app/noteActions';
import {
  mergeParagraphBackward,
  mergeParagraphForward,
  splitParagraphBlock,
} from '../app/paragraphBlockActions';
import { useStudioStore } from '../app/useStudioStore';
import {
  registerBlockEditor,
  registerContinuousBlockEditor,
  requestBlockEditorFocus,
} from '../editor/blockFocusRegistry';
import {
  getTopLevelBlockFromResolvedPosition,
  OMI_VISUAL_NODE,
} from '../editor/continuousManuscriptDocument';
import { removeEmptyHeadingTransaction } from '../editor/emptyHeadingDeletion';
import {
  getEditorCapabilities,
  type EditorCapabilities,
} from '../editor/editorCapabilities';
import { OmiCitationExtension } from '../editor/extensions/OmiCitationExtension';
import { OmiCrossReferenceExtension } from '../editor/extensions/OmiCrossReferenceExtension';
import {
  OmiNoteExtension,
  type OmiNoteAttributes,
} from '../editor/extensions/OmiNoteExtension';
import { OmiProofreadingExtension } from '../editor/extensions/OmiProofreadingExtension';
import {
  OmiProofingMarksExtension,
  updateProofingMarks,
  type OmiPublicationFlowBreak,
} from '../editor/extensions/OmiProofingMarksExtension';
import { OmiContinuousStructureExtension } from '../editor/extensions/OmiContinuousStructureExtension';
import {
  OMI_CONTINUOUS_RICH_TEXT_EXTENSIONS,
  OMI_RICH_TEXT_EXTENSIONS,
} from '../editor/extensions/OmiRichTextExtensions';
import { OmiVisualBlockExtension } from '../editor/extensions/OmiVisualBlockExtension';
import { useEditorProofreading } from '../editor/useEditorProofreading';
import { useTranslation } from '../i18n';
import { getCrossReferenceCopy } from '../i18n/crossReferences';
import type { TranslationKey } from '../i18n/types';
import { createCitationCluster } from '../model/citationClusters';
import {
  createCrossReference,
  formatCrossReferenceLabel,
  resolveCrossReferenceTarget,
} from '../model/crossReferences';
import { renderCitationCluster } from '../model/cslRendering';
import { sanitizeRichTextPasteHtml } from '../model/richText';
import { applyContinuousDeletionInput } from '../editor/continuousDeletion';
import { ContinuousSnapshotCache } from '../editor/continuousSnapshotCache';
import { RecentLocalEditorContentHistory } from '../editor/recentLocalEditorContentHistory';
import {
  createTableBlock,
  parseDelimitedTable,
} from '../model/visualBlocks';
import { proofingSelectionsEqual, type ProofingSelection } from '../model/proofing';
import type {
  OmiCrossReferenceDisplayStyle,
  OmiCrossReferenceTargetKind,
  OmiPublicationCorrection,
} from '../types/omi';
import { CitationClusterEditorCard } from './CitationClusterEditorCard';
import { CitationEditorCard } from './CitationEditorCard';
import {
  CitationPicker,
  type CitationPickerSelection,
} from './CitationPicker';
import { CrossReferenceEditorCard } from './CrossReferenceEditorCard';
import { CrossReferencePicker } from './CrossReferencePicker';
import { NoteEditorCard } from './NoteEditorCard';
import { ProofreadingSuggestionCard } from './ProofreadingSuggestionCard';
import { RichTextToolbar } from './RichTextToolbar';
import { useFormattingEditor, useFormattingStore } from '../editor/useFormattingEditor';
import { SelectionActionToolbar } from './SelectionActionToolbar';
import { SelectionIntegrationDialog } from './SelectionIntegrationDialog';

interface BlockEditorProps {
  shareDocumentSurface?: boolean;
  parkSharedSurface?: boolean;
  sharedStudyRootSectionId?: string;
  blockId: string;
  blockType: string;
  content: string;
  onUpdate: (blockId: string, content: string, document?: JSONContent) => void;
  editable?: boolean;
  suspendExternalUpdates?: boolean;
  capabilities?: EditorCapabilities;
  manuscriptLanguage?: string;
  className?: string;
  continuous?: boolean;
  proofingMode?: 'editor' | 'publication' | 'none';
  publicationCorrections?: readonly OmiPublicationCorrection[];
  publicationFlowBreaks?: readonly OmiPublicationFlowBreak[];
  onProofingSelection?: (selection: ProofingSelection | null) => void;
  reportProofingSelectionOnlyWhenFocused?: boolean;
  collaboration?: {
    explicitAcceptance?: boolean;
    fragment: Y.XmlFragment;
    provider: HocuspocusProvider;
    user: { name: string; color: string };
  };
}

const EMPTY_PUBLICATION_CORRECTIONS: readonly OmiPublicationCorrection[] = [];
const EMPTY_PUBLICATION_FLOW_BREAKS: readonly OmiPublicationFlowBreak[] = [];

function BlockEditorComponent({
  shareDocumentSurface = false,
  parkSharedSurface = false,
  sharedStudyRootSectionId,
  blockId,
  blockType,
  content,
  onUpdate,
  editable = true,
  suspendExternalUpdates = false,
  capabilities = getEditorCapabilities('author'),
  manuscriptLanguage,
  className: requestedClassName,
  continuous = false,
  proofingMode: requestedProofingMode,
  publicationCorrections: requestedCorrections = EMPTY_PUBLICATION_CORRECTIONS,
  publicationFlowBreaks: requestedFlowBreaks = EMPTY_PUBLICATION_FLOW_BREAKS,
  onProofingSelection: requestedProofingSelection,
  reportProofingSelectionOnlyWhenFocused = false,
  collaboration,
}: BlockEditorProps) {
  const surface = useSharedStudySurface();
  const shared = useSharedStudySurfaceState();
  const projection = shareDocumentSurface ? shared.projections.get(blockId)?.configuration ?? null : null;
  const proofingMode = projection ? projection.proofingMode ?? 'publication' : requestedProofingMode;
  const publicationCorrections = projection?.corrections ?? requestedCorrections;
  const publicationFlowBreaks = projection?.textFlowBreaks ?? requestedFlowBreaks;
  const onProofingSelection = projection?.onProofingSelection ?? requestedProofingSelection;
  const reportSelectionOnlyWhenFocused = reportProofingSelectionOnlyWhenFocused || Boolean(shareDocumentSurface && sharedStudyRootSectionId);
  const className = projection ? 'publication-layout-document-editor' : requestedClassName;
  const inheritedTableBreaks = useContext(TablePaginationContext);
  const home = useRef<HTMLDivElement>(null);
  const [transportHost] = useState(() => surface && shareDocumentSurface ? document.createElement('div') : null);
  const { t, locale } = useTranslation();
  const codeEditor = useCodeEditor(locale);
  const crossReferenceCopy = getCrossReferenceCopy(locale);
  // Subscribe only to editor-adjacent semantic state. The manuscript sections
  // are replaced after every continuous-editor change, so subscribing to the
  // complete manuscript made every keystroke force an avoidable BlockEditor
  // React render even when notes/citations/proofing metadata were unchanged.
  const annotations = useStudioStore((state) => state.manuscript.annotations);
  const citations = useStudioStore((state) => state.manuscript.citations);
  const citationClusters = useStudioStore(
    (state) => state.manuscript.citationClusters,
  );
  const crossReferences = useStudioStore(
    (state) => state.manuscript.crossReferences,
  );
  const bibliographicRecords = useStudioStore(
    (state) => state.manuscript.bibliographicRecords,
  );
  const citationStyle = useStudioStore(
    (state) => state.manuscript.citationStyle,
  );
  const project = useStudioStore(state => state.manuscript.documentStructure?.kind === 'project');
  const manuscriptLocale = useStudioStore((state) => state.manuscript.locale);
  const proofingChanges = useStudioStore(
    (state) => state.manuscript.proofing?.changes,
  );
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [activeCitationId, setActiveCitationId] = useState<string | null>(null);
  const [activeCrossReferenceId, setActiveCrossReferenceId] = useState<string | null>(null);
  const [citationPickerOpen, setCitationPickerOpen] = useState(false);
  const [crossReferencePickerOpen, setCrossReferencePickerOpen] = useState(false);
  const [integrationAction, setIntegrationAction] = useState<'translate' | 'agent' | null>(null);
  const onUpdateRef = useRef(onUpdate);
  const suspendedRef = useRef(suspendExternalUpdates);
  const resumeSelectionRef = useRef(false);
  const resumedContentRef = useRef<string | null>(null);
  const insertedCrossReferences = useRef(new InsertedCrossReferences());
  const insertedReferences = useRef(new InsertedReferences());
  const insertedNotes = useRef(new InsertedNotes());
  const recentLocalContentRef = useRef(new RecentLocalEditorContentHistory());
  const snapshotCache = useRef(new ContinuousSnapshotCache());
  const initialContentRef = useRef<JSONContent | null>(null);
  if (initialContentRef.current === null) initialContentRef.current = parseStoredContent(content);
  const onProofingSelectionRef = useRef(onProofingSelection);
  const tRef = useRef(t);
  const proofreadingSelectRef = useRef<(id: string | null) => void>(() => undefined);
  const activeBlockIdRef = useRef(blockId);
  const blockLabel = formatBlockType(blockType, t);
  const publicationReaderActive = usePublicationReaderActive();
  const effectiveEditable = editable && capabilities.editText && !suspendExternalUpdates && !publicationReaderActive;
  const reconcileLocalContinuousHistory = continuous && !collaboration;
  const externalIntegrationsAllowed = effectiveEditable && capabilities.reconcileWorkspaceReferences;
  const editorStyle = {
    '--omi-editor-placeholder': JSON.stringify(t('editor.emptyParagraph')),
  } as CSSProperties;
  const integrationLabels = getIntegrationActionLabels(locale);

  const activeCitation = activeCitationId
    ? citations.find((citation) => citation.id === activeCitationId)
    : undefined;
  const activeCluster = activeCitation?.clusterId
    ? (citationClusters ?? []).find(
        (cluster) => cluster.id === activeCitation.clusterId,
      )
    : undefined;

  useEffect(() => {
    onUpdateRef.current = onUpdate;
  }, [onUpdate]);

  useEffect(() => {
    onProofingSelectionRef.current = onProofingSelection;
  }, [onProofingSelection]);

  useEffect(() => {
    tRef.current = t;
  }, [t]);

  useEffect(() => {
    if (!capabilities.insertNotes) return;
    if (activeNoteId && !annotations.some((annotation) => annotation.id === activeNoteId)) {
      setActiveNoteId(null);
    }
  }, [activeNoteId, capabilities.insertNotes, annotations]);

  useEffect(() => {
    if (!capabilities.editCitations) return;
    if (activeCitationId && !citations.some((citation) => citation.id === activeCitationId)) {
      setActiveCitationId(null);
    }
  }, [activeCitationId, capabilities.editCitations, citations]);

  useEffect(() => {
    if (!capabilities.editCrossReferences) return;
    if (
      activeCrossReferenceId &&
      !(crossReferences ?? []).some((reference) => reference.id === activeCrossReferenceId)
    ) {
      setActiveCrossReferenceId(null);
    }
  }, [activeCrossReferenceId, capabilities.editCrossReferences, crossReferences]);

  const editor = useEditor({
    // Binding Yjs can project already-synced content during construction.
    // Mount that owner after React commits before publishing store changes.
    immediatelyRender: collaboration ? false : undefined,
    editable: effectiveEditable,
    extensions: [
      ...(surface && shareDocumentSurface && sharedStudyRootSectionId && !collaboration && isExperimentalVolumeHistoryEnabled() ? [Extension.create({
        name: 'omiVolumeHistoryObservation',
        addProseMirrorPlugins() {
          const ownerEditor = this.editor;
          return [createVolumeHistoryObservationPlugin(surface.historyObservation, {
            identity: ownerEditor,
            readState: () => ownerEditor.state,
            dispatch: tr => ownerEditor.view.dispatch(tr),
            usable: () => !ownerEditor.isDestroyed && ownerEditor.isEditable && ownerEditor.view.dom.isConnected
              && !ownerEditor.view.dom.closest('[hidden], [inert]'),
          })];
        },
      })] : []),
      StarterKit.configure(
        capabilities.editStructure
          ? { codeBlock: { HTMLAttributes: { spellcheck: 'false' } }, horizontalRule: false, ...(collaboration ? { undoRedo: false } : {}) }
          : { heading: false, horizontalRule: false, ...(collaboration ? { undoRedo: false } : {}) },
      ),
      ...(continuous
        ? [
            OmiVisualBlockExtension,
            OmiContinuousStructureExtension,
            ...OMI_CONTINUOUS_RICH_TEXT_EXTENSIONS,
          ]
        : OMI_RICH_TEXT_EXTENSIONS),
      OmiProofreadingExtension,
      OmiProofingMarksExtension,
      ...(capabilities.insertNotes
        ? [
            OmiNoteExtension.configure({
              onNoteInserted: (attributes: OmiNoteAttributes) => {
                stageCreateNote({
                  id: attributes.noteId,
                  anchorId: attributes.anchorId,
                  targetBlockId: activeBlockIdRef.current,
                  kind: attributes.noteType,
                });
                setActiveNoteId(attributes.noteId);
                setActiveCitationId(null);
                setActiveCrossReferenceId(null);
                setIntegrationAction(null);
              },
              accessibleLabel: (attributes: OmiNoteAttributes) =>
                `${tRef.current('notes.note')} ${attributes.label}`,
            }),
          ]
        : []),
      ...(capabilities.editCitations ? [OmiCitationExtension] : []),
      ...(capabilities.editCrossReferences ? [OmiCrossReferenceExtension] : []),
      ...(collaboration ? [
        Collaboration.configure({ fragment: collaboration.fragment }),
        CollaborationCaret.configure({
          provider: collaboration.provider,
          user: collaboration.user,
        }),
      ] : []),
    ],
    content: initialContentRef.current,
    editorProps: {
      attributes: {
        class: continuous
          ? 'omi-tiptap-editor omi-continuous-tiptap-editor'
          : 'omi-tiptap-editor',
        ...(continuous ? {} : { 'data-block-id': blockId }),
        'data-block-type': blockType,
        'aria-label': `${blockLabel}: ${t('studio.editorAria')}`,
        spellcheck: proofingMode === 'none' ? 'false' : 'true',
      },
      handleDOMEvents: {
        beforeinput: (view, rawEvent) => {
          if (!continuous || !effectiveEditable) return false;
          const event = rawEvent as InputEvent;
          if (event.isComposing || !event.cancelable) return false;
          const direction = event.inputType === 'deleteContentBackward'
            ? 'backward'
            : event.inputType === 'deleteContentForward'
              ? 'forward'
              : null;
          if (!direction) return false;

          const handled = applyContinuousDeletionInput(
            view.state,
            direction,
            (transaction) => view.dispatch(transaction),
          );
          if (handled) event.preventDefault();
          return handled;
        },
      },
      transformPastedHTML: (html) => sanitizeRichTextPasteHtml(html),
      handleKeyDown: (view, event) => {
        // Explicit opt-in for browser validation only. Ordinary native shortcuts
        // remain unchanged; never retry a volume command against local history.
        if (surface && shareDocumentSurface && sharedStudyRootSectionId && !collaboration
          && event.altKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
          if (isExperimentalVolumeHistoryEnabled()) {
            const active = () => {
              const target = useFormattingStore.getState().target?.editor;
              const manuscript = useStudioStore.getState().manuscript;
              return target && !target.isDestroyed && target.view === view && view.hasFocus()
                && surface.matchesManuscript(manuscript.id) && surface.canUseVolumeHistory(manuscript, target);
            };
            const actions = createVolumeHistoryActions(surface.historyObservation,
              () => active() ? surface.historyObservation : null, () => Boolean(active()));
            if (actions.handleShortcut(event)) return true;
          }
        }
        if (
          continuous
          && effectiveEditable
          && event.key === 'Tab'
          && !event.shiftKey
          && !event.altKey
          && !event.ctrlKey
          && !event.metaKey
          && !event.isComposing
        ) {
          if (view.state.selection.$from.parent.type.name === 'codeBlock') {
            event.preventDefault();
            view.dispatch(view.state.tr.insertText('\t'));
            return true;
          }
          const tabType = view.state.schema.nodes.omiTab;
          if (!tabType) return false;
          event.preventDefault();
          view.dispatch(
            view.state.tr.replaceSelectionWith(tabType.create()),
          );
          return true;
        }

        if (
          continuous
          && effectiveEditable
          && !event.isComposing
          && !event.altKey
          && !event.ctrlKey
          && !event.metaKey
        ) {
          const transaction = removeEmptyHeadingTransaction(view.state, event.key);
          if (transaction) {
            event.preventDefault();
            view.dispatch(transaction);
            return true;
          }
        }

        if (
          continuous
          && effectiveEditable
          && !event.isComposing
          && !event.altKey
          && !event.ctrlKey
          && !event.metaKey
          && (event.key === 'Backspace' || event.key === 'Delete')
        ) {
          const handled = applyContinuousDeletionInput(
            view.state,
            event.key === 'Backspace' ? 'backward' : 'forward',
            (transaction) => view.dispatch(transaction),
          );
          if (handled) {
            event.preventDefault();
            return true;
          }
        }

        if (continuous || !effectiveEditable || blockType !== 'paragraph' || event.isComposing) return false;
        if (event.altKey || event.ctrlKey || event.metaKey) return false;

        const { selection, doc } = view.state;
        if (!selection.empty) return false;

        if (event.key === 'Enter' && !event.shiftKey) {
          const splitPosition = selection.from;
          const left = doc.cut(0, splitPosition);
          const right = doc.cut(splitPosition, doc.content.size);
          const newBlockId = splitParagraphBlock(
            blockId,
            JSON.stringify(left.toJSON()),
            JSON.stringify(right.toJSON()),
          );
          if (!newBlockId) return false;
          requestBlockEditorFocus(newBlockId, 'start');
          return true;
        }

        const { $from } = selection;
        const atDocumentStart = $from.parentOffset === 0 && $from.index(0) === 0;
        if (event.key === 'Backspace' && atDocumentStart) {
          const merge = mergeParagraphBackward(blockId);
          if (!merge) return false;
          requestBlockEditorFocus(merge.blockId, merge.selectionPosition);
          return true;
        }

        const atDocumentEnd = $from.parentOffset === $from.parent.content.size
          && $from.indexAfter(0) === doc.childCount;
        if (event.key === 'Delete' && atDocumentEnd) {
          const merge = mergeParagraphForward(blockId);
          if (!merge) return false;
          requestBlockEditorFocus(merge.blockId, merge.selectionPosition);
          return true;
        }

        return false;
      },
      handleClick: (_view, _pos, event) => {
        const target = event.target;
        if (!(target instanceof Element)) return false;

        const proofreadingIssueId = target
          .closest<HTMLElement>('[data-proofreading-issue-id]')
          ?.dataset.proofreadingIssueId;
        if (proofreadingIssueId) {
          proofreadingSelectRef.current(proofreadingIssueId);
          return true;
        }

        if (proofingMode === 'editor') {
          const proofingChangeId = target
            .closest<HTMLElement>('[data-proofing-change-id]')
            ?.dataset.proofingChangeId;
          if (proofingChangeId) {
            useStudioStore.getState().setActiveProofingChange(proofingChangeId);
            return false;
          }
          const proofingCommentId = target
            .closest<HTMLElement>('[data-proofing-comment-id]')
            ?.dataset.proofingCommentId;
          if (proofingCommentId) {
            if (!useStudioStore.getState().proofingPanelOpen) {
              useStudioStore.getState().toggleProofingPanel();
            }
            return false;
          }
        }

        if (capabilities.editCrossReferences) {
          const crossReferenceId = target
            .closest<HTMLElement>('[data-omi-cross-reference][data-cross-reference-id]')
            ?.dataset.crossReferenceId;
          if (crossReferenceId) {
            setActiveCrossReferenceId(crossReferenceId);
            setActiveCitationId(null);
            setActiveNoteId(null);
            setCitationPickerOpen(false);
            setCrossReferencePickerOpen(false);
            setIntegrationAction(null);
            return true;
          }
        }

        if (capabilities.editCitations) {
          const citationId = target
            .closest<HTMLElement>('[data-omi-citation][data-citation-id]')
            ?.dataset.citationId;
          if (citationId) {
            setActiveCitationId(citationId);
            setActiveCrossReferenceId(null);
            setActiveNoteId(null);
            setCitationPickerOpen(false);
            setCrossReferencePickerOpen(false);
            setIntegrationAction(null);
            return true;
          }
        }

        if (!capabilities.insertNotes) return false;
        const noteId = target
          .closest<HTMLElement>('[data-omi-note][data-note-id]')
          ?.dataset.noteId;
        if (!noteId) return false;

        setActiveNoteId(noteId);
        setActiveCitationId(null);
        setActiveCrossReferenceId(null);
        setCitationPickerOpen(false);
        setCrossReferencePickerOpen(false);
        setIntegrationAction(null);
        return true;
      },
    },
    onUpdate: ({ editor: currentEditor, transaction, appendedTransactions }) => {
      if (suspendedRef.current || collaboration?.explicitAcceptance) return;
      const snapshot = continuous ? snapshotCache.current.snapshot(currentEditor.state.doc) : undefined;
      const serializedContent = snapshot?.serialized ?? JSON.stringify(currentEditor.getJSON());
      recentLocalContentRef.current.record(serializedContent);
      if (capabilities.reconcileWorkspaceReferences) {
        const changedReferences = collectChangedWorkspaceReferences([
          transaction,
          ...appendedTransactions,
        ]);
        const crossChanges = capabilities.editCrossReferences && !collaboration
          ? insertedCrossReferences.current.read(transaction, useStudioStore.getState().manuscript) : undefined;
        const references = capabilities.editCitations && !collaboration &&
          (changedReferences.has('citation') || transaction.getMeta('omiInsertedReferences'))
          ? insertedReferences.current.read(transaction, useStudioStore.getState().manuscript) : undefined;
        const additions = changedReferences.has('note') && capabilities.insertNotes && !collaboration
          ? insertedNotes.current.read(transaction, useStudioStore.getState().manuscript.annotations)
          : undefined;
        onUpdateRef.current(blockId, serializedContent, snapshot?.document);
        if (changedReferences.has('note')) {
          reconcileNotesAfterBlockEdit(additions, isHistoryTransaction(transaction));
        }
        if (changedReferences.has('citation') || references) {
          reconcileCitationsAfterBlockEdit(references, isHistoryTransaction(transaction));
        }
        if (changedReferences.has('cross-reference') || changedReferences.has('note') || crossChanges) {
          reconcileCrossReferencesAfterBlockEdit(crossChanges);
        }
        return;
      }
      onUpdateRef.current(blockId, serializedContent, snapshot?.document);
    },
  });

  useLayoutEffect(() => {
    if (!surface || !shareDocumentSurface || parkSharedSurface || !editor || !transportHost || !home.current) return;
    transportHost.style.display = 'contents';
    return surface.register({ editor, blockId, home: home.current, host: transportHost,
      scope: sharedStudyRootSectionId ? { kind: 'study', rootSectionId: sharedStudyRootSectionId } : { kind: 'document' } });
  }, [surface, shareDocumentSurface, parkSharedSurface, editor, transportHost, blockId, sharedStudyRootSectionId]);
  useLayoutEffect(() => editor && projection ? setContinuousPublicationPolicy(editor, projection) : undefined,
    [editor, projection]);

  // Warm immutable projections after opening or replacing a document, without changing editor state.
  useEffect(() => {
    if (!editor || !continuous || suspendExternalUpdates) return;
    let timer: number | undefined;
    let doc = editor.state.doc;
    let cursor = 0;
    const cancel = () => { if (timer !== undefined) window.clearTimeout(timer); timer = undefined; };
    const run = () => {
      timer = undefined;
      if (editor.isDestroyed || document.visibilityState === 'hidden' || editor.state.doc !== doc) return;
      const next = snapshotCache.current.warmSlice(doc, cursor);
      if (next !== undefined) { cursor = next; timer = window.setTimeout(run, 16); }
    };
    const schedule = () => {
      cancel();
      if (document.visibilityState === 'hidden' || editor.isDestroyed) return;
      doc = editor.state.doc;
      cursor = 0;
      timer = window.setTimeout(run, 100);
    };
    const transaction = () => { if (editor.state.doc !== doc) schedule(); };
    editor.on('transaction', transaction);
    document.addEventListener('visibilitychange', schedule);
    window.addEventListener('pageshow', schedule);
    schedule();
    return () => {
      cancel();
      editor.off('transaction', transaction);
      document.removeEventListener('visibilitychange', schedule);
      window.removeEventListener('pageshow', schedule);
    };
  }, [editor, continuous, suspendExternalUpdates]);

  const proofreading = useEditorProofreading(
    editor,
    blockId,
    manuscriptLanguage ?? manuscriptLocale,
    continuous ? resolveContinuousProofreadingScope : undefined,
    proofingMode !== 'none' && !suspendExternalUpdates && !publicationReaderActive && (!projection || projection.editable),
  );
  proofreadingSelectRef.current = proofreading.selectIssue;

  useEffect(() => {
    if (!editor || suspendExternalUpdates) return;
    return continuous
      ? registerContinuousBlockEditor(editor)
      : registerBlockEditor(blockId, editor);
  }, [blockId, continuous, editor, suspendExternalUpdates]);

  useEffect(() => {
    if (!editor || !continuous || suspendExternalUpdates) return;
    let reportedSelection: ProofingSelection | null | undefined;
    const syncActiveBlock = () => {
      const active = getTopLevelBlockFromResolvedPosition(
        editor.state.selection.$from,
      );
      if (!active) return;
      activeBlockIdRef.current = active.blockId;
      if (
        active.sectionId &&
        (!reportSelectionOnlyWhenFocused || editor.isFocused) &&
        useStudioStore.getState().selectedSectionId !== active.sectionId
      ) {
        useStudioStore.getState().selectSection(active.sectionId);
      }
      if (!reportSelectionOnlyWhenFocused || editor.isFocused) {
        const next = resolveProofingSelection(editor, active.blockId);
        if (!proofingSelectionsEqual(reportedSelection, next)) {
          reportedSelection = next;
          onProofingSelectionRef.current?.(next);
        }
      }
    };
    const onFocus = () => {
      // Another view can own the shared selection between focus events.
      reportedSelection = undefined;
      syncActiveBlock();
    };
    syncActiveBlock();
    // Tiptap emits a transaction for selection changes as well. Listening to
    // both transaction and selectionUpdate duplicated active-block work.
    editor.on('transaction', syncActiveBlock);
    editor.on('focus', onFocus);
    return () => {
      editor.off('transaction', syncActiveBlock);
      editor.off('focus', onFocus);
    };
  }, [continuous, editor, reportSelectionOnlyWhenFocused, suspendExternalUpdates, onProofingSelection]);

  useEffect(() => {
    if (!editor || continuous || !onProofingSelectionRef.current || suspendExternalUpdates) return;
    const syncSelection = () => {
      const { doc, selection } = editor.state;
      onProofingSelectionRef.current?.({
        blockId,
        from: doc.textBetween(0, selection.from, '\n', '\n').length,
        to: doc.textBetween(0, selection.to, '\n', '\n').length,
        text: doc.textBetween(selection.from, selection.to, '\n', '\n'),
      });
    };
    syncSelection();
    editor.on('selectionUpdate', syncSelection);
    editor.on('transaction', syncSelection);
    return () => {
      editor.off('selectionUpdate', syncSelection);
      editor.off('transaction', syncSelection);
    };
  }, [blockId, continuous, editor, suspendExternalUpdates]);

  useEffect(() => {
    if (!editor || suspendExternalUpdates) return;
    const changes = proofingMode === 'editor'
      ? proofingChanges ?? []
      : [];
    const comments = proofingMode === 'editor'
      ? annotations
      : [];
    const corrections = proofingMode === 'publication'
      ? publicationCorrections
      : [];
    updateProofingMarks(editor.view, {
      changes,
      comments,
      corrections,
      pageFlowBreaks: proofingMode === 'publication'
        ? publicationFlowBreaks
        : [],
    });
  }, [
    editor,
    annotations,
    proofingChanges,
    proofingMode,
    publicationCorrections,
    publicationFlowBreaks,
    suspendExternalUpdates,
  ]);

  useLayoutEffect(() => {
    suspendedRef.current = suspendExternalUpdates;
    if (suspendExternalUpdates) {
      resumeSelectionRef.current = true;
    }
    if (suspendExternalUpdates || publicationReaderActive) {
      if (editor && useFormattingStore.getState().target?.editor === editor)
        useFormattingStore.setState({ target: null });
    }
    // Changing editability must not emit an update containing the stale view.
    if (editor && editor.isEditable !== effectiveEditable) editor.setEditable(effectiveEditable, false);
  }, [effectiveEditable, editor, suspendExternalUpdates, publicationReaderActive]);

  useLayoutEffect(() => {
    if (!editor || collaboration || suspendExternalUpdates || !resumeSelectionRef.current) return;
    resumeSelectionRef.current = false;
    resumedContentRef.current = content;
    const incomingDocument = editor.schema.nodeFromJSON(parseStoredContent(content));
    if (editor.state.doc.eq(incomingDocument)) return;
    recentLocalContentRef.current.clear();
    return synchronizeExternalEditorDocument(editor.view, incomingDocument);
  }, [content, editor, suspendExternalUpdates, collaboration]);

  useEffect(() => {
    // A bound Yjs fragment owns content. A derived OMI snapshot must never
    // be replayed as a local CRDT transaction, even with emitUpdate disabled.
    if (!editor || collaboration || suspendExternalUpdates) return;
    // Only resuming views need pre-paint synchronization; active updates stay passive.
    const resumedContent = resumedContentRef.current;
    resumedContentRef.current = null;
    if (resumedContent === content) return;
    const recentLocalContent = recentLocalContentRef.current;
    if (recentLocalContent.has(content)) {
      recentLocalContent.acknowledge(content);
      return;
    }
    recentLocalContent.clear();
    const incomingDocument = parseStoredContent(content);
    // Continuous views compare ProseMirror documents during reconciliation.
    // Avoid serializing the current manuscript and the parsed input again.
    if (reconcileLocalContinuousHistory) {
      return synchronizeExternalEditorDocument(editor.view, editor.schema.nodeFromJSON(incomingDocument));
    }
    if (documentsAreEqual(editor.getJSON(), incomingDocument)) return;

    const formattingActive = useFormattingStore.getState().target?.editor === editor
      && Boolean(document.activeElement?.closest('[data-editor-formatting-controls], .omi-rich-text-toolbar'));
    if (editor.isFocused || formattingActive) {
      const { from, to } = editor.state.selection;
      editor
        .chain()
        .setContent(incomingDocument, { emitUpdate: false })
        .setTextSelection({ from, to })
        .run();
      return;
    }

    editor.commands.setContent(incomingDocument, { emitUpdate: false });
  }, [content, editor, suspendExternalUpdates, reconcileLocalContinuousHistory, collaboration]);

  function closeSecondaryEditors(): void {
    setActiveNoteId(null);
    setActiveCitationId(null);
    setActiveCrossReferenceId(null);
  }

  function collapseSelectionToEnd(): void {
    if (!editor) return;
    const { to } = editor.state.selection;
    editor.commands.setTextSelection(to);
  }

  function openCitationPicker(): void {
    if (!editor || !capabilities.editCitations) return;
    collapseSelectionToEnd();
    setCitationPickerOpen(true);
    setCrossReferencePickerOpen(false);
    setIntegrationAction(null);
    closeSecondaryEditors();
  }

  function openCrossReferencePicker(): void {
    if (!editor || !capabilities.editCrossReferences) return;
    collapseSelectionToEnd();
    setCrossReferencePickerOpen(true);
    setCitationPickerOpen(false);
    setIntegrationAction(null);
    closeSecondaryEditors();
  }

  function openIntegrationAction(action: 'translate' | 'agent'): void {
    if (!editor || !externalIntegrationsAllowed) return;
    setCitationPickerOpen(false);
    setCrossReferencePickerOpen(false);
    closeSecondaryEditors();
    setIntegrationAction(action);
  }

  function convertSelectionToTable(delimiter?: string): void {
    if (!editor || !continuous || !capabilities.editStructure) return;
    const { from, to } = editor.state.selection;
    if (from === to) return;

    const selectedText = editor.state.doc.textBetween(
      from,
      to,
      '\n',
      (leaf) => leaf.type.name === 'omiTab' ? '\t' : leaf.type.name === 'hardBreak' ? '\n' : '',
    );
    if (!selectedText.trim()) return;
    let hasUnsupportedContent = false;
    editor.state.doc.nodesBetween(from, to, (node) => {
      if (node.isAtom && !node.isText && !['omiTab', 'hardBreak'].includes(node.type.name)) hasUnsupportedContent = true;
    });
    if (hasUnsupportedContent) return;

    let cells: string[][];
    try { cells = parseDelimitedTable(selectedText, delimiter); } catch { return; }
    const table = createTableBlock(
      cells,
      {
        headerRows: 0,
        provenance: {
          sourceFormat: 'clipboard',
          importedAt: new Date().toISOString(),
          sourcePart: 'text-selection',
        },
      },
    );
    const active = getTopLevelBlockFromResolvedPosition(
      editor.state.selection.$from,
    );
    const currentState = useStudioStore.getState();
    const sectionId = active?.sectionId
      ?? currentState.selectedSectionId
      ?? currentState.manuscript.sections[0]?.id
      ?? null;
    if (!sectionId || !table.visual) return;

    editor
      .chain()
      .focus()
      .deleteSelection()
      .insertContent({
        type: OMI_VISUAL_NODE,
        attrs: {
          omiBlockId: table.id,
          omiSectionId: sectionId,
          omiBlockType: 'table',
          omiAnchorId: table.id,
          omiVisual: table.visual,
        },
      })
      .run();
  }

  function insertNote(): void {
    if (!editor || !editor.isEditable || !capabilities.insertNotes) return;
    if (!editor.state.selection.$to.parent.isTextblock) return;
    collapseSelectionToEnd();
    setCitationPickerOpen(false);
    setCrossReferencePickerOpen(false);
    setIntegrationAction(null);
    closeSecondaryEditors();
    editor.chain().focus().insertOmiNote({ noteType: 'footnote' }).run();
  }

  function insertCitationCluster(selections: CitationPickerSelection[]): void {
    if (!editor || !capabilities.editCitations || selections.length === 0) return;
    const records = bibliographicRecords ?? [];
    const validSelections = selections.filter((selection) =>
      records.some((record) => record.id === selection.recordId),
    );
    if (validSelections.length === 0) return;

    const creation = createCitationCluster(
      validSelections.map((selection) => ({
        target: selection.recordId,
        locator: selection.locator,
      })),
      continuous ? activeBlockIdRef.current : blockId,
    );
    const label = renderCitationCluster(
      creation.citations,
      records,
      citationStyle,
      manuscriptLocale,
    );
    const firstCitation = creation.citations[0];
    if (!firstCitation) return;

    const inserted = editor
      .chain()
      .focus()
      .insertOmiCitation({
        citationId: firstCitation.id,
        citationIds: creation.cluster.citationIds,
        clusterId: creation.cluster.id,
        anchorId: creation.cluster.anchorId,
        label,
      })
      .insertContent(' ')
      .run();

    if (inserted && stageCreateCitationCluster(creation)) {
      setCitationPickerOpen(false);
      setCrossReferencePickerOpen(false);
      setIntegrationAction(null);
      setActiveCitationId(firstCitation.id);
      setActiveCrossReferenceId(null);
      setActiveNoteId(null);
    }
  }

  function insertCrossReference(
    targetId: string,
    targetKind: OmiCrossReferenceTargetKind,
    displayStyle: OmiCrossReferenceDisplayStyle,
  ): void {
    if (!editor || !capabilities.editCrossReferences) return;
    const currentManuscript = useStudioStore.getState().manuscript;
    const target = resolveCrossReferenceTarget(currentManuscript, targetId);
    if (!target || target.kind !== targetKind) return;

    const reference = createCrossReference({
      targetId,
      targetKind,
      sourceBlockId: continuous ? activeBlockIdRef.current : blockId,
      displayStyle,
    });
    const label = formatCrossReferenceLabel(reference, target, currentManuscript.locale);
    const inserted = editor
      .chain()
      .focus()
      .insertOmiCrossReference({
        crossReferenceId: reference.id,
        anchorId: reference.anchorId,
        label,
        unresolved: false,
      })
      .insertContent(' ')
      .run();

    if (inserted && stageCreateCrossReference(reference)) {
      setCrossReferencePickerOpen(false);
      setCitationPickerOpen(false);
      setIntegrationAction(null);
      setActiveCrossReferenceId(reference.id);
      setActiveCitationId(null);
      setActiveNoteId(null);
    }
  }

  const showSelectionActions = Boolean(editor) && effectiveEditable && (
    proofingMode !== 'none' && (
    (continuous && capabilities.editStructure) ||
    capabilities.editCitations ||
    capabilities.insertNotes ||
    capabilities.editCrossReferences ||
    externalIntegrationsAllowed
    )
  );

  const selectionActions = editor && showSelectionActions ? (
    <SelectionActionToolbar
      editor={editor}
      citationLabel={t('editor.addCitation')}
      noteLabel={t('editor.addNote')}
      crossReferenceLabel={crossReferenceCopy.insert}
      translateLabel={integrationLabels.translate}
      assistantLabel={integrationLabels.assistant}
      textToTableLabel={textToTableLabel(locale)}
      onTextToTable={continuous && capabilities.editStructure ? convertSelectionToTable : undefined}
      onCitation={capabilities.editCitations ? openCitationPicker : undefined}
      onNote={capabilities.insertNotes ? insertNote : undefined}
      onCrossReference={capabilities.editCrossReferences ? openCrossReferencePicker : undefined}
      onTranslate={externalIntegrationsAllowed ? () => openIntegrationAction('translate') : undefined}
      onAssistant={externalIntegrationsAllowed ? () => openIntegrationAction('agent') : undefined}
    />
  ) : null;
  useFormattingEditor(editor, {
    canImportCrossReferences: capabilities.editCrossReferences && capabilities.reconcileWorkspaceReferences && !collaboration,
    canImportReferences: capabilities.editCitations && capabilities.reconcileWorkspaceReferences && !collaboration,
    canImportNotes: capabilities.insertNotes && capabilities.reconcileWorkspaceReferences && !collaboration,
    canEditVisualBlocks: capabilities.editVisualBlocks, canEditCode: continuous && effectiveEditable && capabilities.editStructure, volumeSurface: surface && shareDocumentSurface && sharedStudyRootSectionId && !collaboration ? surface : null, actions: selectionActions, onNote: effectiveEditable && capabilities.insertNotes && proofingMode !== 'none' ? insertNote : undefined });

  if (!editor) {
    return (
      <div className="omi-block-editor omi-block-editor--loading" aria-live="polite">
        {t('editor.loading')}
      </div>
    );
  }

  function reviewResult(id: string) {
    if (!editor || editor.isDestroyed || !editor.isEditable) return;
    const sourceId = refreshTargets(editor.state).find(item => item.id === id)?.data.sourceCodeBlockId;
    const source = sourceId && linkedSource(editor.state.doc, sourceId);
    if (!source) return;
    editor.view.focus();
    if (editor.commands.setTextSelection(source.pos + 1) && useFormattingStore.getState().target?.editor === editor) {
      codeEditor.openResult(id);
    }
  }

  const body = (
    <article
      className={`omi-block-editor${className ? ` ${className}` : ''}`}
      data-block-id={continuous ? undefined : blockId}
      id={continuous ? undefined : `omi-target-${blockId}`}
      style={editorStyle}
      onDoubleClick={event => {
        if (!continuous || !effectiveEditable || !capabilities.editStructure || editor.isDestroyed ||
            useFormattingStore.getState().target?.editor !== editor) return;
        const pre = event.target instanceof Element && event.target.closest('pre');
        if (!pre || !editor.view.dom.contains(pre)) return;
        // A double-click can arrive before ProseMirror has read the DOM
        // selection. Resolve the clicked listing, not the last output caret.
        const position = editor.view.posAtDOM(pre.querySelector('code') ?? pre, 0);
        if (position < 0 || editor.state.doc.resolve(position).parent.type.name !== 'codeBlock') return;
        if (editor.commands.setTextSelection(position)) codeEditor.openCode();
      }}
    >
      {codeEditor.dialog}
      {project && continuous && effectiveEditable && capabilities.editStructure &&
        <ProjectSources editor={editor} locale={locale} open={codeEditor.openCode} check={codeEditor.checkProject} append={codeEditor.appendSource} />}
      <ReviewCodeContext.Provider value={continuous && effectiveEditable && capabilities.editStructure && capabilities.editVisualBlocks ? reviewResult : null}>
        <EditorContent editor={editor} />
      </ReviewCodeContext.Provider>

      {proofreading.activeIssue ? (
        <ProofreadingSuggestionCard
          issue={proofreading.activeIssue}
          locale={locale}
          onApply={proofreading.applyReplacement}
          onIgnore={proofreading.ignoreActiveIssue}
          onClose={() => proofreading.selectIssue(null)}
        />
      ) : null}

      {effectiveEditable ? (
        <RichTextToolbar
          editor={editor}
          locale={locale}
          manuscriptLanguage={manuscriptLanguage ?? manuscriptLocale}
        >
          {selectionActions}
        </RichTextToolbar>
      ) : null}

      {integrationAction && externalIntegrationsAllowed ? (
        <SelectionIntegrationDialog
          editor={editor}
          blockId={continuous ? activeBlockIdRef.current : blockId}
          mode={integrationAction}
          sourceLanguage={manuscriptLanguage ?? manuscriptLocale}
          onClose={() => setIntegrationAction(null)}
        />
      ) : null}

      {capabilities.editCrossReferences && crossReferencePickerOpen ? (
        <CrossReferencePicker
          onInsert={insertCrossReference}
          onCancel={() => setCrossReferencePickerOpen(false)}
        />
      ) : null}

      {capabilities.editCitations && citationPickerOpen ? (
        <CitationPicker
          onInsert={insertCitationCluster}
          onCancel={() => setCitationPickerOpen(false)}
        />
      ) : null}

      {capabilities.editCrossReferences && activeCrossReferenceId ? (
        <CrossReferenceEditorCard
          crossReferenceId={activeCrossReferenceId}
          onClose={() => setActiveCrossReferenceId(null)}
        />
      ) : null}

      {capabilities.editCitations && activeCitationId && activeCluster && activeCluster.citationIds.length > 1 ? (
        <CitationClusterEditorCard
          clusterId={activeCluster.id}
          onClose={() => setActiveCitationId(null)}
        />
      ) : capabilities.editCitations && activeCitationId ? (
        <CitationEditorCard
          citationId={activeCitationId}
          onClose={() => setActiveCitationId(null)}
        />
      ) : null}

      {capabilities.insertNotes && activeNoteId ? (
        <NoteEditorCard compact noteId={activeNoteId} onClose={() => setActiveNoteId(null)} />
      ) : null}
    </article>
  );
  return surface && shareDocumentSurface && transportHost ? <>
    <div ref={home} data-shared-study-home="true" style={{ display: 'contents' }} />
    {createPortal(<TablePaginationContext.Provider value={projection?.flowBreaks ?? inheritedTableBreaks}>{body}</TablePaginationContext.Provider>, transportHost)}
  </> : body;
}

function textToTableLabel(locale: string): string {
  const language = locale.toLowerCase().split('-')[0];
  if (language === 'hu') return 'Szövegből táblázat';
  if (language === 'de') return 'Text in Tabelle umwandeln';
  return 'Convert text to table';
}

export const BlockEditor = memo(BlockEditorComponent);

function parseStoredContent(content: string): JSONContent {
  if (content.trim().length === 0) return createParagraphDocument('');
  try {
    const parsed: unknown = JSON.parse(content);
    if (isTiptapDocument(parsed)) return parsed;
  } catch {
    // Legacy textarea content opens as plain paragraph text.
  }
  return createParagraphDocument(content);
}

function createParagraphDocument(text: string): JSONContent {
  if (text.length === 0) {
    return { type: 'doc', content: [{ type: 'paragraph' }] };
  }
  return {
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [{ type: 'text', text }],
    }],
  };
}

function isTiptapDocument(value: unknown): value is JSONContent {
  if (!isRecord(value)) return false;
  if (value.type !== 'doc') return false;
  return value.content === undefined || Array.isArray(value.content);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function documentsAreEqual(first: JSONContent, second: JSONContent): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}


function formatBlockType(
  blockType: string,
  t: (key: TranslationKey) => string,
): string {
  switch (blockType) {
    case 'paragraph':
      return t('editor.paragraph');
    case 'heading':
      return t('editor.heading');
    case 'quote':
      return t('editor.quote');
    default:
      return blockType;
  }
}

function getIntegrationActionLabels(locale: string): {
  translate: string;
  assistant: string;
} {
  const catalogCopy = getCatalogSurface(locale, 'interface', 'integrationActionLabels');
  if (catalogCopy) return catalogCopy;

  if (locale === 'hu') return { translate: 'Fordítás', assistant: 'Asszisztens' };
  if (locale === 'de') return { translate: 'Übersetzen', assistant: 'Assistent' };
  return { translate: 'Translate', assistant: 'Assistant' };
}

function resolveContinuousProofreadingScope(editor: Editor) {
  const active = getTopLevelBlockFromResolvedPosition(
    editor.state.selection.$from,
  );
  if (!active) return null;
  return {
    blockId: active.blockId,
    text: editor.state.doc.textBetween(active.start, active.end, ''),
    textOffsetBase: editor.state.doc.textBetween(0, active.start, '').length,
  };
}

function resolveProofingSelection(
  editor: Editor,
  activeBlockId: string,
): ProofingSelection | null {
  const { doc, selection } = editor.state;
  const fromBlock = getTopLevelBlockFromResolvedPosition(selection.$from);
  const targetTo = selection.empty
    ? selection.to
    : Math.max(selection.from, selection.to - 1);
  const toBlock = getTopLevelBlockFromResolvedPosition(
    doc.resolve(targetTo),
  );
  if (
    !fromBlock
    || !toBlock
    || fromBlock.blockId !== activeBlockId
    || toBlock.blockId !== activeBlockId
  ) return null;

  const from = doc.textBetween(fromBlock.start, selection.from, '\n', '\n').length;
  const to = doc.textBetween(fromBlock.start, selection.to, '\n', '\n').length;
  return {
    blockId: activeBlockId,
    from,
    to,
    text: doc.textBetween(selection.from, selection.to, '\n', '\n'),
  };
}
