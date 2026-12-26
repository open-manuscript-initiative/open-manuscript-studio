import { LIST_ATTRIBUTE_NAMES } from '../model/directListFormatting';
import { PARAGRAPH_FORMAT_NAMES } from '../model/directParagraphFormatting';
import type { JSONContent } from '@tiptap/core';

import { buildSectionOutline, getParentSectionId, withParentSectionId } from '../model/sectionStructure';
import { isVisualBlock } from '../model/visualBlocks';
import type { OmiBlock, OmiSection, OmiVisualBlockData } from '../types/omi';

import type { DerivedCache } from '../model/derivedMemoryCache';

export const OMI_VISUAL_NODE = 'omiVisualBlock';

export interface ContinuousNodeAttributes {
  omiBlockId?: string | null;
  omiSectionId?: string | null;
  omiBlockType?: string | null;
  omiAnchorId?: string | null;
  omiSectionNumber?: string | null;
  omiParagraphStyleId?: string | null;
  omiNextParagraphStyleId?: string | null;
  omiTabStopsMm?: string | null;
  omiVisual?: OmiVisualBlockData | null;
}

export interface ProjectContinuousDocumentOptions {
  createId?: () => string;
  /** Only pass for immutable JSON snapshots from ContinuousSnapshotCache. */
  textContentCache?: DerivedCache<JSONContent, string>;
}

interface ResolvedTopLevelPosition {
  depth: number;
  pos: number;
  node: (depth: number) => {
    nodeSize: number;
    attrs: Record<string, unknown>;
    childCount?: number;
    child?: (index: number) => { nodeSize: number; attrs: Record<string, unknown> };
  };
  start: (depth: number) => number;
  end: (depth: number) => number;
}

/**
 * Detects the common local-editor echo path without serializing or deeply
 * comparing a large study. Projection preserves the exact OMI section objects
 * it hands to the store unless another semantic synchronizer actually changes
 * them.
 */
export function sectionsShareIdentity(
  first: readonly OmiSection[],
  second: readonly OmiSection[],
): boolean {
  return first.length === second.length
    && first.every((section, index) => section === second[index]);
}

/**
 * Builds one ProseMirror document for the supplied study subtree. OMI block
 * and section identifiers travel as node attributes, while paragraphs and
 * descendant headings remain natively editable inside that study's host.
 */
export function buildContinuousManuscriptDocument(
  sections: readonly OmiSection[],
  sectionNumbers: ReadonlyMap<string, string> = new Map(),
  paragraphStyleNextById: ReadonlyMap<string, string> = new Map(),
  defaultParagraphStyleId = '',
): JSONContent {
  const content: JSONContent[] = [];

  for (const entry of buildSectionOutline(sections)) {
    const { section } = entry;
    const depth = Math.max(0, Math.min(5, entry.depth));
    const firstBlock = section.blocks[0];
    const hasHeading = firstBlock?.type === 'heading';

    // Preserve named legacy sections, but do not recreate a heading for an
    // untitled body section after the author deletes or converts its heading.
    if (!hasHeading && section.title.trim()) {
      content.push({
        type: 'heading',
        attrs: structuralAttributes({
          omiBlockId: `${section.id}--heading`,
          omiSectionId: section.id,
          omiBlockType: 'heading',
          omiAnchorId: section.id,
          omiSectionNumber: sectionNumbers.get(section.id) ?? null,
          omiTabStopsMm: section.layout?.tabStopsMm?.length
            ? section.layout.tabStopsMm.join(' ')
            : null,
          level: depth + 1,
        }),
        ...(section.title
          ? { content: [{ type: 'text', text: section.title }] }
          : {}),
      });
    }

    section.blocks.forEach((block) => {
      if (isVisualBlock(block)) {
        content.push({
          type: OMI_VISUAL_NODE,
          attrs: structuralAttributes({
            omiBlockId: block.id,
            omiSectionId: section.id,
            omiBlockType: block.type,
            omiAnchorId: block.id,
            omiTabStopsMm: section.layout?.tabStopsMm?.length
            ? section.layout.tabStopsMm.join(' ')
            : null,
            omiVisual: block.visual,
          }),
        });
        return;
      }

      const storedNodes = readStoredBlockNodes(block);
      storedNodes.forEach((storedNode, nodeIndex) => {
        const blockId = nodeIndex === 0 ? block.id : `${block.id}--part-${nodeIndex + 1}`;
        const heading = storedNode.type === 'heading';
        const node = cloneJson(storedNode);
        node.attrs = structuralAttributes({
          ...(node.attrs ?? {}),
          omiBlockId: blockId,
          omiSectionId: section.id,
          omiBlockType: nodeIndex === 0 ? block.type : blockTypeForNode(node),
          omiAnchorId: heading ? section.id : blockId,
          omiSectionNumber: heading ? sectionNumbers.get(section.id) ?? null : null,
          omiParagraphStyleId: heading ? null : block.paragraphStyleId ?? null,
          omiNextParagraphStyleId: heading
            ? null
            : paragraphStyleNextById.get(
                block.paragraphStyleId ?? defaultParagraphStyleId,
              ) ?? null,
          omiTabStopsMm: section.layout?.tabStopsMm?.length
            ? section.layout.tabStopsMm.join(' ')
            : null,
        });
        content.push(node);
      });
    });
  }

  return {
    type: 'doc',
    content: content.length > 0 ? content : [{ type: 'paragraph' }],
  };
}

