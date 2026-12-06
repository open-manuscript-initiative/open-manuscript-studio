import type { OmiSection } from '../types/omi';
import type { Node } from '@tiptap/pm/model';
import { buildContinuousManuscriptDocument, projectContinuousManuscriptDocument } from './continuousManuscriptDocument';
import { PARAGRAPH_FORMAT_NAMES } from '../model/directParagraphFormatting';
import { partitionManuscriptStudies, getParentSectionId } from '../model/sectionStructure';

export interface VolumeCanonicalChange {
  readonly rootSectionId: string;
  readonly before: Node;
  readonly after: Node;
}
export interface VolumeCanonicalProjectionOptions {
  readonly sectionNumbers?: ReadonlyMap<string, string>;
  readonly nextStyles?: ReadonlyMap<string, string>;
  readonly defaultStyle?: string;
}

const mutableParagraphAttrs = new Set<string>([...PARAGRAPH_FORMAT_NAMES, 'omiParagraphStyleId', 'omiNextParagraphStyleId']);
const mutableMarks = new Set(['bold', 'italic', 'underline', 'omiUnderline', 'strike']);

/** Compare the semantic tree after removing only the supported formatting.
 * Adjacent text runs may merge or split when marks change, so normalize them
 * with the same schema instead of comparing raw JSON text node counts. */
function withoutSupportedFormatting(node: Node): Node {
  const attrs = { ...node.attrs };
  if (node.type.name === 'paragraph') {
    for (const key of mutableParagraphAttrs) if (Object.hasOwn(attrs, key)) attrs[key] = null;
  }
  const marks = node.marks.filter(mark => !mutableMarks.has(mark.type.name));
  if (node.isText) return node.mark(marks);
  const children: Node[] = [];
  node.forEach(child => children.push(withoutSupportedFormatting(child)));
  return node.type.create(attrs, children, marks);
}

/** Pure preflight for formatting-only canonical publication. Refuse any
 * generated identifiers, structural normalization or stale canonical content.
 * Does not call the application store or publish any editor state. */
export function projectVolumeFormattingSections(sections: readonly OmiSection[],
  changes: readonly VolumeCanonicalChange[], options: VolumeCanonicalProjectionOptions = {}): OmiSection[] | null {
  if (!changes.length || new Set(changes.map(change => change.rootSectionId)).size !== changes.length
    || new Set(sections.map(section => section.id)).size !== sections.length) return null;
  const ids = sections.flatMap(section => section.blocks.map(block => block.id));
  if (new Set(ids).size !== ids.length) return null;
  const studies = partitionManuscriptStudies(sections);
  const replacements = new Map<string, OmiSection>();
  try {
    for (const change of changes) {
      const study = studies.find(candidate => candidate.rootSectionId === change.rootSectionId);
      if (!study || change.before.type.schema !== change.after.type.schema || change.before.childCount !== change.after.childCount
        || change.before.textContent !== change.after.textContent
        || !withoutSupportedFormatting(change.before).eq(withoutSupportedFormatting(change.after))) return null;
      const canonical = change.before.type.schema.nodeFromJSON(buildContinuousManuscriptDocument(study.sections,
        options.sectionNumbers, options.nextStyles, options.defaultStyle));
      if (!canonical.eq(change.before)) return null;
      for (let i = 0; i < change.before.childCount; i++) {
        const a = change.before.child(i), b = change.after.child(i);
        if (a.type !== b.type || a.textContent !== b.textContent
          || ['omiBlockId', 'omiSectionId', 'omiBlockType', 'omiAnchorId'].some(key => a.attrs[key] !== b.attrs[key])) return null;
      }
      const projected = projectContinuousManuscriptDocument(change.after.toJSON(), study.sections, {
        createId: () => { throw new Error('Formatting must not generate structural identifiers'); },
      });
      if (projected.length !== study.sections.length) return null;
      const rebuilt = change.after.type.schema.nodeFromJSON(buildContinuousManuscriptDocument(projected,
        options.sectionNumbers, options.nextStyles, options.defaultStyle));
      if (!rebuilt.eq(change.after)) return null;
      for (let i = 0; i < projected.length; i++) {
        const old = study.sections[i]!, next = projected[i]!;
        if (old.id !== next.id || old.title !== next.title || getParentSectionId(old) !== getParentSectionId(next)
          || old.blocks.length !== next.blocks.length
          || old.blocks.some((block, j) => block.id !== next.blocks[j]!.id || block.type !== next.blocks[j]!.type)) return null;
        replacements.set(old.id, next);
      }
    }
    return sections.map(section => replacements.get(section.id) ?? section);
  } catch { return null; }
}
