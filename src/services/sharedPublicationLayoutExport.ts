import { FRAME_LAYOUT_EXTENSION, validateFrameLayout } from '../model/publicationFrames';
import {
  PUBLICATION_TEMPLATE_EXTENSION,
  getAppliedPublicationTemplate,
  validateAppliedPublicationTemplate,
} from '../model/publicationTemplates';
import { sha256HexSync } from '../model/stateDigest';
import { commitManuscriptRevision, extractManuscriptState } from '../model/versioning';
import { encodePublicationBaseline } from '../workspace/collaborativePublicationBaselineBytes';
import { requestStudioApi } from './authApi';
import { buildOmiContainer } from './omiContainer';
import { inspectOmiContainer } from './omiContainerImport';
import type { projectStoredPublicationLayout } from './publicationLayoutCommand';

export async function exportSharedPublicationLayout(
  documentId: string,
  snapshot: {
    revisionId: string;
    baselineDigest: string;
    stateVersion: number;
    layout: ReturnType<typeof projectStoredPublicationLayout>['layout'];
  },
) {
  const { packageBase64 } = await requestStudioApi<{ packageBase64: string }>(
    '/api/v1/collaboration/documents/' + encodeURIComponent(documentId) + '/publication-layout/source',
    { cache: 'no-store' },
  );
  const pkg = await inspectOmiContainer(
    Uint8Array.from(atob(packageBase64), (char) => char.charCodeAt(0)),
  );
  const source = pkg.manuscript;
  if (!pkg.validForImport || !source) {
    throw new Error(
      'Invalid shared OMI package: ' +
        pkg.diagnostics
          .filter((d) => d.severity === 'error')
          .map((d) => d.code)
          .join(', '),
    );
  }
  if (source.id !== documentId || source.headRevisionId !== snapshot.revisionId) {
    throw new Error('The saved manuscript package no longer matches the shared layout revision.');
  }
  const state = extractManuscriptState(source);
  if (
    sha256HexSync(encodePublicationBaseline(state, source.headRevisionId)) !== snapshot.baselineDigest
  ) {
    throw new Error('The shared manuscript and layout have different baselines.');
  }
  const { tables, frames, styles, pages } = snapshot.layout;
  const byBlock = new Map(tables?.map((item) => [item.blockId, item.table]));
  const extensions = { ...state.extensions };
  if (frames) {
    validateFrameLayout(frames);
    extensions[FRAME_LAYOUT_EXTENSION] = frames;
  }
  const template = getAppliedPublicationTemplate(state);
  if (template && styles && pages) {
    const updated = {
      ...template,
      style: { ...template.style, paragraphStyles: styles, pageStyles: pages },
    };
    validateAppliedPublicationTemplate(updated);
    extensions[PUBLICATION_TEMPLATE_EXTENSION] = updated;
  }
  const sections = state.sections.map((section) => ({
    ...section,
    blocks: section.blocks.map((block) => {
      const table = byBlock.get(block.id);
      return table && block.visual?.kind === 'table' ? { ...block, visual: table } : block;
    }),
  }));
  const committed = commitManuscriptRevision(
    source,
    { ...state, extensions, sections },
    {
      summary: 'Apply shared publication layout version ' + snapshot.stateVersion,
      events: [{ operation: 'manuscript.snapshot.create', targetId: documentId }],
    },
  );
  const assets = new Map(pkg.assets.map((asset) => [asset.metadata.id, asset.bytes]));
  const result = await buildOmiContainer(committed, async (_manuscriptId, assetId) =>
    assets.get(assetId),
  );
  if (!result.validForExport) throw new Error('The shared layout package failed export validation.');
  return {
    blob: result.blob,
    fileName: result.fileName.replace(/\.omi$/i, '') + '-layout-' + snapshot.stateVersion + '.omi',
  };
}
