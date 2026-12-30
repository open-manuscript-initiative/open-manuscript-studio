import { createSectionHeadingBlock } from './atomicTextBlocks';
import {
  EMPTY_SECTION_CONTENT,
  getParentSectionId,
  buildSectionOutline,
  withParentSectionId,
} from './sectionStructure';
import type { OmiStudyMetadata } from './studyMetadata';
import type { OmiAsset } from '../types/assets';
import type {
  OmiBlock,
  OmiManuscriptState,
  PendingProofingComment,
  OmiSection,
} from '../types/omi';

export interface OmiStudyImportOptions {
  sourceFileName?: string;
  importedAt?: string;
  /** Commit editor-normalized section headings when assembling new PKP studies. */
  materializeMissingHeadings?: boolean;
  createId?: () => string;
}

export interface OmiStudyImportResult {
  state: OmiManuscriptState;
  rootSectionId: string;
  importedSections: OmiSection[];
  importedAgents: OmiManuscriptState['agents'];
  importedContributions: OmiManuscriptState['contributions'];
  idMap: ReadonlyMap<string, string>;
  assetIdMap: ReadonlyMap<string, string>;
}

interface ImportPayload {
  sections: OmiSection[];
  agents: OmiManuscriptState['agents'];
  contributions: OmiManuscriptState['contributions'];
  annotations: OmiManuscriptState['annotations'];
  pendingComments: PendingProofingComment[];
  bibliographicRecords: NonNullable<OmiManuscriptState['bibliographicRecords']>;
  citations: OmiManuscriptState['citations'];
  citationClusters: NonNullable<OmiManuscriptState['citationClusters']>;
  crossReferences: NonNullable<OmiManuscriptState['crossReferences']>;
  assets: OmiAsset[];
  namedAnchors: NonNullable<OmiManuscriptState['namedAnchors']>;
  indexDefinitions: NonNullable<OmiManuscriptState['indexDefinitions']>;
  indexEntries: NonNullable<OmiManuscriptState['indexEntries']>;
  generatedIndexes: NonNullable<OmiManuscriptState['generatedIndexes']>;
  semanticFields: NonNullable<OmiManuscriptState['semanticFields']>;
  computedFields: NonNullable<OmiManuscriptState['computedFields']>;
}

/**
 * Inserts one complete OMI document as one independently editable study.
 * Imported internal identities are re-keyed while external scholarly values
 * such as DOI, ORCID and ROR remain unchanged.
 */
export function mergeOmiDocumentAsStudy(
  volume: OmiManuscriptState,
  source: OmiManuscriptState,
  options: OmiStudyImportOptions = {},
): OmiStudyImportResult {
  const { additions, ...result } = prepareStudyImport(source, options, collectReservedIds(volume));
  const collections = copyImportPayload(volume);
  appendImportPayload(collections, additions);
  return { state: assembleImport(volume, collections), ...result };
}

/** Private, one-shot assembly for an ordered sequence of studies. The
 * destination's collections are copied only once; source and destination
 * objects are never mutated. Publish the result only after every append
 * succeeds. Returned study objects must not be modified during assembly. */
export function createOmiStudyImportBatch(volume: OmiManuscriptState) {
  const reserved = collectReservedIds(volume);
  let collections: ImportPayload | undefined;
  let finished = false;
  return {
    append(source: OmiManuscriptState, options: OmiStudyImportOptions = {}): Omit<OmiStudyImportResult, 'state'> {
      if (finished) throw new Error('Study import batch is already finished.');
      try {
        const { additions, ...result } = prepareStudyImport(source, options, reserved);
        // Reserve exactly the IDs present in the appended collections, including
        // structured content and metadata. IDs allocated for discarded objects
        // are not carried forward, matching separate sequential imports.
        for (const id of collectDeclaredIds(additions)) reserved.add(id);
        collections ??= copyImportPayload(volume);
        appendImportPayload(collections, additions);
        return result;
      } catch (error) {
        // Poison a failed batch so a caller cannot accidentally finalize
        // only its successfully processed prefix.
        finished = true;
        collections = undefined;
        throw error;
      }
    },
    finish(): OmiManuscriptState {
      if (finished) throw new Error('Study import batch is already finished.');
      finished = true;
      return collections ? assembleImport(volume, collections) : volume;
    },
  };
}

