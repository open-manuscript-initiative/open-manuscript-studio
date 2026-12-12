export interface PublicationFlowBlock {
  sectionId?: string;
  top: number;
  height: number;
  noteIds?: readonly string[];
  lines?: readonly PublicationFlowLine[];
  leadingHeight?: number;
  splittable?: boolean;
  keepWithNext?: boolean;
  keepTogether?: boolean;
  forcePageBreakBefore?: boolean;
  keepSectionTogether?: boolean;
  keepSectionId?: string;
  insertedPagesBefore?: readonly { id: string; styleId?: string }[];
  insertedPagesAfter?: readonly { id: string; styleId?: string }[];
}

export interface PublicationFlowLine {
  noteIds?: readonly string[];
  textOffset: number;
  top: number;
  height: number;
}

export interface PublicationFlowBreak {
  pageIndex: number;
  blockIndex: number;
  textOffset: number;
  height: number;
}

export interface PublicationBlockPlacement {
  pageIndex: number;
  translateY: number;
}

export interface PublicationPageLayout {
  pageCount: number;
  placements: PublicationBlockPlacement[];
  flowBreaks: PublicationFlowBreak[];
  pageNotes?: PublicationPageNote[][];
  pageSectionIds?: (string | undefined)[];
  insertedPages?: { pageIndex: number; id: string; styleId?: string }[];
  sectionWarnings?: { sectionId: string; firstPage: number; lastPage: number; reason: 'continued' | 'moved' | 'oversized' }[];
}

export interface PublicationPageMetrics {
  bodyHeight: number;
  /** Absolute body top relative to the first page's body top. */
  bodyTop: number;
}

/**
 * Cache page geometry and the cumulative height of preceding sheets.
 * Section-master changes can invalidate an earlier page after a later page
 * was measured (for example, while reserving continued footnotes).
 */
export interface PublicationPageMetricsSnapshot {
  insertionStyles: Map<number, string>;
  heights: number[];
  prefix: number[];
  cache: ({ sectionId?: string } & PublicationPageMetrics)[];
}

export function createPublicationPageMetricsResolver(
  geometryFor: (index: number, sectionId?: string, insertedStyleId?: string) => { height: number; bodyHeight: number; topMargin: number },
  pageGap: number,
  firstTopMargin: number,
) {
  const insertionStyles = new Map<number, string>();
  const heights: number[] = [];
  const prefix: number[] = [0];
  const cache: ({ sectionId?: string } & PublicationPageMetrics)[] = [];
  const sumBefore = (index: number) => {
    while (prefix.length <= index) {
      const preceding = prefix.length - 1;
      prefix.push(prefix[preceding]! + (heights[preceding] ?? 0));
    }
    return prefix[index]!;
  };
  const metrics = (index: number, sectionId?: string, insertedStyleId?: string): PublicationPageMetrics => {
    if (insertedStyleId !== undefined && insertionStyles.get(index) !== insertedStyleId) {
      insertionStyles.set(index, insertedStyleId);
      delete cache[index];
    }
    const cached = cache[index];
    if (cached && cached.sectionId === sectionId) return cached;
    const geometry = geometryFor(index, sectionId, insertionStyles.get(index));
    const stride = geometry.height + pageGap;
    if (heights[index] !== stride) {
      heights[index] = stride;
      if (prefix.length > index + 1) prefix.length = index + 1;
    }
    const measured = {
      sectionId, bodyHeight: geometry.bodyHeight,
      bodyTop: sumBefore(index) + geometry.topMargin - firstTopMargin,
    };
    // Preserve the old invalidation contract: later absolute positions must
    // be recomputed after a changed section or inserted-page master.
    if (cache.length > index) cache.length = index;
    cache[index] = measured;
    return measured;
  };
  const snapshot = (): PublicationPageMetricsSnapshot => ({
    insertionStyles: new Map(insertionStyles), heights: heights.slice(), prefix: prefix.slice(), cache: cache.slice(),
  });
  const restore = (saved: PublicationPageMetricsSnapshot) => {
    insertionStyles.clear(); for (const [index, style] of saved.insertionStyles) insertionStyles.set(index, style);
    heights.length = 0; heights.length = saved.heights.length; saved.heights.forEach((value, index) => { heights[index] = value; });
    prefix.length = 0; for (const value of saved.prefix) prefix.push(value);
    cache.length = 0; cache.length = saved.cache.length; saved.cache.forEach((value, index) => { cache[index] = value; });
  };
  return { metrics, insertionStyles, snapshot, restore };
}

/**
 * Maps the editor's continuous block flow onto screen pages.
 *
 * Pagination is deliberately presentation-only: no page breaks or cached page
 * numbers are written into the OMI document. Splittable text blocks continue
 * line by line across pages. Only non-splittable blocks and explicit
 * keep-together rules move a complete block to the following page.
 */
export function paginatePublicationBlocks(
  blocks: readonly PublicationFlowBlock[],
  usablePageHeight: number,
  pageOverhead: number,
  footnotes?: PublicationFootnotes,
  pageMetrics?: (index: number, sectionId?: string, insertedStyleId?: string) => PublicationPageMetrics,
): PublicationPageLayout {
  if (pageMetrics) return paginateStyledPages(blocks, pageMetrics, footnotes);
  if (footnotes && blocks.some((block) => block.noteIds?.length || block.lines?.some((line) => line.noteIds?.length))) {
    return paginateWithFootnotes(blocks, usablePageHeight, pageOverhead, footnotes);
  }
  return paginateFixedPublicationBlocks(blocks, usablePageHeight, pageOverhead);
}

interface FixedLayoutCheckpoint {
  insertedSpace: number;
  insertedInlineHeight: number;
  lastOccupiedPage: number;
  flowBreakCount: number;
}

interface FixedLayoutSnapshot {
  blocks: readonly PublicationFlowBlock[];
  bodyHeight: number;
  chromeHeight: number;
  checkpoints: FixedLayoutCheckpoint[];
  layout: PublicationPageLayout;
}

function sameFixedBlock(left: PublicationFlowBlock, right: PublicationFlowBlock, checkOffsets = true): boolean {
  if (left === right) return true;
  return left.top === right.top && left.height === right.height
    && left.leadingHeight === right.leadingHeight && left.splittable === right.splittable
    && left.keepWithNext === right.keepWithNext && left.keepTogether === right.keepTogether
    && left.forcePageBreakBefore === right.forcePageBreakBefore
    && sameOrdered(left.lines, right.lines, (line, other) =>
      other.top === line.top && other.height === line.height && (!checkOffsets || other.textOffset === line.textOffset));
}

function sameOrdered<T>(left: readonly T[] | undefined, right: readonly T[] | undefined, equal: (a: T, b: T) => boolean): boolean {
  if (left === right) return true;
  const length = left?.length ?? 0;
  if (length !== (right?.length ?? 0)) return false;
  for (let i = 0; i < length; i++) if (!equal(left![i]!, right![i]!)) return false;
  return true;
}

function sameComplexBlock(left: PublicationFlowBlock, right: PublicationFlowBlock, checkOffsets = true): boolean {
  if (left === right) return true;
  return sameFixedBlock(left, right, checkOffsets) && left.sectionId === right.sectionId
    && left.keepSectionTogether === right.keepSectionTogether && left.keepSectionId === right.keepSectionId
    && sameOrdered(left.noteIds, right.noteIds, (a, b) => a === b)
    && sameOrdered(left.lines, right.lines, (a, b) => sameOrdered(a.noteIds, b.noteIds, (x, y) => x === y))
    && sameOrdered(left.insertedPagesBefore, right.insertedPagesBefore, (a, b) => a.id === b.id && a.styleId === b.styleId)
    && sameOrdered(left.insertedPagesAfter, right.insertedPagesAfter, (a, b) => a.id === b.id && a.styleId === b.styleId);
}

/** Only referenced notes participate in page reservation. Unreferenced
 * annotations may change independently without invalidating the layout. */
