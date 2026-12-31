import type {
  OmiAgent,
  OmiContribution,
} from '../model/identity';
import type { OmiTombstone } from '../model/tombstone';
import type { OmiManuscriptSchemaUri } from '../model/omiFormatConstants';
import type {
  OmiRevisionHistory,
  RevisionId,
} from '../model/versioning';

export type OmiLocale = 'hu' | 'en' | 'de' | string;

export type OmiSectionNumberingStyle =
  | 'none'
  | 'decimal'
  | 'upper-roman'
  | 'lower-roman'
  | 'upper-alpha'
  | 'lower-alpha';

/**
 * Built-in CSL-oriented presentation profiles available in Studio.
 *
 * This is a manuscript presentation preference, not bibliographic metadata.
 * A later publication profile may override it without rewriting citation
 * occurrences or reference records.
 */
export type OmiCitationStyleId =
  | 'apa-7'
  | 'chicago-author-date'
  | 'chicago-notes-bibliography'
  | 'mla-9'
  | 'iso-690';

export interface OmiIdentifier {
  type: 'omi' | 'doi' | 'orcid' | 'isbn' | 'issn' | 'uri' | string;
  value: string;
}

/**
 * Legacy embedded person representation.
 *
 * New documents use OmiAgent and OmiContribution. This interface remains
 * an internal compatibility shape and is never emitted by canonical OMI JSON.
 */
export interface OmiPerson {
  id: string;
  givenName: string;
  familyName: string;
  affiliation?: string;
  identifiers?: OmiIdentifier[];
}

export interface OmiAnnotation {
  id: string;
  type: 'note' | 'comment' | 'editorial' | 'semantic' | string;

  /**
   * Studio note subtype. Kept optional so older annotation payloads remain
   * importable while the OMI-SPEC-130 model evolves.
   */
  noteKind?: 'footnote' | 'endnote' | 'author-note';
  /** Explicit source custom reference; does not consume a numbered note. */
  noteCustomMark?: '*';
  /** Literal footnote label. Leaves the automatic counter unchanged. */
  noteExplicitNumber?: number;

  /**
   * Stable semantic anchor carried by the inline Tiptap note marker.
   */
  anchorId?: string;

  targetBlockId: string;
  targetText?: string;
  body: string;
  renderingHint: 'footnote' | 'endnote' | 'margin' | 'popup' | 'hidden';
  creatorAgentId?: string;
  createdAt?: string;
  modifiedAt?: string;

  /** Optional threaded-proofing metadata for comments and editorial notes. */
  status?: 'open' | 'resolved';
  /** Private parent comment for a reply imported from a Word thread. */
  replyToCommentId?: string;
  visibility?: 'author_and_editor' | 'editor_only';
  targetRange?: {
    from: number;
    to: number;
  };
  resolvedAt?: string;
}

export type OmiProofingChangeStatus = 'pending' | 'accepted' | 'rejected';

/**
 * One reviewable text replacement captured while change tracking is active.
 *
 * The live manuscript contains `after`; rejecting the change restores
 * `before`. Keeping the raw Tiptap payload preserves inline scholarly marks.
 */
export interface OmiProofingChange {
  id: string;
  targetBlockId: string;
  before: string;
  after: string;
  status: OmiProofingChangeStatus;
  actorAgentId?: string;
  createdAt: string;
  modifiedAt: string;
}

// A portable annotation must refer to a real block. Keep unmatched Word
// comments in proofing until the editor explicitly assigns a selection.
export type PendingProofingComment = Omit<OmiAnnotation, 'targetBlockId' | 'targetRange'> & {
  type: 'comment';
  anchorStatus: 'unresolved';
  sourceBlockId?: string;
};

export interface OmiProofingState {
  pendingComments?: PendingProofingComment[];
  trackChanges: boolean;
  changes: OmiProofingChange[];
}