function prepareStudyImport(
  source: OmiManuscriptState,
  options: OmiStudyImportOptions,
  reserved: ReadonlySet<string>,
): Omit<OmiStudyImportResult, 'state'> & { additions: ImportPayload } {
  const createId = options.createId ?? (() => crypto.randomUUID());
  const allocated = new Set<string>();
  const nextId = () => uniqueId(createId, reserved, allocated);
  const rootSectionId = nextId();
  const payload = importPayload(source);
  const title = normalizedStudyTitle(source.title, options.sourceFileName);
  const opening = existingStudyOpening(source, title);
  const idMap = new Map<string, string>([[source.id, rootSectionId]]);
  // Reuse the opening section as the study root instead of inserting a
  // second title. Both original identities now resolve to that same root.
  if (opening) idMap.set(opening.section.id, rootSectionId);

  collectDeclaredIds(payload).forEach((sourceId) => {
    if (!idMap.has(sourceId)) idMap.set(sourceId, nextId());
  });

  const remapped = remapPortableValue(payload, idMap);
  remapped.sections = remapped.sections.map((section) => ({
    ...section,
    blocks: remapStructuredBlockContent(section.blocks, idMap),
  }));
  const openingSection = opening ? remapped.sections[0] : undefined;
  const rootTitle = opening?.title ?? title;
  const rootBlocks = openingSection?.blocks ?? [];
  const root: OmiSection = {
    ...(openingSection ? withParentSectionId(openingSection, undefined) : {}),
    id: rootSectionId,
    title: rootTitle,
    blocks: opening?.useFirstBlock && rootBlocks[0]
      ? [asStudyHeading(rootBlocks[0], rootTitle), ...rootBlocks.slice(1)]
      : [createSectionHeadingBlock(rootTitle, 1, nextId()), ...rootBlocks],
    studyMetadata: {
      ...studyMetadata(source, title, options),
      bibliographyAdditionalRecordIds: (source.bibliographyAdditionalRecordIds ?? []).flatMap(id => {
        const mapped = idMap.get(id);
        return mapped ? [mapped] : [];
      }),
    },
  };

  if (remapped.sections.length === 0) {
    root.blocks.push({
      id: nextId(),
      type: 'paragraph',
      content: EMPTY_SECTION_CONTENT,
    });
  }

  const importedSectionIds = new Set(remapped.sections.map((section) => section.id));
  const nestedSections = remapped.sections.filter(section => section.id !== rootSectionId).map((section) => {
    const parentId = getParentSectionId(section);
    return withParentSectionId(
      section,
      parentId && importedSectionIds.has(parentId) ? parentId : rootSectionId,
    );
  });
  const importedSections = normalizeImportedHeadingLevels([root, ...nestedSections],
    options.materializeMissingHeadings ? nextId : undefined);
  const validContributionTargets = new Set([
    rootSectionId,
    ...importedSectionIds,
  ]);
  const importedContributions = remapped.contributions.filter(
    (contribution) => validContributionTargets.has(contribution.targetId),
  );
  const importedAgentIds = new Set([
    ...importedContributions.map((contribution) => contribution.agentId),
    ...remapped.annotations.flatMap((annotation) =>
      annotation.creatorAgentId ? [annotation.creatorAgentId] : [],
    ),
  ]);
  const importedAgents = remapped.agents.filter((agent) => importedAgentIds.has(agent.id));
  const assetIdMap = new Map<string, string>();
  for (const asset of source.assets ?? []) {
    const mapped = idMap.get(asset.id);
    if (mapped) assetIdMap.set(asset.id, mapped);
  }

  return {
    additions: {
      ...remapped,
      sections: importedSections,
      agents: importedAgents,
      contributions: importedContributions,
      semanticFields: retargetManuscriptSemanticFields(remapped.semanticFields, rootSectionId),
    },
    rootSectionId,
    importedSections,
    importedAgents,
    importedContributions,
    idMap,
    assetIdMap,
  };
}

