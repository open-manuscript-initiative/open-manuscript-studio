import { calculateManuscriptStateDigestValue } from '../model/stateDigest';
import { getAppliedPublicationTemplate, PUBLICATION_TEMPLATE_EXTENSION } from '../model/publicationTemplates';
import { commitManuscriptRevision, extractManuscriptState } from '../model/versioning';
import { createCheckpointDescriptor, stagePendingChanges, type OmiPendingChangeSet } from '../model/workingState';
import { validatePrintProductionSettings } from '../model/printProduction';
import type { PublicationStyle } from './publicationStyleExport';
import type { OmiManuscript } from '../types/omi';

/** Prepare the exact revision to render without changing the active document.
 * Only explicit acceptance may adopt it, provided the original is still current.
 */
export function preparePressPreviewManuscript(
  manuscript: OmiManuscript, pending: OmiPendingChangeSet | null, style: PublicationStyle,
): OmiManuscript {
  validatePrintProductionSettings(style.printProduction);
  const applied = getAppliedPublicationTemplate(manuscript) ?? {
    version: 1 as const, source: 'document-style' as const, id: 'publication-format', name: style.name, association: style.name,
  };
  const profile = manuscript.embeddedPublicationProfile;
  const next = {
    ...extractManuscriptState(manuscript),
    embeddedPublicationProfile: profile ? { ...profile, publicationStyle: structuredClone(style) } : profile,
    extensions: { ...manuscript.extensions, [PUBLICATION_TEMPLATE_EXTENSION]: { ...applied, style: structuredClone(style) } },
  };
  const events = (['embeddedPublicationProfile', 'extensions'] as const)
    .filter(key => JSON.stringify(manuscript[key]) !== JSON.stringify(next[key]))
    .map(key => ({ operation: 'publication.template.set' as const, targetId: manuscript.id,
      path: `/${key}`, previousValue: manuscript[key], nextValue: next[key] }));
  const changes = events.length ? stagePendingChanges(pending, {
    baseRevisionId: manuscript.headRevisionId, summary: 'Accepted print production settings', events,
  }) : pending;
  return changes ? commitManuscriptRevision(manuscript, next, createCheckpointDescriptor(changes)) : manuscript;
}

/** Rehydrating the same revision or replacing local image preview URLs must not
 * discard an export. Actual edits or a new history head still invalidate it.
 */
export function pressPreviewSourceKey(manuscript: OmiManuscript): string {
  return `${manuscript.id}:${manuscript.headRevisionId}:${calculateManuscriptStateDigestValue(extractManuscriptState(manuscript))}`;
}

/** No full-manuscript fingerprint work while no press preview is active.
 * Active previews compare against the original reviewed source, not a
 * second full digest of the previous store state. */
export function hasActivePressSourceChanged(activeKey: string | null, next: OmiManuscript, previous: OmiManuscript): boolean {
  return activeKey !== null && next !== previous && pressPreviewSourceKey(next) !== activeKey;
}