export type OmiPublicationCorrectionKind =
  | 'discretionary-hyphen'
  | 'nonbreaking'
  | 'forced-line-break'
  | 'page-break-before'
  | 'keep-together'
  | 'keep-with-next';

/**
 * Non-destructive publication correction layered over canonical manuscript
 * text. Text offsets use UTF-16 code units, matching JavaScript and ProseMirror
 * string positions in the addressed block.
 */
export interface OmiPublicationCorrection {
  id: string;
  targetBlockId: string;
  kind: OmiPublicationCorrectionKind;
  from?: number;
  to?: number;
  sourceText?: string;
  createdAt: string;
  modifiedAt: string;
  creatorAgentId?: string;
}

export type OmiBibliographicResourceType =
  | 'journal-article'
  | 'book'
  | 'book-chapter'
  | 'conference-paper'
  | 'thesis'
  | 'dissertation'
  | 'report'
  | 'preprint'
  | 'dataset'
  | 'software'
  | 'standard'
  | 'archival-source'
  | 'manuscript'
  | 'web-page'
  | string;

export type OmiBibliographicContributorRole =
  | 'author'
  | 'editor'
  | 'translator'
  | 'compiler'
  | 'contributor'
  | string;

export interface OmiBibliographicContributor {
  id: string;
  role: OmiBibliographicContributorRole;
  givenName?: string;
  familyName?: string;
  literalName?: string;
}

export interface OmiBibliographicIdentifier {
  scheme: 'doi' | 'isbn' | 'issn' | 'pmid' | 'arxiv' | 'url' | string;
  value: string;
}

export type OmiBibliographicRecordStatus =
  | 'unresolved'
  | 'provisional'
  | 'resolved'
  | 'verified'
  | 'conflicted'
  | 'deprecated';

/**
 * Portable OMI-SPEC-220 bibliographic record.
 *
 * The record describes the cited work once. Individual acts of citing it are
 * represented separately by OmiCitation objects.
 */
export interface OmiBibliographicRecord {
  id: string;
  type: OmiBibliographicResourceType;
  title: string;
  subtitle?: string;
  contributors: OmiBibliographicContributor[];
  containerTitle?: string;
  issued?: string;
  publisher?: string;
  place?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  language?: string;
  identifiers: OmiBibliographicIdentifier[];
  url?: string;
  accessed?: string;
  status: OmiBibliographicRecordStatus;
  createdAt?: string;
  modifiedAt?: string;
}

export type OmiCitationLocatorType =
  | 'page'
  | 'page-range'
  | 'chapter'
  | 'section'
  | 'paragraph'
  | 'figure'
  | 'table'
  | 'folio'
  | 'line'
  | 'timestamp'
  | string;

export interface OmiCitationLocator {
  type: OmiCitationLocatorType;
  value: string;
}

export type OmiCitationMode =
  | 'parenthetical'
  | 'narrative'
  | 'note'
  | 'bibliography-only'
  | string;

/**
 * OMI-SPEC-210 citation occurrence.
 *
 * The complete bibliographic metadata is never duplicated here. `target`
 * references one record in manuscript.bibliographicRecords.
 */
export interface OmiCitation {
  id: string;
  target: string;
  anchorId: string;
  targetBlockId: string;

  /**
   * Optional semantic cluster membership. Citations in the same cluster share
   * one inline anchor while retaining independent target/locator semantics.
   */
  clusterId?: string;

  locator?: OmiCitationLocator;
  prefix?: string;
  suffix?: string;
  mode?: OmiCitationMode;
  intent?: string;
  createdAt?: string;
  modifiedAt?: string;

  /**
   * Deprecated pre-OMI-SPEC-210 compatibility fields. New citations must not
   * use these as their authoritative representation.
   */
  citationKey?: string;
  label?: string;
  sourceType?: string;
  issued?: string;
}

/**
 * Ordered group of citation occurrences rendered at one stable text anchor.
 *
 * The cluster does not duplicate bibliographic metadata. Its ordered
 * `citationIds` array only groups independent OmiCitation occurrences.
 */
