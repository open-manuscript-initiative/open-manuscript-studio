import { resolvePublicationProfile } from '../model/publicationProfile';
import { getAppliedPublicationTemplate } from '../model/publicationTemplates';
import { applyPdfInteractionMode } from '../services/exportPdf';
import { inspectOmiContainer } from '../services/omiContainerImport';
import { parseOmiJson } from '../services/omiPortableFormat';
import { clonePublicationStyleTemplate, renderStyleBasedHtml, templatePublisherIdentity } from '../services/publicationStyleExport';
import type { OmiManuscript } from '../types/omi';

// Bound the complete file before allocating an ArrayBuffer or expanding JSON.
const MiB = 1024 * 1024;
export const offlineLimits = { package: 64 * MiB, json: 16 * MiB };

export async function readOfflinePrintFile(file: File) {
  const json = /\.omi\.json$/i.test(file.name);
  if (!json && !/\.omi$/i.test(file.name)) throw new Error('Unsupported file');
  const limit = json ? offlineLimits.json : offlineLimits.package;
  if (file.size < 1 || file.size > limit) throw new RangeError('File size');

  const assets = new Map<string, Uint8Array>();
  let manuscript: OmiManuscript;
  if (json) {
    manuscript = parseOmiJson(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
  } else {
    const plan = await inspectOmiContainer(await file.arrayBuffer());
    if (!plan.validForImport || !plan.manuscript) throw new Error('Invalid OMI package');
    manuscript = plan.manuscript;
    for (const asset of plan.assets) assets.set(asset.metadata.id, asset.bytes);
  }

  // Never apply a previous user's stored branding, style, or image payloads.
  const profile = resolvePublicationProfile(manuscript);
  const template = getAppliedPublicationTemplate(manuscript);
  const savedStyle = template?.style ?? profile.publicationStyle;
  const html = await renderStyleBasedHtml(manuscript, profile, 'print', {
    style: savedStyle ?? clonePublicationStyleTemplate(),
    identity: templatePublisherIdentity(manuscript, profile, template?.association ?? manuscript.title),
    readAsset: async (_, id) => assets.get(id),
  });
  return {
    html: applyPdfInteractionMode(html, 'print', 'publication'),
    title: manuscript.title,
    defaultStyle: !savedStyle,
  };
}
