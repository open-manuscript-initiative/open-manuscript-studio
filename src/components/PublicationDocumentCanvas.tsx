import { publicationDoiUrl } from '../model/publicationDoi';
import { openingFooterLines, runningPositions } from '../model/runningPageFields';
import { interpolateCatalogTranslation } from '../i18n/catalogTranslation';
import { getCatalogSurface } from '../i18n/catalogSurface';
import { translateCatalog } from '../i18n/translate';
import { getDocumentStructureProfile } from '../model/documentProfile';
import { runningIssueDoi, runningRomanVolume, createRunningStudyFields, normalizeRunningShortcodes } from '../model/publicationRunningShortcodes';
import { registerPublicationEditor } from '../editor/publicationEditorActivity';
import { useSharedStudySurface, useSharedStudySurfaceState } from '../workspace/sharedStudySurfaceContext';
import { SharedStudyProjectionSlot } from './SharedStudyProjectionSlot';
import { selectSharedPublicationOwners } from '../workspace/sharedPublicationOwners';
import { HeaderNoteInsertButton } from './HeaderNoteInsertButton';
import { PublicationPageNavigator } from './PublicationPageNavigator';
import { createPortal } from 'react-dom';
import { assignPublicationThumbnailStyle, placePublicationEmptyPage, publicationFlowAnchors, fillPublicationThumbnailBoundaries, type PublicationBodyPageThumbnail } from '../model/publicationPageNavigation';
import { getStudyRootSectionId, partitionManuscriptStudies } from '../model/sectionStructure';
import { stageMoveSectionToSibling } from '../app/sectionActions';
import { arrangePublicationSheets, publicationFirstPageNumber, createPublicationVisiblePageIndex, groupPublicationItemsByKey, type PublicationSheetPosition } from '../model/publicationSpreads';
import { withArticleOpeningPages, createPublicationPageStyleResolver, PUBLICATION_BODY_START, publicationPageStyles, publicationSectionLayoutKey } from '../model/publicationPageStyles';
import { resolvePublicationProfile } from '../model/publicationProfile';
import { publicationPaginationCopy } from '../i18n/publicationPagination';
import type { PublicationLayoutIssue, PublicationLayoutIssueReporter } from '../model/publicationLayoutDiagnostics';
import { renderPublicationNoteBody, publicationNotePriorTargets, type PublicationNoteBody } from '../services/publicationNoteBody';
import { PublicationPreviewContext, usePublicationPreview } from './PublicationPreviewContext';
import type { JSONContent } from '@tiptap/core';
import { createTextProjectionCache, editorMemoryPool } from '../model/derivedMemoryCache';
import { FileCode2, FileText } from 'lucide-react';
import {
  Fragment,
  memo,
  useEffect,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
} from 'react';

import { stageContinuousDocumentChange } from '../app/continuousDocumentActions';
import {
  stageMottoChange,
  stageSubtitleChange,
} from '../app/manuscriptFrontMatterActions';
import { useStudioStore } from '../app/useStudioStore';
import {
  editorZoomFromEvent,
  editorZoomScale,
  EDITOR_ZOOM_EVENT,
  readStoredEditorZoom,
} from '../editor/editorZoom';
import {
  buildContinuousManuscriptDocument,
  projectContinuousManuscriptDocument,
  sectionsShareIdentity,
} from '../editor/continuousManuscriptDocument';
import { useTranslation } from '../i18n';
import {
  buildNoteLabelMap,
  collectNoteAnchorsInBlock,
  getNoteKind,
  sortNotesByDocumentOrder,
  type NoteAnchorOccurrence,
} from '../model/notes';
import { contributorNameParts } from '../model/contributorName';
import { collectPublicationContributors } from '../model/publicationRendering';
import type { ProofingSelection } from '../model/proofing';
import type { OmiBibliographicRecord, OmiBlock, OmiSection } from '../types/omi';
import { buildSectionNumberMap } from '../model/sectionNumbering';
import {
  loadPublicationPublisherIdentity, publicationIssueIdentity, publicationFallbackYear,
  buildPublicationTextRoleCss,
  publicationAuthorFontOverrideCss,
  publicationNoteCitationRules,
  resolvePublicationParagraphStyle,
  type PublicationStyle,
} from '../services/publicationStyleExport';
import { cssStringLiteral } from '../services/embeddedCss';
import { preparePublicationFonts, publicationFontRequests } from '../services/publicationFontWarmup';
import type { OmiPublicationFlowBreak } from '../editor/extensions/OmiProofingMarksExtension';
import { BlockEditor } from './BlockEditor';
import { TablePaginationContext } from './TablePaginationContext';
import { PublicationHtmlSectionsEditor } from './PublicationHtmlSectionsEditor';
import { PublicationSectionRuler } from './PublicationSectionRuler';
import type { PublicationViewOptions } from './publicationViewOptions';
import { canvasPageGeometry } from './publicationPageGeometry';
import { publicationWorkerSections } from './publicationPaginationEngine';
import { createPublicationPaginationWorkerClient } from './publicationPaginationWorkerClient';
import {
  coalescePublicationTextLines,
  findPublicationNoteLine,
  measurePublicationSpacers,
  createPublicationPageMetricsResolver,
  createIncrementalPublicationPaginator,
  publicationSectionFitWarnings,
  type PublicationPageLayout,
  type PublicationFlowBlock,
  type PublicationFlowLine,
  type PublicationPageNote,
} from './publicationPageLayout';

const PIXELS_PER_MM = 96 / 25.4;
const PIXELS_PER_POINT = 96 / 72;

type PublicationZoom = 'fit' | 50 | 75 | 100;
export type PublicationDocumentViewMode = 'print' | 'html';
const EMPTY_PUBLICATION_CORRECTIONS = [] as const;
const EMPTY_BIBLIOGRAPHIC_RECORDS: readonly OmiBibliographicRecord[] = [];
const EMPTY_PUBLICATION_FLOW_BREAKS: readonly OmiPublicationFlowBreak[] = [];
// The 320-paragraph volume regression already exceeds the interactive
// budget on slower hosts. Route medium-long volumes through the same
// debounced worker path as larger ones.
const LARGE_PUBLICATION_DOCUMENT_NODE_COUNT = 256;
const LARGE_PUBLICATION_PAGINATION_DEBOUNCE_MS = 120;

interface NoteAnchorCacheEntry {
  content: string;
  visual: OmiBlock['visual'];
  sectionId: string;
  occurrences: NoteAnchorOccurrence[];
}

interface NoteBodyCacheEntry {
  key: string;
  records: readonly OmiBibliographicRecord[];
  body: PublicationNoteBody;
}

interface PublicationPaginationState {
  preparedManuscriptId?: string;
  preparedScale?: number;
  pageCount: number;
  css: string;
  pageNotes: PublicationPageNote[][];
  flowBreaks: readonly OmiPublicationFlowBreak[];
  pageSectionIds?: (string | undefined)[];
  insertedPages?: PublicationPageLayout['insertedPages'];
  sectionWarnings?: PublicationPageLayout['sectionWarnings'];
  thumbnails?: PublicationBodyPageThumbnail[];
}

interface PublicationDocumentCanvasProps {
  active?: boolean;
  style: PublicationStyle;
  onStyleChange?: (style: PublicationStyle) => void;
  viewMode: PublicationDocumentViewMode;
  onViewModeChange: (mode: PublicationDocumentViewMode) => void;
  onProofingSelection?: (selection: ProofingSelection | null) => void;
  onPageCountChange?: (manuscriptId: string, count: number) => void;
  onLayoutIssues?: PublicationLayoutIssueReporter;
  navigationTarget?: PublicationLayoutIssue | null;
  pageNavigatorTarget?: HTMLElement | null;
  showRuler?: boolean;
  presentation?: boolean;
  gridOptions?: Pick<PublicationViewOptions, 'showBaselineGrid' | 'showDocumentGrid' | 'showVerticalRuler' | 'baselineGridPt' | 'documentGridMm'>;
  displayOptions?: { nonPrintingMarks: boolean; showMarginBoundaries: boolean; showAlignmentGuides: boolean };
  onDisplayOptionChange?: (key: 'nonPrintingMarks' | 'showMarginBoundaries' | 'showAlignmentGuides', value: boolean) => void;
}

interface PublicationCanvasCopy {
  editor: string;
  printDescription: string;
  htmlDescription: string;
  view: string;
  printLayout: string;
  htmlLayout: string;
  responsiveWidth: string;
  zoom: string;
  fit: string;
  pages: (count: number) => string;
  preparing: string;
  page: (number: number) => string;
  title: string;
  subtitle: string;
  motto: string;
  abstract: string;
  body: string;
  notes: string;
  empty: string;
}