export interface OmiCitationCluster {
  id: string;
  anchorId: string;
  targetBlockId: string;
  citationIds: string[];
  createdAt?: string;
  modifiedAt?: string;
}

/** Addressable manuscript object classes supported by semantic xrefs. */
export type OmiCrossReferenceTargetKind =
  | 'section'
  | 'figure'
  | 'table'
  | 'chart'
  | 'equation'
  | 'bookmark';

/** Presentation form of one semantic internal reference. */
export type OmiCrossReferenceDisplayStyle =
  | 'label-number'
  | 'number'
  | 'title'
  | 'label-number-title';

/**
 * Visual-object numbering can run through the whole manuscript or restart in
 * every top-level section. The target object's semantic identity is unchanged.
 */
export type OmiCrossReferenceNumbering = 'document' | 'section';

/**
 * Semantic internal reference to an addressable manuscript object.
 *
 * `targetId` is authoritative. The human-readable number and label are always
 * derived from current document order and rendering preferences.
 */
export interface OmiCrossReference {
  id: string;
  anchorId: string;
  /** Text block that currently carries the inline xref marker. */
  sourceBlockId: string;
  /** Stable section, visual-block, or named-bookmark identifier. */
  targetId: string;
  targetKind: OmiCrossReferenceTargetKind;
  displayStyle: OmiCrossReferenceDisplayStyle;
  /** Native Word REF/PAGEREF semantics and cached display fallback. */
  wordField?: import('../model/wordCrossReference').WordCrossReferenceField;
  createdAt?: string;
  modifiedAt?: string;
}

export type OmiSourceAttributionStatus = 'machine-inferred' | 'author-declared' | 'author-confirmed';

export interface OmiSourceAttribution {
  id: string;
  sourceObjectId: string;
  targetBibliographicRecordId: string;
  predicate: 'prov:wasDerivedFrom';
  role?: string;
  locator?: OmiCitationLocator;
  assertionStatus: OmiSourceAttributionStatus;
  createdAt?: string;
  modifiedAt?: string;
}

export interface OmiImportProvenance {
  sourceFormat:
    | 'image'
    | 'csv'
    | 'tsv'
    | 'html'
    | 'xlsx'
    | 'docx'
    | 'clipboard'
    | string;
  fileName?: string;
  importedAt: string;
  sourcePart?: string;
}

/** Semantic rich text with independent graphical presentation, in CSS pixels. */
export interface OmiTextBox {
  id: string;
  /** Versioned portable profile; absent means the pre-profile Studio import form. */
  contentProfile?: string;
  extensions?: Record<string, unknown>;
  content: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  background?: string;
  padding?: [number, number, number, number];
  verticalAlign?: 'top' | 'center' | 'bottom';
}
export interface OmiTextBoxBlockData {
  kind: 'text-box';
  textBox: OmiTextBox;
  caption?: string;
  provenance?: OmiImportProvenance;
}

export interface OmiImageBlockData {
  /** Optional editable data for this SVG figure, addressed by its manuscript block ID. */
  researchNetwork?: import('../modules/genealogy/model').GraphWorkspace;
  kind: 'image';
  /** Portable alpha representation. Future OMI containers may externalize it. */
  src: string;
  mediaType: string;
  fileName?: string;
  alt: string;
  caption?: string;
  width?: number;
  height?: number;
  textBoxes?: OmiTextBox[];
  wordPicture?: import('../model/wordPictureLayout').WordPictureLayout;
  /** Original raster and reproducible local edits; the active asset contains the rendered result. */
  imageEditing?: import('../model/imageEditing').ImageEditingState;
  provenance?: OmiImportProvenance;
}

export type OmiTableCellSide = 'top' | 'right' | 'bottom' | 'left';
export interface OmiTableCellBorder {
  style: 'none' | 'solid' | 'dashed' | 'dotted' | 'double';
  widthPt?: number;
  color?: string;
}