function sameReferencedFootnoteGeometry(block: PublicationFlowBlock, left?: PublicationFootnotes, right?: PublicationFootnotes): boolean {
  if (!left || !right) return left === right;
  const equal = (id: string) => left.heights.get(id) === right.heights.get(id)
    && left.heights.has(id) === right.heights.has(id);
  if (block.noteIds && !block.noteIds.every(equal)) return false;
  if (block.lines) for (const line of block.lines) {
    if (line.noteIds && !line.noteIds.every(equal)) return false;
  }
  return true;
}

interface ComplexPaginationCheckpoint {
  blockIndex: number;
  page: number;
  position: number;
  naturalBottom: number;
  inlineHeight: number;
  previousDelta: number;
  pageNotes: PublicationPageNote[][];
  pageNoteHeights: number[];
  seen: Set<string>;
  placements: PublicationBlockPlacement[];
  flowBreaks: PublicationFlowBreak[];
  pageSectionIds?: (string | undefined)[];
  insertedPages?: NonNullable<PublicationPageLayout['insertedPages']>;
  movedSections?: Set<string>;
  metricsState?: PublicationPageMetricsSnapshot;
}

interface ComplexPaginationResume {
  checkpoint?: ComplexPaginationCheckpoint;
  retain: ComplexPaginationCheckpoint[];
  tail?: { previous: ComplexLayoutSnapshot; candidates: ComplexPaginationCheckpoint[] };
  styledEnd?: StyledPaginationEnd;
  preparedMetrics?: PublicationPreparedMetrics;
  bytes: number;
  limit: number;
}

const MAX_COMPLEX_CHECKPOINTS = 3;
const MAX_COMPLEX_CHECKPOINT_BYTES = 8 * 1024 * 1024;

function checkpointBytes(checkpoint: ComplexPaginationCheckpoint): number {
  // Conservative estimate of copied references, containers, and metric entries.
  return 512 + checkpoint.placements.length * 16 + checkpoint.flowBreaks.length * 16
    + checkpoint.pageNoteHeights.length * 16 + checkpoint.seen.size * 96
    + checkpoint.pageNotes.reduce((sum, fragments) => sum + 64 + fragments.length * 16, 0)
    + (checkpoint.pageSectionIds?.length ?? 0) * 16 + (checkpoint.insertedPages?.length ?? 0) * 16
    + (checkpoint.movedSections?.size ?? 0) * 96
    + (checkpoint.metricsState ? (checkpoint.metricsState.heights.length + checkpoint.metricsState.prefix.length
      + checkpoint.metricsState.cache.length) * 24 + checkpoint.metricsState.insertionStyles.size * 96 : 0);
}

function firstKeepSectionIndexes(blocks: readonly PublicationFlowBlock[]): Map<string | undefined, number> {
  const first = new Map<string | undefined, number>();
  blocks.forEach((block, index) => {
    const id = block.keepSectionId ?? block.sectionId;
    if (block.keepSectionTogether && !first.has(id)) first.set(id, index);
  });
  return first;
}

function safeComplexBoundary(blocks: readonly PublicationFlowBlock[], index: number, keepSections?: ReadonlyMap<string | undefined, number>): boolean {
  if (index <= 0 || index > blocks.length || blocks[index - 1]?.keepWithNext) return false;
  if (!keepSections || index === blocks.length) return true;
  const next = blocks[index]!;
  // A keep-section group that started earlier must not look across the checkpoint.
  return (keepSections.get(next.keepSectionId ?? next.sectionId) ?? Infinity) >= index;
}

function sameNotePolicy(a?: PublicationFootnotes, b?: PublicationFootnotes): boolean {
  return !a || !b ? a === b : a.lineHeight === b.lineHeight
    && a.separatorHeight === b.separatorHeight && a.allowPageContinuation === b.allowPageContinuation;
}

function complexResume(previous: ComplexLayoutSnapshot | undefined, blocks: readonly PublicationFlowBlock[],
  notes: PublicationFootnotes | undefined, preparedMetrics: PublicationPreparedMetrics | undefined, limit: number): ComplexPaginationResume {
  const resume: ComplexPaginationResume = { retain: [], preparedMetrics, bytes: 0, limit };
  if (!previous?.checkpoints.length || !sameNotePolicy(previous.footnotes, notes) || !limit) return resume;
  const unchanged = (index: number) => sameComplexBlock(previous.blocks[index]!, blocks[index]!)
    && sameReferencedFootnoteGeometry(blocks[index]!, previous.footnotes, notes);
  let prefix = 0;
  while (prefix < blocks.length && prefix < previous.blocks.length && unchanged(prefix)) prefix++;
  const keepSections = preparedMetrics ? firstKeepSectionIndexes(blocks) : undefined;
  // Truncation can turn an old interior checkpoint into the end of the
  // manuscript. There must be a real block on both sides of each boundary.
  const safe = previous.checkpoints.filter(cp => cp.blockIndex < blocks.length
    && safeComplexBoundary(blocks, cp.blockIndex, keepSections));
  for (const cp of safe) if (cp.blockIndex <= prefix) retainComplexCheckpoint(resume, cp);
  resume.checkpoint = resume.retain.at(-1);
  // Only unchanged, index-aligned tails can reuse block-indexed breaks.
  // Never cut a lookahead group to try to reach an old checkpoint.
  if (previous.blocks.length === blocks.length && prefix < (safe.at(-1)?.blockIndex ?? 0)) {
    let suffix = blocks.length;
    while (suffix > prefix && unchanged(suffix - 1)) suffix--;
    const candidates = safe.filter(({ blockIndex: i }) => i >= suffix
      && blocks[i - 1]!.sectionId === previous.blocks[i - 1]!.sectionId
      && blocks[i - 1]!.keepSectionId === previous.blocks[i - 1]!.keepSectionId);
    if (candidates.length) resume.tail = { previous, candidates };
  }
  return resume;
}

function wantsComplexCheckpoint(resume: ComplexPaginationResume | undefined, blocks: readonly PublicationFlowBlock[],
  index: number, keepSections?: ReadonlyMap<string | undefined, number>): boolean {
  return !!resume && blocks.length >= 96 && resume.retain.length < MAX_COMPLEX_CHECKPOINTS
    && resume.bytes < resume.limit && index < blocks.length
    && index >= Math.ceil(blocks.length * (resume.retain.length + 1) / (MAX_COMPLEX_CHECKPOINTS + 1))
    && safeComplexBoundary(blocks, index, keepSections);
}

function retainComplexCheckpoint(resume: ComplexPaginationResume, checkpoint: ComplexPaginationCheckpoint) {
  const bytes = checkpointBytes(checkpoint);
  if (resume.bytes + bytes > resume.limit) {
    resume.bytes = resume.limit;
    return;
  }
  resume.retain.push(checkpoint);
  resume.bytes += bytes;
}

interface ComplexLayoutSnapshot {
  blocks: readonly PublicationFlowBlock[];
  bodyHeight: number;
  pageOverhead: number;
  footnotes?: PublicationFootnotes;
  geometryKey?: object;
  metricsState?: PublicationPageMetricsSnapshot;
  styledEnd?: StyledPaginationEnd;
  checkpoints: ComplexPaginationCheckpoint[];
  layout: PublicationPageLayout;
}

interface StyledPaginationEnd {
  movedSections: Set<string>;
  // Fit warnings for kept sections can themselves query the metrics resolver.
  beforeWarnings?: PublicationPageMetricsSnapshot;
}

function samePageMetrics(a?: PublicationPageMetricsSnapshot, b?: PublicationPageMetricsSnapshot): boolean {
  if (!a || !b) return a === b;
  if (a.insertionStyles.size !== b.insertionStyles.size) return false;
  for (const [page, style] of a.insertionStyles) if (b.insertionStyles.get(page) !== style) return false;
  return sameOrdered(a.heights, b.heights, Object.is) && sameOrdered(a.prefix, b.prefix, Object.is)
    && sameOrdered(a.cache, b.cache, (x, y) => x === y || (!!x && !!y && x.sectionId === y.sectionId
      && x.bodyTop === y.bodyTop && x.bodyHeight === y.bodyHeight));
}