// Keep unresolved threads in the same ID remapping pass as their replies.
// Only the destination owns the volume's change-tracking settings.
function assembleImport(volume: OmiManuscriptState, collections: ImportPayload): OmiManuscriptState {
  const { pendingComments, ...content } = collections;
  return {
    ...volume, ...content,
    ...(pendingComments.length ? {
      proofing: { ...(volume.proofing ?? { trackChanges: false, changes: [] }), pendingComments },
    } : {}),
  };
}

function importPayload(source: OmiManuscriptState): ImportPayload {
  return {
    sections: source.sections,
    agents: source.agents,
    contributions: source.contributions,
    annotations: source.annotations,
    pendingComments: source.proofing?.pendingComments ?? [],
    bibliographicRecords: source.bibliographicRecords ?? [],
    citations: source.citations ?? [],
    citationClusters: source.citationClusters ?? [],
    crossReferences: source.crossReferences ?? [],
    assets: source.assets ?? [],
    namedAnchors: source.namedAnchors ?? [],
    indexDefinitions: source.indexDefinitions ?? [],
    indexEntries: source.indexEntries ?? [],
    generatedIndexes: source.generatedIndexes ?? [],
    semanticFields: source.semanticFields ?? [],
    computedFields: source.computedFields ?? [],
  };
}

function copyImportPayload(state: OmiManuscriptState): ImportPayload {
  const payload = importPayload(state);
  return {
    sections: [...payload.sections],
    agents: [...payload.agents],
    contributions: [...payload.contributions],
    annotations: [...payload.annotations],
    pendingComments: [...payload.pendingComments],
    bibliographicRecords: [...payload.bibliographicRecords],
    citations: [...payload.citations],
    citationClusters: [...payload.citationClusters],
    crossReferences: [...payload.crossReferences],
    assets: [...payload.assets],
    namedAnchors: [...payload.namedAnchors],
    indexDefinitions: [...payload.indexDefinitions],
    indexEntries: [...payload.indexEntries],
    generatedIndexes: [...payload.generatedIndexes],
    semanticFields: [...payload.semanticFields],
    computedFields: [...payload.computedFields],
  };
}

function appendImportPayload(target: ImportPayload, additions: ImportPayload): void {
  // Avoid spreading potentially very large arrays into function arguments.
  const append = <T>(destination: T[], items: readonly T[]) => {
    for (const item of items) destination.push(item);
  };
  append(target.sections, additions.sections);
  append(target.agents, additions.agents);
  append(target.contributions, additions.contributions);
  append(target.annotations, additions.annotations);
  append(target.pendingComments, additions.pendingComments);
  append(target.bibliographicRecords, additions.bibliographicRecords);
  append(target.citations, additions.citations);
  append(target.citationClusters, additions.citationClusters);
  append(target.crossReferences, additions.crossReferences);
  append(target.assets, additions.assets);
  append(target.namedAnchors, additions.namedAnchors);
  append(target.indexDefinitions, additions.indexDefinitions);
  append(target.indexEntries, additions.indexEntries);
  append(target.generatedIndexes, additions.generatedIndexes);
  append(target.semanticFields, additions.semanticFields);
  append(target.computedFields, additions.computedFields);
}

