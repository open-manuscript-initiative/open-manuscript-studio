import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';

import { buildContinuousManuscriptDocument, projectContinuousManuscriptDocument, sectionsShareIdentity } from './continuousManuscriptDocument';
import { OmiCitationExtension } from './extensions/OmiCitationExtension';
import { OmiCrossReferenceExtension } from './extensions/OmiCrossReferenceExtension';
import { OmiNoteExtension } from './extensions/OmiNoteExtension';
import { OmiProofreadingExtension } from './extensions/OmiProofreadingExtension';
import { OmiProofingMarksExtension } from './extensions/OmiProofingMarksExtension';
import { OmiContinuousStructureExtension } from './extensions/OmiContinuousStructureExtension';
import {
  OMI_CONTINUOUS_RICH_TEXT_EXTENSIONS,
} from './extensions/OmiRichTextExtensions';
import { OmiVisualBlockExtension } from './extensions/OmiVisualBlockExtension';
import { partitionManuscriptStudies, validateSectionHierarchy, type ManuscriptStudy } from '../model/sectionStructure';
import type { OmiSection } from '../types/omi';

const COLLABORATION_SCHEMA = getSchema([
  StarterKit.configure({ undoRedo: false, horizontalRule: false }),
  OmiVisualBlockExtension,
  OmiContinuousStructureExtension,
  ...OMI_CONTINUOUS_RICH_TEXT_EXTENSIONS,
  OmiProofreadingExtension,
  OmiProofingMarksExtension,
  OmiNoteExtension,
  OmiCitationExtension,
  OmiCrossReferenceExtension,
]);

export function createInitialCollaborationDocument(
  studies: readonly ManuscriptStudy[],
  sectionNumbers: ReadonlyMap<string, string>,
): Y.Doc {
  const document = new Y.Doc();
  try {
    for (const study of studies) {
      const json = buildContinuousManuscriptDocument(study.sections, sectionNumbers);
      prosemirrorJSONToYXmlFragment(
        COLLABORATION_SCHEMA,
        json,
        document.getXmlFragment(study.rootSectionId),
      );
    }
    return document;
  } catch (error) {
    document.destroy();
    throw error;
  }
}

export function encodeInitialCollaborationState(studies: readonly ManuscriptStudy[], sectionNumbers: ReadonlyMap<string, string>): string {
  const document = createInitialCollaborationDocument(studies, sectionNumbers);
  try {
    const update = Y.encodeStateAsUpdate(document);
    let binary = '';
    for (let offset = 0; offset < update.length; offset += 0x8000) {
      binary += String.fromCharCode(...update.subarray(offset, offset + 0x8000));
    }
    return btoa(binary);
  } finally { document.destroy(); }
}

/** Read a synchronized study without mounting a view or writing to the CRDT.
 * Missing fragments and unresolved identities must not erase package content.
 * Structural creation/deletion needs a separate identity protocol. */
export function projectCollaborationStudy(document: Y.Doc, study: ManuscriptStudy): ManuscriptStudy['sections'] | null {
  const fragment = document.share.get(study.rootSectionId);
  if (!fragment) return null;
  try {
    // Received top-level shared types may still be generic AbstractType until
    // requested with the known XML-fragment constructor.
    const xml = document.getXmlFragment(study.rootSectionId);
    if (!xml.length) return null;
    const json = yXmlFragmentToProsemirrorJSON(xml);
    const parsed = COLLABORATION_SCHEMA.nodeFromJSON(json);
    parsed.check();
    const seenBlocks = new Set<string>();
    const seenHeadings = new Set<string>();
    for (let i = 0; i < parsed.childCount; i++) {
      const node = parsed.child(i);
      const block = node.attrs.omiBlockId;
      const section = node.attrs.omiSectionId;
      if (typeof block !== 'string' || !block.trim() || seenBlocks.has(block)
        || typeof section !== 'string' || !section.trim()) return null;
      seenBlocks.add(block);
      if (node.type.name === 'heading') {
        if (seenHeadings.has(section)) return null;
        seenHeadings.add(section);
      }
    }
    const projected = projectContinuousManuscriptDocument(parsed.toJSON(), study.sections, {
      createId: () => { throw new Error('Unresolved collaborative identity'); },
    });
    // Do not infer changes to the volume's study membership from a fragment.
    if (projected[0]?.id !== study.rootSectionId) return null;
    return sectionsShareIdentity(study.sections, projected) ? study.sections : projected;
  } catch {
    return null;
  }
}

/** Prepare an all-or-nothing projection of the known manuscript fragments.
 * The caller supplies the document-wide study profile when applicable.
 * No pending change set, author attribution, revision or store is mutated. */
export function prepareCollaborationProjection(document: Y.Doc, sections: readonly OmiSection[],
  documentWide = false) {
  const studies = documentWide && sections.length
    ? [{ rootSectionId: sections[0]!.id, sections: [...sections] }]
    : partitionManuscriptStudies(sections);
  const knownRoots = new Set(studies.map(study => study.rootSectionId));
  if (!studies.length || document.share.size !== knownRoots.size
    || [...document.share.keys()].some(key => !knownRoots.has(key))) return null;
  const projected: OmiSection[] = [];
  const changedRoots: string[] = [];
  const sectionIds = new Set<string>(), blockIds = new Set<string>();
  for (const study of studies) {
    const next = projectCollaborationStudy(document, study);
    if (!next) return null;
    if (!documentWide) {
      const partition = partitionManuscriptStudies(next);
      if (partition.length !== 1 || partition[0]!.rootSectionId !== study.rootSectionId) return null;
    }
    for (const section of next) {
      if (sectionIds.has(section.id)) return null;
      sectionIds.add(section.id);
      for (const block of section.blocks) {
        if (blockIds.has(block.id)) return null;
        blockIds.add(block.id);
      }
    }
    if (!sectionsShareIdentity(study.sections, next)) changedRoots.push(study.rootSectionId);
    projected.push(...next);
  }
  if (validateSectionHierarchy(projected).length) return null;
  // State vectors alone omit delete-set changes. Compare the full update
  // (including deletions) at the eventual explicit acceptance boundary.
  const snapshot = Y.encodeStateAsUpdate(document);
  const next = sectionsShareIdentity(sections, projected) ? sections : projected;
  return {
    sections: next,
    changedRoots,
    isCurrent(currentDocument: Y.Doc, currentSections: readonly OmiSection[]): boolean {
      if (currentDocument !== document || currentSections !== sections) return false;
      const current = Y.encodeStateAsUpdate(currentDocument);
      return current.length === snapshot.length && current.every((byte, index) => byte === snapshot[index]);
    },
  };
}