export const PublicationDocumentCanvas = memo(function PublicationDocumentCanvas({
  active = true,
  style,
  onStyleChange,
  viewMode,
  onViewModeChange,
  onProofingSelection,
  onPageCountChange,
  onLayoutIssues,
  navigationTarget,
  pageNavigatorTarget,
  showRuler = true,
  gridOptions,
  presentation = false,
  displayOptions,
  onDisplayOptionChange,
}: PublicationDocumentCanvasProps) {
  const { locale } = useTranslation();
  const copy = useMemo(() => canvasCopy(locale), [locale]);
  const previewOnly = usePublicationPreview();
  const sharedSurface = useSharedStudySurface();
  const sharedState = useSharedStudySurfaceState();
  // Choose only an owner already mounted when this canvas opens. A legacy
  // canvas must not switch owners after the user has started editing it.
  const [sharedOwners] = useState(() => {
    if (previewOnly || !sharedSurface) return null;
    // Explicit, session-scoped alternative for native cross-contribution
    // selection and history in print. Never switch ownership mid-edit.
    try {
      if (window.sessionStorage.getItem('omi.experimental.singleVolumePrintEditor') === 'true'
        && getDocumentStructureProfile(useStudioStore.getState().manuscript).kind === 'volume') return null;
    } catch { /* Storage restrictions retain the normal shared-owner path. */ }
    return selectSharedPublicationOwners(useStudioStore.getState().manuscript, sharedSurface.store.getState().owners);
  });
  useLayoutEffect(() => previewOnly ? undefined : registerPublicationEditor(), [previewOnly]);
  const canvasId = `publication-canvas-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const manuscript = useStudioStore((state) => state.manuscript);
  const compatibleOwners = useMemo(() => {
    if (!sharedOwners) return false;
    // Retain a live plan while ordinary canonical updates reconcile into its
    // existing views. A fresh entry requires complete canonical coverage.
    const current = selectSharedPublicationOwners({ documentStructure: manuscript.documentStructure, sections: manuscript.sections }, sharedState.owners, { canonicalCoverage: false });
    return current?.length === sharedOwners.length && current.every((owner, index) => owner === sharedOwners[index]);
  }, [manuscript.documentStructure, manuscript.sections, sharedOwners, sharedState.owners]);
  const sharing = Boolean(sharedSurface && compatibleOwners && viewMode === 'print' && !previewOnly);
  // HTML has a real section element for each independently styled column layout.
  // Transport an owner only when its whole document fits exactly one such element.
  const htmlOwners = useMemo(() => {
    if (!sharedSurface || !compatibleOwners || !sharedOwners || previewOnly || viewMode !== 'html'
      || manuscript.sections.length !== sharedOwners.length) return null;
    const owners = new Map<string, typeof sharedOwners[number]>();
    for (const [index, section] of manuscript.sections.entries()) {
      const owner = sharedOwners[index];
      if (!owner || (owner.scope?.kind === 'study' && owner.scope.rootSectionId !== section.id)) return null;
      owners.set(section.id, owner);
    }
    return owners;
  }, [sharedSurface, compatibleOwners, sharedOwners, previewOnly, viewMode, manuscript.sections]);
  const pageCountChange = useRef(onPageCountChange); pageCountChange.current = onPageCountChange;
  const reportIssues = useRef(onLayoutIssues); reportIssues.current = onLayoutIssues;
  const {
    id: manuscriptId,
    agents: manuscriptAgents,
    contributions: manuscriptContributions,
    annotations: manuscriptAnnotations,
    sections: manuscriptSections,
    documentStructure: manuscriptDocumentStructure,
  } = manuscript;
  const publicationCorrections = manuscript.publicationCorrections
    ?? EMPTY_PUBLICATION_CORRECTIONS;
  const setTitle = useStudioStore((state) => state.setTitle);
  const setAbstract = useStudioStore((state) => state.setAbstract);
  const publisherIdentity = publicationIssueIdentity(manuscript, loadPublicationPublisherIdentity());
  const stageRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const noteMeasureRef = useRef<HTMLDivElement>(null);
  const provisionalProjectionRef = useRef<HTMLStyleElement>(null);
  const projectionRulesRef = useRef(new Map<string, string>());
  // Read the latest section hierarchy without discarding measured-line caches
  // on every content edit. MutationObserver already schedules changed blocks.
  const layoutSectionsRef = useRef(manuscript.sections);
  layoutSectionsRef.current = manuscript.sections;
  const sectionLayoutKey = publicationSectionLayoutKey(manuscript.sections);
  // The snapshot key identifies the hierarchy used by this prepared resolver.
  const runningStudyFields = useMemo(() => createRunningStudyFields(manuscript), [manuscript]);
  const structure = getDocumentStructureProfile(manuscript);
  const editedVolume = structure.kind === 'volume' && structure.volumeKind === 'edited-volume';
  const preparedPageStyles = useMemo(() => {
    const sections = layoutSectionsRef.current;
    const studies = editedVolume ? partitionManuscriptStudies(sections) : [];
    const rootBySection = new Map<string, string>();
    const visit = (section: OmiSection, root: string) => {
      if (rootBySection.has(section.id)) return;
      rootBySection.set(section.id, root);
      section.children?.forEach(child => visit(child, root));
    };
    for (const study of studies) study.sections.forEach(section => visit(section, study.rootSectionId));
    return {
      ...createPublicationPageStyleResolver(withArticleOpeningPages(style, studies.map(study => study.rootSectionId)), sections),
      rootBySection, sectionLayoutKey,
    };
  }, [style, sectionLayoutKey, editedVolume]);
  const noteAnchorCacheRef = useRef(new Map<string, NoteAnchorCacheEntry>());
  const noteBodyCacheRef = useRef(new Map<string, NoteBodyCacheEntry>());
  const [stageWidth, setStageWidth] = useState(0);
  const layoutPassCount = useRef(0);
  const layoutCommitCount = useRef(0);
  const [visiblePageRange, setVisiblePageRange] = useState({ start: 0, end: 16 });
  const [pagination, setPagination] = useState<PublicationPaginationState>({
    pageCount: 1,
    css: '',
    pageNotes: [],
    flowBreaks: EMPTY_PUBLICATION_FLOW_BREAKS,
  });
  const [selectedThumbnailId, setSelectedThumbnailId] = useState('');
  const pendingThumbnailNavigation = useRef<string | null>(null);
  const [zoom, setZoom] = useState<PublicationZoom>('fit');
  const [editorZoomPercent, setEditorZoomPercent] = useState(readStoredEditorZoom);

  useEffect(() => {
    const handleEditorZoom = (event: Event) => {
      const next = editorZoomFromEvent(event);
      if (next !== null) setEditorZoomPercent(next);
    };
    window.addEventListener(EDITOR_ZOOM_EVENT, handleEditorZoom);
    return () => window.removeEventListener(EDITOR_ZOOM_EVENT, handleEditorZoom);
  }, []);

  const pageWidthMm = positive(style.page.width, 150);
  const pageHeightMm = positive(style.page.height, 240);
  const topMarginMm = nonNegative(style.page.margins.top, 18);
  const bottomMarginMm = nonNegative(style.page.margins.bottom, 18);
  const gutterMm = nonNegative(style.page.gutter, 0);
  const bleedMm = nonNegative(style.page.bleed, 0);
  const innerMarginMm = nonNegative(style.page.margins.inner, 19) + gutterMm;
  const outerMarginMm = nonNegative(style.page.margins.outer, 17);
  const facingPages = style.page.facingPages === true;
  const physicalWidth = pageWidthMm * PIXELS_PER_MM;
  const fitScale = stageWidth > 0
    ? Math.min(1, Math.max(facingPages ? 0.1 : 0.25, (stageWidth - 34) / (physicalWidth * (facingPages ? 2 : 1))))
    : 0.75;
  const printLayoutScale = zoom === 'fit'
    ? fitScale
    : zoom / 100;
  const scale = viewMode === 'html'
    ? 1
    : printLayoutScale * editorZoomScale(editorZoomPercent);
  const pageWidth = physicalWidth * scale;
  const pageHeight = pageHeightMm * PIXELS_PER_MM * scale;
  const topMargin = topMarginMm * PIXELS_PER_MM * scale;
  const bottomMargin = bottomMarginMm * PIXELS_PER_MM * scale;
  const innerMargin = innerMarginMm * PIXELS_PER_MM * scale;
  const outerMargin = outerMarginMm * PIXELS_PER_MM * scale;
  const bleed = bleedMm * PIXELS_PER_MM * scale;
  const pageGap = Math.max(28, bleed * 2 + 12);
  const pageStride = pageHeight + pageGap;
  const pageCount = viewMode === 'print' ? pagination.pageCount : 1;
  const projectionMatchesScale = pagination.preparedManuscriptId === manuscriptId && pagination.preparedScale === scale;
  const initialLayoutPending = viewMode === 'print' && !projectionMatchesScale;
  // Inline spacers and continuation offsets are pixel geometry from a
  // completed layout. Never feed an old zoom's decorations into a new pass.
  // Keep the scaled-point page-master widths in the CSS until replacement.
  const activeFlowBreaks = projectionMatchesScale ? pagination.flowBreaks : EMPTY_PUBLICATION_FLOW_BREAKS;
  const usablePageHeight = Math.max(
    80,
    pageHeight - topMargin - bottomMargin,
  );
  const firstPageNumber = publicationFirstPageNumber(style.page);
  const firstPageIsMirrored = style.page.mirroredMargins && firstPageNumber % 2 === 0;
  const firstPageLeftMarginMm = firstPageIsMirrored ? outerMarginMm : innerMarginMm;
  const firstPageRightMarginMm = firstPageIsMirrored ? innerMarginMm : outerMarginMm;
  const firstPageLeftMargin = firstPageLeftMarginMm * PIXELS_PER_MM * scale;
  const firstPageRightMargin = firstPageRightMarginMm * PIXELS_PER_MM * scale;
  const contentWidth = Math.max(80, pageWidth - firstPageLeftMargin - firstPageRightMargin);
  const pageOverhead = topMargin + bottomMargin + pageGap;

  const styledSheetLayout = useMemo(() => {
    const pages = [];
    const seenStudies = new Set<string>();
    const seenHeaders = new Set<string | undefined>();
    // Keep first-match semantics even for repeated page indices.
    const insertedByIndex = groupPublicationItemsByKey(pagination.insertedPages ?? [], item => item.pageIndex);
    for (let index = 0; index < pageCount; index += 1) {
      const sectionId = pagination.pageSectionIds?.[index];
      const insertedPage = insertedByIndex.get(index)?.[0];
      const insertedStyleId = insertedPage ? insertedPage.styleId ?? '' : undefined;
      const resolved = preparedPageStyles.resolve(index, sectionId, insertedStyleId);
      const geometry = canvasPageGeometry(resolved, scale);
      const firstSectionPage = !seenHeaders.has(resolved.headerSectionId);
      seenHeaders.add(resolved.headerSectionId);
      const root = editedVolume ? preparedPageStyles.rootBySection.get(sectionId ?? '') : manuscriptId;
      const articleOpening = !insertedPage && root !== undefined && !seenStudies.has(root);
      if (articleOpening) seenStudies.add(root);
      pages.push({ ...geometry, resolved, sectionId, firstSectionPage, articleOpening });
    }
    const arranged = arrangePublicationSheets(pages, facingPages, pageGap);
    return { ...arranged, pages: pages.map((page, index) => ({ ...page, ...arranged.pages[index]! })) };
  }, [preparedPageStyles, pagination.pageSectionIds, pagination.insertedPages, pageCount, scale, pageGap, facingPages, editedVolume, manuscriptId]);
  const styledPages = styledSheetLayout.pages;
  const visiblePageIndex = useMemo(() => createPublicationVisiblePageIndex(styledPages), [styledPages]);
  const fitWarningCss = viewMode === 'print' ? (pagination.sectionWarnings ?? []).map((warning) =>
    `#${canvasId} :is(h1,h2,h3,h4,h5,h6)[data-section-id=${cssStringLiteral(warning.sectionId)}]{position:relative}#${canvasId} :is(h1,h2,h3,h4,h5,h6)[data-section-id=${cssStringLiteral(warning.sectionId)}]::after{content:"⚠";position:absolute;right:100%;top:0;margin-right:.35em;color:#b45309;font:14px sans-serif;pointer-events:none}`,
  ).join('\n') : '';
  const navigationSelector = navigationTarget?.blockId ? `[data-block-id=${cssStringLiteral(navigationTarget.blockId)}]`
    : navigationTarget?.sectionId ? `:is(h1,h2,h3,h4,h5,h6)[data-section-id=${cssStringLiteral(navigationTarget.sectionId)}]` : '';
  const navigationCss = navigationSelector ? `#${canvasId} .publication-document-content .omi-continuous-tiptap-editor > ${navigationSelector}{outline:2px solid #b45309;outline-offset:3px}` : '';

  const sectionNumbers = useMemo(
    () => buildSectionNumberMap(manuscript.sections, manuscript.sectionNumberingStyle),
    [manuscript.sectionNumberingStyle, manuscript.sections],
  );
  const paragraphStyleNextById = useMemo(
    () => new Map(
      style.paragraphStyles.items.map((definition) => [
        definition.id,
        definition.nextStyleId ?? style.paragraphStyles.defaultStyleId,
      ]),
    ),
    [style.paragraphStyles],
  );
  const localProjectionRef = useRef<{ manuscriptId: string; sections: readonly OmiSection[]; content: string; nodeCount: number; sectionNumbers: ReadonlyMap<string, string>; nextStyles: ReadonlyMap<string, string>; defaultStyle: string } | null>(null);
  const document = useMemo(() => {
    if (viewMode !== 'print') return { content: '', nodeCount: 0 };
    if (sharing && sharedOwners) return { content: '', nodeCount: sharedOwners.reduce((count, owner) => count + owner.editor.state.doc.childCount, 0) };
    const previous = localProjectionRef.current;
    if (previous && previous.manuscriptId === manuscriptId
      && previous.nextStyles === paragraphStyleNextById
      && previous.defaultStyle === style.paragraphStyles.defaultStyleId
      && previous.sectionNumbers.size === sectionNumbers.size
      && [...sectionNumbers].every(([id, number]) => previous.sectionNumbers.get(id) === number)
      && sectionsShareIdentity(manuscript.sections, previous.sections)) {
      return { content: previous.content, nodeCount: previous.nodeCount };
    }
    const built = buildContinuousManuscriptDocument(
      manuscript.sections,
      sectionNumbers,
      paragraphStyleNextById,
      style.paragraphStyles.defaultStyleId,
    );
    return { content: JSON.stringify(built), nodeCount: built.content?.length ?? 0 };
  }, [manuscriptId, manuscript.sections, paragraphStyleNextById, sectionNumbers, style.paragraphStyles.defaultStyleId, viewMode, sharing, sharedOwners]);
  const paginationDebounceMs = document.nodeCount > LARGE_PUBLICATION_DOCUMENT_NODE_COUNT
    ? LARGE_PUBLICATION_PAGINATION_DEBOUNCE_MS
    : 0;
  const contributors = useMemo(
    () => collectPublicationContributors({
      id: manuscriptId,
      agents: manuscriptAgents,
      contributions: manuscriptContributions,
      documentStructure: manuscriptDocumentStructure,
      sections: manuscriptSections,
    }),
    [manuscriptAgents, manuscriptContributions, manuscriptId, manuscriptDocumentStructure, manuscriptSections],
  );
  const noteNumbers = useMemo(() => {
    const cache = noteAnchorCacheRef.current;
    const activeBlockIds = new Set<string>();
    const occurrences: NoteAnchorOccurrence[] = [];
    for (const section of manuscriptSections) {
      for (const block of section.blocks) {
        activeBlockIds.add(block.id);
        const cached = cache.get(block.id);
        const entry = cached
          && cached.content === block.content
          && cached.visual === block.visual
          && cached.sectionId === section.id
          ? cached
          : {
              content: block.content,
              visual:block.visual,
              sectionId: section.id,
              occurrences: collectNoteAnchorsInBlock(block.content, section.id, block.id,block.visual),
            };
        cache.set(block.id, entry);
        occurrences.push(...entry.occurrences);
      }
    }
    for (const blockId of cache.keys()) {
      if (!activeBlockIds.has(blockId)) cache.delete(blockId);
    }
    return buildNoteLabelMap({
      sections: manuscriptSections,
      documentStructure: manuscriptDocumentStructure,
      annotations: manuscriptAnnotations,
    }, occurrences);
  }, [manuscriptAnnotations, manuscriptDocumentStructure, manuscriptSections]);
  const citationRules = useMemo(() => publicationNoteCitationRules(style, resolvePublicationProfile({
    publicationProfile: manuscript.publicationProfile,
    embeddedPublicationProfile: manuscript.embeddedPublicationProfile,
  }).rules.citations), [manuscript.publicationProfile, manuscript.embeddedPublicationProfile, style]);
  const noteLocale = manuscript.locale;
  const records = manuscript.bibliographicRecords ?? EMPTY_BIBLIOGRAPHIC_RECORDS;
  const semanticNotes = useMemo(() => {
    const cache = noteBodyCacheRef.current;
    const activeIds = new Set<string>();
    const previousTargets = new Set<string>();
    const citationContext = JSON.stringify([citationRules, noteLocale]);
    const occurrences = manuscriptSections.flatMap((section) => section.blocks.flatMap((block) =>
      noteAnchorCacheRef.current.get(block.id)?.occurrences ?? [],
    ));
    const result = sortNotesByDocumentOrder({ sections: manuscriptSections, annotations: manuscriptAnnotations }, occurrences)
      .map((annotation, index) => {
        activeIds.add(annotation.id);
        const priorTargets = publicationNotePriorTargets(annotation, previousTargets);
        const key = JSON.stringify([annotation.body, annotation.bodyContent, annotation.noteCitations,
          citationContext, priorTargets]);
        const cached = cache.get(annotation.id);
        const body = cached?.key === key && cached.records === records ? cached.body : renderPublicationNoteBody(
          annotation, records, citationRules.noteFirstStyle ?? citationRules.style, noteLocale,
          { subsequentStyle: citationRules.noteSubsequentStyle, previouslyCitedTargets: priorTargets },
        );
        for (const citation of annotation.noteCitations ?? []) previousTargets.add(citation.target);
        cache.set(annotation.id, { key, records, body });
        return {
          id: annotation.id,
          label: getNoteKind(annotation) === 'author-note' ? '✧' : (noteNumbers.get(annotation.id) ?? index + 1),
          ...body,
          kind: getNoteKind(annotation),
        };
      });
    for (const id of cache.keys()) {
      if (!activeIds.has(id)) cache.delete(id);
    }
    return result;
  }, [manuscriptAnnotations, manuscriptSections, noteNumbers, citationRules, noteLocale, records]);
  const notes = useMemo(() => semanticNotes.filter(
    (note) => note.kind === 'footnote' && noteNumbers.has(note.id),
  ), [semanticNotes, noteNumbers]);
  const noteById = useMemo(() => new Map(notes.map((note) => [note.id, note])), [notes]);
  const endnotes = useMemo(() => semanticNotes.filter(
    (note) => note.kind === 'endnote',
  ), [semanticNotes]);
  const noteStyle = resolvePublicationParagraphStyle(style, style.paragraphStyles.items.find((item) => item.role === 'note')?.id, manuscript.locale);
  const noteLineHeight = positive(noteStyle.lineHeight * PIXELS_PER_POINT * scale, 1);
  const noteSeparatorHeight = 8 * scale + 1;
  const firstVisiblePage = Math.max(0, Math.min(pageCount - 1, visiblePageRange.start));
  const visiblePageEnd = Math.min(pageCount, Math.max(firstVisiblePage + 1, visiblePageRange.end));

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || !active || previewOnly || presentation) return;
    const fields = Array.from(content.querySelectorAll<HTMLTextAreaElement>('.publication-document-front-matter textarea'));
    const widths = new Map<Element, number>();
    const pending = new Set<HTMLTextAreaElement>();
    let frame: number | null = null;

    // Writing textarea heights during resize delivery can invalidate the
    // front-matter box that pagination is observing in the same delivery.
    // Collect only changed widths and measure the current text next frame.
    const schedule = (field: HTMLTextAreaElement) => {
      pending.add(field);
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        const visible = [...pending].filter(element => element.isConnected && element.clientWidth > 0);
        pending.clear();
        resizePublicationFields(visible);
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
      entries.forEach(({ target, contentRect }) => {
        const width = widths.get(target);
        const nextWidth = contentRect.width;
        if (nextWidth === width) return;
        widths.set(target, nextWidth);
        if (nextWidth > 0) schedule(target as HTMLTextAreaElement);
      });
    });
    fields.forEach(field => observer?.observe(field));
    const fonts = content.ownerDocument.fonts;
    const onFontsLoaded = () => fields.forEach(schedule);
    fonts?.addEventListener('loadingdone', onFontsLoaded);
    return () => {
      observer?.disconnect();
      fonts?.removeEventListener('loadingdone', onFontsLoaded);
      if (frame !== null) cancelAnimationFrame(frame);
      pending.clear();
    };
  }, [active, previewOnly, presentation]);

  useLayoutEffect(() => {
    if (!active || viewMode !== 'print' || zoom !== 'fit') return;
    const stage = stageRef.current;
    if (!stage) return;
    // Fixed-scale print and responsive HTML do not consume stageWidth.
    // In fit mode coalesce observer deliveries to one update per frame.
    const update = () => {
      if (stage.clientWidth > 0) setStageWidth(stage.clientWidth);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; update(); });
    });
    observer.observe(stage);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [active, viewMode, zoom]);

  const tableBlockIds = useMemo(() => new Set(manuscript.sections.flatMap((section) =>
    section.blocks.filter((block) => block.visual?.kind === 'table').map((block) => block.id),
  )), [manuscript.sections]);
  const textFlowBreaks = useMemo(() => activeFlowBreaks.filter((item) =>
    !tableBlockIds.has(item.targetBlockId),
  ), [activeFlowBreaks, tableBlockIds]);
  const sharedConfiguration = useMemo(() => ({ proofingMode: viewMode === 'html' ? 'editor' as const : 'publication' as const, editable: active && !previewOnly && !presentation,
    onProofingSelection,
    corrections: publicationCorrections, flowBreaks: viewMode === 'print' ? activeFlowBreaks : EMPTY_PUBLICATION_FLOW_BREAKS,
    textFlowBreaks: viewMode === 'print' ? textFlowBreaks : EMPTY_PUBLICATION_FLOW_BREAKS,
    nextStyles: paragraphStyleNextById, defaultStyle: style.paragraphStyles.defaultStyleId }),
  [viewMode, active, previewOnly, presentation, publicationCorrections, activeFlowBreaks, textFlowBreaks, paragraphStyleNextById, style.paragraphStyles.defaultStyleId, onProofingSelection]);

  useLayoutEffect(() => {
    if (!active || viewMode !== 'print') return;
    const stage = stageRef.current;
    const paper = stage?.querySelector<HTMLElement>('.publication-document-paper--print');
    if (!stage || !paper) return;

    let frame = 0;
    const updateVisiblePages = () => {
      // Keep the first queued frame rather than postponing it on every
      // scroll delivery. The callback reads the latest scroll position.
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const stageRect = stage.getBoundingClientRect();
        const paperRect = paper.getBoundingClientRect();
        const paperTop = paperRect.top - stageRect.top + stage.scrollTop;
        const viewportTop = stage.scrollTop - paperTop;
        const overscan = Math.max(stage.clientHeight * 1.5, pageStride * 2);
        const { start, end } = visiblePageIndex.range(
          viewportTop - overscan, viewportTop + stage.clientHeight + overscan,
        );
        setVisiblePageRange((current) => (
          current.start === start && current.end === end
            ? current
            : { start, end }
        ));
      });
    };

    stage.addEventListener('scroll', updateVisiblePages, { passive: true });
    // The viewport can grow without scrolling (fixed zoom, dock resize,
    // orientation change). Update only the presentation range.
    const viewportObserver = typeof ResizeObserver === 'undefined' ? undefined
      : new ResizeObserver(updateVisiblePages);
    viewportObserver?.observe(stage);
    updateVisiblePages();
    return () => {
      viewportObserver?.disconnect();
      stage.removeEventListener('scroll', updateVisiblePages);
      cancelAnimationFrame(frame);
    };
  }, [active, pageCount, pageStride, visiblePageIndex, viewMode]);

  useLayoutEffect(() => {
    // Disconnect observers and cancel queued/worker pagination while the cover
    // workspace owns the screen. Preserve the mounted editor and its history.
    if (!active) return;
    if (viewMode !== 'print') {
      setPagination((current) => (
        current.preparedManuscriptId === undefined
          && current.pageCount === 1
          && current.css === ''
          && current.pageNotes.length === 0
          && current.flowBreaks.length === 0
          ? current
          : {
              pageCount: 1,
              css: '',
              pageNotes: [],
              flowBreaks: EMPTY_PUBLICATION_FLOW_BREAKS,
            }
      ));
      return;
    }
    const content = contentRef.current;
    if (!content) return;

    let frame = 0;
    let scheduleTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let measuring = false;
    let queued = false;
    let pending = false;
    let pendingReason = 'pending';
    let fontsPrepared = false;
    let structureVersion = 0;
    // Keep the last completed projection for unchanged block IDs. A newly
    // inserted paragraph temporarily follows its nearest preceding sheet.
    const updateProvisionalProjection = () => {
      if (!facingPages || !provisionalProjectionRef.current) return;
      let previous: string | undefined;
      const provisional: string[] = [];
      Array.from(content.querySelectorAll<HTMLElement>('.omi-continuous-tiptap-editor')).flatMap(editor => Array.from(editor.children)).forEach((child, index) => {
        if (!(child instanceof HTMLElement)) return;
        const selector = publicationEditorBlockSelector(child, index);
        const known = projectionRulesRef.current.get(selector);
        if (known) previous = known;
        else if (previous) provisional.push(`#${canvasId} ${selector} { ${previous} }`);
      });
      const css = provisional.join('\n');
      if (provisionalProjectionRef.current.textContent !== css) provisionalProjectionRef.current.textContent = css;
    };
    // Immutable style definitions are resolved on demand once per layout snapshot.
    const paragraphStyles = new Map<string | undefined, ReturnType<typeof resolvePublicationParagraphStyle>>();
    const paragraphStyleFor = (id: string | undefined) => {
      let resolved = paragraphStyles.get(id);
      if (!resolved) {
        resolved = resolvePublicationParagraphStyle(style, id);
        paragraphStyles.set(id, resolved);
      }
      return resolved;
    };
    const paginator = createIncrementalPublicationPaginator();
    const worker = typeof Worker === 'undefined' ? undefined : createPublicationPaginationWorkerClient({
      style, sections: publicationWorkerSections(layoutSectionsRef.current), scale, pageGap, topMargin, usablePageHeight, pageOverhead,
    });
    let measuredLines = new WeakMap<HTMLElement, PublicationFlowLine[]>();
    const measuredWidths = new WeakMap<HTMLElement, number>();
    const dirtyBlocks = new WeakSet<HTMLElement>();
    const measuredPlainText = new WeakMap<HTMLElement, string>();
    let uniformProjectionWidth = false;
    let measuredFlowElements: HTMLElement[] = [];
    let measuredFlowSet = new Set<HTMLElement>();
    let measuredEditors = new Set<HTMLElement>();
    let measuredNotes = new WeakMap<HTMLElement, number>();
    const visibilityChanged = () => {
      const hidden = content.ownerDocument.visibilityState === 'hidden';
      worker?.setBackgrounded(hidden);
      if (hidden) paginator.setBudget(0);
    };
    content.ownerDocument.addEventListener('visibilitychange', visibilityChanged);
    visibilityChanged();
    const finish = () => {
      if (cancelled) return;
      delete content.dataset.publicationMeasuring;
      measuring = false;
      content.dataset.publicationLayoutPhase = 'idle';
      if (pending) { pending = false; schedule(pendingReason); }
    };
    const update = () => {
      queued = false;
      if (cancelled) return;
      if (!content.getClientRects().length) { finish(); return; }
      measuring = true;
      content.dataset.publicationLayoutPhase = 'measuring';
      const passStartedAt = performance.now();
      content.dataset.publicationLayoutPasses = String(++layoutPassCount.current);
      const version = structureVersion;
      const flow = collectPublicationFlowElements(content);
      measuredFlowElements = flow.map(item => item.element);
      measuredFlowSet = new Set(measuredFlowElements);
      measuredEditors = new Set(content.querySelectorAll<HTMLElement>('.omi-continuous-tiptap-editor'));
      const noteElements = Array.from(
        noteMeasureRef.current?.querySelectorAll<HTMLElement>('[data-publication-note-id]') ?? [],
      );
      const noteHeights = new Map<string, number>();
      let noteIndex = 0;

      const measureNotesChunk = () => {
        if (cancelled || version !== structureVersion || !content.getClientRects().length) { finish(); return; }
        const startedAt = performance.now();
        while (noteIndex < noteElements.length
          && (noteIndex === 0 || performance.now() - startedAt < 8)) {
          const element = noteElements[noteIndex]!;
          let height = measuredNotes.get(element);
          if (height === undefined) {
            height = Math.max(noteLineHeight, Math.ceil((element.getBoundingClientRect().height - 0.01) / noteLineHeight) * noteLineHeight);
            measuredNotes.set(element, height);
          }
          noteHeights.set(element.dataset.publicationNoteId!, height);
          noteIndex += 1;
        }
        if (noteIndex < noteElements.length) {
          frame = requestAnimationFrame(measureNotesChunk);
          return;
        }
        measureBlocksChunk();
      };

      // Index the immutable inputs once per measurement pass instead of
      // scanning every correction and insertion for every flow block.
      const correctionsByBlock = groupPublicationItemsByKey(publicationCorrections, item => item.targetBlockId);
      const insertions = style.pageStyles?.insertions;
      const beforeByBlock = groupPublicationItemsByKey(insertions ?? [], item => item.beforeBlockId);
      const afterByBlock = groupPublicationItemsByKey(insertions ?? [], item => item.afterBlockId);
      const sectionRuleCache = new Map<string | undefined, ReturnType<typeof preparedPageStyles.rules>>();
      const rulesFor = (id: string | undefined) => {
        let rules = sectionRuleCache.get(id);
        if (!rules) { rules = preparedPageStyles.rules(id); sectionRuleCache.set(id, rules); }
        return rules;
      };
      const measuredBlocks: PublicationFlowBlock[] = [];
      // DOM ranges are live. When ProseMirror wraps continuations, the
      // browser updates even discarded ranges until they are collected.
      // Reuse one private range across all chunks of this measurement pass.
      let lineRange: Range | undefined;
      let flowIndex = 0;
      let existingFlowBreakHeight = 0;
      const hasInlineProjection = content.querySelector('.omi-publication-flow-break, .omi-publication-spread-continuation') !== null;
      // Suppress screen-only inline geometry once per measurement pass, not
      // once per animation-frame chunk. Toggling this ancestor repeatedly
      // invalidates layout for every paragraph in a long projected document.
      // finish() and effect cleanup always restore the presentation.
      if (hasInlineProjection) content.dataset.publicationMeasuring = 'true';

      const measureBlocksChunk = () => {
        if (cancelled || version !== structureVersion || !content.getClientRects().length) { finish(); return; }
        const startedAt = performance.now();
        // This React-owned ancestor is outside ProseMirror's observed DOM.
        // Touching a paragraph/node-view style would make ProseMirror reparse
        // and recreate it, restarting measurement and losing active controls.
        // Inline page spacers are hidden for this pass. Top-level translations
        // stay: offsets ignore them, and line/anchor coordinates are relative
        // to their translated block.
        {
          while (flowIndex < flow.length
            && (flowIndex === 0 || performance.now() - startedAt < 8)) {
            const { element } = flow[flowIndex]!;
            const flowBlockId = publicationFlowBlockId(element);
            const blockCorrections = correctionsByBlock.get(flowBlockId ?? '') ?? [];
            const table = element.querySelector<HTMLTableElement>('.omi-visual-block--table .omi-table-editor');
            const elementRect = element.getBoundingClientRect();
            const flowBreaks = measurePublicationSpacers(element.querySelectorAll<HTMLElement>('.omi-publication-flow-break'));
            const ownFlowBreakHeight = flowBreaks.totalHeight;
            const tableHeight = elementRect.height - ownFlowBreakHeight;
            const splittable = isSplittablePublicationParagraph(element) || Boolean(table && tableHeight > usablePageHeight);
            let lines: PublicationFlowLine[] = [];
            if (splittable) {
              const width = elementRect.width;
              const cachedLines = measuredLines.get(element);
              if (cachedLines && !dirtyBlocks.has(element) && measuredWidths.get(element) === width) {
                lines = cachedLines.map((line) => ({ ...line }));
              } else {
                if (table) {
                  lines = measurePublicationTableRows(table, elementRect);
                } else {
                  lineRange ??= content.ownerDocument.createRange();
                  lines = measurePublicationLines(element, elementRect, flowBreaks, lineRange);
                }
                measuredLines.set(
                  element,
                  lines.map((line) => ({ ...line, noteIds: undefined })),
                );
                measuredWidths.set(element, width);
                dirtyBlocks.delete(element);
              }
              // Cache only plain text (including our transparent continuation
              // wrappers), never rich/atomic content or table node views.
              const plainText = plainPublicationProjectionText(element);
              if (plainText === undefined) measuredPlainText.delete(element);
              else measuredPlainText.set(element, plainText);
            }
            const anchors = Array.from(
              element.querySelectorAll<HTMLElement>('[data-omi-note][data-note-id]'),
            ).filter((anchor) => noteHeights.has(anchor.dataset.noteId!));
            for (const anchor of anchors) {
              const rect = anchor.getBoundingClientRect();
              const removedSpace = flowBreaks.heightBefore(rect.top);
              const bottom = rect.bottom - elementRect.top - removedSpace;
              const line = findPublicationNoteLine(lines, bottom);
              if (line) line.noteIds = [...(line.noteIds ?? []), anchor.dataset.noteId!];
            }
            const paragraphStyle = paragraphStyleFor(element.dataset.paragraphStyleId);
            const sectionId = element.dataset.sectionId ?? element.querySelector<HTMLElement>('[data-section-id]')?.dataset.sectionId;
            const keepRule = rulesFor(sectionId).filter((rule) => rule.keepTogether !== undefined).at(-1);
            measuredBlocks.push({
              top: Math.max(
                0,
                offsetTopWithin(element, content) - existingFlowBreakHeight,
              ),
              height: Math.max(0, elementRect.height - ownFlowBreakHeight),
              sectionId,
              lines,
              noteIds: anchors.map((anchor) => anchor.dataset.noteId!),
              leadingHeight: lines[0]?.height,
              splittable,
              keepWithNext: /^H[1-6]$/.test(element.tagName)
                || paragraphStyle.keepWithNext
                || blockCorrections.some((item) => item.kind === 'keep-with-next'),
              keepTogether: paragraphStyle.keepTogether
                || blockCorrections.some((item) => item.kind === 'keep-together'),
              keepSectionTogether: keepRule?.keepTogether,
              keepSectionId: keepRule?.keepTogether ? keepRule.sectionId : undefined,
              insertedPagesBefore: insertions && (flowBlockId || element.classList.contains('publication-document-front-matter'))
                ? beforeByBlock.get(flowBlockId ?? PUBLICATION_BODY_START) ?? [] : undefined,
              insertedPagesAfter: insertions && flowBlockId ? afterByBlock.get(flowBlockId) ?? [] : undefined,
              forcePageBreakBefore: blockCorrections.some((item) => item.kind === 'page-break-before')
                || Boolean(element.dataset.sectionId && element.dataset.sectionId !== flow[flowIndex - 1]?.element.dataset.sectionId
                  && rulesFor(element.dataset.sectionId).some((rule) => rule.sectionId === element.dataset.sectionId && (rule.startNewPage || rule.styleId || rule.runningHeaders))),
            });
            existingFlowBreakHeight += ownFlowBreakHeight;
            flowIndex += 1;
          }
        }

        if (flowIndex < flow.length) {
          frame = requestAnimationFrame(measureBlocksChunk);
          return;
        }
        if (cancelled) return;
        delete content.dataset.publicationMeasuring;
        const { metrics, insertionStyles, snapshot, restore } = createPublicationPageMetricsResolver(
          (index, sectionId, insertedStyleId) => canvasPageGeometry(
            preparedPageStyles.resolve(index, sectionId, insertedStyleId), scale,
          ),
          pageGap,
          topMargin,
        );
        const footnotes = { heights: noteHeights, lineHeight: noteLineHeight, separatorHeight: noteSeparatorHeight,
          allowPageContinuation: noteStyle.footnoteContinueOnNextPage !== false };
        const cacheBudget = content.ownerDocument.visibilityState === 'hidden' ? 0 : Math.max(0,
          Math.min(16 * 1024 * 1024, Math.floor(editorMemoryPool.budgetBytes / 8), editorMemoryPool.budgetBytes - editorMemoryPool.estimatedBytes));
        paginator.setBudget(cacheBudget);
        const localLayout = () => paginator.paginate(measuredBlocks, usablePageHeight, pageOverhead, footnotes,
          style.pageStyles ? metrics : undefined,
          style.pageStyles ? { key: preparedPageStyles, snapshot, restore } : undefined);
        const publishLayout = (layout: PublicationPageLayout) => {
          if (cancelled || version !== structureVersion || !content.getClientRects().length) { finish(); return; }
          const sectionWarnings = layout.sectionWarnings ?? publicationSectionFitWarnings(measuredBlocks, layout,
            () => ({ bodyHeight: usablePageHeight, bodyTop: 0 }));
          const diagnosticCopy = publicationPaginationCopy(locale);
          const issues: PublicationLayoutIssue[] = sectionWarnings.map((warning) => ({
            id: `section:${warning.sectionId}`, sectionId: warning.sectionId, source: 'body', code: 'section-fit',
            severity: warning.reason === 'oversized' ? 'warning' : 'info',
            message: `${layoutSectionsRef.current.find((section) => section.id === warning.sectionId)?.title || diagnosticCopy.untitled}: ${diagnosticCopy[warning.reason]}`,
          }));
          const presentBlocks = new Set(flow.map((item) => publicationFlowBlockId(item.element) ?? (item.element.classList.contains('publication-document-front-matter') ? PUBLICATION_BODY_START : undefined)));
          for (const insertion of style.pageStyles?.insertions ?? []) if (!presentBlocks.has(insertion.beforeBlockId ?? insertion.afterBlockId)) issues.push({
            id: `insertion:${insertion.id}`, insertionId: insertion.id, source: 'body', code: 'missing-insertion-anchor', severity: 'warning', message: diagnosticCopy.missingAnchor,
          });
          measuredBlocks.forEach((block, index) => {
            const pageIndex = layout.placements[index]?.pageIndex ?? 0;
            if ((!block.splittable || block.keepTogether) && block.height > metrics(pageIndex, layout.pageSectionIds?.[pageIndex]).bodyHeight + 0.5) issues.push({
              id: `block:${index}`, blockId: publicationFlowBlockId(flow[index]!.element), sectionId: block.sectionId,
              source: 'body', code: 'block-overflow', severity: 'warning',
              ...(layout.placements[index] ? { pageIndex: layout.placements[index].pageIndex } : {}),
              message: diagnosticCopy.blockOverflow,
            });
          });
          reportIssues.current?.(manuscriptId, issues);
          const pageGeometries = Array.from({ length: layout.pageCount }, (_, index) =>
            canvasPageGeometry(preparedPageStyles.resolve(index, layout.pageSectionIds?.[index], insertionStyles.get(index)), scale));
          // A different page-master width can genuinely change wrapping;
          // retain the conservative mutation path in mixed-width layouts.
          uniformProjectionWidth = pageGeometries.every(geometry => Math.abs(geometry.bodyWidth - contentWidth) < 0.01);
          const sheetPositions = arrangePublicationSheets(pageGeometries, facingPages, pageGap).pages;
          const projectionRules = new Map<string, string>();
          const css = buildPaginationCss({
            projectionRules,
            canvasId,
            flow,
            placements: layout.placements,
            firstPageNumber,
            mirroredMargins: style.page.mirroredMargins,
            innerMargin,
            outerMargin,
            firstPageLeftMargin,
            styledPageGeometry: pageGeometries,
            sheetPositions,
            scale,
          });
          const flowBreaks = layout.flowBreaks.flatMap<OmiPublicationFlowBreak>(
            (flowBreak) => {
              const targetElement = flow[flowBreak.blockIndex]?.element;
              const targetBlockId = targetElement ? publicationFlowBlockId(targetElement) : undefined;
              return targetBlockId
                ? [{
                    targetBlockId,
                    textOffset: flowBreak.textOffset,
                    height: roundedProjectionPixel(flowBreak.height),
                    ...(facingPages ? continuationProjection(
                      pageGeometries, sheetPositions,
                      layout.placements[flowBreak.blockIndex]!.pageIndex, flowBreak.pageIndex,
                    ) : {}),
                  }]
                : [];
            },
          );

          // Read-only previews use the measured line positions; no editable DOM
          // is cloned or modified by thumbnail rendering.
          const validBlockIds = new Set<string>(), blockSectionIds = new Map<string, string>();
          const visitBlocks = (blocks: OmiBlock[], sectionId: string) => { for (const block of blocks) { validBlockIds.add(block.id); blockSectionIds.set(block.id, sectionId); visitBlocks(block.children ?? [], sectionId); } };
          for (const section of layoutSectionsRef.current) visitBlocks(section.blocks, section.id);
          const blockIds = flow.map((item) => publicationFlowBlockId(item.element));
          const flowAnchors = publicationFlowAnchors(blockIds, validBlockIds);
          const insertedByPage = new Map(layout.insertedPages?.map((item) => [item.pageIndex, item]));
          const insertionsById = new Map(style.pageStyles?.insertions?.map((item) => [item.id, item]));
          const studyRoots = new Map<string, string | undefined>();
          const studyRoot = (sectionId: string) => {
            if (!studyRoots.has(sectionId)) studyRoots.set(sectionId, getStudyRootSectionId(layoutSectionsRef.current, sectionId));
            return studyRoots.get(sectionId);
          };
          const thumbnails: PublicationBodyPageThumbnail[] = pageGeometries.map((geometry, index) => {
            const inserted = insertedByPage.get(index);
            const insertion = inserted ? insertionsById.get(inserted.id) : undefined;
            const anchorSection = insertion?.beforeBlockId === PUBLICATION_BODY_START ? layoutSectionsRef.current[0]?.id
              : blockSectionIds.get(insertion?.beforeBlockId ?? insertion?.afterBlockId ?? '');
            return { id: inserted ? `inserted:${inserted.id}` : `body:${index}`, insertionId: inserted?.id,
              number: firstPageNumber + index, styleId: preparedPageStyles.resolve(index, layout.pageSectionIds?.[index], insertionStyles.get(index)).id,
              width: geometry.width, height: geometry.height, marks: [], studyId: studyRoot(layout.pageSectionIds?.[index] ?? anchorSection ?? ''),
            };
          });
          const breaksByBlock = new Map<number, typeof layout.flowBreaks[number][]>();
          for (const point of layout.flowBreaks) {
            const group = breaksByBlock.get(point.blockIndex) ?? [];
            group.push(point); breaksByBlock.set(point.blockIndex, group);
          }
          let priorInlineHeight = 0;
          measuredBlocks.forEach((block, index) => {
            const placement = layout.placements[index]; if (!placement) return;
            const id = blockIds[index];
            const anchor = flowAnchors[index];
            const lines = block.lines?.length ? block.lines : [{ top: 0, height: block.height, textOffset: 0 }];
            const breaks = breaksByBlock.get(index) ?? [];
            let page = placement.pageIndex, inline = 0;
            const text = flow[index]!.element.textContent ?? '';
            const graphic = !block.splittable && !!flow[index]!.element.querySelector('img,svg,table');
            const breaksByOffset = new Map<number, typeof breaks>();
            for (const point of breaks) {
              const group = breaksByOffset.get(point.textOffset) ?? [];
              group.push(point); breaksByOffset.set(point.textOffset, group);
            }
            lines.forEach((line, lineIndex) => {
              for (const point of (breaksByOffset.get(line.textOffset) ?? [])) { page = point.pageIndex; inline += point.height; }
              const thumbnail = thumbnails[page], geometry = pageGeometries[page]; if (!thumbnail || !geometry) return;
              if (thumbnail.marks.length < 96) {
                const y = block.top + line.top + placement.translateY + priorInlineHeight + inline - metrics(page, layout.pageSectionIds?.[page]).bodyTop + geometry.topMargin;
                const count = (lines[lineIndex + 1]?.textOffset ?? text.length) - line.textOffset;
                thumbnail.marks.push({ x: geometry.left, y: Math.max(0, Math.min(geometry.height, y)),
                  width: geometry.bodyWidth * (block.splittable ? Math.min(1, Math.max(0.12, count / 70)) : 1), height: Math.max(1, Math.min(line.height * 0.4, geometry.height)), graphic,
                });
              }
              thumbnail.studyId ??= studyRoot(block.sectionId ?? blockSectionIds.get(anchor ?? '') ?? '');
              if (anchor) { thumbnail.firstBlockId ??= anchor; thumbnail.lastBlockId = anchor; }
              if (!thumbnail.id.startsWith('inserted:') && thumbnail.id === `body:${page}`) thumbnail.id = `text:${id ?? `front-${index}`}:${line.textOffset}`;
            });
            priorInlineHeight += breaks.reduce((sum, point) => sum + point.height, 0);
          });
          const frontIndex = flow.findIndex((item) => item.element.classList.contains('publication-document-front-matter'));
          const frontPage = layout.placements[frontIndex]?.pageIndex;
          if (frontPage !== undefined && thumbnails[frontPage]) thumbnails[frontPage]!.firstBlockId = PUBLICATION_BODY_START;
          // Footnote-only sheets use the nearest manuscript boundary for additions.
          fillPublicationThumbnailBoundaries(thumbnails);
          if (!content.getClientRects().length) { finish(); return; }
          projectionRulesRef.current = projectionRules;
          updateProvisionalProjection();
          // Local, content-free instrumentation; no telemetry or network calls.
          content.dataset.publicationLayoutCommits = String(++layoutCommitCount.current);
          content.dataset.publicationLayoutScale = String(scale);
          content.dataset.publicationLayoutDurationMs = String(Math.round(performance.now() - passStartedAt));
          pageCountChange.current?.(manuscriptId, layout.pageCount);
          setPagination((current) => {
            const sameBreaks = publicationFlowBreaksEqual(current.flowBreaks, flowBreaks);
            if (current.preparedManuscriptId === manuscriptId
              && current.preparedScale === scale
              && current.pageCount === layout.pageCount
              && JSON.stringify(current.pageNotes) === JSON.stringify(layout.pageNotes ?? [])
              && JSON.stringify(current.pageSectionIds) === JSON.stringify(layout.pageSectionIds)
              && JSON.stringify(current.insertedPages) === JSON.stringify(layout.insertedPages)
              && JSON.stringify(current.sectionWarnings) === JSON.stringify(sectionWarnings)
              && JSON.stringify(current.thumbnails) === JSON.stringify(thumbnails)
              && current.css === css && sameBreaks) return current;
            // Do not dispatch a new ProseMirror decoration payload just because
            // thumbnails or page metadata changed. Reuse unchanged breaks.
            return { preparedManuscriptId: manuscriptId, preparedScale: scale, pageCount: layout.pageCount, css,
              flowBreaks: sameBreaks ? current.flowBreaks : flowBreaks,
              pageNotes: layout.pageNotes ?? [], pageSectionIds: layout.pageSectionIds,
              insertedPages: layout.insertedPages, sectionWarnings, thumbnails };
          });
          finish();
        };
        // DOM measurement stays on the main thread; only numeric pagination
        // for larger publications is delegated to the persistent worker.
        if (worker?.available && measuredBlocks.length > LARGE_PUBLICATION_DOCUMENT_NODE_COUNT) {
          paginator.clear();
          content.dataset.publicationLayoutPhase = 'worker';
          void worker.paginate(measuredBlocks, footnotes, cacheBudget).then(result => {
            if (cancelled || version !== structureVersion || !content.getClientRects().length) { finish(); return; }
            if (result) { restore(result.metricsState); publishLayout(result.layout); }
            else publishLayout(localLayout());
          });
        } else { worker?.clearCache(); publishLayout(localLayout()); }
      };

      measureNotesChunk();
    };
    const schedule = (reason = 'initial-fonts') => {
      if (cancelled || !fontsPrepared) return;
      // Do not repeatedly cancel an in-flight chunk or postpone the next frame
      // during typing. Finish this pass, then process accumulated edits.
      if (measuring) { pending = true; pendingReason = reason; return; }
      if (queued) return;
      queued = true;
      // A bounded, content-free diagnostic for browser smoke tests and support.
      content.dataset.publicationLayoutTrigger = reason;
      content.dataset.publicationLayoutPhase = 'queued';
      if (paginationDebounceMs > 0) {
        scheduleTimer = setTimeout(() => {
          scheduleTimer = null;
          frame = requestAnimationFrame(update);
        }, paginationDebounceMs);
        return;
      }
      frame = requestAnimationFrame(update);
    };

    // Projected content height includes our own page spacers. Reading natural
    // height by hiding those spacers inside ResizeObserver forces a full
    // synchronous layout, even during a cover/body transition. Use delivered
    // resize entries instead, and observe independent geometry sources.
    let contentWidthSeen: number | undefined;
    let contentHeightSeen: number | undefined;
    let contentHadProjection = false;
    const independentSizes = new WeakMap<Element, { width: number; height: number }>();
    // ProseMirror inserts empty IMG separators next to inline atoms and
    // trailing BRs for caret placement. They are editor scaffolding, not
    // authored media, and their replacement must not feed pagination.
    const mediaSelector = 'img:not(.ProseMirror-separator), video, svg, canvas, iframe';
    const observedMedia = new Set<Element>();
    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(entries => {
        let changed = false;
        let reason = 'resize';
        for (const entry of entries) {
          if (entry.target !== content) {
            const { width, height } = entry.contentRect;
            const previous = independentSizes.get(entry.target);
            independentSizes.set(entry.target, { width, height });
            // A re-observed or unchanged geometry is not a new layout edit.
            if (previous && Math.abs(width - previous.width) < 0.01
              && Math.abs(height - previous.height) < 0.01) continue;
            // A width change can redistribute note line breaks even when
            // individual DOM nodes retain identity. Height-only changes are
            // handled by note mutations and font invalidation.
            if (entry.target === noteMeasureRef.current
              && (!previous || Math.abs(width - previous.width) >= 0.01)) measuredNotes = new WeakMap();
            if (observedMedia.has(entry.target)) {
              const block = entry.target.closest<HTMLElement>('[data-block-id]');
              if (block) dirtyBlocks.add(block);
            }
            changed = true;
            reason = observedMedia.has(entry.target) ? 'media-resize' : entry.target === frontMatter ? 'front-matter-resize' : 'notes-resize';
            continue;
          }
          const { width, height } = entry.contentRect;
          const projected = content.querySelector('.omi-publication-flow-break, .omi-publication-spread-continuation') !== null;
          // When the last spacer disappears, aggregate height is still a
          // change to our own projection. The authored mutation, media, front
          // matter and note observers continue to handle independent changes.
          const widthChanged = contentWidthSeen === undefined || Math.abs(width - contentWidthSeen) >= 0.01;
          // For a uniform-width facing spread, aggregate height is a derived
          // projection, not an independent input: continuation widgets may be
          // removed and reinserted between observer deliveries. Authored DOM,
          // front matter, media, notes, width and font changes are observed
          // independently. Keep the conservative height path for mixed widths.
          const naturalHeightChanged = !(facingPages && uniformProjectionWidth) && !projected && !contentHadProjection
            && (contentHeightSeen === undefined || Math.abs(height - contentHeightSeen) >= 0.01);
          if (widthChanged || naturalHeightChanged) { changed = true; reason = widthChanged ? 'content-width' : 'content-height'; }
          contentWidthSeen = width;
          contentHeightSeen = height;
          contentHadProjection = projected;
        }
        if (changed) schedule(reason);
      });
    const syncObservedMedia = () => {
      if (!resizeObserver) return;
      for (const element of observedMedia) {
        if (!content.contains(element)) { resizeObserver.unobserve(element); observedMedia.delete(element); independentSizes.delete(element); }
      }
      for (const element of content.querySelectorAll(mediaSelector)) {
        if (!observedMedia.has(element)) { observedMedia.add(element); resizeObserver.observe(element); }
      }
    };
    resizeObserver?.observe(content);
    const frontMatter = content.querySelector('.publication-document-front-matter');
    if (frontMatter) resizeObserver?.observe(frontMatter);
    if (noteMeasureRef.current) resizeObserver?.observe(noteMeasureRef.current);
    syncObservedMedia();
    const fonts = content.ownerDocument.fonts;
    const fontsLoaded = () => {
      // Font metrics can change line breaks without changing a block's width.
      measuredLines = new WeakMap();
      measuredNotes = new WeakMap();
      schedule('font-metrics');
    };
    fonts?.addEventListener('loadingdone', fontsLoaded);
    const mutationObserver = typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver((records) => {
          let changed = false;
          let structureChanged = false;
          let reason = 'authored-dom';
          let sameFlow: boolean | undefined;
          const plainTextChecks = new Map<HTMLElement, boolean>();
          for (const record of records) {
            const target = record.target instanceof Element
              ? record.target
              : record.target.parentElement;
            if (target?.closest('.omi-publication-flow-break')) continue;
            // DOM APIs may emit records for writes of an identical value.
            // Compare against the delivered final value, not just its type.
            if (record.type === 'attributes' && target && record.attributeName
              && target.getAttribute(record.attributeName) === record.oldValue) continue;
            if (record.type === 'characterData' && record.target.nodeValue === record.oldValue) continue;
            // Continuation offsets are emitted by the pagination engine, not
            // authored formatting. Their style writes must not dirty line caches.
            if (record.type === 'attributes' && record.attributeName === 'style'
              && target?.matches('.omi-publication-spread-continuation')) continue;
            // React updates a controlled textarea's default-value text node too.
            // Only its geometry affects pagination: observe the front-matter box
            // for wrapping/height changes, not value text or intermediate styles.
            if (target?.closest('.publication-document-front-matter textarea')) continue;
            const changedNodes = [...record.addedNodes, ...record.removedNodes];
            if (changedNodes.length > 0 && changedNodes.every((node) => (
              node instanceof HTMLElement && node.matches('.omi-publication-flow-break, img.ProseMirror-separator, br.ProseMirror-trailingBreak')
            ))) continue;
            // Reparenting existing top-level editor children without changing
            // their final identity or order is not a structural edit. Actual
            // insertions/deletions and all descendant mutations still count.
            if (target instanceof HTMLElement && measuredEditors.has(target) && record.type === 'childList'
              && changedNodes.length > 0 && changedNodes.every(node => node instanceof HTMLElement && measuredFlowSet.has(node))) {
              if (sameFlow === undefined) {
                const next = collectPublicationFlowElements(content);
                sameFlow = next.length === measuredFlowElements.length && next.every((item, index) => item.element === measuredFlowElements[index]);
              }
              if (sameFlow) continue;
            }
            const block = target?.closest<HTMLElement>('[data-block-id]');
            // ProseMirror may split or join text nodes when it inserts/removes
            // a page continuation span. Those childList/characterData records
            // are not authored edits if the previously measured plain text is
            // identical and no page-master width changed. Rich text, root
            // style attributes, and all real text changes still invalidate.
            if (uniformProjectionWidth && block && content.contains(block)
              && (record.type === 'childList' || record.type === 'characterData')
              && measuredPlainText.has(block) && !dirtyBlocks.has(block)) {
              let unchanged = plainTextChecks.get(block);
              if (unchanged === undefined) {
                unchanged = plainPublicationProjectionText(block) === measuredPlainText.get(block);
                plainTextChecks.set(block, unchanged);
              }
              if (unchanged) continue;
            }
            changed = true;
            const measuredNote = target?.closest<HTMLElement>('[data-publication-note-id]');
            if (measuredNote && noteMeasureRef.current?.contains(measuredNote)) { measuredNotes.delete(measuredNote); reason = 'note-dom'; }
            if (target?.matches('.omi-continuous-tiptap-editor') || record.attributeName === 'data-block-id') structureChanged = true;
            if (block && content.contains(block)) dirtyBlocks.add(block);
          }
          if (structureChanged) {
            structureVersion += 1;
            worker?.cancelPending();
            updateProvisionalProjection();
          }
          if (changed) {
            // Newly inserted or removed visual resources can resize after the
            // mutation itself; register their independent geometry sources.
            if (records.some(record => record.type === 'childList')) syncObservedMedia();
            schedule(structureChanged ? 'structure-dom' : reason);
          }
        });
    mutationObserver?.observe(content, {
      childList: true,
      characterData: true,
      attributes: true,
      attributeOldValue: true,
      characterDataOldValue: true,
      attributeFilter: ['data-block-id', 'data-paragraph-style-id', 'style'],
      subtree: true,
    });
    if (noteMeasureRef.current) {
      mutationObserver?.observe(noteMeasureRef.current, {
        childList: true,
        characterData: true,
        characterDataOldValue: true,
        subtree: true,
      });
    }

    const cancelFontPreparation = preparePublicationFonts(fonts, publicationFontRequests(style), () => {
      fontsPrepared = true;
      schedule();
    });

    return () => {
      cancelled = true;
      delete content.dataset.publicationMeasuring;
      content.dataset.publicationLayoutPhase = 'cancelled';
      worker?.close();
      content.ownerDocument.removeEventListener('visibilitychange', visibilityChanged);
      cancelFontPreparation();
      if (scheduleTimer !== null) clearTimeout(scheduleTimer);
      cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      fonts?.removeEventListener('loadingdone', fontsLoaded);
      mutationObserver?.disconnect();
    };
  }, [
    active,
    canvasId,
    manuscriptId,
    locale,
    contentWidth,
    firstPageLeftMargin,
    firstPageNumber,
    facingPages,
    innerMargin,
    publicationCorrections,
    noteLineHeight,
    noteSeparatorHeight,
    noteStyle.footnoteContinueOnNextPage,
    outerMargin,
    paginationDebounceMs,
    pageOverhead,
    pageGap,
    scale,
    topMargin,
    preparedPageStyles,
    style.page.mirroredMargins,
    style,
    usablePageHeight,
    viewMode,
  ]);

  const [projectionCache] = useState(() => createTextProjectionCache<JSONContent>());
  const updateDocument = useCallback((_documentId: string, content: string, snapshot?: JSONContent): void => {
    let parsed: JSONContent;
    try {
      parsed = snapshot ?? JSON.parse(content) as JSONContent;
    } catch {
      return;
    }
    const currentSections = useStudioStore.getState().manuscript.sections;
    const projected = projectContinuousManuscriptDocument(parsed, currentSections, {
      textContentCache: snapshot ? projectionCache : undefined,
    });
    // Structural changes may require regenerated heading/next-style attributes.
    // Reuse only for stable section hierarchy and block identity/style metadata.
    const stableStructure = currentSections.length === projected.length && projected.every((section, index) => {
      const old = currentSections[index]!;
      return section.id === old.id && section.title === old.title
        && section.blocks.length === old.blocks.length
        && section.blocks.every((block, i) => block.id === old.blocks[i]!.id
          && block.type === old.blocks[i]!.type && block.paragraphStyleId === old.blocks[i]!.paragraphStyleId);
    }) && publicationSectionLayoutKey(currentSections) === publicationSectionLayoutKey(projected);
    localProjectionRef.current = stableStructure ? { manuscriptId, sections: projected, content,
      nodeCount: parsed.content?.length ?? 0, sectionNumbers, nextStyles: paragraphStyleNextById,
      defaultStyle: style.paragraphStyles.defaultStyleId } : null;
    stageContinuousDocumentChange(projected);
  }, [manuscriptId, projectionCache, sectionNumbers, paragraphStyleNextById, style.paragraphStyles.defaultStyleId]);

  const body = style.styles.body;
  const title = style.styles.articleTitlePrimary;
  const subtitle = style.styles.articleSubtitlePrimary;
  const author = style.styles.author;
  const authorGivenName = style.styles.authorGivenName;
  const authorFamilyName = style.styles.authorFamilyName;
  const heading1 = style.styles.heading1;
  const heading2 = style.styles.heading2;
  const note = noteStyle;
  const paragraphStyleCss = useMemo(() => buildLiveParagraphStyleCss(
    canvasId,
    style,
    scale,
    viewMode,
  ) + '\n' + buildPublicationTextRoleCss(style, viewMode, manuscript.locale, `#${canvasId}`, scale)
    + '\n' + publicationAuthorFontOverrideCss(style, `#${canvasId}`), [canvasId, style, scale, viewMode, manuscript.locale]);
  const sectionLayoutCss = buildLiveSectionLayoutCss(
    canvasId,
    manuscript.sections,
    scale,
  );

  const headerSectionById = useMemo(() => new Map(manuscript.sections.map(section => [section.id, section])), [manuscript.sections]);
  const insertedPageByIndex = useMemo(() => new Map((pagination.insertedPages ?? []).map(item => [item.pageIndex, item.id])), [pagination.insertedPages]);
  const runningHeaderValues = {
    'issue-doi': runningIssueDoi(manuscript),
    articleTitle: manuscript.title,
    journalTitle: publisherIdentity.journalTitle,
    volume: publisherIdentity.issue.volume, romanVolume: runningRomanVolume(publisherIdentity.issue.volume),
    issue: publisherIdentity.issue.number,
    year: publisherIdentity.issue.year || publicationFallbackYear(manuscript),
  };
  const publicationStyleVariables = {
    fontFamily: `${style.fonts.body.family}, ${style.fonts.body.fallback}`,
    fontWeight: body.fontWeight,
    fontStyle: body.fontStyle,
    '--omi-publication-page-height': `${pageHeight}px`,
    '--omi-publication-page-gap': `${pageGap}px`,
    '--omi-publication-bleed': `${bleed}px`,
    '--omi-publication-running-header-size': `${style.runningHeaders.fontSize * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-running-header-rule': style.runningHeaders.rule.enabled
      ? `${Math.max(0.5, style.runningHeaders.rule.width * PIXELS_PER_POINT * scale)}px`
      : '0px',
    '--omi-publication-point': `${PIXELS_PER_POINT * scale}px`,
    '--omi-publication-body-size': `${body.fontSize * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-body-leading': `${body.lineHeight * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-first-line': `${body.firstLineIndent * PIXELS_PER_MM * scale}px`,
    '--omi-publication-title-size': `${title.fontSize * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-title-leading': `${title.lineHeight * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-subtitle-size': `${subtitle.fontSize * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-subtitle-leading': `${subtitle.lineHeight * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-author-size': `${author.fontSize * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-author-leading': `${author.lineHeight * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-author-weight': String(author.fontWeight),
    '--omi-publication-author-align': viewMode === 'html' && author.alignment === 'justify' ? 'left' : author.alignment,
    '--omi-publication-author-given-weight': String(authorGivenName.fontWeight),
    '--omi-publication-author-given-style': authorGivenName.fontStyle,
    '--omi-publication-author-given-caps': authorGivenName.fontVariantCaps,
    '--omi-publication-author-given-transform': authorGivenName.textTransform,
    '--omi-publication-author-family-weight': String(authorFamilyName.fontWeight),
    '--omi-publication-author-family-style': authorFamilyName.fontStyle,
    '--omi-publication-author-family-caps': authorFamilyName.fontVariantCaps,
    '--omi-publication-author-family-transform': authorFamilyName.textTransform,
    '--omi-publication-heading-one-size': `${heading1.fontSize * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-heading-one-leading': `${heading1.lineHeight * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-heading-two-size': `${heading2.fontSize * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-heading-two-leading': `${heading2.lineHeight * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-note-separator': `${noteSeparatorHeight}px`,
    '--omi-publication-note-size': `${note.fontSize * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-note-leading': `${note.lineHeight * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-heading-one-before': `${heading1.spaceBefore * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-heading-one-after': `${heading1.spaceAfter * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-heading-two-before': `${heading2.spaceBefore * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-heading-two-after': `${heading2.spaceAfter * PIXELS_PER_POINT * scale}px`,
    '--omi-publication-body-align': viewMode === 'html' && body.alignment === 'justify' ? 'left' : body.alignment,
    '--omi-publication-hyphens': viewMode === 'print' && body.hyphenation ? 'auto' : 'none',
  } as CSSProperties;
  const pageStyle = viewMode === 'print'
    ? {
        ...publicationStyleVariables,
        width: `${styledSheetLayout.width}px`,
        height: `${styledSheetLayout.height}px`,
        marginTop: `${Math.max(8, bleed + 8)}px`,
        marginBottom: `${Math.max(8, bleed + 8)}px`,
      }
    : publicationStyleVariables;
  const contentStyle = viewMode === 'print'
    ? {
        top: `${topMargin}px`,
        left: `${firstPageLeftMargin}px`,
        width: `${contentWidth}px`,
      } as CSSProperties
    : undefined;
  const pageCollection = useMemo(() => publicationPageStyles(style), [style]);
  const canChangePageStyle = Boolean(onStyleChange);
  const navigationPages = useMemo(() => {
    const studies = partitionManuscriptStudies(manuscript.sections);
    const studyIndexes = new Map(studies.map((study, index) => [study.rootSectionId, index]));
    const sectionTitles = new Map(manuscript.sections.map((section) => [section.id, section.title]));
    const firstPageByStudy = new Map<string | undefined, number>();
    for (const [index, item] of (pagination.thumbnails ?? []).entries()) {
      if (!firstPageByStudy.has(item.studyId)) firstPageByStudy.set(item.studyId, index);
    }
    return (pagination.thumbnails ?? []).map((item, index) => {
      const studyIndex = item.studyId === undefined ? -1 : studyIndexes.get(item.studyId) ?? -1;
      return { ...item,
        label: item.studyId === undefined ? undefined : sectionTitles.get(item.studyId),
        canInsert: canChangePageStyle && (pageCollection.insertions?.length ?? 0) < 100 && (!!item.insertionId || !!item.firstBlockId),
        canDelete: canChangePageStyle && !!item.insertionId,
        moveUpTarget: item.insertionId ? index - 1 : firstPageByStudy.get(studies[studyIndex - 1]?.rootSectionId) ?? -1,
        moveDownTarget: item.insertionId ? index + 1 : firstPageByStudy.get(studies[studyIndex + 1]?.rootSectionId) ?? -1,
        canMoveUp: item.insertionId ? canChangePageStyle && index > 0 : studyIndex > 0,
        canMoveDown: item.insertionId ? canChangePageStyle && index < pagination.pageCount - 1 : studyIndex >= 0 && studyIndex < studies.length - 1,
      };
    });
  }, [manuscript.sections, pagination.thumbnails, pagination.pageCount, pageCollection, canChangePageStyle]);
  const selectedThumbnail = Math.max(0, navigationPages.findIndex((item) => item.id === selectedThumbnailId));
  const selectThumbnail = useCallback((index: number) => {
    const page = navigationPages[index]; if (!page) return;
    setSelectedThumbnailId(page.id);
    setVisiblePageRange({ start: Math.max(0, index - 2), end: Math.min(pageCount, index + 3) });
    requestAnimationFrame(() => stageRef.current?.querySelector<HTMLElement>(`[data-page-number="${firstPageNumber + index}"]`)?.scrollIntoView({ block: 'center', inline: 'nearest' }));
  }, [navigationPages, pageCount, firstPageNumber]);
  const moveThumbnail = useCallback((from: number, to: number) => {
    const source = navigationPages[from], target = navigationPages[to]; if (!source || !target || from === to) return;
    if (source.insertionId) {
      const insertion = pageCollection.insertions?.find((item) => item.id === source.insertionId);
      // The first displayed sheet always denotes the publication start, even
      // when the title/front matter and the first paragraph share a measured page.
      // Moving a blank to page 1 must precede the front matter, not only the
      // first manuscript paragraph.
      const destination = to === 0 && !target.insertionId
        ? { ...target, firstBlockId: PUBLICATION_BODY_START }
        : target;
      if (insertion) onStyleChange?.({ ...style, pageStyles: placePublicationEmptyPage(pageCollection, insertion, destination, to < from ? 'before' : 'after') });
    } else if (source.studyId) {
      const targetId = target.studyId !== source.studyId ? target.studyId : undefined;
      if (targetId) stageMoveSectionToSibling(source.studyId, targetId, to > from);
    }
    setSelectedThumbnailId(source.id); pendingThumbnailNavigation.current = source.insertionId ? source.id : `study:${source.studyId}`;
  }, [navigationPages, pageCollection, onStyleChange, style]);
  useEffect(() => {
    if (!active) return;
    const id = pendingThumbnailNavigation.current;
    if (!id) return;
    const index = pagination.thumbnails?.findIndex((item) => id.startsWith('study:') ? item.studyId === id.slice(6) : item.id === id) ?? -1;
    if (index < 0) return;
    pendingThumbnailNavigation.current = null;
    setSelectedThumbnailId(pagination.thumbnails![index]!.id);
    setVisiblePageRange({ start: Math.max(0, index - 2), end: Math.min(pagination.pageCount, index + 3) });
    const frame = requestAnimationFrame(() => stageRef.current?.querySelector<HTMLElement>(`[data-page-number="${firstPageNumber + index}"]`)?.scrollIntoView({ block: 'center', inline: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [active, pagination.thumbnails, pagination.pageCount, firstPageNumber]);
  // Page scrolling changes only the visible page guides. Keep the read-only
  // footnote projection intact when its measured fragments and bodies agree,
  // including offscreen links and browser Find-in-page.
  const printedFootnotes = useMemo(() => viewMode === 'print' ? pagination.pageNotes.map((fragments, pageIndex) => {
    if (!fragments?.length) return null;
    const geometry = styledPages[pageIndex]!;
    return (
      <section key={pageIndex} className="publication-page-footnotes" data-footnote-page={pageIndex}
        aria-label={`${copy.notes} — ${copy.page(firstPageNumber + pageIndex)}`}
        style={{
          left: geometry.x + geometry.left,
          width: geometry.bodyWidth,
          top: geometry.top + geometry.height - geometry.bottomMargin - noteSeparatorHeight
            - fragments.reduce((sum, fragment) => sum + fragment.height, 0),
        }}>
        {fragments.map((fragment) => {
          const note = noteById.get(fragment.id);
          return note ? (
            <div key={`${fragment.id}-${fragment.offset}`} className="publication-page-note-fragment"
              data-publication-note-id={note.id} data-note-continuation={fragment.offset > 0 || undefined}
              style={{ height: fragment.height }}>
              <div style={{ display: 'flow-root', transform: `translateY(-${fragment.offset}px)` }}>
                <div className="publication-page-note">
                  <span className="publication-page-note-label">{note.label}</span><span className="omi-publication-note-body" dangerouslySetInnerHTML={{ __html: note.html }} />
                </div>
              </div>
            </div>
          ) : null;
        })}
      </section>
    );
  }) : null,
    [viewMode, pagination.pageNotes, styledPages, noteById, copy, firstPageNumber, noteSeparatorHeight]);
  // Reuse a single navigator in the preview and the desktop side dock.
  // The portal preserves the canvas context without occupying a toolbar row.
  const pageNavigator = useMemo(() => viewMode === 'print' ? (
    <PublicationPageNavigator pages={navigationPages}
      styles={[{ id: 'default', name: style.name }, ...pageCollection.styles]} selected={selectedThumbnail} help="body"
      onSelect={selectThumbnail} onMove={moveThumbnail} facingPages={facingPages}
      onApplyStyle={!previewOnly && !presentation && onStyleChange ? (index, styleId) => {
        const target = navigationPages[index];
        if (!target) return false;
        try {
          const next = assignPublicationThumbnailStyle(pageCollection, target, styleId);
          if (next !== pageCollection) onStyleChange({ ...style, pageStyles: next });
          return true;
        } catch { return false; }
      } : undefined}
      onInsert={(index, side, styleId) => {
        const target = navigationPages[index]; if (!target) return;
        const id = crypto.randomUUID();
        const destination = index === 0 && side === 'before' && !target.insertionId
          ? { ...target, firstBlockId: PUBLICATION_BODY_START }
          : target;
        onStyleChange?.({ ...style, pageStyles: placePublicationEmptyPage(pageCollection, { id, styleId: styleId === 'default' ? undefined : styleId }, destination, side) });
        setSelectedThumbnailId(`inserted:${id}`); pendingThumbnailNavigation.current = `inserted:${id}`;
      }}
      onDelete={(index) => {
        const id = navigationPages[index]?.insertionId;
        if (id) onStyleChange?.({ ...style, pageStyles: { ...pageCollection, insertions: pageCollection.insertions?.filter((item) => item.id !== id) } });
        setSelectedThumbnailId(navigationPages[Math.max(0, index - 1)]?.id ?? '');
      }} />
  ) : null, [viewMode, navigationPages, style, pageCollection, selectedThumbnail, selectThumbnail, moveThumbnail, onStyleChange, facingPages, previewOnly, presentation]);
  return (
    <PublicationPreviewContext.Provider value={previewOnly || presentation}>
    <section
      id={canvasId}
      className={`publication-document-canvas publication-document-canvas--${viewMode}${previewOnly ? ' publication-document-canvas--preview' : ''}${presentation ? ' publication-document-canvas--presentation' : ''}`}
      data-publication-layout-ready={viewMode === 'print' ? String(!initialLayoutPending) : undefined}
      data-publication-layout-scale={viewMode === 'print' ? String(scale) : undefined}
      data-layout-checker-target={navigationTarget ? 'true' : undefined}
      data-layout-checker-section={navigationTarget?.sectionId}
      aria-labelledby="publication-document-canvas-title"
    >
      {viewMode === 'print' && facingPages ? <style>{`#${canvasId} .omi-continuous-tiptap-editor > *, #${canvasId} .publication-document-front-matter { translate: ${cssPixel(styledPages[0]?.x ?? 0)} 0px; }`}</style> : null}
      {viewMode === 'print' && facingPages ? <style ref={provisionalProjectionRef} /> : null}
      {pagination.css || paragraphStyleCss || sectionLayoutCss || fitWarningCss || navigationCss
        ? <style>{`${paragraphStyleCss}\n${sectionLayoutCss}\n${viewMode === 'print' ? pagination.css : ''}\n${fitWarningCss}\n${navigationCss}`}</style>
        : null}
      <header className="publication-document-canvas-toolbar">
        <div>
          <strong id="publication-document-canvas-title">{copy.editor}</strong>
          {!previewOnly ? <span>{viewMode === 'print' ? copy.printDescription : copy.htmlDescription}</span> : null}
        </div>
        <div className="publication-document-canvas-status">
          {!previewOnly && !presentation ? <HeaderNoteInsertButton publication /> : null}
          <div className="publication-document-view-switch" role="group" aria-label={copy.view}>
            <button
              type="button"
              aria-pressed={viewMode === 'print'}
              onClick={() => onViewModeChange('print')}
            >
              <FileText size={15} aria-hidden="true" />
              <span>{copy.printLayout}</span>
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'html'}
              onClick={() => onViewModeChange('html')}
            >
              <FileCode2 size={15} aria-hidden="true" />
              <span>{copy.htmlLayout}</span>
            </button>
          </div>
          {viewMode === 'print' ? (
            <>
              <span role="status" className={initialLayoutPending ? "publication-layout-preparing" : undefined}>
                {initialLayoutPending ? <><progress aria-label={copy.preparing} /> {copy.preparing}</> : copy.pages(pageCount)}
              </span>
              <label>
                <span>{copy.zoom}</span>
                <select
                  value={String(zoom)}
                  onChange={(event) => setZoom(parseZoom(event.target.value))}
                >
                  <option value="fit">{facingPages ? (translateCatalog(locale, "/interface/uiLabels/publicationDocumentCanvas.fit-spread-33f5c38")) : copy.fit}</option>
                  <option value="50">50%</option>
                  <option value="75">75%</option>
                  <option value="100">100%</option>
                </select>
              </label>
            </>
          ) : (
            <span className="publication-document-responsive-status">{copy.responsiveWidth}</span>
          )}
        </div>
      </header>

      {pageNavigatorTarget && pageNavigator ? createPortal(pageNavigator, pageNavigatorTarget) : previewOnly ? pageNavigator : null}
      <div
        ref={stageRef}
        className={`publication-document-canvas-stage publication-document-canvas-stage--${viewMode}`}
        aria-label={viewMode === 'print' ? copy.printLayout : copy.htmlLayout}
      >
        {!previewOnly && !presentation && showRuler ? <PublicationSectionRuler
          locale={locale}
          viewMode={viewMode}
          widthPx={pageWidth}
          pageWidthMm={pageWidthMm}
          leftMarginMm={firstPageLeftMarginMm}
          rightMarginMm={firstPageRightMarginMm}
          rulerStepPx={5 * PIXELS_PER_MM * scale}
          displayOptions={displayOptions}
          onDisplayOptionChange={onDisplayOptionChange}
        /> : null}
        <article
          className={`publication-document-paper publication-document-paper--${viewMode}${facingPages && viewMode === 'print' ? ' publication-document-paper--spreads' : ''}`}
          data-publication-view={viewMode}
          style={pageStyle}
          lang={manuscript.locale}
        >
          {viewMode === 'print' ? (
            <>
            <div className="publication-document-page-guides" aria-hidden="true">
            {Array.from({ length: visiblePageEnd - firstVisiblePage }, (_, visibleIndex) => {
              const index = firstVisiblePage + visibleIndex;
              const pageNumber = firstPageNumber + index;
              const geometry = styledPages[index]!;
              const resolved = geometry.resolved;
              const side = pageNumber % 2 === 0 ? 'even' : 'odd';
              const headerSection = headerSectionById.get(resolved.headerSectionId ?? geometry.sectionId ?? '');
              const headerValues = { ...runningHeaderValues, ...(runningStudyFields.bySection.get(geometry.sectionId ?? '') ?? runningStudyFields.fallback), sectionTitle: headerSection?.title ?? '', shortSectionTitle: shorten(headerSection?.title ?? '', 72), pageNumber: String(pageNumber) };

              return (
                <div
                  className={`publication-document-page-guide${resolved.page.cropMarks ? ' publication-document-page-guide--crop-marks' : ''}${resolved.page.bleed > 0 ? ' publication-document-page-guide--bleed' : ''}`}
                  key={index}
                  style={{
                    top: `${geometry.top}px`,
                    left: `${geometry.x}px`,
                    width: `${geometry.width}px`,
                    height: `${geometry.height}px`,
                    '--omi-publication-bleed': `${resolved.page.bleed * PIXELS_PER_MM * scale}px`,
                    '--omi-publication-page-left-margin': `${geometry.left}px`,
                    '--omi-publication-page-right-margin': `${geometry.right}px`,
                    '--omi-publication-page-top-margin': `${geometry.topMargin}px`,
                    '--omi-publication-page-bottom-margin': `${geometry.bottomMargin}px`,
                  } as CSSProperties}
                  data-page-style={resolved.id}
                  data-inserted-page={insertedPageByIndex.get(index)}
                  data-section-id={geometry.sectionId}
                  data-page-number={pageNumber}
                  data-page-side={geometry.side}
                  data-spread={geometry.spread}
                  data-page-label={copy.page(pageNumber)}
                >
                  {!previewOnly && !presentation && gridOptions?.showDocumentGrid ? (
                    <span className="publication-document-grid-aid publication-document-grid-aid--document"
                      style={{ backgroundSize: `${gridOptions.documentGridMm * PIXELS_PER_MM * scale}px ${gridOptions.documentGridMm * PIXELS_PER_MM * scale}px` }} />
                  ) : null}
                  {!previewOnly && !presentation && gridOptions?.showBaselineGrid ? (
                    <span className="publication-document-grid-aid publication-document-grid-aid--baseline"
                      style={{ top: geometry.topMargin, right: geometry.right, bottom: geometry.bottomMargin, left: geometry.left,
                        backgroundSize: `100% ${gridOptions.baselineGridPt * PIXELS_PER_POINT * scale}px` }} />
                  ) : null}
                  {!previewOnly && !presentation && showRuler && gridOptions?.showVerticalRuler ? (
                    <span className="publication-document-vertical-ruler"
                      style={{ backgroundSize: `100% ${5 * PIXELS_PER_MM * scale}px` }}>
                      {Array.from({ length: Math.min(100, Math.floor(geometry.height / (10 * PIXELS_PER_MM * scale)) + 1) }, (_, tick) => (
                        <span key={tick} style={{ top: tick * 10 * PIXELS_PER_MM * scale }}>{tick * 10}</span>
                      ))}
                    </span>
                  ) : null}
                  {displayOptions?.showMarginBoundaries && !presentation ? (
                    <span className="publication-document-margin-boundary"
                      style={{ top: geometry.topMargin, right: geometry.right, bottom: geometry.bottomMargin, left: geometry.left }} />
                  ) : null}
                  {displayOptions?.showAlignmentGuides && !presentation ? (
                    <span className="publication-document-alignment-guides" />
                  ) : null}
                  {(['header', 'footer'] as const).map(area => {
                    const h = resolved.runningHeaders;
                    const band = area === 'header' ? h : h.footer;
                    const showFirst = area === 'header' ? resolved.showFirstPage : h.footer?.showFirstPage;
                    const opening = area === 'footer' && geometry.articleOpening && style.articleOpeningFooter?.enabled;
                    if (!opening && (!band?.enabled || (geometry.firstSectionPage && !showFirst))) return null;
                    const fields = opening ? style.articleOpeningFooter!.fields : band![side];
                    return <div key={area} className={`publication-document-running-header${area === 'footer' ? ' publication-document-running-footer' : ''}`}
                      data-center={fields.center ? true : undefined} data-opening={opening || undefined} data-single-left={fields.left && !fields.center && !fields.right ? true : undefined}
                      style={{ fontSize: (opening ? style.articleOpeningFooter?.fontSize ?? h.fontSize : h.fontSize) * PIXELS_PER_POINT * scale, borderBottomWidth: area === 'header' && h.rule.enabled ? h.rule.width * PIXELS_PER_POINT * scale : 0 }}>
                      {runningPositions.filter(pos => pos !== 'center' || fields.center).map(pos =>
                        <span key={pos}>{(opening ? openingFooterLines(fields[pos] ?? '', headerValues['article-doi'], headerValues['issue-doi']) : (fields[pos] ?? '').split(/\r?\n/)).map((line, i) => <Fragment key={i}>{i > 0 && '\n'}{renderRunningLine(line, headerValues)}</Fragment>)}</span>)}
                    </div>;
                  })}
                  {resolved.page.cropMarks ? (
                    <>
                      <i className="publication-document-crop-mark publication-document-crop-mark--top-left" />
                      <i className="publication-document-crop-mark publication-document-crop-mark--top-right" />
                      <i className="publication-document-crop-mark publication-document-crop-mark--bottom-left" />
                      <i className="publication-document-crop-mark publication-document-crop-mark--bottom-right" />
                    </>
                  ) : null}
                </div>
              );
            })}
            </div>
            <div className="publication-document-page-separators" aria-hidden="true">
              {Array.from({ length: visiblePageEnd - firstVisiblePage }, (_, visibleIndex) => {
                const index = firstVisiblePage + visibleIndex;
                return (
                  <div
                    className="publication-document-page-separator"
                    key={index}
                    style={{ top: `${styledPages[index]!.top + styledPages[index]!.height}px`, left: styledPages[index]!.x, width: styledPages[index]!.width }}
                    data-page-label={copy.page(firstPageNumber + index)}
                  />
                );
              })}
            </div>
            </>
          ) : null}

          <div
            ref={contentRef}
            className={`publication-document-content publication-document-content--${viewMode}`}
            style={contentStyle}
          >
            <header className="publication-document-front-matter">
              <AutoGrowPublicationField
                className="publication-document-title"
                layoutKey={paragraphStyleCss}
                value={manuscript.title}
                ariaLabel={copy.title}
                placeholder={copy.title}
                onChange={setTitle}
              />
              <AutoGrowPublicationField
                className="publication-document-subtitle"
                layoutKey={paragraphStyleCss}
                value={manuscript.subtitle ?? ''}
                ariaLabel={copy.subtitle}
                placeholder={copy.subtitle}
                onChange={stageSubtitleChange}
              />
              {contributors.length ? (
                <p className="publication-document-authors">
                  {contributors.map((contributor, contributorIndex) => (
                    <span className="publication-document-author" key={contributor.contributionId}>
                      {contributorNameParts(contributor).map((part, partIndex) => (
                        <span
                          className={
                            part.kind === 'given'
                              ? 'publication-document-author-given-name'
                              : part.kind === 'family'
                                ? 'publication-document-author-family-name'
                                : 'publication-document-author-literal-name'
                          }
                          key={`${part.kind}-${partIndex}`}
                        >
                          {partIndex > 0 ? ' ' : ''}
                          {part.text}
                        </span>
                      ))}
                      {contributorIndex < contributors.length - 1 ? ', ' : ''}
                    </span>
                  ))}
                </p>
              ) : null}
              <AutoGrowPublicationField
                className="publication-document-motto"
                layoutKey={paragraphStyleCss}
                value={manuscript.motto ?? ''}
                ariaLabel={copy.motto}
                placeholder={copy.motto}
                onChange={stageMottoChange}
              />
              <AutoGrowPublicationField
                className="publication-document-abstract"
                layoutKey={paragraphStyleCss}
                value={manuscript.abstract ?? ''}
                ariaLabel={copy.abstract}
                placeholder={copy.abstract}
                onChange={setAbstract}
              />
              {manuscript.keywords.length ? <div className="publication-document-keywords">{manuscript.keywords.join(' · ')}</div> : null}
            </header>

            {manuscript.sections.length ? (
              <div className={`publication-document-body${sharing && sharedOwners && sharedOwners.length > 1 ? ' publication-document-body--shared-volume' : ''}`} aria-label={copy.body}>
                {viewMode === 'html' ? (
                  <PublicationHtmlSectionsEditor
                    locale={locale}
                    documentOwner={!previewOnly && compatibleOwners && sharedOwners?.length === 1
                      && sharedOwners[0]?.scope?.kind === 'document' ? sharedOwners[0] : null}
                    sharedOwners={htmlOwners}
                    sharedConfiguration={sharedConfiguration}
                    sections={manuscript.sections}
                    sectionNumbers={sectionNumbers}
                    paragraphStyleNextById={paragraphStyleNextById}
                    defaultParagraphStyleId={style.paragraphStyles.defaultStyleId}
                    manuscriptLanguage={manuscript.locale}
                    editable={active && !previewOnly && !presentation}
                    onProofingSelection={onProofingSelection}
                  />
                ) : (
                  sharing && sharedSurface && sharedOwners ? sharedOwners.map(owner => <SharedStudyProjectionSlot key={owner.blockId} surface={sharedSurface} owner={owner} configuration={sharedConfiguration} />) : <TablePaginationContext.Provider value={activeFlowBreaks}>
                    <BlockEditor
                      blockId={`omi-publication-document-${manuscript.id}`}
                      blockType="manuscript"
                      editable={active && !previewOnly && !presentation}
                      suspendExternalUpdates={!active}
                      content={document.content}
                      onUpdate={updateDocument}
                      manuscriptLanguage={manuscript.locale}
                      className="publication-layout-document-editor"
                      continuous
                      proofingMode="publication"
                      publicationCorrections={publicationCorrections}
                      publicationFlowBreaks={textFlowBreaks}
                      onProofingSelection={onProofingSelection}
                    />
                  </TablePaginationContext.Provider>
                )}
              </div>
            ) : (
              <p className="publication-document-empty">{copy.empty}</p>
            )}

            {viewMode === 'html' && semanticNotes.length ? (
              <section
                className="publication-document-notes publication-document-html-notes"
                role="doc-endnotes"
                aria-labelledby={`${canvasId}-notes-heading`}
              >
                <h2 id={`${canvasId}-notes-heading`}>{copy.notes}</h2>
                <ol>
                  {semanticNotes.map((annotation) => (
                    <li
                      id={`${canvasId}-note-${annotation.id}`}
                      role="doc-endnote"
                      value={annotation.label}
                      key={annotation.id}
                    >
                      <span className="omi-publication-note-body" dangerouslySetInnerHTML={{ __html: annotation.html }} />
                    </li>
                  ))}
                </ol>
              </section>
            ) : viewMode === 'print' && endnotes.length ? (
              <section className="publication-document-notes" aria-label={copy.notes}>
                <ol>
                  {endnotes.map((annotation) => (
                    <li key={annotation.id} value={annotation.label}><span className="omi-publication-note-body" dangerouslySetInnerHTML={{ __html: annotation.html }} /></li>
                  ))}
                </ol>
              </section>
            ) : null}
          </div>
          {viewMode === 'print' ? (
            <div ref={noteMeasureRef} className="publication-page-footnotes publication-page-footnotes--measure" aria-hidden="true" style={{ width: contentWidth }}>
              {notes.map((note) => (
                <div data-publication-note-id={note.id} key={note.id} style={{ display: 'flow-root' }}>
                  <div className="publication-page-note">
                    <span className="publication-page-note-label">{note.label}</span><span className="omi-publication-note-body" dangerouslySetInnerHTML={{ __html: note.html }} />
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {printedFootnotes}
        </article>
      </div>
    </section>
    </PublicationPreviewContext.Provider>
  );
});


function AutoGrowPublicationField({
  className,
  layoutKey,
  value,
  ariaLabel,
  placeholder,
  onChange,
}: {
  className: string;
  layoutKey: string;
  value: string;
  ariaLabel: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const previewOnly = useContext(PublicationPreviewContext);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    resizePublicationFields([element]);
  }, [value, layoutKey, previewOnly]);

  function handleChange(event: ChangeEvent<HTMLTextAreaElement>): void {
    onChange(event.target.value.replace(/[\r\n]+/g, ' '));
  }

  if (previewOnly) return value ? <div className={className}>{value}</div> : null;

  return (
    <textarea
      ref={ref}
      className={className}
      rows={1}
      value={value}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onChange={handleChange}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.preventDefault();
      }}
    />
  );
}

function resizePublicationFields(fields: HTMLTextAreaElement[]): void {
  // Reset together so shrinking fields can reflow in the same layout pass.
  for (const field of fields) field.style.height = 'auto';
  const heights = fields.map(field => field.scrollHeight);
  fields.forEach((field, index) => { field.style.height = `${heights[index]}px`; });
}

function parseZoom(value: string): PublicationZoom {
  if (value === '50' || value === '75' || value === '100') return Number(value) as PublicationZoom;
  return 'fit';
}

function positive(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && Number(value) > 0 ? Number(value) : fallback;
}

function nonNegative(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && Number(value) >= 0 ? Number(value) : fallback;
}

function renderRunningLine(template: string, values: Record<string, string>) {
  const tokens = normalizeRunningShortcodes(template).split(/(\{\{(?:article-doi|issue-doi)\}\})/);
  if (tokens.length === 1) return fillRunningHeaderTemplate(template, values);
  return tokens.map((part, i) => {
    if (i % 2 === 0) return part.replace(/\{\{([a-zA-Z][a-zA-Z0-9-]*)\}\}/g, (_, key: string) => Object.hasOwn(values, key) ? values[key]! : '');
    const id = values[part.slice(2, -2)] ?? '';
    const href = publicationDoiUrl(id);
    return href ? <a key={i} href={href} target="_blank" rel="noopener noreferrer">{id}</a> : id;
  });
}

function fillRunningHeaderTemplate(
  template: string,
  values: Record<string, string>,
): string {
  return normalizeRunningShortcodes(template)
    .replace(/\{\{([a-zA-Z][a-zA-Z0-9-]*)\}\}/g, (_match, key: string) => Object.hasOwn(values, key) ? values[key]! : '')
    .replace(/\s*\/\s*(?=\()/g, ' ')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function shorten(value: string, maximumLength: number): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maximumLength) return normalized;
  return `${normalized.slice(0, Math.max(1, maximumLength - 1)).trimEnd()}…`;
}

interface PublicationFlowElement {
  element: HTMLElement;
  selector: string;
}

function publicationFlowBlockId(element: HTMLElement): string | undefined {
  return element.dataset.blockId ?? element.querySelector<HTMLElement>('[data-block-id]')?.dataset.blockId;
}

function publicationEditorBlockSelector(element: HTMLElement, index: number): string {
  const id = element.dataset.blockId;
  return id ? `.omi-continuous-tiptap-editor > [data-block-id=${cssStringLiteral(id)}]`
    : `.omi-continuous-tiptap-editor > :nth-child(${index + 1})`;
}

function collectPublicationFlowElements(root: HTMLElement): PublicationFlowElement[] {
  const flow: PublicationFlowElement[] = [];
  const frontMatter = directChild(root, 'publication-document-front-matter');
  if (frontMatter) {
    flow.push({ element: frontMatter, selector: '.publication-document-front-matter' });
  }

  for (const editor of root.querySelectorAll<HTMLElement>('.omi-continuous-tiptap-editor')) {
    Array.from(editor.children).forEach((child, index) => {
      if (!(child instanceof HTMLElement)) return;
      flow.push({
        element: child,
        selector: publicationEditorBlockSelector(child, index),
      });
    });
  }

  const empty = directChild(root, 'publication-document-empty');
  if (empty) {
    flow.push({ element: empty, selector: '.publication-document-empty' });
  }
  const notes = directChild(root, 'publication-document-notes');
  if (notes) {
    flow.push({ element: notes, selector: '.publication-document-notes' });
  }

  return flow.sort(
    (left, right) => offsetTopWithin(left.element, root) - offsetTopWithin(right.element, root),
  );
}

function directChild(root: HTMLElement, className: string): HTMLElement | undefined {
  return Array.from(root.children).find(
    (child): child is HTMLElement => child instanceof HTMLElement && child.classList.contains(className),
  );
}

function offsetTopWithin(element: HTMLElement, root: HTMLElement): number {
  let top = 0;
  let current: HTMLElement | null = element;

  while (current && current !== root) {
    top += current.offsetTop;
    current = current.offsetParent instanceof HTMLElement ? current.offsetParent : null;
  }

  return current === root ? top : element.offsetTop;
}

function isSplittablePublicationParagraph(element: HTMLElement): boolean {
  return (element.tagName === 'P' || element.tagName === 'BLOCKQUOTE')
    && Boolean(element.closest('.omi-continuous-tiptap-editor'));
}

/** Only our screen-only decorations may interrupt otherwise plain text.
 * Formatting, hard breaks, notes, inline media and other nodes stay on the
 * conservative measurement path. No DOM geometry reads are needed here. */
function plainPublicationProjectionText(element: HTMLElement): string | undefined {
  if (element.tagName !== 'P' && element.tagName !== 'BLOCKQUOTE') return undefined;
  for (const child of element.querySelectorAll('*')) {
    if (child.matches('span.omi-publication-flow-break, img.ProseMirror-separator') && !child.textContent) continue;
    if (child.matches('span.omi-publication-spread-continuation') && child.classList.length === 1
      && Array.from(child.attributes).every(attribute => attribute.name === 'class' || attribute.name === 'style')) continue;
    return undefined;
  }
  return element.textContent ?? '';
}

/** Use rows as screen pagination units. Subtract prior presentation spacers
 * before measuring, so repeated layout passes converge without changing data. */
function measurePublicationTableRows(table: HTMLTableElement, elementRect: Pick<DOMRect, 'top' | 'height'>): PublicationFlowLine[] {
  const spacers = measurePublicationSpacers(table.querySelectorAll<HTMLElement>('.omi-table-page-break'));
  const rows = Array.from(table.rows).filter((row) => !row.classList.contains('omi-table-page-break'));
  const naturalTop = (top: number) => top - elementRect.top - spacers.heightBefore(top);
  const height = elementRect.height - spacers.totalHeight;
  const lines = rows.map((row, index) => {
    const rect = row.getBoundingClientRect();
    const top = index === 0 ? 0 : naturalTop(rect.top);
    const bottom = naturalTop(rect.bottom);
    return { textOffset: index, top, height: Math.max(0, bottom - top) };
  });
  const lastRow = lines.at(-1);
  const bottom = lastRow ? lastRow.top + lastRow.height : 0;
  // Editing controls are independent of the final data row. Keeping them in
  // that row's unit could make it taller than a page at smaller zoom settings.
  if (height > bottom) lines.push({ textOffset: rows.length, top: bottom, height: height - bottom });
  return lines;
}

function measurePublicationLines(
  element: HTMLElement,
  elementRect: Pick<DOMRect, 'top' | 'height'>,
  existingBreaks: ReturnType<typeof measurePublicationSpacers>,
  range: Range,
): PublicationFlowLine[] {
  const ownerDocument = element.ownerDocument;
  const runs: Array<{ node: Text; start: number }> = [];
  let textOffset = 0;
  let text = '';

  const visit = (node: Node): void => {
    if (node instanceof HTMLElement) {
      if (
        node.dataset.publicationFlowBreak
        || node.classList.contains('omi-publication-correction')
        || node.contentEditable === 'false'
      ) return;
      if (node.tagName === 'BR') {
        textOffset += 1;
        text += '\n';
        return;
      }
    }
    if (node.nodeType === Node.TEXT_NODE) {
      const textNode = node as Text;
      if (textNode.data.length) {
        runs.push({ node: textNode, start: textOffset });
        textOffset += textNode.data.length;
        text += textNode.data;
      }
      return;
    }
    node.childNodes.forEach(visit);
  };
  element.childNodes.forEach(visit);

  const measured: PublicationFlowLine[] = [];
  for (const run of runs) {
    range.selectNodeContents(run.node);
    const rects = Array.from(range.getClientRects()).filter(
      (rect) => rect.height > 0.5 && rect.width > 0.01,
    );
    const lineRects = rects.filter((rect, index) => (
      index === 0 || Math.abs(rect.top - rects[index - 1]!.top) > 0.5
    ));
    for (const rect of lineRects) {
      const localOffset = firstTextOffsetAtVerticalPosition(
        range,
        run.node,
        rect.top,
      );
      measured.push({
        textOffset: run.start + localOffset,
        top: Math.max(
          0,
          rect.top - elementRect.top - existingBreaks.heightBefore(rect.top),
        ),
        height: rect.height,
      });
    }
  }

  const lineHeight = Number.parseFloat(ownerDocument.defaultView?.getComputedStyle(element).lineHeight ?? '');
  const lines = coalescePublicationTextLines(measured, text, lineHeight);
  if (lines.length) return lines;
  return [{
    textOffset: 0,
    top: 0,
    height: Number.isFinite(lineHeight) && lineHeight > 0
      ? lineHeight
      : Math.max(
          0,
          elementRect.height - existingBreaks.totalHeight,
        ),
  }];
}

function firstTextOffsetAtVerticalPosition(
  range: Range,
  textNode: Text,
  targetTop: number,
): number {
  let lower = 0;
  let upper = textNode.data.length;
  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2);
    const top = textCharacterTop(range, textNode, middle);
    if (top < targetTop - 0.5) lower = middle + 1;
    else upper = middle;
  }
  return Math.max(0, Math.min(textNode.data.length, lower));
}

function textCharacterTop(
  range: Range,
  textNode: Text,
  offset: number,
): number {
  if (!textNode.data.length) return 0;
  const start = Math.max(0, Math.min(textNode.data.length - 1, offset));
  range.setStart(textNode, start);
  range.setEnd(textNode, start + 1);
  const rect = range.getClientRects()[0] ?? range.getBoundingClientRect();
  return Number.isFinite(rect.top) ? rect.top : 0;
}

function publicationFlowBreaksEqual(
  left: readonly OmiPublicationFlowBreak[],
  right: readonly OmiPublicationFlowBreak[],
): boolean {
  return left.length === right.length && left.every((item, index) => {
    const other = right[index];
    return other?.targetBlockId === item.targetBlockId
      && other.textOffset === item.textOffset
      && Math.abs(other.height - item.height) < 0.01
      && other.shiftX === item.shiftX && other.shiftY === item.shiftY;
  });
}

function buildLiveSectionLayoutCss(
  canvasId: string,
  sections: readonly OmiSection[],
  scale: number,
): string {
  const editor = `#${canvasId} .omi-continuous-tiptap-editor`;
  return sections.map((section) => {
    const firstTabStopMm = section.layout?.tabStopsMm?.[0] ?? 12.5;
    const tabSize = Math.max(2.5, firstTabStopMm) * PIXELS_PER_MM * scale;
    const selector = `${editor} > [data-section-id=${cssStringLiteral(section.id)}]`;
    return `${selector} { tab-size: ${cssPixel(tabSize)}; white-space: pre-wrap; }`;
  }).join('\n');
}

function buildLiveParagraphStyleCss(
  canvasId: string,
  style: PublicationStyle,
  scale: number,
  viewMode: PublicationDocumentViewMode,
): string {
  return style.paragraphStyles.items.filter((item) => item.role !== 'citation' && item.role !== 'note-citation').map((definition) => {
    const resolved = resolvePublicationParagraphStyle(style, definition.id);
    const editor = `#${canvasId} .omi-continuous-tiptap-editor`;
    const assignedSelector = `${editor} > [data-paragraph-style-id=${cssStringLiteral(definition.id)}]`;
    const selector = definition.id === style.paragraphStyles.defaultStyleId
      ? `${assignedSelector}, ${editor} > :is(p, blockquote, ul, ol, pre):not([data-paragraph-style-id])`
      : assignedSelector;
    const hyphenation = viewMode === 'print' && resolved.hyphenation ? 'auto' : 'none';
    return `${selector} { font-family: ${cssStringLiteral(resolved.fontFamily)}, ${cssStringLiteral(style.fonts.body.fallback)}; --omi-publication-primary-font: ${cssStringLiteral(resolved.fontFamily)}; font-size: ${cssPixel(resolved.fontSize * PIXELS_PER_POINT * scale)}; line-height: ${cssPixel(resolved.lineHeight * PIXELS_PER_POINT * scale)}; font-weight: ${resolved.fontWeight}; font-style: ${resolved.fontStyle}; ${resolved.language ? `-webkit-locale:${cssStringLiteral(resolved.language)};` : ''} text-align: ${viewMode === 'html' && resolved.alignment === 'justify' ? 'left' : resolved.alignment}; text-indent: ${cssPixel(resolved.firstLineIndent * PIXELS_PER_MM * scale)}; margin-top: ${cssPixel(resolved.spaceBefore * PIXELS_PER_POINT * scale)}; margin-bottom: ${cssPixel(resolved.spaceAfter * PIXELS_PER_POINT * scale)}; margin-left: ${cssPixel(resolved.leftIndent * PIXELS_PER_MM * scale)}; margin-right: ${cssPixel(resolved.rightIndent * PIXELS_PER_MM * scale)}; -webkit-hyphens: ${hyphenation}; hyphens: ${hyphenation}; widows: ${Math.max(1, Math.trunc(resolved.widows))}; orphans: ${Math.max(1, Math.trunc(resolved.orphans))}; }`;
  }).join('\n');
}

function buildPaginationCss({
  projectionRules,
  canvasId,
  flow,
  placements,
  firstPageNumber,
  mirroredMargins,
  innerMargin,
  outerMargin,
  firstPageLeftMargin,
  styledPageGeometry,
  sheetPositions,
  scale,
}: {
  projectionRules: Map<string, string>;
  canvasId: string;
  flow: readonly PublicationFlowElement[];
  placements: readonly { pageIndex: number; translateY: number }[];
  firstPageNumber: number;
  mirroredMargins: boolean;
  innerMargin: number;
  outerMargin: number;
  firstPageLeftMargin: number;
  styledPageGeometry?: ReturnType<typeof canvasPageGeometry>[];
  sheetPositions?: PublicationSheetPosition[];
  scale: number;
}): string {
  return flow.map((block, index) => {
    const placement = placements[index];
    if (!placement) return '';
    const pageNumber = firstPageNumber + placement.pageIndex;
    const pageLeftMargin = mirroredMargins && pageNumber % 2 === 0
      ? outerMargin
      : innerMargin;
    const geometry = styledPageGeometry?.[placement.pageIndex];
    const sheet = sheetPositions?.[placement.pageIndex];
    const translateX = (sheet?.x ?? 0) + (geometry?.left ?? pageLeftMargin) - firstPageLeftMargin;
    const translateY = placement.translateY + (sheet ? sheet.top - sheet.flowTop : 0);
    const computed = geometry ? block.element.ownerDocument.defaultView?.getComputedStyle(block.element) : undefined;
    const horizontalMargins = (parseFloat(computed?.marginLeft ?? '0') || 0) + (parseFloat(computed?.marginRight ?? '0') || 0);
    const blockWidth = geometry ? Math.max(1, geometry.bodyWidth - horizontalMargins) : 0;
    // Keep the assigned master width in scaled points, so a zoom render cannot
    // measure new font sizes against the previous pagination's pixel width.
    const widthPoints = blockWidth / (PIXELS_PER_POINT * scale);
    const rule = `translate: ${cssPixel(translateX)} ${cssPixel(translateY)}; ${geometry ? `width:calc(var(--omi-publication-point) * ${widthPoints});max-width:none;box-sizing:border-box;` : ''}`;
    projectionRules.set(block.selector, rule);
    return `#${canvasId} ${block.selector} { ${rule} }`;
  }).filter(Boolean).join('\n');
}

function roundedProjectionPixel(value: number): number {
  return Math.abs(value) < 0.005 ? 0 : Math.round(value * 100) / 100;
}

function cssPixel(value: number): string {
  return `${roundedProjectionPixel(value)}px`;
}

function canvasCopy(locale: string): PublicationCanvasCopy {
  const catalogCopy = getCatalogSurface(locale, 'interface', 'publicationCanvas');
  if (catalogCopy) {
    return {
      ...catalogCopy,
      pages: (count: number) => interpolateCatalogTranslation(catalogCopy.pages, { count }),
      page: (number: number) => interpolateCatalogTranslation(catalogCopy.page, { number }),
    };
  }

  if (locale === 'hu') {
    return {
      editor: 'Kiadványszerkesztő',
      printDescription: 'A kézirat tartalma és a nyomtatási stílus ugyanazon a szerkeszthető oldalon látható.',
      htmlDescription: 'A szemantikus HTML5-kiadvány folyamatos, reszponzív nézete közvetlenül szerkeszthető.',
      view: 'Vizuális szerkesztő nézete',
      printLayout: 'Nyomtatási elrendezés',
      htmlLayout: 'HTML5 vizuális szerkesztő',
      responsiveWidth: 'Reszponzív szélesség',
      zoom: 'Nagyítás',
      fit: 'Oldalszélesség',
      pages: (count) => `${count} becsült oldal`,
      preparing: 'Kiadvány előkészítése…',
      page: (number) => `${number}. oldal`,
      title: 'Dokumentum címe',
      subtitle: 'Alcím',
      motto: 'Mottó',
      abstract: 'Absztrakt',
      body: 'Szerkeszthető kiadványszöveg',
      notes: 'Jegyzetek',
      empty: 'A dokumentum még nem tartalmaz törzsszöveget.',
    };
  }
  if (locale === 'de') {
    return {
      editor: 'Publikationseditor',
      printDescription: 'Manuskriptinhalt und Druckstil erscheinen gemeinsam auf einer bearbeitbaren Seite.',
      htmlDescription: 'Die fortlaufende, responsive Ansicht der semantischen HTML5-Publikation ist direkt bearbeitbar.',
      view: 'Ansicht des visuellen Editors',
      printLayout: 'Drucklayout',
      htmlLayout: 'Visueller HTML5-Editor',
      responsiveWidth: 'Responsive Breite',
      zoom: 'Zoom',
      fit: 'Seitenbreite',
      pages: (count) => `${count} geschätzte Seite${count === 1 ? '' : 'n'}`,
      preparing: 'Publikation wird vorbereitet…',
      page: (number) => `Seite ${number}`,
      title: 'Dokumenttitel',
      subtitle: 'Untertitel',
      motto: 'Motto',
      abstract: 'Zusammenfassung',
      body: 'Bearbeitbarer Publikationstext',
      notes: 'Anmerkungen',
      empty: 'Das Dokument enthält noch keinen Fließtext.',
    };
  }
  return {
    editor: 'Publication editor',
    printDescription: 'Manuscript content and print styling appear together on the same editable page.',
    htmlDescription: 'The continuous, responsive semantic HTML5 publication view is directly editable.',
    view: 'Visual editor view',
    printLayout: 'Print layout',
    htmlLayout: 'HTML5 visual editor',
    responsiveWidth: 'Responsive width',
    zoom: 'Zoom',
    fit: 'Fit width',
    pages: (count) => `${count} estimated page${count === 1 ? '' : 's'}`,
    preparing: 'Preparing publication…',
    page: (number) => `Page ${number}`,
    title: 'Document title',
    subtitle: 'Subtitle',
    motto: 'Motto',
    abstract: 'Abstract',
    body: 'Editable publication text',
    notes: 'Notes',
    empty: 'The document does not yet contain body text.',
  };
}

/** Relative to the block's starting sheet, including mirrored inside margins. */
function continuationProjection(geometry: ReturnType<typeof canvasPageGeometry>[], sheets: PublicationSheetPosition[], from: number, to: number) {
  const start = sheets[from]!, end = sheets[to]!;
  return { shiftX: roundedProjectionPixel(end.x + geometry[to]!.left - start.x - geometry[from]!.left),
    shiftY: roundedProjectionPixel(end.top - end.flowTop - (start.top - start.flowTop)) };
}