/**
 * Projects one live study editor tree back into OMI. Headings define sections
 * and their levels define the parent hierarchy; all other nodes belong to the
 * preceding heading. Existing identifiers and block metadata are retained
 * whenever possible, while newly split/created nodes receive stable IDs.
 */
export function projectContinuousManuscriptDocument(
  document: JSONContent,
  previousSections: readonly OmiSection[],
  options: ProjectContinuousDocumentOptions = {},
): OmiSection[] {
  const createId = options.createId ?? (() => crypto.randomUUID());
  const previousBlocks = new Map<string, OmiBlock>();
  const previousSectionsById = new Map<string, OmiSection>();
  for (const section of previousSections) {
    previousSectionsById.set(section.id, section);
    for (const block of section.blocks) previousBlocks.set(block.id, block);
  }

  const usedBlockIds = new Set<string>();
  const usedSectionIds = new Set<string>();
  const sections: OmiSection[] = [];
  const headingStack: Array<{ id: string; level: number }> = [];
  let currentSection: OmiSection | null = null;

  const uniqueId = (candidate: unknown, used: Set<string>) => {
    const normalized = typeof candidate === 'string' && candidate.trim()
      ? candidate.trim()
      : '';
    if (normalized && !used.has(normalized)) {
      used.add(normalized);
      return normalized;
    }
    let generated = createId();
    while (!generated || used.has(generated)) generated = createId();
    used.add(generated);
    return generated;
  };

  for (const editorNode of document.content ?? []) {
    const attrs = (editorNode.attrs ?? {}) as ContinuousNodeAttributes & {
      level?: number;
    };
    const blockId = uniqueId(attrs.omiBlockId, usedBlockIds);

    if (editorNode.type === 'heading') {
      const sectionId = uniqueId(attrs.omiSectionId, usedSectionIds);
      const level = clampHeadingLevel(attrs.level);
      while (headingStack.length && headingStack[headingStack.length - 1]!.level >= level) {
        headingStack.pop();
      }
      const parentSectionId = headingStack[headingStack.length - 1]?.id;
      const previousSection = previousSectionsById.get(sectionId);
      const headingBlock = textBlockFromNode(
        editorNode,
        blockId,
        previousBlocks.get(blockId),
        'heading',
        options.textContentCache,
      );
      currentSection = withParentSectionId(
        {
          ...(previousSection ?? {}),
          id: sectionId,
          title: textFromNode(editorNode),
          blocks: [headingBlock],
        },
        parentSectionId,
      );
      sections.push(currentSection);
      headingStack.push({ id: sectionId, level });
      continue;
    }

    const source = typeof attrs.omiSectionId === 'string' ? previousSectionsById.get(attrs.omiSectionId) : undefined;
    // Untitled sections already present in the manuscript have an identity
    // even without a heading. Removing a named heading still joins its text.
    const distinctBody = source && !source.title.trim() && source.blocks[0]?.type !== 'heading'
      && !usedSectionIds.has(source.id);
    if (!currentSection || distinctBody) {
      const sectionId = uniqueId(attrs.omiSectionId, usedSectionIds);
      const previousSection = previousSectionsById.get(sectionId);
      const parent = previousSection && getParentSectionId(previousSection);
      while (headingStack.length && headingStack.at(-1)?.id !== parent) headingStack.pop();
      currentSection = withParentSectionId(
        {
          ...(previousSection ?? {}),
          id: sectionId,
          title: '',
          blocks: [],
        },
        parent,
      );
      sections.push(currentSection);
    }

    const block = editorNode.type === OMI_VISUAL_NODE
      ? visualBlockFromNode(editorNode, blockId, previousBlocks.get(blockId))
      : textBlockFromNode(
          editorNode,
          blockId,
          previousBlocks.get(blockId),
          blockTypeForNode(editorNode),
          options.textContentCache,
        );
    currentSection.blocks.push(block);
  }

  // Preserve untouched section identities for React, note indexes and other derived caches.
  return sections.map((section) => {
    const previous = previousSectionsById.get(section.id);
    return previous && previous.title === section.title
      && getParentSectionId(previous) === getParentSectionId(section)
      && previous.blocks.length === section.blocks.length
      && previous.blocks.every((block, index) => block === section.blocks[index])
      ? previous : section;
  });
}

