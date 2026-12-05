import type { OmiManuscriptState } from '../types/omi';
import type { OmiAsset } from '../types/assets';
import { walkManuscriptStructure } from './manuscriptTreeTraversal';
import { getPublicationMatter } from './publicationMatter';
import { getFrameLayout } from './publicationFrames';
import { extractOmiInlineRuns } from './inlineSemantics';

export interface PublicationResourceLocation {
  kind: 'block' | 'matter' | 'frame' | 'section';
  id: string;
  label: string;
  sectionId?: string;
}
export interface PublicationAssetEntry {
  id: string;
  asset?: OmiAsset;
  locations: PublicationResourceLocation[];
}
export interface PublicationLinkEntry {
  href: string;
  locations: PublicationResourceLocation[];
}
export function collectPublicationResources(manuscript: OmiManuscriptState) {
  const assets = new Map<string, PublicationAssetEntry>((manuscript.assets ?? []).map(asset => [asset.id, { id: asset.id, asset, locations: [] }]));
  const links = new Map<string, PublicationLinkEntry>();
  const visuals: { id: string; kind: string; location: PublicationResourceLocation; source?: 'asset' | 'embedded' | 'external' | 'missing' }[] = [];
  const visualIds = new Set<string>();
  const missingFrameSources: PublicationResourceLocation[] = [];
  function addAsset(id: string, location: PublicationResourceLocation) {
    const entry = assets.get(id) ?? { id, locations: [] };
    entry.locations.push(location);
    assets.set(id, entry);
  }
  function addLinks(content: string, location: PublicationResourceLocation) {
    // Use existing inline decoding; legacy plain text is not auto-linked.
    if (!content.includes('"omiLink"')) return;
    try {
      const urls = new Set(extractOmiInlineRuns(content).flatMap(run => run.link ? [run.link] : []));
      for (const href of urls) {
        const entry = links.get(href) ?? { href, locations: [] };
        entry.locations.push(location);
        links.set(href, entry);
      }
    } catch { /* malformed rich text is handled by document validation */ }
  }
  for (const entry of walkManuscriptStructure(manuscript.sections)) {
    if (entry.kind !== 'block') continue;
    const { block, section } = entry;
    const location: PublicationResourceLocation = { kind: 'block', id: block.id, sectionId: section.id, label: section.title || section.id };
    addLinks(block.content, location);
    if (!block.visual) continue;
    visualIds.add(block.id);
    if (block.visual.kind === 'image') {
      const { assetId, src } = block.visual;
      if (assetId) addAsset(assetId, location);
      visuals.push({ id: block.id, kind: 'image', location, source: assetId ? 'asset' : /^data:/i.test(src) ? 'embedded' : src ? 'external' : 'missing' });
    } else {
      visuals.push({ id: block.id, kind: block.visual.kind, location });
      if (block.visual.kind === 'table') {
        for (const content of Object.values(block.visual.cellContent ?? {})) addLinks(content, location);
      }
    }
  }
  for (const page of getPublicationMatter(manuscript)?.pages ?? []) {
    const location: PublicationResourceLocation = { kind: 'matter', id: page.kind, label: page.kind };
    if (page.image) addAsset(page.image.assetId, location);
    addLinks(page.content, location);
    for (const frame of page.frames ?? []) {
      const frameLocation: PublicationResourceLocation = { kind: 'matter', id: frame.id, label: page.kind + ' / ' + (frame.name || frame.id) };
      if (frame.image) addAsset(frame.image.assetId, frameLocation);
      if (frame.content) addLinks(frame.content, frameLocation);
    }
  }
  // Body graphic frames point to structured blocks rather than copying assets.
  for (const frame of getFrameLayout(manuscript as Parameters<typeof getFrameLayout>[0])?.frames ?? []) {
    if (frame.kind === 'graphic' && (!frame.sourceBlockId || !visualIds.has(frame.sourceBlockId))) {
      missingFrameSources.push({ kind: 'frame', id: frame.id, label: frame.name || frame.id });
    }
  }
  return { assets: [...assets.values()], links: [...links.values()], visuals, missingFrameSources };
}