export interface OmiTableCellFormat {
  textRotation?: -90 | 0 | 90 | 180;
  textDirection?: 'auto' | 'ltr' | 'rtl';
  horizontalAlign?: 'left' | 'center' | 'right' | 'justify';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  /** Explicit solid RGB cell background, independent of character highlighting. */
  backgroundColor?: string;
  /** Physical sides, in typographic points; missing sides inherit. */
  borders?: Partial<Record<OmiTableCellSide,OmiTableCellBorder>>;
  paddingPt?: Partial<Record<OmiTableCellSide,number>>;
}

export interface OmiTableCellMerge {
  row: number;
  column: number;
  rowSpan: number;
  colSpan: number;
}

export type OmiTableRowSplitPolicy = 'keep' | 'allow';

export type OmiTableRowHeight = {mode:'auto'} | {mode:'minimum'|'exact';heightPt:number};

export interface OmiResultChange {
  actor: string;
  at: string;
  action: 'created' | 'updated' | 'restored';
}

/** Editor-only provenance. No source text, console input or machine identifiers. */
export interface OmiCodeRun {
  at: string;
  entry: string;
  language: string;
  runtime: string;
  digest: string;
  inputs: { path: string; digest: string }[];
  packages: string[];
  parameters?: string;
}

export interface OmiFunctionPlot {
  expressions: string[];
  xMin: number;
  xMax: number;
  yMin?: number;
  yMax?: number;
  xLabel?: string;
  yLabel?: string;
}

export interface OmiResultVersion {
  functionPlot?: OmiFunctionPlot;
  cells: string[][];
  sourceCodeDigest?: string;
  /** Editor-only import keys used for dependency freshness. */
  sourceCodeInputs?: string[];
  sourceCodeRun?: OmiCodeRun;
  change?: OmiResultChange;
}

/** Editor-only snapshots, newest first. Old results may predate attribution. */
export interface OmiResultHistory {
  current?: OmiResultChange;
  previous: OmiResultVersion[];
}

export interface OmiTableBlockData {
  kind: 'table';
  /** Optional manuscript code block for user-confirmed refresh suggestions. */
  sourceCodeBlockId?: string;
  /** SHA-256 of the applied language and code. "linked:" denotes an unverified manual link. */
  sourceCodeDigest?: string;
  /** Editor-only import keys used for dependency freshness. */
  sourceCodeInputs?: string[];
  sourceCodeRun?: OmiCodeRun;
  resultHistory?: OmiResultHistory;
  /** Rectangular cell matrix. Cell text is scholarly data, not presentation HTML. */
  cells: string[][];
  headerRows?: number;
  /** Legacy OMI tables default to keeping rows together. */
  rowSplitDefault?: OmiTableRowSplitPolicy;
  /** Explicit overrides keyed by zero-based row index. */
  rowSplitOverrides?: Record<string, OmiTableRowSplitPolicy>;
  /** Row heights use typographic points, keyed by zero-based row index. */
  rowHeights?: Record<string,OmiTableRowHeight>;
  /** Relative column widths; normalized to percentages at rendering time. */
  columnWidths?: number[];
  /** Point reduction from body text. Defaults to one point. */
  fontSizeReduction?: 0 | 1;
  /** Name of the live table style in this document's publication catalog. */
  publicationTableStyle?: string;
  /** Named publication cell styles, keyed by zero-based row:column coordinates. */
  publicationCellStyles?: Record<string,string>;
  /** Explicit local appearance fields; coordinates follow the cell on moves. */
  publicationCellOverrides?: Record<string,(keyof OmiTableCellFormat)[]>;
  /** Sparse cell formatting, keyed by zero-based row:column coordinates. */
  cellFormats?: Record<string, OmiTableCellFormat>;
  /** Sparse rich cell documents (Tiptap JSON); cells remains the plain-text projection. */
  cellContent?: Record<string,string>;
  /** Merged rectangles; covered matrix positions must remain empty. */
  cellMerges?: OmiTableCellMerge[];
  caption?: string;
  provenance?: OmiImportProvenance;
}