/**
 * Resolves the active top-level block from ProseMirror's already-resolved
 * selection position. For normal text selections this is O(document depth)
 * and avoids rescanning every preceding top-level node on each transaction.
 * Root-level gap/node selections retain the legacy scan as a compatibility
 * fallback.
 */
export function getTopLevelBlockFromResolvedPosition(
  position: ResolvedTopLevelPosition,
): { blockId: string; sectionId?: string; start: number; end: number } | null {
  if (position.depth < 1) {
    const root = position.node(0);
    if (
      typeof root.childCount !== 'number'
      || typeof root.child !== 'function'
    ) {
      return null;
    }
    const child = root.child;
    return getTopLevelBlockAtPosition(
      {
        childCount: root.childCount,
        // ProseMirror Node.child reads from `this.content`; passing the method
        // reference directly loses that receiver for root-depth selections.
        child: (index) => child.call(root, index),
      },
      position.pos,
    );
  }

  const node = position.node(1);
  const blockId = stringAttribute(node.attrs.omiBlockId);
  if (!blockId) return null;

  return {
    blockId,
    sectionId: stringAttribute(node.attrs.omiSectionId) || undefined,
    start: position.start(1),
    end: position.end(1),
  };
}

export function getTopLevelBlockAtPosition(
  document: { childCount: number; child: (index: number) => { nodeSize: number; attrs: Record<string, unknown> } },
  position: number,
): { blockId: string; sectionId?: string; start: number; end: number } | null {
  let offset = 0;
  for (let index = 0; index < document.childCount; index += 1) {
    const node = document.child(index);
    const start = offset + 1;
    const end = offset + node.nodeSize - 1;
    if (position >= offset && position <= offset + node.nodeSize) {
      const blockId = stringAttribute(node.attrs.omiBlockId);
      if (!blockId) return null;
      return {
        blockId,
        sectionId: stringAttribute(node.attrs.omiSectionId) || undefined,
        start,
        end,
      };
    }
    offset += node.nodeSize;
  }
  return null;
}

export function stripContinuousAttributes(node: JSONContent): JSONContent {
  const next = cloneJson(node);
  if (next.attrs) {
    const attrs = { ...next.attrs };
    delete attrs.omiBlockId;
    delete attrs.omiSectionId;
    delete attrs.omiBlockType;
    delete attrs.omiAnchorId;
    delete attrs.omiSectionNumber;
    delete attrs.omiParagraphStyleId;
    delete attrs.omiNextParagraphStyleId;
    delete attrs.omiTabStopsMm;
    delete attrs.omiVisual;
    if (next.type !== 'codeBlock' || typeof attrs.omiLatexAssets !== 'string') delete attrs.omiLatexAssets;
    if (next.type !== 'codeBlock' || !Array.isArray(attrs.omiLatexRecords)) delete attrs.omiLatexRecords;
    if (next.type !== 'codeBlock' || typeof attrs.omiLatexMap !== 'string') delete attrs.omiLatexMap;
    if (next.type !== 'codeBlock' || typeof attrs.omiSourceName !== 'string') delete attrs.omiSourceName;
    if (next.type !== 'codeBlock' || attrs.omiHideFromPublication !== true) delete attrs.omiHideFromPublication;
    if (next.type === 'hardBreak' && attrs.omiBreakType !== 'page') delete attrs.omiBreakType;
    if (attrs.omiWordParagraphStyle == null) delete attrs.omiWordParagraphStyle;
    // Schema defaults must not become explicit local overrides on save.
    for (const name of [...PARAGRAPH_FORMAT_NAMES, ...LIST_ATTRIBUTE_NAMES]) if (attrs[name] == null) delete attrs[name];
    next.attrs = Object.keys(attrs).length ? attrs : undefined;
  }
  if (next.marks) next.marks = next.marks.map(mark => {
    if (mark.type !== 'omiUnderline' || mark.attrs?.variant != null) return mark;
    const attrs = { ...mark.attrs };
    delete attrs.variant;
    return { ...mark, attrs: Object.keys(attrs).length ? attrs : undefined };
  });
  if (next.content) next.content = next.content.map(stripContinuousAttributes);
  return next;
}