function sameIds(a?: Set<string>, b?: Set<string>) {
  if (!a || !b) return a === b;
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

function samePaginationState(a: ComplexPaginationCheckpoint, b: ComplexPaginationCheckpoint) {
  if (a.page !== b.page || a.position !== b.position || a.naturalBottom !== b.naturalBottom
    || a.inlineHeight !== b.inlineHeight || a.previousDelta !== b.previousDelta
    || !sameIds(a.seen, b.seen) || !sameIds(a.movedSections, b.movedSections)
    || !sameOrdered(a.pageSectionIds, b.pageSectionIds, Object.is)
    || !sameOrdered(a.insertedPages, b.insertedPages, (x, y) =>
      x.pageIndex === y.pageIndex && x.id === y.id && x.styleId === y.styleId)
    || !samePageMetrics(a.metricsState, b.metricsState)) return false;
  // Only closed sheets may differ. The current page and all reserved
  // continuations must agree down to the note identity and fragment offset.
  for (let page = a.page; page < Math.max(a.pageNotes.length, b.pageNotes.length); page++) {
    if (a.pageNotes[page]?.length !== b.pageNotes[page]?.length
      || a.pageNoteHeights[page] !== b.pageNoteHeights[page]
      || !sameOrdered(a.pageNotes[page], b.pageNotes[page], (x, y) =>
        x.id === y.id && x.offset === y.offset && x.height === y.height)) return false;
  }
  return true;
}

/** Preserve sparse note arrays, including holes before a distant next note. */
function joinPages<T>(fresh: T[], saved: T[], page: number): T[] {
  const result = fresh.slice(0, page);
  if (saved.length <= page) return result;
  result.length = page;
  return result.concat(saved.slice(page));
}

function rejoinPagination(resume: ComplexPaginationResume, saved: ComplexPaginationCheckpoint,
  fresh: ComplexPaginationCheckpoint): PublicationPageLayout | undefined {
  if (!samePaginationState(fresh, saved)) return;
  const { previous, candidates } = resume.tail!;
  const join = (suffix: Pick<PublicationPageLayout, 'placements' | 'flowBreaks' | 'pageNotes'>) => ({
    placements: fresh.placements.concat(suffix.placements.slice(saved.blockIndex)),
    flowBreaks: fresh.flowBreaks.concat(suffix.flowBreaks.slice(saved.flowBreaks.length)),
    pageNotes: joinPages(fresh.pageNotes, suffix.pageNotes ?? [], saved.page),
  });
  // Rebase later checkpoints as well. A subsequent edit may resume from
  // any of them and must see the latest earlier notes and line breaks.
  if (resume.retain.length < MAX_COMPLEX_CHECKPOINTS) retainComplexCheckpoint(resume, fresh);
  for (const later of candidates) {
    if (resume.retain.length >= MAX_COMPLEX_CHECKPOINTS || resume.bytes >= resume.limit) break;
    retainComplexCheckpoint(resume, { ...later, ...join(later),
      pageNoteHeights: joinPages(fresh.pageNoteHeights, later.pageNoteHeights, saved.page) });
  }
  return { ...previous.layout, ...join(previous.layout) };
}

/** Editing a word can move line starts without moving any line boxes. In
 * complex pagination only continuation breaks expose those character offsets.
 * The breaks are in block/line order and each checkpoint stores a prefix. */
function reuseComplexLayout(previous: ComplexLayoutSnapshot, blocks: readonly PublicationFlowBlock[],
  notes?: PublicationFootnotes): ComplexLayoutSnapshot | undefined {
  if (previous.blocks.length !== blocks.length || !sameNotePolicy(previous.footnotes, notes)) return;
  const original = previous.layout.flowBreaks;
  let updated: PublicationFlowBreak[] | undefined;
  let cursor = 0, firstChange = original.length;
  for (let index = 0; index < blocks.length; index++) {
    const before = previous.blocks[index]!, after = blocks[index]!;
    if (!sameReferencedFootnoteGeometry(after, previous.footnotes, notes)) return;
    if (sameComplexBlock(before, after)) continue;
    if (!sameComplexBlock(before, after, false)) return;
    if (!after.splittable || after.keepTogether) continue;

    // Normalization sorts equal tops by offset and drops overlapping rows.
    // A changed tie can select a different line or footnote anchor.
    const oldLines = normalizeLines(before.lines, before.height);
    const newLines = normalizeLines(after.lines, after.height);
    if (oldLines.length !== newLines.length) return;
    while (cursor < original.length && original[cursor]!.blockIndex < index) cursor++;
    for (let i = 0; i < oldLines.length; i++) {
      const oldLine = oldLines[i]!, newLine = newLines[i]!;
      if (oldLine.top !== newLine.top || oldLine.height !== newLine.height
        || !sameOrdered(oldLine.noteIds, newLine.noteIds, (a, b) => a === b)
        || (i > 0 && (oldLine.textOffset <= oldLines[i - 1]!.textOffset
          || newLine.textOffset <= newLines[i - 1]!.textOffset))) return;
      const point = original[cursor];
      if (point?.blockIndex !== index || point.textOffset !== oldLine.textOffset) continue;
      if (point.textOffset !== newLine.textOffset) {
        if (!updated) { updated = original.slice(); firstChange = cursor; }
        updated[cursor] = { ...point, textOffset: newLine.textOffset };
      }
      cursor++;
    }
    if (original[cursor]?.blockIndex === index) return;
  }
  if (!updated) return { ...previous, blocks };
  // Commit only after checking the entire input. A later real reflow may
  // resume from any retained checkpoint, including one after this edit.
  const flowBreaks = updated;
  return { ...previous, blocks, layout: { ...previous.layout, flowBreaks },
    checkpoints: previous.checkpoints.map(cp => cp.flowBreaks.length <= firstChange ? cp
      : { ...cp, flowBreaks: flowBreaks.slice(0, cp.flowBreaks.length) }) };
}

export interface PublicationPreparedMetrics {
  /** Identifies all inputs affecting page geometry, stable for one canvas effect. */
  key: object;
  snapshot: () => PublicationPageMetricsSnapshot;
  restore: (snapshot: PublicationPageMetricsSnapshot) => void;
}

/**
 * One canvas owns one cache. Inputs and returned layouts are immutable
 * snapshots. Complex pages can reuse a complete result only when every
 * measured layout input matches and the prepared metrics state can be restored.
 */
/** Estimated retained layout cost; not a JS heap measurement. */
function measuredInputBytes(blocks: readonly PublicationFlowBlock[], notes?: PublicationFootnotes): number {
  return 1024 + (notes?.heights.size ?? 0) * 128 + blocks.reduce((sum, block) => sum + 256
    + (block.noteIds?.length ?? 0) * 64
    + (block.lines ?? []).reduce((lineSum, line) => lineSum + 128 + (line.noteIds?.length ?? 0) * 64, 0)
    + ((block.insertedPagesBefore?.length ?? 0) + (block.insertedPagesAfter?.length ?? 0)) * 128, 0);
}

function layoutBytes(layout: PublicationPageLayout): number {
  return 512 + layout.placements.length * 64 + layout.flowBreaks.length * 96
    + (layout.pageNotes ?? []).reduce((sum, notes) => sum + 64 + notes.length * 96, 0)
    + (layout.pageSectionIds?.length ?? 0) * 64 + (layout.insertedPages?.length ?? 0) * 128
    + (layout.sectionWarnings?.length ?? 0) * 128;
}

function metricsBytes(metrics?: PublicationPageMetricsSnapshot): number {
  return metrics ? (metrics.heights.length + metrics.prefix.length + metrics.cache.length) * 96
    + metrics.insertionStyles.size * 128 : 0;
}

export function createIncrementalPublicationPaginator() {
  let previous: FixedLayoutSnapshot | undefined;
  let complex: ComplexLayoutSnapshot | undefined;
  let budgetBytes = 16 * 1024 * 1024;
  let retainedBytes = 0;
  const clear = () => { previous = undefined; complex = undefined; retainedBytes = 0; };
  return {
    setBudget(bytes: number) {
      const next = Number.isFinite(bytes) ? Math.max(0, Math.floor(bytes)) : 0;
      if (next === 0 || retainedBytes > next) clear();
      budgetBytes = next;
    },
    paginate(
      blocks: readonly PublicationFlowBlock[],
      usablePageHeight: number,
      pageOverhead: number,
      footnotes?: PublicationFootnotes,
      pageMetrics?: (index: number, sectionId?: string, insertedStyleId?: string) => PublicationPageMetrics,
      preparedMetrics?: PublicationPreparedMetrics,
    ): PublicationPageLayout {
      const inputBytes = measuredInputBytes(blocks, footnotes);
      if (budgetBytes === 0 || inputBytes >= budgetBytes) {
        clear();
        return paginatePublicationBlocks(blocks, usablePageHeight, pageOverhead, footnotes, pageMetrics);
      }
      if (pageMetrics || (footnotes && blocks.some((block) => block.noteIds?.length || block.lines?.some((line) => line.noteIds?.length)))) {
        previous = undefined;
        const canCache = !pageMetrics || !!preparedMetrics;
        const compatible = canCache && complex && complex.geometryKey === (pageMetrics ? preparedMetrics?.key : undefined)
          && complex.bodyHeight === usablePageHeight && complex.pageOverhead === pageOverhead ? complex : undefined;
        const reused = compatible && reuseComplexLayout(compatible, blocks, footnotes);
        if (reused) {
          if (reused.metricsState) preparedMetrics?.restore(reused.metricsState);
          complex = reused;
          return reused.layout;
        }
        const resume = canCache ? complexResume(compatible, blocks, footnotes, preparedMetrics,
          Math.min(MAX_COMPLEX_CHECKPOINT_BYTES, Math.floor((budgetBytes - inputBytes) / 2))) : undefined;
        const layout = pageMetrics ? paginateStyledPages(blocks, pageMetrics, footnotes, resume)
          : paginateWithFootnotes(blocks, usablePageHeight, pageOverhead, footnotes!, resume);
        const metricsState = pageMetrics && canCache ? preparedMetrics?.snapshot() : undefined;
        const styledEnd = resume?.styledEnd;
        const cost = inputBytes + layoutBytes(layout) + metricsBytes(metricsState) + (resume?.bytes ?? 0)
          + metricsBytes(styledEnd?.beforeWarnings) + (styledEnd?.movedSections.size ?? 0) * 96;
        const fits = cost <= budgetBytes;
        complex = canCache && fits ? { blocks, bodyHeight: usablePageHeight, pageOverhead,
          footnotes: footnotes ? { ...footnotes, heights: new Map(footnotes.heights) } : undefined,
          geometryKey: pageMetrics ? preparedMetrics?.key : undefined,
          metricsState, styledEnd, checkpoints: resume?.retain ?? [], layout } : undefined;
        retainedBytes = complex ? cost : 0;
        return layout;
      }
      if (complex) { complex = undefined; retainedBytes = 0; }
      return paginateFixedPublicationBlocks(blocks, usablePageHeight, pageOverhead, previous, (snapshot) => {
        const cost = inputBytes + layoutBytes(snapshot.layout) + snapshot.checkpoints.length * 64;
        previous = cost <= budgetBytes ? snapshot : undefined;
        retainedBytes = previous ? cost : 0;
      });
    },
    clear,
  };
}

function paginateFixedPublicationBlocks(
  blocks: readonly PublicationFlowBlock[],
  usablePageHeight: number,
  pageOverhead: number,
  previous?: FixedLayoutSnapshot,
  retain?: (snapshot: FixedLayoutSnapshot) => void,
): PublicationPageLayout {
  const bodyHeight = positive(usablePageHeight, 1);
  const chromeHeight = nonNegative(pageOverhead);
  let resume = 0;
  let suffixStart = blocks.length;
  let previousSuffixStart = previous?.blocks.length ?? 0;
  if (previous && previous.bodyHeight === bodyHeight && previous.chromeHeight === chromeHeight) {
    while (resume < blocks.length && resume < previous.blocks.length
      && sameFixedBlock(blocks[resume]!, previous.blocks[resume]!)) resume += 1;
    if (resume === blocks.length && resume === previous.blocks.length) return previous.layout;
    // Align unchanged tails independently of their block indexes. Insertion
    // and deletion may preserve the measured geometry of later blocks.
    while (suffixStart > resume && previousSuffixStart > resume
      && sameFixedBlock(blocks[suffixStart - 1]!, previous.blocks[previousSuffixStart - 1]!)) {
      suffixStart -= 1;
      previousSuffixStart -= 1;
    }
    // The preceding block may keep with the changed block, even when its own
    // geometry is identical. Recompute it too, including append/delete cases.
    resume = Math.max(0, resume - 1);
  }
  const checkpoint = resume > 0 ? previous?.checkpoints[resume - 1] : undefined;
  let insertedSpace = checkpoint?.insertedSpace ?? 0;
  let insertedInlineHeight = checkpoint?.insertedInlineHeight ?? 0;
  let lastOccupiedPage = checkpoint?.lastOccupiedPage ?? 0;
  const flowBreaks: PublicationFlowBreak[] = checkpoint ? previous!.layout.flowBreaks.slice(0, checkpoint.flowBreakCount) : [];
  const placements: PublicationBlockPlacement[] = resume ? previous!.layout.placements.slice(0, resume) : [];
  const checkpoints: FixedLayoutCheckpoint[] = resume ? previous!.checkpoints.slice(0, resume) : [];

  for (let index = resume; index < blocks.length; index += 1) {
    // At an unchanged suffix, all the future inputs (including keep-with-next
    // lookahead) and the carried geometry must match exactly before reuse.
    const previousIndex = previousSuffixStart + index - suffixStart;
    const stable = previous && index >= suffixStart && index > 0 && previousIndex > 0
      ? previous.checkpoints[previousIndex - 1] : undefined;
    if (stable && stable.insertedSpace === insertedSpace && stable.insertedInlineHeight === insertedInlineHeight
      && stable.lastOccupiedPage === lastOccupiedPage) {
      const indexShift = index - previousIndex;
      const breakCountShift = flowBreaks.length - stable.flowBreakCount;
      for (let i = previousIndex; i < previous!.layout.placements.length; i++) placements.push(previous!.layout.placements[i]!);
      for (let i = stable.flowBreakCount; i < previous!.layout.flowBreaks.length; i++) {
        const point = previous!.layout.flowBreaks[i]!;
        flowBreaks.push(indexShift ? { ...point, blockIndex: point.blockIndex + indexShift } : point);
      }
      for (let i = previousIndex; i < previous!.checkpoints.length; i++) {
        const saved = previous!.checkpoints[i]!;
        checkpoints.push(breakCountShift ? { ...saved, flowBreakCount: saved.flowBreakCount + breakCountShift } : saved);
      }
      lastOccupiedPage = previous!.checkpoints.at(-1)!.lastOccupiedPage;
      break;
    }
    const block = blocks[index]!;
    const naturalTop = nonNegative(block.top);
    const blockHeight = nonNegative(block.height);
    const nextBlock = blocks[index + 1];
    const nextLeadingHeight = nonNegative(
      nextBlock?.leadingHeight
        ?? nextBlock?.lines?.[0]?.height
        ?? nextBlock?.height
        ?? 0,
    );
    const nextBlockGap = nextBlock
      ? Math.max(0, nonNegative(nextBlock.top) - naturalTop - blockHeight)
      : 0;
    const keptBlockHeight = block.keepWithNext && nextBlock
      ? blockHeight + nextBlockGap + nextLeadingHeight
      : blockHeight;
    let logicalTop = naturalTop + insertedSpace;
    let pageIndex = Math.max(0, Math.floor(logicalTop / bodyHeight));
    let positionOnPage = logicalTop - pageIndex * bodyHeight;

    if (block.forcePageBreakBefore && positionOnPage > 0.5) {
      const pageRemainder = bodyHeight - positionOnPage;
      insertedSpace += pageRemainder;
      logicalTop += pageRemainder;
      pageIndex = Math.max(0, Math.floor((logicalTop + 0.5) / bodyHeight));
      positionOnPage = 0;
    }

    const lines = normalizeLines(block.lines, blockHeight);
    const splitAcrossPages = Boolean(
      block.splittable && !block.keepTogether && lines.length,
    );

    if (
      !splitAcrossPages
      && keptBlockHeight > 0
      && keptBlockHeight <= bodyHeight
      && positionOnPage > 0.5
      && positionOnPage + keptBlockHeight > bodyHeight + 0.5
    ) {
      const pageRemainder = bodyHeight - positionOnPage;
      insertedSpace += pageRemainder;
      logicalTop += pageRemainder;
      pageIndex = Math.max(0, Math.floor((logicalTop + 0.5) / bodyHeight));
    }

    const placement = {
      pageIndex,
      translateY: insertedSpace + pageIndex * chromeHeight - insertedInlineHeight,
    };

    if (splitAcrossPages) {
      let renderedPage = pageIndex;
      let blockInlineHeight = 0;

      lines.forEach((line, lineIndex) => {
        let logicalLineTop = naturalTop + line.top + insertedSpace;
        let linePage = Math.max(0, Math.floor((logicalLineTop + 0.5) / bodyHeight));
        let breakHeight = Math.max(0, linePage - renderedPage) * chromeHeight;
        renderedPage = Math.max(renderedPage, linePage);
        const linePosition = logicalLineTop - linePage * bodyHeight;
        const keepWithNextHeight = block.keepWithNext
          && lineIndex === lines.length - 1
          && nextBlock
          ? nextBlockGap + nextLeadingHeight
          : 0;
        const requiredHeight = line.height + keepWithNextHeight;

        if (
          requiredHeight > 0
          && requiredHeight <= bodyHeight
          && linePosition > 0.5
          && linePosition + requiredHeight > bodyHeight + 0.5
        ) {
          const pageRemainder = bodyHeight - linePosition;
          insertedSpace += pageRemainder;
          logicalLineTop += pageRemainder;
          linePage = Math.max(0, Math.floor((logicalLineTop + 0.5) / bodyHeight));
          breakHeight += pageRemainder
            + Math.max(1, linePage - renderedPage) * chromeHeight;
          renderedPage = Math.max(renderedPage + 1, linePage);
        }

        if (breakHeight > 0.5) {
          flowBreaks.push({
            pageIndex: linePage,
            blockIndex: index,
            textOffset: line.textOffset,
            height: breakHeight,
          });
          blockInlineHeight += breakHeight;
        }

        const logicalBottom = logicalLineTop + line.height;
        const occupiedPage = line.height > 0
          ? Math.max(
              linePage,
              Math.ceil(Math.max(0, logicalBottom - 0.5) / bodyHeight) - 1,
            )
          : linePage;
        lastOccupiedPage = Math.max(lastOccupiedPage, occupiedPage);
      });

      insertedInlineHeight += blockInlineHeight;
    } else {
      const logicalBottom = logicalTop + blockHeight;
      const occupiedPage = blockHeight > 0
        ? Math.max(pageIndex, Math.ceil(Math.max(0, logicalBottom - 0.5) / bodyHeight) - 1)
        : pageIndex;
      lastOccupiedPage = Math.max(lastOccupiedPage, occupiedPage);
    }

    placements.push(placement);
    if (retain) checkpoints.push({ insertedSpace, insertedInlineHeight, lastOccupiedPage, flowBreakCount: flowBreaks.length });
  }

  const layout = { pageCount: Math.max(1, lastOccupiedPage + 1), placements, flowBreaks };
  retain?.({ blocks, bodyHeight, chromeHeight, checkpoints, layout });
  return layout;
}

const KEEP_GROUP_PROBE_LIMIT = 128;

/** Expand lines on demand. A keep group can span blocks and can be
 * rejected after measuring the notes, so lookahead must be replayable. */
function createPaginationUnitReader(blocks: readonly PublicationFlowBlock[], styled: boolean, from: number, end = blocks.length) {
  const noNotes: readonly string[] = [];
  let blockIndex = from, lineIndex = 0;
  let lines: readonly PublicationFlowLine[] | undefined;
  const read = () => {
    if (blockIndex >= end) return;
    const block = blocks[blockIndex]!;
    const first = lineIndex === 0;
    if (first) lines = block.splittable && !block.keepTogether ? normalizeLines(block.lines, block.height) : undefined;
    const line = lines?.[lineIndex];
    const last = lineIndex + 1 >= (lines?.length ?? 0);
    // An unsplit block or a block without valid lines contributes one unit.
    const unit = { blockIndex, sectionId: block.sectionId, textOffset: line?.textOffset ?? 0,
      top: nonNegative(block.top) + (line?.top ?? 0), height: line?.height ?? block.height,
      noteIds: (line ? line.noteIds : block.noteIds) ?? noNotes, first,
      forceBreak: first && block.forcePageBreakBefore, keepNext: last && block.keepWithNext,
      insertedPagesBefore: first ? block.insertedPagesBefore : undefined,
      insertedPagesAfter: last ? block.insertedPagesAfter : undefined,
      keepSectionId: block.keepSectionId ?? block.sectionId };
    if (last) { blockIndex++; lineIndex = 0; }
    else lineIndex++;
    return unit;
  };

  type Unit = NonNullable<ReturnType<typeof read>>;
  const group: Unit[] = [];
  let savedBlock = from, savedLine = 0, savedLines: typeof lines;
  const splitGroup = () => {
    blockIndex = savedBlock;
    lineIndex = savedLine;
    lines = savedLines;
    group.length = 1;
  };
  let chainEnd = -1, chainBottom = 0;
  function collect(first: Unit, bodyHeight: number, keepSection = false) {
    // A previous group is committed once the caller requests the next.
    savedLines = undefined;
    group[0] = first;
    if (group.length > 1) group.length = 1;
    if (!first.keepNext && !keepSection) return group;
    // Every suffix of an ordinary keep-with-next chain has the same end.
    // Avoid rescanning an oversized chain for every paragraph it releases.
    if (!keepSection && first.blockIndex < chainEnd && chainBottom - first.top > bodyHeight) return group;

    savedBlock = blockIndex;
    savedLine = lineIndex;
    savedLines = lineIndex ? lines : undefined;
    let last = first, count = 1;
    while (blockIndex < end && (last.keepNext || keepSection)) {
      const next = blocks[blockIndex]!;
      if (styled && (last.insertedPagesAfter?.length
        || (lineIndex === 0 && (next.forcePageBreakBefore || next.insertedPagesBefore?.length))
        || (!last.keepNext && (next.keepSectionId ?? next.sectionId) !== first.keepSectionId))) break;
      last = read()!;
      count++;
      // Keep short groups in one pass. Probe longer sections without
      // retaining every expanded line while deciding if they fit.
      if (count <= KEEP_GROUP_PROBE_LIMIT) group.push(last);
    }
    const bottom = last.top + last.height;
    if (!keepSection) { chainEnd = last.blockIndex; chainBottom = bottom; }
    if (bottom - first.top > bodyHeight) splitGroup();
    else if (count > group.length) {
      splitGroup();
      while (group.length < count) group.push(read()!);
    }
    return group;
  }
  return { read, collect, splitGroup };
}

/** Variable-height page masters share the same measured-line/footnote model as
 * ordinary pages. Page styles never insert semantic breaks into the manuscript. */
function paginateStyledPages(
  blocks: readonly PublicationFlowBlock[],
  metrics: (index: number, sectionId?: string, insertedStyleId?: string) => PublicationPageMetrics,
  notes?: PublicationFootnotes,
  resume?: ComplexPaginationResume,
): PublicationPageLayout {
  const checkpoint = resume?.checkpoint;
  if (checkpoint?.metricsState) resume?.preparedMetrics?.restore(checkpoint.metricsState);
  const startBlock = checkpoint?.blockIndex ?? 0;
  const keepSections = resume ? firstKeepSectionIndexes(blocks) : undefined;
  const pageSectionIds = checkpoint?.pageSectionIds?.slice() ?? [];
  const pageNotes = checkpoint?.pageNotes.map(fragments => fragments.slice()) ?? [];
  const pageNoteHeights = checkpoint?.pageNoteHeights.slice() ?? [];
  const placements = checkpoint?.placements.slice() ?? [];
  const flowBreaks = checkpoint?.flowBreaks.slice() ?? [];
  const insertedPages = checkpoint?.insertedPages?.slice() ?? [];
  const movedSections = new Set(checkpoint?.movedSections);
  const seen = new Set(checkpoint?.seen);
  const lineHeight = positive(notes?.lineHeight ?? 1, 1), separator = nonNegative(notes?.separatorHeight ?? 0);
  let page = checkpoint?.page ?? 0, position = checkpoint?.position ?? 0, naturalBottom = checkpoint?.naturalBottom ?? 0;
  let inlineHeight = checkpoint?.inlineHeight ?? 0, previousDelta = checkpoint?.previousDelta ?? 0;
  const ensurePage = (index: number, sectionId?: string) => {
    while (pageSectionIds.length <= index) pageSectionIds.push(sectionId);
  };
  const reservation = (index: number) => pageNotes[index]?.length
    ? separator + (pageNoteHeights[index] ?? 0) : 0;
  const capacity = (index: number) => Math.max(lineHeight, Math.floor((metrics(index, pageSectionIds[index]).bodyHeight * 0.55 - separator) / lineHeight) * lineHeight);
  // Keep speculative reads on this side of the next reusable checkpoint.
  const tail = resume?.tail;
  let boundary = tail?.candidates.shift();
  let units = createPaginationUnitReader(blocks, true, startBlock, boundary?.blockIndex);
  while (true) {
    let next = units.read();
    if (boundary && !next && resume && tail) {
      const { blockIndex } = boundary;
      const joined = rejoinPagination(resume, boundary, { blockIndex, page, position, naturalBottom,
        inlineHeight, previousDelta, pageNotes, pageNoteHeights, seen, placements, flowBreaks, pageSectionIds,
        insertedPages, movedSections, metricsState: resume.preparedMetrics!.snapshot() });
      if (joined) {
        const prior = tail.previous.styledEnd!;
        const beforeWarnings = prior.beforeWarnings ?? tail.previous.metricsState!;
        resume.preparedMetrics!.restore(beforeWarnings);
        resume.styledEnd = { movedSections: prior.movedSections,
          beforeWarnings: keepSections?.size ? beforeWarnings : undefined };
        return { ...joined, sectionWarnings: publicationSectionFitWarnings(blocks, joined,
          i => metrics(i, joined.pageSectionIds![i]), prior.movedSections) };
      }
      boundary = tail.candidates.shift();
      units = createPaginationUnitReader(blocks, true, blockIndex, boundary?.blockIndex);
      next = units.read();
    }
    if (!next) break;
    const first = next;
    if (resume && first.first && first.blockIndex > startBlock && wantsComplexCheckpoint(resume, blocks, first.blockIndex, keepSections)) {
      retainComplexCheckpoint(resume, { blockIndex: first.blockIndex, page, position, naturalBottom, inlineHeight, previousDelta,
        pageNotes: pageNotes.map(fragments => fragments.slice()), pageNoteHeights: pageNoteHeights.slice(), seen: new Set(seen),
        placements: placements.slice(), flowBreaks: flowBreaks.slice(), pageSectionIds: pageSectionIds.slice(),
        insertedPages: insertedPages.slice(), movedSections: new Set(movedSections), metricsState: resume.preparedMetrics?.snapshot() });
    }
    ensurePage(page, first.sectionId);
    if (position <= 0.5 && !pageNotes[page]?.length) pageSectionIds[page] = first.sectionId;
    const advance = () => { page += 1; position = 0; ensurePage(page, first.sectionId); };
    if (first.insertedPagesBefore?.length) {
      if (position > 0.5) advance();
      while (reservation(page) > 0) advance();
      for (const insertion of first.insertedPagesBefore) {
        pageSectionIds[page] = undefined;
        insertedPages.push({ pageIndex: page, ...insertion });
        metrics(page, undefined, insertion.styleId ?? '');
        advance();
      }
    }
    const previous = blocks[first.blockIndex - 1];
    const sectionStart = first.first && first.sectionId !== undefined && previous?.sectionId !== first.sectionId;
    const keepSection = first.first && blocks[first.blockIndex]!.keepSectionTogether
      && (!previous || (previous.keepSectionId ?? previous.sectionId) !== first.keepSectionId);
    const group = units.collect(first, metrics(page, pageSectionIds[page]).bodyHeight, keepSection);
    const candidate = group[group.length - 1]!;
    const groupNotes = () => group.length === 1 && !first.noteIds.length ? []
      : [...new Set(group.flatMap(unit => unit.noteIds))].filter(id => !seen.has(id) && notes?.heights.has(id));
    let ids = groupNotes();
    let newNoteHeight = ids.reduce((sum, id) => sum + nonNegative(notes?.heights.get(id) ?? 0), 0);
    if (group.length > 1 && candidate.top + candidate.height - first.top + Math.min(capacity(page), newNoteHeight) + (newNoteHeight ? separator : 0) > metrics(page, pageSectionIds[page]).bodyHeight - 2) {
      units.splitGroup();
      ids = groupNotes();
      newNoteHeight = ids.reduce((sum, id) => sum + nonNegative(notes?.heights.get(id) ?? 0), 0);
    }
    const last = group[group.length - 1]!, height = last.top + last.height - first.top;
    position += Math.max(0, first.top - naturalBottom);
    if (first.forceBreak && position > 0.5) advance();
    const reserved = () => newNoteHeight ? separator + Math.min(capacity(page), Math.max(0, reservation(page) - separator) + newNoteHeight) : reservation(page);
    if (position > 0.5 && position + height + reserved() > metrics(page, pageSectionIds[page]).bodyHeight - 2) {
      if (sectionStart && first.sectionId) movedSections.add(keepSection ? first.keepSectionId! : first.sectionId);
      advance();
    }
    // A continued footnote can occupy pages before the next reference fits.
    while (reservation(page) > 0 && (position + height + reserved() > metrics(page, pageSectionIds[page]).bodyHeight - 2
      || reservation(page) - separator + ids.length * lineHeight > capacity(page) + 0.5)) advance();
    // For a keep-together note style, move the reference to a sheet where
    // the entire new note group fits. Oversized notes still continue in
    // complete lines, to avoid truncating or silently dropping content.
    if (notes?.allowPageContinuation === false && newNoteHeight > 0) {
      while (reservation(page) > 0 && newNoteHeight <= capacity(page)
        && reservation(page) - separator + newNoteHeight > capacity(page) + 0.5) advance();
    }
    for (const [noteIndex, id] of ids.entries()) {
      seen.add(id);
      let remaining = nonNegative(notes?.heights.get(id) ?? 0), offset = 0, notePage = page;
      while (remaining > 0.01) {
        ensurePage(notePage, first.sectionId);
        const fragments = pageNotes[notePage] ??= [];
        const used = pageNoteHeights[notePage] ?? 0;
        const following = notePage === page ? (ids.length - noteIndex - 1) * lineHeight : 0;
        const slice = Math.min(remaining, Math.max(0, capacity(notePage) - used - following));
        if (slice > 0.01) { fragments.push({ id, offset, height: slice }); pageNoteHeights[notePage] = used + slice; offset += slice; remaining -= slice; }
        notePage += 1;
      }
    }
    for (const unit of group) {
      const actualTop = metrics(page, pageSectionIds[page]).bodyTop + position + unit.top - first.top;
      const delta = actualTop - unit.top;
      if (unit.first) placements[unit.blockIndex] = { pageIndex: page, translateY: delta - inlineHeight };
      else if (delta > previousDelta + 0.5) {
        const height = delta - previousDelta; flowBreaks.push({ pageIndex: page, blockIndex: unit.blockIndex, textOffset: unit.textOffset, height }); inlineHeight += height;
      }
      previousDelta = delta;
    }
    position += height; naturalBottom = last.top + last.height;
    if (last.insertedPagesAfter?.length) {
      if (position > 0.5) advance();
      while (reservation(page) > 0) advance();
      for (const insertion of last.insertedPagesAfter) {
        pageSectionIds[page] = undefined;
        insertedPages.push({ pageIndex: page, ...insertion });
        metrics(page, undefined, insertion.styleId ?? '');
        advance();
      }
    }
  }
  ensurePage(0);
  const pageCount = [...placements, ...flowBreaks, ...insertedPages].reduce((count, item) => Math.max(count, item.pageIndex + 1), Math.max(1, pageNotes.length));
  const result = { pageCount, placements, flowBreaks, pageNotes, pageSectionIds, insertedPages };
  if (resume?.retain.length) resume.styledEnd = { movedSections,
    beforeWarnings: keepSections?.size ? resume.preparedMetrics?.snapshot() : undefined };
  return { ...result, sectionWarnings: publicationSectionFitWarnings(blocks, result, (index) => metrics(index, pageSectionIds[index]), movedSections) };
}

export function publicationSectionFitWarnings(blocks: readonly PublicationFlowBlock[], layout: PublicationPageLayout,
  metrics?: (index: number) => PublicationPageMetrics, movedSections: ReadonlySet<string> = new Set()) {
  const { placements, flowBreaks } = layout;
  const lastBreakPages = new Map<number, number>();
  for (const point of flowBreaks) lastBreakPages.set(point.blockIndex, Math.max(lastBreakPages.get(point.blockIndex) ?? 0, point.pageIndex));
  const ranges = new Map<string, { firstPage: number; lastPage: number; height: number; keep: boolean }>();
  blocks.forEach((block, blockIndex) => {
    const placement = placements[blockIndex];
    if (!block.sectionId || !placement) return;
    const lastPage = Math.max(placement.pageIndex, lastBreakPages.get(blockIndex) ?? 0);
    for (const id of new Set([block.sectionId, ...(block.keepSectionId ? [block.keepSectionId] : [])])) {
      const prior = ranges.get(id);
      ranges.set(id, { firstPage: Math.min(prior?.firstPage ?? placement.pageIndex, placement.pageIndex),
        lastPage: Math.max(prior?.lastPage ?? lastPage, lastPage), height: (prior?.height ?? 0) + block.height,
        keep: (prior?.keep ?? false) || !!block.keepSectionTogether });
    }
  });
  const sectionWarnings: NonNullable<PublicationPageLayout['sectionWarnings']> = [];
  for (const [sectionId, range] of ranges) {
    if (range.lastPage > range.firstPage) sectionWarnings.push({ sectionId, firstPage: range.firstPage, lastPage: range.lastPage,
      reason: range.keep && metrics && range.height > metrics(range.firstPage).bodyHeight ? 'oversized' : 'continued' });
    else if (movedSections.has(sectionId)) sectionWarnings.push({ sectionId, firstPage: range.firstPage, lastPage: range.lastPage, reason: 'moved' });
  }
  return sectionWarnings;
}


/** Read each presentation spacer once for a synchronous measurement of
 * one block. The snapshot is never retained across frames or mutations.
 * Keep DOM order and the original strict half-pixel comparison. */
export function measurePublicationSpacers(elements: Iterable<{ getBoundingClientRect(): { top: number; height: number } }>) {
  const rects = Array.from(elements, element => {
    const { top, height } = element.getBoundingClientRect();
    return { top, height };
  });
  const totalHeight = rects.reduce((sum, rect) => sum + rect.height, 0);
  // Typical table rows and text spacers are in vertical DOM order. Use
  // prefix sums only in that case, preserving the original summation order
  // and floating-point results. Non-monotonic layouts retain the scan.
  const ordered = rects.every((rect, index) => Number.isFinite(rect.top)
    && Number.isFinite(rect.height) && (index === 0 || rect.top >= rects[index - 1]!.top));
  const prefix = ordered && rects.length >= 8 ? [0] : undefined;
  if (prefix) for (const rect of rects) prefix.push(prefix.at(-1)! + rect.height);
  return {
    totalHeight,
    heightBefore(top: number): number {
      const threshold = top - 0.5;
      if (prefix) {
        let low = 0, high = rects.length;
        while (low < high) {
          const middle = (low + high) >>> 1;
          if (rects[middle]!.top < threshold) low = middle + 1;
          else high = middle;
        }
        return prefix[low]!;
      }
      let height = 0;
      for (const rect of rects) if (rect.top < threshold) height += rect.height;
      return height;
    },
  };
}

/** A superscript marker's top can intrude into the preceding text line's box.
 * Its lower edge locates the line that owns the marker, including table rows.
 */
export function findPublicationNoteLine(
  lines: readonly PublicationFlowLine[],
  markerBottom: number,
): PublicationFlowLine | undefined {
  const distance = (line: PublicationFlowLine) => Math.max(
    line.top - markerBottom, markerBottom - line.top - line.height, 0,
  );
  let nearest: PublicationFlowLine | undefined;
  let nearestDistance = Infinity;
  for (const line of lines) {
    const currentDistance = distance(line);
    if (!nearest || currentDistance < nearestDistance) {
      nearest = line;
      nearestDistance = currentDistance;
      // Zero is the minimum possible distance. Preserve the first match
      // when boxes overlap or a marker lies exactly on a shared edge.
      if (nearestDistance === 0) break;
    }
  }
  return nearest;
}

/**
 * A DOM Range is a glyph/run box, not a typographic line box. Different
 * inline fonts and superscripts can return several rectangles for one line.
 * Page spacers must only be inserted between complete, safe lines.
 */
export function coalescePublicationTextLines(
  fragments: readonly PublicationFlowLine[],
  text: string,
  lineHeight: number,
): PublicationFlowLine[] {
  const leading = positive(lineHeight, 1);
  const clusters: { center: number; top: number; bottom: number; offset: number }[] = [];
  for (const fragment of [...fragments].sort((a, b) => (a.top + a.height / 2) - (b.top + b.height / 2))) {
    const center = fragment.top + fragment.height / 2;
    const previous = clusters.at(-1);
    if (previous && Math.abs(center - previous.center) <= leading * 0.45) {
      previous.top = Math.min(previous.top, fragment.top);
      previous.bottom = Math.max(previous.bottom, fragment.top + fragment.height);
      previous.offset = Math.min(previous.offset, fragment.textOffset);
    } else {
      clusters.push({ center, top: fragment.top, bottom: fragment.top + fragment.height, offset: fragment.textOffset });
    }
  }
  const result: PublicationFlowLine[] = [];
  const wordCharacter = /[\p{L}\p{M}\p{N}]/u;
  for (const cluster of clusters) {
    const top = Math.max(0, Math.min(cluster.top, cluster.center - leading / 2));
    const bottom = Math.max(cluster.bottom, cluster.center + leading / 2, top + leading);
    const previous = result.at(-1);
    const before = text.slice(0, cluster.offset).match(/.$/su)?.[0] ?? '';
    const after = text.slice(cluster.offset).match(/^./su)?.[0] ?? '';
    // Inserting a block widget at an automatic/soft hyphen can make the
    // browser lose that hyphen. Keep both visual lines on the same sheet.
    // Literal visible hyphens remain legal breakpoints.
    const insideWord = (wordCharacter.test(before) || before === '\u00ad') && wordCharacter.test(after);
    if (previous && (insideWord || cluster.offset <= previous.textOffset)) {
      previous.height = Math.max(previous.top + previous.height, bottom) - previous.top;
    } else {
      result.push({ textOffset: cluster.offset, top, height: bottom - top });
    }
  }
  return result;
}

function normalizeLines(
  lines: readonly PublicationFlowLine[] | undefined,
  blockHeight: number,
): readonly PublicationFlowLine[] {
  if (!lines?.length) return [];
  // Browser measurements are normally already ordered, separated and
  // clipped. Read those lines directly, without copying and sorting them.
  if (Number.isFinite(blockHeight) && lines.every((line, i) =>
    Number.isSafeInteger(line.textOffset) && line.textOffset >= 0
    && line.top >= 0 && line.top <= blockHeight && (i === 0 || line.top - lines[i - 1]!.top > 0.5)
    && Number.isFinite(line.height) && line.height > 0)) return lines;
  return lines
    .map((line) => ({
      noteIds: line.noteIds,
      textOffset: Math.max(0, Math.trunc(nonNegative(line.textOffset))),
      top: Math.min(blockHeight, nonNegative(line.top)),
      height: nonNegative(line.height),
    }))
    .filter((line) => line.height > 0)
    .sort((left, right) => left.top - right.top || left.textOffset - right.textOffset)
    .filter((line, index, values) => (
      index === 0
      || Math.abs(line.top - values[index - 1]!.top) > 0.5
    ));
}

function positive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function nonNegative(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}


export interface PublicationPageNote {
  id: string;
  offset: number;
  height: number;
}

export interface PublicationFootnotes {
  heights: ReadonlyMap<string, number>;
  lineHeight: number;
  separatorHeight: number;
  /** Defaults to true for backwards-compatible, line-by-line continuation. */
  allowPageContinuation?: boolean;
}

/** Reserve footnote space while placing each reference line, before committing
 * the page. Long notes continue on subsequent sheets in whole measured lines.
 * The manuscript and its semantic note numbering remain untouched.
 */
function paginateWithFootnotes(
  blocks: readonly PublicationFlowBlock[],
  usablePageHeight: number,
  pageOverhead: number,
  notes: PublicationFootnotes,
  resume?: ComplexPaginationResume,
): PublicationPageLayout {
  const checkpoint = resume?.checkpoint;
  const startBlock = checkpoint?.blockIndex ?? 0;
  const bodyHeight = positive(usablePageHeight, 1);
  const stride = bodyHeight + nonNegative(pageOverhead);
  // offsetTop is integer-rounded while DOM ranges and CSS spacers are fractional.
  // Keep that rounding from putting the final glyph against the footnote rule.
  const bodyLimit = Math.max(1, bodyHeight - 2);
  const lineHeight = positive(notes.lineHeight, 1);
  const separator = nonNegative(notes.separatorHeight);
  const noteCapacity = Math.max(lineHeight, Math.floor((bodyHeight * 0.55 - separator) / lineHeight) * lineHeight);
  const pageNotes = checkpoint?.pageNotes.map(fragments => fragments.slice()) ?? [];
  const pageNoteHeights = checkpoint?.pageNoteHeights.slice() ?? [];
  const seen = new Set(checkpoint?.seen);
  const placements = checkpoint?.placements.slice() ?? [];
  const flowBreaks = checkpoint?.flowBreaks.slice() ?? [];
  const reserved = (page: number) => pageNotes[page]?.length
    ? separator + (pageNoteHeights[page] ?? 0) : 0;
  let page = checkpoint?.page ?? 0;
  let position = checkpoint?.position ?? 0;
  let naturalBottom = checkpoint?.naturalBottom ?? 0;
  let inlineHeight = checkpoint?.inlineHeight ?? 0;
  let previousDelta = checkpoint?.previousDelta ?? 0;

  const tail = resume?.tail;
  let boundary = tail?.candidates.shift();
  let units = createPaginationUnitReader(blocks, false, startBlock, boundary?.blockIndex);
  while (true) {
    let next = units.read();
    if (boundary && !next && resume && tail) {
      const { blockIndex } = boundary;
      const joined = rejoinPagination(resume, boundary, { blockIndex, page, position, naturalBottom,
        inlineHeight, previousDelta, pageNotes, pageNoteHeights, seen, placements, flowBreaks });
      if (joined) return joined;
      boundary = tail.candidates.shift();
      units = createPaginationUnitReader(blocks, false, blockIndex, boundary?.blockIndex);
      next = units.read();
    }
    if (!next) break;
    const first = next;
    if (resume && first.first && first.blockIndex > startBlock && wantsComplexCheckpoint(resume, blocks, first.blockIndex)) {
      retainComplexCheckpoint(resume, { blockIndex: first.blockIndex, page, position, naturalBottom, inlineHeight, previousDelta,
        pageNotes: pageNotes.map(fragments => fragments.slice()), pageNoteHeights: pageNoteHeights.slice(), seen: new Set(seen),
        placements: placements.slice(), flowBreaks: flowBreaks.slice() });
    }
    const group = units.collect(first, bodyHeight);
    const last = group[group.length - 1]!;
    const height = last.top + last.height - first.top;
    const ids = group.length === 1 && !first.noteIds.length ? []
      : [...new Set(group.flatMap(unit => unit.noteIds))].filter(id => !seen.has(id) && notes.heights.has(id));
    const newNoteHeight = ids.reduce((sum, id) => sum + nonNegative(notes.heights.get(id) ?? 0), 0);
    position += Math.max(0, first.top - naturalBottom);
    if (first.forceBreak && position > 0.5) {
      page += 1;
      position = 0;
    }
    const requiredReservation = () => {
      const existing = reserved(page);
      return newNoteHeight ? separator + Math.min(noteCapacity, Math.max(0, existing - separator) + newNoteHeight) : existing;
    };
    if (position > 0.5 && position + height + requiredReservation() > bodyLimit) {
      page += 1;
      position = 0;
    }
    // A carried note may fill much of the next sheet. Advance until this unit fits.
    while (reserved(page) > 0 && (position + height + requiredReservation() > bodyLimit
      || reserved(page) - separator + ids.length * lineHeight > noteCapacity + 0.5)) {
      page += 1;
      position = 0;
    }
    // Preserve whole footnotes when they fit on an otherwise available sheet.
    // A note larger than a sheet's note area still has to continue.
    if (notes.allowPageContinuation === false && newNoteHeight > 0 && newNoteHeight <= noteCapacity) {
      while (reserved(page) > 0 && reserved(page) - separator + newNoteHeight > noteCapacity + 0.5) {
        page += 1;
        position = 0;
      }
    }
    for (const [noteIndex, id] of ids.entries()) {
      seen.add(id);
      let remaining = nonNegative(notes.heights.get(id) ?? 0);
      let offset = 0;
      let notePage = page;
      while (remaining > 0.01) {
        const fragments = pageNotes[notePage] ??= [];
        const used = pageNoteHeights[notePage] ?? 0;
        // Leave at least one line for every other reference introduced here.
        const followingStarts = notePage === page ? (ids.length - noteIndex - 1) * lineHeight : 0;
        const available = Math.max(0, noteCapacity - used - followingStarts);
        const slice = Math.min(remaining, available);
        if (slice > 0.01) {
          fragments.push({ id, offset, height: slice });
          pageNoteHeights[notePage] = used + slice;
          offset += slice;
          remaining -= slice;
        }
        notePage += 1;
      }
    }
    for (const unit of group) {
      const actualTop = page * stride + position + unit.top - first.top;
      const delta = actualTop - unit.top;
      if (unit.first) {
        placements[unit.blockIndex] = { pageIndex: page, translateY: delta - inlineHeight };
      } else if (delta > previousDelta + 0.5) {
        const height = delta - previousDelta;
        flowBreaks.push({ pageIndex: page, blockIndex: unit.blockIndex, textOffset: unit.textOffset, height });
        inlineHeight += height;
      }
      previousDelta = delta;
    }
    position += height;
    naturalBottom = last.top + last.height;
  }
  return { pageCount: Math.max(1, page + 1, pageNotes.length), placements, flowBreaks, pageNotes };
}