export type OmiChartType = 'bar' | 'horizontal-bar' | 'stacked-bar' | 'stacked-100' | 'line' | 'area' | 'pie' | 'donut' | 'scatter' | 'radar';
export type OmiChartStyle = 'color' | 'editorial' | 'monochrome' | 'contrast';

export interface OmiChartBlockData {
  /** Cartesian coordinates in cells, with empty ordinates marking gaps. */
  functionPlot?: OmiFunctionPlot;
  kind: 'chart';
  /** Optional manuscript code block for user-confirmed refresh suggestions. */
  sourceCodeBlockId?: string;
  /** SHA-256 of the applied language and code. "linked:" denotes an unverified manual link. */
  sourceCodeDigest?: string;
  /** Editor-only import keys used for dependency freshness. */
  sourceCodeInputs?: string[];
  sourceCodeRun?: OmiCodeRun;
  resultHistory?: OmiResultHistory;
  chartType: OmiChartType;
  /** Presentation only: source cells remain canonical and editable. */
  stylePreset?: OmiChartStyle;
  showGrid?: boolean;
  showValues?: boolean;
  showLegend?: boolean;
  /**
   * Source data table retained so imported spreadsheet charts remain editable.
   * Row 0 is interpreted as series headings and column 0 as category/x labels.
   */
  cells: string[][];
  title?: string;
  caption?: string;
  provenance?: OmiImportProvenance;
}

export interface OmiEquationBlockData {
  kind: 'equation';
  notation: 'latex' | 'mathml' | 'omml';
  source: string;
  /** Editable LaTeX normalization used by Studio when available. */
  latex?: string;
  label?: string;
  caption?: string;
  provenance?: OmiImportProvenance;
}

export interface OmiMusicScoreNote {
  step: string;
  octave: number;
  alter?: number;
  duration?: number;
  type?: string;
  rest?: boolean;
}

export interface OmiMusicScoreBlockData {
  kind: 'music-score';
  format: 'musicxml' | 'midi';
  source: string;
  title?: string;
  composer?: string;
  divisions?: number;
  beats?: number;
  beatType?: number;
  notes: OmiMusicScoreNote[];
  caption?: string;
  provenance?: OmiImportProvenance;
}

export type OmiVisualBlockData =
  | OmiImageBlockData
  | OmiTextBoxBlockData
  | OmiTableBlockData
  | OmiChartBlockData
  | OmiEquationBlockData
  | OmiMusicScoreBlockData;

export interface OmiBlock {
  id: string;
  type:
    | 'heading'
    | 'paragraph'
    | 'quote'
    | 'figure'
    | 'image'
    | 'table'
    | 'chart'
    | 'equation'
    | 'music-score'
    | string;
  /** Tiptap JSON or legacy text for textual blocks; empty for structured visual blocks. */
  content: string;
  /** Optional named publication paragraph style; manuscript semantics remain unchanged. */
  paragraphStyleId?: string;
  visual?: OmiVisualBlockData;
  children?: OmiBlock[];
}

export type OmiSectionColumnCount = 1 | 2 | 3;

export interface OmiSectionLayout {
  /** Native Word physical section, separate from logical headings. */
  wordSection?: import('../model/wordSectionLayout').WordSectionLayout;
  /** Number of text columns used when this section is rendered for publication. */
  columns?: OmiSectionColumnCount;
  /** Gap between publication columns in millimetres. */
  columnGapMm?: number;
  /** Word-like tab stops measured from the section text area's left edge. */
  tabStopsMm?: number[];
}

export interface OmiSection {
  id: string;
  title: string;
  blocks: OmiBlock[];
  /** Nested sections accepted by the canonical portable schema. */
  children?: OmiSection[];
  /** Optional section-scoped publication layout retained in portable OMI state. */
  layout?: OmiSectionLayout;
}