function readStoredBlockNodes(block: OmiBlock): JSONContent[] {
  if (!block.content.trim()) return [{ type: nodeTypeForBlock(block.type) }];
  try {
    const parsed = JSON.parse(block.content) as JSONContent;
    if (parsed?.type === 'doc' && Array.isArray(parsed.content) && parsed.content.length) {
      return parsed.content;
    }
  } catch {
    // Legacy plain text is normalized below.
  }
  return [{
    type: nodeTypeForBlock(block.type),
    content: [{ type: 'text', text: block.content }],
  }];
}

function textBlockFromNode(
  editorNode: JSONContent,
  blockId: string,
  previousBlock: OmiBlock | undefined,
  type: string,
  textContentCache?: DerivedCache<JSONContent, string>,
): OmiBlock {
  const attrs = (editorNode.attrs ?? {}) as ContinuousNodeAttributes;
  const paragraphStyleId = type === 'heading'
    ? undefined
    : stringAttribute(attrs.omiParagraphStyleId) || undefined;
  let content = textContentCache?.get(editorNode);
  if (content === undefined) {
    content = JSON.stringify({ type: 'doc', content: [stripContinuousAttributes(editorNode)] });
    textContentCache?.set(editorNode, content);
  }
  if (previousBlock?.id === blockId && previousBlock.type === type
    && previousBlock.content === content && previousBlock.paragraphStyleId === paragraphStyleId
    && previousBlock.visual === undefined) return previousBlock;
  return { ...(previousBlock ?? {}), id: blockId, type, content, paragraphStyleId, visual: undefined };
}

function visualBlockFromNode(
  editorNode: JSONContent,
  blockId: string,
  previousBlock: OmiBlock | undefined,
): OmiBlock {
  const attrs = (editorNode.attrs ?? {}) as ContinuousNodeAttributes;
  const visual = attrs.omiVisual ?? previousBlock?.visual;
  const type = stringAttribute(attrs.omiBlockType) || visual?.kind || previousBlock?.type || 'figure';
  if (previousBlock?.id === blockId && previousBlock.type === type
    && previousBlock.content === '' && previousBlock.visual === visual) return previousBlock;
  return {
    ...(previousBlock ?? {}),
    id: blockId,
    type,
    content: '',
    ...(visual ? { visual } : {}),
  };
}

function blockTypeForNode(node: JSONContent): string {
  const stored = stringAttribute((node.attrs as ContinuousNodeAttributes | undefined)?.omiBlockType);
  if (stored && stored !== 'heading') return stored;
  if (node.type === 'heading') return 'heading';
  if (node.type === 'blockquote') return 'quote';
  return 'paragraph';
}

function nodeTypeForBlock(blockType: string): string {
  if (blockType === 'heading') return 'heading';
  if (blockType === 'quote') return 'blockquote';
  return 'paragraph';
}

function clampHeadingLevel(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) ? Math.max(1, Math.min(6, Math.trunc(numeric))) : 1;
}

function textFromNode(node: JSONContent): string {
  if (typeof node.text === 'string') return node.text;
  return (node.content ?? []).map(textFromNode).join(' ').replace(/\s+/g, ' ').trim();
}

function structuralAttributes(attributes: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(attributes).filter(([, value]) => value !== undefined),
  );
}

function stringAttribute(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
