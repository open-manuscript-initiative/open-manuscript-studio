import * as Y from 'yjs';
import {
  getAppliedPublicationTemplate,
  validateAppliedPublicationTemplate,
} from '../model/publicationTemplates';
import { FRAME_LAYOUT_EXTENSION, validateFrameLayout } from '../model/publicationFrames';
import { publicationPageStyles } from '../model/publicationPageStyles';
import {
  createCollaborativeStyleOverlay,
  type CollaborativeStyleProperty,
} from '../workspace/collaborativePublicationStyles';
import {
  createCollaborativeFrameOverlay,
  type CollaborativeFrameProperty,
} from '../workspace/collaborativePublicationFrames';
import {
  createCollaborativePageOverlay,
  type CollaborativePageProperty,
} from '../workspace/collaborativePublicationPages';
import { createCollaborativeTableOverlay } from '../workspace/collaborativePublicationTables';
import {
  inspectPublicationRoots,
  PUBLICATION_OVERLAY_ROOTS,
} from '../workspace/collaborativePublicationSchema';
import { verifyPublicationBaselineBytes } from '../workspace/collaborativePublicationBaselineBytes';
import type { PublicationLoadedBaseline } from '../workspace/collaborativePublicationRevision';

export type PublicationLayoutCommand =
  | { kind: 'cell'; id: string; row: number; column: number; value: string }
  | { kind: 'frame'; id: string; property: CollaborativeFrameProperty; value: number | string }
  | { kind: 'page'; id: string; property: CollaborativePageProperty; value: number | string | boolean }
  | {
      kind: 'style';
      id: string;
      property: CollaborativeStyleProperty;
      value: number | string | boolean | null;
    };

/** Both inputs originate in the database. Only a typed scalar command may come from the client. */
export function projectStoredPublicationLayout(
  bytes: Uint8Array,
  loaded: PublicationLoadedBaseline,
  stored: Uint8Array,
  command?: PublicationLayoutCommand,
) {
  const snapshot = verifyPublicationBaselineBytes(bytes, loaded)?.readState();
  if (!snapshot) throw new Error('Invalid stored publication revision.');
  const document = new Y.Doc();
  try {
    Y.applyUpdate(document, stored);
    const roots = inspectPublicationRoots(document, loaded.studyRoots);
    if (
      document.store.pendingDs ||
      document.store.pendingStructs ||
      roots.kind !== 'publication' ||
      roots.manifest.baselineRevisionId !== loaded.revisionId
    )
      throw new Error('Invalid stored publication state.');
    const binding = {
      document,
      generation: 1,
      identity: { manuscriptId: loaded.manuscriptId, accountId: 'server', tabId: 'server' },
    };
    const tables = createCollaborativeTableOverlay(
      binding,
      () => true,
      snapshot.sections.flatMap((section) =>
        section.blocks.flatMap((block) =>
          block.visual?.kind === 'table' ? [{ blockId: block.id, table: block.visual }] : [],
        ),
      ),
    );
    const frameLayout = snapshot.extensions?.[FRAME_LAYOUT_EXTENSION];
    if (frameLayout !== undefined) validateFrameLayout(frameLayout);
    const frames = frameLayout
      ? createCollaborativeFrameOverlay(binding, () => true, frameLayout)
      : undefined;
    const template = getAppliedPublicationTemplate(snapshot);
    const style = template?.style;
    const styles = style && createCollaborativeStyleOverlay(binding, () => true, style.paragraphStyles);
    const pages =
      style && createCollaborativePageOverlay(binding, () => true, publicationPageStyles(style));
    if (
      (!frames && document.share.has(PUBLICATION_OVERLAY_ROOTS.frames)) ||
      (!styles && document.share.has(PUBLICATION_OVERLAY_ROOTS.styles)) ||
      (!pages && document.share.has(PUBLICATION_OVERLAY_ROOTS.pages))
    )
      throw new Error('Missing publication layout baseline.');
    if (command) {
      let applied = false;
      switch (command.kind) {
        case 'cell':
          applied = tables.set(command.id, command.row, command.column, command.value);
          break;
        case 'frame':
          applied = frames?.set(command.id, command.property, command.value) === true;
          break;
        case 'style':
          applied = styles?.set(command.id, command.property, command.value) === true;
          break;
        case 'page':
          applied = pages?.set(command.id, command.property, command.value) === true;
          break;
      }
      if (!applied) throw new TypeError('Invalid publication layout change.');
    }
    const layout = {
      tables: tables.project(),
      frames: frames?.project(),
      styles: styles?.project(),
      pages: pages?.project(),
    };
    if (!layout.tables || layout.frames === null || layout.styles === null || layout.pages === null)
      throw new Error('Invalid publication layout.');
    if (template && layout.styles && layout.pages)
      validateAppliedPublicationTemplate({
        ...template,
        style: { ...template.style, paragraphStyles: layout.styles, pageStyles: layout.pages },
      });
    const state = command ? Y.encodeStateAsUpdate(document) : undefined;
    if (state && state.length > 8 * 1024 * 1024)
      throw new TypeError('Publication state exceeds the size limit.');
    return { layout, state };
  } finally {
    document.destroy();
  }
}
