import type { PublicationFlowBlock, PublicationFlowLine } from './publicationPageLayout';

// A block record is [top, height, line count], followed by that many
// [top, height, text offset] records. Keep JS number precision throughout.
const STRIDE = 3;
const MAX_GEOMETRY_BYTES = 8 * 1024 * 1024;
// Limit temporary map growth separately from the retained pagination cache.
const MAX_METADATA_ENTRIES = 16_384;
const MAX_RECORDS = Math.floor(MAX_GEOMETRY_BYTES / (STRIDE * Float64Array.BYTES_PER_ELEMENT));

type BlockProperties = Omit<PublicationFlowBlock, 'top' | 'height' | 'lines'>;

export interface PublicationPaginationTransfer {
  geometry: Float64Array<ArrayBuffer>;
  blockCount: number;
  // Consecutive paragraphs usually have the same section and flow rules.
  properties: Map<number, BlockProperties>;
  // Offsets into geometry, in elements. Missing and empty note lists
  // have identical pagination semantics.
  lineNotes: Map<number, readonly string[]>;
}

function sameProperties(previous: BlockProperties, block: PublicationFlowBlock) {
  return previous.sectionId === block.sectionId && previous.leadingHeight === block.leadingHeight
    && previous.splittable === block.splittable && previous.keepWithNext === block.keepWithNext
    && previous.keepTogether === block.keepTogether && previous.forcePageBreakBefore === block.forcePageBreakBefore
    && previous.keepSectionTogether === block.keepSectionTogether && previous.keepSectionId === block.keepSectionId
    && !previous.noteIds?.length && !block.noteIds?.length
    && !previous.insertedPagesBefore?.length && !block.insertedPagesBefore?.length
    && !previous.insertedPagesAfter?.length && !block.insertedPagesAfter?.length;
}

/** Only the newly allocated geometry buffer can be detached. The canvas
 * retains its measurements for local fallback and subsequent edits. */
export function packPublicationBlocks(blocks: readonly PublicationFlowBlock[]): PublicationPaginationTransfer | undefined {
  let records = blocks.length;
  if (records < 256 || records > MAX_RECORDS) return undefined;
  for (const block of blocks) {
    records += block.lines?.length ?? 0;
    if (records > MAX_RECORDS) return undefined;
  }

  const geometry = new Float64Array(records * STRIDE);
  const properties = new Map<number, BlockProperties>();
  const lineNotes = new Map<number, readonly string[]>();
  let cursor = 0;
  let previous: BlockProperties | undefined;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    if (!previous || !sameProperties(previous, block)) {
      const { sectionId, leadingHeight, splittable, keepWithNext, keepTogether, forcePageBreakBefore,
        keepSectionTogether, keepSectionId, noteIds, insertedPagesBefore, insertedPagesAfter } = block;
      previous = { sectionId, leadingHeight, splittable, keepWithNext, keepTogether, forcePageBreakBefore,
        keepSectionTogether, keepSectionId, noteIds, insertedPagesBefore, insertedPagesAfter };
      if (properties.size + lineNotes.size >= MAX_METADATA_ENTRIES) return undefined;
      properties.set(i, previous);
    }
    geometry[cursor++] = block.top;
    geometry[cursor++] = block.height;
    geometry[cursor++] = block.lines?.length ?? -1;
    if (block.lines) for (const line of block.lines) {
      if (line.noteIds?.length) {
        if (properties.size + lineNotes.size >= MAX_METADATA_ENTRIES) return undefined;
        lineNotes.set(cursor, line.noteIds);
      }
      geometry[cursor++] = line.top;
      geometry[cursor++] = line.height;
      geometry[cursor++] = line.textOffset;
    }
  }
  return { geometry, blockCount: blocks.length, properties, lineNotes };
}

export function unpackPublicationBlocks(packet: PublicationPaginationTransfer): PublicationFlowBlock[] {
  const { geometry, blockCount, properties, lineNotes } = packet;
  if (!(geometry instanceof Float64Array) || properties.size + lineNotes.size > MAX_METADATA_ENTRIES
      || !Number.isSafeInteger(blockCount) || blockCount < 1 || blockCount * STRIDE > geometry.length
      || geometry.byteLength > MAX_GEOMETRY_BYTES || !properties.has(0)) {
    throw new Error('Invalid publication geometry');
  }
  const blocks: PublicationFlowBlock[] = [];
  let cursor = 0;
  let current = properties.get(0)!;
  for (let i = 0; i < blockCount; i++) {
    current = properties.get(i) ?? current;
    const top = geometry[cursor++]!;
    const height = geometry[cursor++]!;
    const count = geometry[cursor++]!;
    if (!Number.isSafeInteger(count) || count < -1 || cursor + count * STRIDE > geometry.length) {
      throw new Error('Invalid publication line count');
    }
    const lines: PublicationFlowLine[] | undefined = count < 0 ? undefined : [];
    for (let j = 0; j < count; j++) {
      const noteIds = lineNotes.get(cursor);
      lines!.push({ top: geometry[cursor++]!, height: geometry[cursor++]!, textOffset: geometry[cursor++]!, noteIds });
    }
    blocks.push({ ...current, top, height, lines });
  }
  if (cursor !== geometry.length) throw new Error('Unexpected trailing publication geometry');
  return blocks;
}
