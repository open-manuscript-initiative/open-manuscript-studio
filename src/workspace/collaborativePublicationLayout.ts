import * as Y from 'yjs';
import type { CollaborativePublicationBinding } from './collaborativePublicationContract';
import { createCollaborativeStyleOverlay } from './collaborativePublicationStyles';
import { createCollaborativeTableOverlay, type CollaborativeTableBaseline } from './collaborativePublicationTables';
import { createCollaborativePageOverlay } from './collaborativePublicationPages';
import { createCollaborativeFrameOverlay } from './collaborativePublicationFrames';
import { flowFrameStories, type PublicationFrameLayout, type PublicationFrameFlow, type FrameTextMeasure, type FrameTextFlowOptions } from '../model/publicationFrames';
import type { PublicationPageStyleCollection } from '../model/publicationPageStyles';
import type { PublicationParagraphStyleCollection } from '../model/publicationParagraphStyles';

export interface CollaborativeLayoutBaseline {
  readonly revisionId: string;
  readonly paragraphStyles: PublicationParagraphStyleCollection;
  readonly tables: readonly CollaborativeTableBaseline[];
  readonly pageStyles: PublicationPageStyleCollection;
  readonly frames: PublicationFrameLayout;
}
export interface CollaborativeLayoutInputs extends CollaborativeLayoutBaseline {
  /** Supplied by the caller; must identify the actual fonts, renderer and
   * hyphenation resources used for the derived result. Not verified here. */
  readonly renderingEnvironment: string;
}
function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

/** Detached, read-only snapshot coordinator. Does not project text fragments
 * or negotiate baseline revisions; those remain production integration gates.
 * The derived result never becomes an independent shared Yjs object. */
export function createCollaborativeLayoutCoordinator(
  binding: CollaborativePublicationBinding,
  isCurrent: (binding: CollaborativePublicationBinding) => boolean,
  baseline: CollaborativeLayoutBaseline,
  readEnvironment: () => { revisionId: string; renderingEnvironment: string } | null,
) {
  const fixed = structuredClone(baseline);
  const styles = createCollaborativeStyleOverlay(binding, isCurrent, fixed.paragraphStyles);
  const tables = createCollaborativeTableOverlay(binding, isCurrent, fixed.tables);
  const pages = createCollaborativePageOverlay(binding, isCurrent, fixed.pageStyles);
  const frames = createCollaborativeFrameOverlay(binding, isCurrent, fixed.frames);
  const prepare = () => {
    const environment = readEnvironment();
    if (!environment || !fixed.revisionId.trim() || environment.revisionId !== fixed.revisionId
      || !environment.renderingEnvironment.trim() || !isCurrent(binding)) return null;
    const renderingEnvironment = environment.renderingEnvironment;
    const snapshot = Y.encodeStateAsUpdate(binding.document);
    const paragraphStyles = styles.project(), projectedTables = tables.project();
    const pageStyles = pages.project(), projectedFrames = frames.project();
    if (!paragraphStyles || !projectedTables || !pageStyles || !projectedFrames) return null;
    const current = (): boolean => {
      const now = readEnvironment();
      return Boolean(isCurrent(binding) && now && now.revisionId === fixed.revisionId
        && now.renderingEnvironment === renderingEnvironment
        && equalBytes(snapshot, Y.encodeStateAsUpdate(binding.document)));
    };
    if (!current()) return null;
    const inputs: CollaborativeLayoutInputs = { revisionId: fixed.revisionId, renderingEnvironment,
      paragraphStyles, tables: projectedTables, pageStyles, frames: projectedFrames };
    return {
      isCurrent: current,
      // Give each consumer its own detached copy, never the canonical snapshot.
      readInputs: (): CollaborativeLayoutInputs | null => current() ? structuredClone(inputs) : null,
      deriveFrameFlow(measure: FrameTextMeasure, options: FrameTextFlowOptions = {}): PublicationFrameFlow | null {
        if (!current()) return null;
        try {
          const result = flowFrameStories(structuredClone(inputs.frames), measure, options);
          return current() ? result : null;
        } catch { return null; }
      },
    };
  };
  return { prepare };
}
