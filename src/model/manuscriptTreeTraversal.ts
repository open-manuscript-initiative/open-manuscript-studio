import type { OmiBlock, OmiSection } from '../types/omi';

/**
 * Preorder traversal of both supported OMI representations: flat sections
 * with parentSectionId, and embedded section/block child trees.
 *
 * Cycles are ignored here; the validator diagnoses malformed structure.
 * Traversal never changes manuscript data or interprets author text.
 */
export function* walkManuscriptStructure(
  sections: readonly OmiSection[],
): Generator<
  | { kind: 'section'; section: OmiSection }
  | { kind: 'block'; section: OmiSection; block: OmiBlock }
> {
  const active = new Set<object>();

  function* visitBlock(section: OmiSection, block: OmiBlock): Generator<{ kind: 'block'; section: OmiSection; block: OmiBlock }> {
    if (active.has(block)) return;
    active.add(block);
    yield { kind: 'block', section, block };
    for (const child of block.children ?? []) yield* visitBlock(section, child);
    active.delete(block);
  }

  function* visitSection(section: OmiSection): Generator<
    | { kind: 'section'; section: OmiSection }
    | { kind: 'block'; section: OmiSection; block: OmiBlock }
  > {
    if (active.has(section)) return;
    active.add(section);
    yield { kind: 'section', section };
    for (const block of section.blocks) yield* visitBlock(section, block);
    for (const child of section.children ?? []) yield* visitSection(child);
    active.delete(section);
  }

  for (const section of sections) yield* visitSection(section);
}

export function findManuscriptBlock(sections: readonly OmiSection[], blockId: string) {
  for (const item of walkManuscriptStructure(sections)) {
    if (item.kind === 'block' && item.block.id === blockId) return item;
  }
  return undefined;
}

/** Apply a transformation at any depth, preserving unchanged objects.
 * A null result omits this block but retains its independently editable children. */
export function mapManuscriptBlocks(
  sections: readonly OmiSection[],
  transform: (block: OmiBlock) => OmiBlock | null,
): OmiSection[] {
  const active = new Set<object>();

  function mapBlocks(items: OmiBlock[]): OmiBlock[] {
    const result: OmiBlock[] = [];
    let changed = false;
    for (const block of items) {
      if (active.has(block)) {
        result.push(block);
        continue;
      }
      active.add(block);
      const children = block.children && mapBlocks(block.children);
      active.delete(block);
      const next = transform(children === block.children ? block : { ...block, children });
      if (next !== block) changed = true;
      if (next) result.push(next);
      else if (children) for (const child of children) result.push(child);
    }
    return changed ? result : items;
  }

  function mapSection(section: OmiSection): OmiSection {
    if (active.has(section)) return section;
    active.add(section);
    const blocks = mapBlocks(section.blocks);
    const children = section.children?.map(mapSection);
    active.delete(section);
    const blocksChanged = blocks !== section.blocks;
    const childrenChanged = children?.some((child, index) => child !== section.children?.[index]) ?? false;
    return blocksChanged || childrenChanged
      ? { ...section, ...(blocksChanged ? { blocks } : {}), ...(childrenChanged ? { children } : {}) }
      : section;
  }

  return sections.map(mapSection);
}

/** Remove one addressable block subtree without flattening either tree representation. */
export function removeManuscriptBlock(sections: readonly OmiSection[], blockId: string): OmiSection[] {
  const active = new Set<object>();
  function mapBlock(block: OmiBlock): OmiBlock {
    if (active.has(block) || !block.children) return block;
    active.add(block);
    const children = mapBlocks(block.children);
    active.delete(block);
    return children.length !== block.children.length || children.some((item, index) => item !== block.children?.[index])
      ? { ...block, children } : block;
  }
  function mapBlocks(blocks: readonly OmiBlock[]): OmiBlock[] {
    return blocks.filter(block => block.id !== blockId).map(mapBlock);
  }
  function mapSection(section: OmiSection): OmiSection {
    if (active.has(section)) return section;
    active.add(section);
    const blocks = mapBlocks(section.blocks), children = section.children?.map(mapSection);
    active.delete(section);
    const changed = blocks.length !== section.blocks.length || blocks.some((item, index) => item !== section.blocks[index])
      || children?.some((item, index) => item !== section.children?.[index]);
    return changed ? { ...section, blocks, ...(children ? { children } : {}) } : section;
  }
  return sections.map(mapSection);
}
