import { verifyPublicationBaselineBytes } from './collaborativePublicationBaselineBytes';
import { createCollaborativePublicationSession, type PublicationSessionOptions } from './collaborativePublicationSession';
import { getAppliedPublicationTemplate, validateAppliedPublicationTemplate } from '../model/publicationTemplates';
import { publicationPageStyles, validatePublicationPageStyles } from '../model/publicationPageStyles';
import { FRAME_LAYOUT_EXTENSION, createFrameLayout, validateFrameLayout } from '../model/publicationFrames';
import type { CollaborativeTableBaseline } from './collaborativePublicationTables';
import type { OmiBlock, OmiSection } from '../types/omi';

/** No local preference or independently supplied layout can override verified
 * document data. Documents without an embedded style require preparation. */
export function createVerifiedPublicationSession(
  bytes: Uint8Array,
  options: Omit<PublicationSessionOptions, 'layoutBaseline' | 'readBaseline'>,
) {
  try {
    const authority = options.readAuthority();
    if (!authority) return null;
    const baseline = structuredClone(authority);
    const verified = verifyPublicationBaselineBytes(bytes, baseline);
    if (!verified) return null;
    const state = verified.readState();
    const applied = getAppliedPublicationTemplate(state);
    if (!applied) return null;
    validateAppliedPublicationTemplate(applied);
    const pageStyles = publicationPageStyles(applied.style);
    validatePublicationPageStyles(pageStyles);
    const frames = state.extensions?.[FRAME_LAYOUT_EXTENSION] ??
      createFrameLayout(applied.style.page.width, applied.style.page.height);
    validateFrameLayout(frames);
    const tables: CollaborativeTableBaseline[] = [];
    const ids = new Set<string>();
    const visitBlocks = (blocks: readonly OmiBlock[]) => {
      for (const block of blocks) {
        if (ids.has(block.id)) throw new Error('Duplicate block identity.');
        ids.add(block.id);
        if (block.visual?.kind === 'table') tables.push({ blockId: block.id, table: block.visual });
        visitBlocks(block.children ?? []);
      }
    };
    const visitSections = (sections: readonly OmiSection[]) => {
      for (const section of sections) {
        visitBlocks(section.blocks);
        visitSections(section.children ?? []);
      }
    };
    visitSections(state.sections);
    return createCollaborativePublicationSession({
      ...options, readBaseline: () => structuredClone(baseline),
      layoutBaseline: { revisionId: baseline.revisionId, paragraphStyles: applied.style.paragraphStyles,
        pageStyles, frames, tables },
    });
  } catch { return null; }
}