/**
 * Complete manuscript state captured by an immutable revision snapshot.
 *
 * Versioning envelope fields are intentionally excluded so snapshots do not
 * recursively contain the complete revision history.
 */
export interface OmiManuscriptState {
  schema: OmiManuscriptSchemaUri;
  id: string;
  version: string;
  identityModelVersion: 'OMI-SPEC-150@0.1.0';
  locale: OmiLocale;
  title: string;
  subtitle?: string;
  abstract?: string;
  keywords: string[];

  /**
   * Presentation preference for top-level section numbering.
   *
   * The semantic section title never contains the generated ordinal. This
   * keeps titles portable while allowing renderers to choose another style.
   */
  sectionNumberingStyle?: OmiSectionNumberingStyle;

  /**
   * Preferred citation/bibliography presentation profile for authoring.
   * Publication profiles may override this later without changing semantic
   * citation or bibliographic objects.
   */
  citationStyle?: OmiCitationStyleId;

  /**
   * Presentation preference for numbering internal visual-object references.
   * Defaults to continuous document-wide numbering when absent.
   */
  crossReferenceNumbering?: OmiCrossReferenceNumbering;

  /**
   * Portable scholarly identities represented independently from accounts.
   */
  agents: OmiAgent[];

  /**
   * Contextual relationships between agents and manuscript objects.
   */
  contributions: OmiContribution[];

  /**
   * Persistent deletion evidence for addressable scholarly objects.
   *
   * Tombstones are part of committed manuscript state and survive restoration
   * so a deleted identifier cannot silently be reused for another object.
   */
  tombstones: OmiTombstone[];

  /**
   * Deprecated compatibility field for importing older documents.
   */
  authors?: OmiPerson[];

  sections: OmiSection[];
  annotations: OmiAnnotation[];

  /** Portable Word-like tracked changes. Optional for legacy documents. */
  proofing?: OmiProofingState;

  /** Print-only corrections created in the visual publication editor. */
  publicationCorrections?: OmiPublicationCorrection[];

  /**
   * Manuscript-local OMI-SPEC-220 reference library. Optional while older
   * alpha manuscripts are still importable; new Studio edits initialize it.
   */
  bibliographicRecords?: OmiBibliographicRecord[];
  sourceAttributions?: OmiSourceAttribution[];

  /**
   * Bibliographic records explicitly added to the rendered bibliography even
   * when the manuscript does not contain an inline citation to them. Cited
   * records are always included automatically.
   */
  bibliographyAdditionalRecordIds?: string[];

  /**
   * OMI-SPEC-210 citation occurrences anchored in manuscript content.
   */
  citations: OmiCitation[];

  /**
   * Ordered groups of citation occurrences that share one inline anchor.
   * Optional for compatibility with pre-cluster alpha manuscripts.
   */
  citationClusters?: OmiCitationCluster[];

  /**
   * Semantic internal references to sections, structured visual objects, and
   * named bookmarks. Optional for compatibility with earlier manuscripts.
   */
  crossReferences?: OmiCrossReference[];

  createdAt: string;
  updatedAt: string;
}

export interface OmiFileFormatEnvelope {
  format: 'manuscript';
  version: '0.3.0';
  profiles: string[];
  specifications: Record<string, string>;
  [key: string]: unknown;
}

export interface OmiManuscript extends OmiManuscriptState {
  /** Detached revision evidence. Excluded from the immutable state and its digest. */
  publicationSignatures?: unknown[];
  /**
   * The imported portable envelope is retained so an edit/save cycle does not
   * discard producer metadata, declared profiles, or future envelope members.
   */
  omi?: OmiFileFormatEnvelope;
  versioningModelVersion: 'OMI-SPEC-160@0.1.0';
  headRevisionId: RevisionId;
  revisionHistory: OmiRevisionHistory;
}
