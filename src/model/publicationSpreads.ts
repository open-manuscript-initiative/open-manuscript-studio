/** Facing pages always start with a recto (odd, right-hand) page. */
export function publicationFirstPageNumber(page: { pageNumberStart?: number; facingPages?: boolean }): number {
  const value = Number.isFinite(page.pageNumberStart) ? Math.max(0, Math.trunc(page.pageNumberStart!)) : 1;
  return page.facingPages ? Math.max(1, value + (value % 2 === 0 ? 1 : 0)) : value;
}

export interface PublicationSheetSize { width: number; height: number }
export interface PublicationSheetPosition {
  x: number;
  top: number;
  /** Pagination stays in a continuous vertical coordinate space. */
  flowTop: number;
  side: 'left' | 'right';
  spread: number;
}

/** The missing first verso is pasteboard, never an inserted manuscript page.
 * Variable-sized masters align at the spine and use the taller sheet per row. */
export function arrangePublicationSheets(sizes: readonly PublicationSheetSize[], facingPages: boolean, gap: number) {
  const spine = Math.max(0, ...sizes.map((page) => page.width));
  const pages: PublicationSheetPosition[] = [];
  let flowTop = 0, top = 0;
  for (let index = 0; index < sizes.length; index += 1) {
    const size = sizes[index]!;
    const right = index % 2 === 0;
    pages.push({ x: facingPages ? (right ? spine : spine - size.width) : 0,
      top: facingPages ? top : flowTop, flowTop, side: right ? 'right' : 'left',
      spread: facingPages ? Math.ceil(index / 2) : index });
    flowTop += size.height + gap;
    if (facingPages && (right || index === sizes.length - 1)) {
      top += Math.max(size.height, right && index > 0 ? sizes[index - 1]!.height : 0) + gap;
    }
  }
  return { pages, width: spine * (facingPages ? 2 : 1),
    height: Math.max(0, (facingPages ? top : flowTop) - (sizes.length ? gap : 0)) };
}

/** Stable ordered grouping. Missing keys are kept distinct; callers decide
 * whether a missing key is a valid anchor. */
export function groupPublicationItemsByKey<T, K>(items: readonly T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/** Index one sheet arrangement, then find the same visible range as the
 * previous linear scan. Facing pages can share a top and have different
 * heights, so search prefix maximum bottoms, not individual bottoms. */
export function createPublicationVisiblePageIndex(pages: readonly { top: number; height: number }[]) {
  const tops: number[] = [];
  const maxBottoms: number[] = [];
  let ordered = true;
  let bottom = -Infinity;
  for (const page of pages) {
    if (!Number.isFinite(page.top) || !Number.isFinite(page.height)
      || (tops.length > 0 && page.top < tops[tops.length - 1]!)) ordered = false;
    tops.push(page.top);
    bottom = Math.max(bottom, page.top + page.height);
    maxBottoms.push(bottom);
  }
  const boundary = (values: readonly number[], precedes: (value: number) => boolean) => {
    let low = 0, high = values.length;
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2);
      if (precedes(values[mid]!)) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  return {
    range(minTop: number, maxTop: number): { start: number; end: number } {
      if (!ordered || !Number.isFinite(minTop) || !Number.isFinite(maxTop)) {
        const first = pages.findIndex(page => page.top + page.height >= minTop);
        return { start: first < 0 ? Math.max(0, pages.length - 1) : first,
          end: Math.min(pages.length, pages.filter(page => page.top <= maxTop).length + 1) };
      }
      const first = boundary(maxBottoms, value => value < minTop);
      const last = boundary(tops, value => value <= maxTop);
      return { start: first === pages.length ? Math.max(0, pages.length - 1) : first,
        end: Math.min(pages.length, last + 1) };
    },
  };
}