function studyMetadata(
  source: OmiManuscriptState,
  title: string,
  options: OmiStudyImportOptions,
): OmiStudyMetadata {
  return {
    modelVersion: '0.1.0-alpha.1',
    title,
    ...(source.subtitle?.trim() ? { subtitle: source.subtitle } : {}),
    ...(source.abstract?.trim() ? { abstract: source.abstract } : {}),
    keywords: [...(source.keywords ?? [])],
    locale: source.locale,
    ...(source.abstracts ? { abstracts: structuredClone(source.abstracts) } : {}),
    ...(source.keywordsByLocale
      ? { keywordsByLocale: structuredClone(source.keywordsByLocale) }
      : {}),
    ...(source.metadata
      ? { scholarlyMetadata: structuredClone(source.metadata) }
      : {}),
    source: {
      format: 'omi',
      manuscriptId: source.id,
      ...(options.sourceFileName ? { fileName: options.sourceFileName } : {}),
      importedAt: options.importedAt ?? new Date().toISOString(),
    },
  };
}

function normalizedStudyTitle(title: string, fileName?: string): string {
  const normalized = title.trim();
  if (normalized) return normalized;
  const fromFile = (fileName ?? '')
    .replace(/\.omi(?:\.json)?$/i, '')
    .replace(/\.json$/i, '')
    .trim();
  return fromFile || 'Untitled study';
}

/**
 * Identify only the opening title, never later headings or body mentions.
 * A longer heading may contain a subtitle absent from imported metadata.
 * Plain paragraphs require an exact title/subtitle match or explicit bold
 * formatting before accepting such a longer title.
 */
function existingStudyOpening(source: OmiManuscriptState, title: string):
  { section: OmiSection; title: string; useFirstBlock: boolean } | undefined {
  const section = source.sections[0];
  if (!section || getParentSectionId(section)) return undefined;
  const normalize = (value: string) => value.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  const main = normalize(title);
  if (!main) return undefined;
  const subtitle = normalize(source.subtitle ?? '');
  const relation = (value: string, allowUnknownSubtitle: boolean) => {
    const candidate = normalize(value);
    if (candidate === main) return true;
    const tail = candidate.startsWith(main) ? candidate.slice(main.length) : '';
    const rest = /^\s*[:.\u2013\u2014-]\s*(\S.*)$/.exec(tail)?.[1];
    return Boolean(rest && ((subtitle && rest === subtitle) || allowUnknownSubtitle));
  };
  const first = section.blocks[0];
  if (first && (first.type === 'heading' || first.type === 'paragraph')) {
    const parsed = parsePortableJson(first.content) as { type?: string; content?: Array<{ type?: string; content?: Array<{ type?: string; text?: string; marks?: Array<{ type?: string }> }> }> } | undefined;
    const node = parsed?.type === 'doc' && parsed.content?.length === 1 ? parsed.content[0] : undefined;
    const children = node?.content ?? [];
    const simple = node && ['heading', 'paragraph'].includes(node.type ?? '')
      && children.every(child => child.type === 'text' || child.type === 'hardBreak');
    const text = simple ? children.map(child => child.type === 'hardBreak' ? ' ' : child.text ?? '').join('').trim()
      : !parsed ? first.content.trim() : '';
    const bold = Boolean(simple && children.some(child => child.type === 'text') &&
      children.filter(child => child.type === 'text').every(child => child.marks?.some(mark => mark.type === 'bold')));
    if (text && relation(text, first.type === 'heading' || node?.type === 'heading' || bold)) {
      return { section, title: text, useFirstBlock: true };
    }
  }
  if (relation(section.title, true) && first?.type !== 'heading') {
    return { section, title: section.title, useFirstBlock: false };
  }
  return undefined;
}

function asStudyHeading(block: OmiBlock, title: string): OmiBlock {
  const doc = parsePortableJson(block.content) as { type?: string; content?: Array<Record<string, unknown>> } | undefined;
  if (doc?.type === 'doc' && doc.content?.length === 1) {
    const node = doc.content[0]!;
    if (node.type === 'heading' || node.type === 'paragraph') {
      return { ...block, type: 'heading', content: JSON.stringify({ ...doc, content: [
        { ...node, type: 'heading', attrs: { ...(node.attrs as object | undefined), level: 1 } },
      ] }) };
    }
  }
  return { ...block, ...createSectionHeadingBlock(title, 1, block.id) };
}

function normalizeImportedHeadingLevels(sections: OmiSection[], allocateHeadingId?: () => string): OmiSection[] {
  return buildSectionOutline(sections).map(({ section, depth }) => {
    const first = section.blocks[0];
    const level = Math.max(1, Math.min(6, depth + 1));
    if (!first || first.type !== 'heading') {
      return allocateHeadingId && section.title.trim()
        ? { ...section, blocks: [createSectionHeadingBlock(section.title, level, allocateHeadingId()), ...section.blocks] }
        : section;
    }
    return {
      ...section,
      blocks: [withHeadingLevel(first, level), ...section.blocks.slice(1)],
    };
  });
}

function withHeadingLevel(block: OmiBlock, level: number): OmiBlock {
  try {
    const document = JSON.parse(block.content) as {
      type?: string;
      content?: Array<Record<string, unknown>>;
    };
    if (document.type !== 'doc' || !Array.isArray(document.content)) return block;
    return {
      ...block,
      content: JSON.stringify({
        ...document,
        content: document.content.map((node) =>
          node.type === 'heading'
            ? { ...node, attrs: { ...(node.attrs as object | undefined), level } }
            : node,
        ),
      }),
    };
  } catch {
    return block;
  }
}

function retargetManuscriptSemanticFields(
  fields: NonNullable<OmiManuscriptState['semanticFields']>,
  rootSectionId: string,
): NonNullable<OmiManuscriptState['semanticFields']> {
  return fields.map((field) =>
    field.scope === 'section' && field.sectionId
      ? field
      : { ...field, scope: 'section', sectionId: rootSectionId },
  );
}

function collectReservedIds(volume: OmiManuscriptState): Set<string> {
  const ids = collectDeclaredIds(volume);
  ids.add(volume.id);
  for (const tombstone of volume.tombstones ?? []) ids.add(tombstone.objectId);
  return ids;
}

function collectDeclaredIds(value: unknown): Set<string> {
  const result = new Set<string>();
  walk(value, (key, item) => {
    if ((key === 'id' || key === 'anchorId') && typeof item === 'string' && item) {
      result.add(item);
    }
    if (key === 'content' && typeof item === 'string') {
      const structured = parsePortableJson(item);
      if (structured) {
        for (const id of collectDeclaredIds(structured)) result.add(id);
      }
    }
  });
  return result;
}

function walk(
  value: unknown,
  visitor: (key: string, value: unknown) => void,
): void {
  if (Array.isArray(value)) {
    value.forEach((item) => walk(item, visitor));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    visitor(key, item);
    walk(item, visitor);
  }
}

function remapPortableValue<T>(value: T, idMap: ReadonlyMap<string, string>): T {
  if (typeof value === 'string') return (idMap.get(value) ?? value) as T;
  if (Array.isArray(value)) {
    return value.map((item) => remapPortableValue(item, idMap)) as T;
  }
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, item]) => [
      key,
      remapPortableValue(item, idMap),
    ]),
  ) as T;
}

function remapStructuredBlockContent(
  blocks: readonly OmiBlock[],
  idMap: ReadonlyMap<string, string>,
): OmiBlock[] {
  return blocks.map((block) => {
    const structured = parsePortableJson(block.content);
    return {
      ...block,
      content: structured
        ? JSON.stringify(remapPortableValue(structured, idMap))
        : block.content,
      ...(block.children
        ? { children: remapStructuredBlockContent(block.children, idMap) }
        : {}),
    };
  });
}

function parsePortableJson(value: string): unknown | undefined {
  const normalized = value.trim();
  if (!normalized.startsWith('{') && !normalized.startsWith('[')) return undefined;
  try {
    return JSON.parse(normalized) as unknown;
  } catch {
    return undefined;
  }
}

function uniqueId(createId: () => string, reserved: ReadonlySet<string>, allocated: Set<string>): string {
  let candidate = createId().trim();
  while (!candidate || reserved.has(candidate) || allocated.has(candidate)) candidate = createId().trim();
  allocated.add(candidate);
  return candidate;
}
