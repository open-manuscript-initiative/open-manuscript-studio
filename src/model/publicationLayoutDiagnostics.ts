import { framePages, framePageStyles } from './publicationFramePages';
import type { FrameImageEvidence } from '../services/frameImagePreflight';
import type { PublicationFrame, PublicationFrameFlow, PublicationFrameLayout } from './publicationFrames';

export type LayoutIssueSeverity = 'error' | 'warning' | 'info';
export type LayoutIssueCode = 'story-overflow' | 'missing-graphic' | 'frame-outside-page' | 'section-fit' | 'missing-insertion-anchor' | 'block-overflow' | 'image-low-dpi' | 'image-source-missing' | 'image-unmeasured';
export interface PublicationLayoutIssue {
  id: string;
  message: string;
  severity?: LayoutIssueSeverity;
  code?: LayoutIssueCode;
  source?: 'body' | 'frame';
  /** Zero-based physical index within the measured body or frame layout, not a final PDF page number. */
  pageIndex?: number;
  sectionId?: string;
  blockId?: string;
  frameId?: string;
  storyId?: string;
  insertionId?: string;
}
export type PublicationLayoutIssueReporter = (manuscriptId: string, issues: PublicationLayoutIssue[]) => void;
export const PUBLICATION_REVEAL_FRAME_EVENT = 'omi:publication:reveal-frame';

export function layoutIssueSeverity(issue: PublicationLayoutIssue): LayoutIssueSeverity {
  return issue.severity ?? 'warning';
}

export function summarizeLayoutIssues(issues: readonly PublicationLayoutIssue[]): Record<LayoutIssueSeverity, number> {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const issue of issues) counts[layoutIssueSeverity(issue)]++;
  return counts;
}

/** Conservative rotated rectangular envelope, not exact painted artwork or
 * bleed coverage. Intentional bleed is possible; this finding is advisory. */
export function frameEnvelopeOutsidePage(frame: PublicationFrame, width: number, height: number): boolean {
  const radians = (frame.rotation % 360) * Math.PI / 180;
  const halfWidth = (Math.abs(Math.cos(radians)) * frame.widthMm + Math.abs(Math.sin(radians)) * frame.heightMm) / 2;
  const halfHeight = (Math.abs(Math.sin(radians)) * frame.widthMm + Math.abs(Math.cos(radians)) * frame.heightMm) / 2;
  const centerX = frame.xMm + frame.widthMm / 2;
  const centerY = frame.yMm + frame.heightMm / 2;
  const epsilon = 0.01;
  return centerX - halfWidth < -epsilon || centerY - halfHeight < -epsilon ||
    centerX + halfWidth > width + epsilon || centerY + halfHeight > height + epsilon;
}

export function collectFrameLayoutIssues(layout: PublicationFrameLayout, flow: PublicationFrameFlow,
  sourceIds: ReadonlySet<string>, copy: { overflow: string; missingGraphic: string; outsidePage: string }): PublicationLayoutIssue[] {
  const stories = new Map(layout.stories.map(story => [story.id, story]));
  const tails = new Map(layout.frames.filter(frame => frame.storyId && !frame.nextFrameId).map(frame => [frame.storyId!, frame]));
  const styles = new Map(framePageStyles(layout).map(style => [style.id, style]));
  const pages = framePages(layout);
  const issues: PublicationLayoutIssue[] = flow.overflow.map(item => {
    const tail = tails.get(item.storyId);
    return { id: 'story:' + item.storyId, code: 'story-overflow', severity: 'error', source: 'frame',
      storyId: item.storyId, ...(tail ? { frameId: tail.id, pageIndex: tail.page } : {}),
      message: (stories.get(item.storyId)?.name ?? item.storyId) + ': ' + copy.overflow };
  });
  for (const frame of layout.frames) {
    const location = { frameId: frame.id, pageIndex: frame.page, source: 'frame' as const };
    if (frame.kind === 'graphic' && (!frame.sourceBlockId || !sourceIds.has(frame.sourceBlockId))) {
      issues.push({ ...location, id: 'frame:' + frame.id, code: 'missing-graphic', severity: 'error', message: frame.name + ': ' + copy.missingGraphic });
    }
    const page = pages[frame.page];
    const style = page && styles.get(page.styleId);
    if (style && frameEnvelopeOutsidePage(frame, style.widthMm, style.heightMm)) {
      issues.push({ ...location, id: 'frame-boundary:' + frame.id, code: 'frame-outside-page', severity: 'warning', message: frame.name + ': ' + copy.outsidePage });
    }
  }
  return issues;
}


/** Frame HTML uses object-fit:contain in the intrinsic box followed by the
 * explicit graphic transform. Clipping and rotation do not change axis DPI.
 */
export function frameImagePlacement(frame: PublicationFrame, pixels: { width: number; height: number }) {
  const g = frame.graphicTransform;
  const iw = g?.intrinsicWidthMm ?? frame.widthMm, ih = g?.intrinsicHeightMm ?? frame.heightMm;
  const sx = g ? g.widthMm / iw : 1, sy = g ? g.heightMm / ih : 1;
  if (![iw, ih, sx, sy, pixels.width, pixels.height].every(n => Number.isFinite(n) && n > 0)) return undefined;
  const mmPerPixel = Math.min(iw / pixels.width, ih / pixels.height);
  return { width: pixels.width * mmPerPixel * sx, height: pixels.height * mmPerPixel * sy,
    ppi: 25.4 / (mmPerPixel * Math.max(sx, sy)) };
}

/** For unparsed orientation, take the lower estimate of the two axis orders. */
export function estimateFrameImageDpi(frame: PublicationFrame,
  pixels: { width: number; height: number }, orientationUncertain = false): number | undefined {
  const dpi = frameImagePlacement(frame, pixels)?.ppi;
  if (!orientationUncertain || dpi === undefined) return dpi;
  const swapped = frameImagePlacement(frame, { width: pixels.height, height: pixels.width });
  return swapped && Math.min(dpi, swapped.ppi);
}

export function collectFrameImageIssues(layout: PublicationFrameLayout,
  evidence: ReadonlyMap<string, FrameImageEvidence>, minDpi: number | null,
  unsupportedPlacements: ReadonlySet<string>,
  copy: { imageMissing: string; imageUnmeasured: string; imageLowDpi: string }): PublicationLayoutIssue[] {
  const issues: PublicationLayoutIssue[] = [];
  for (const frame of layout.frames) {
    if (frame.kind !== 'graphic' || !frame.sourceBlockId) continue;
    const value = evidence.get(frame.sourceBlockId);
    if (!value) continue;
    const location = { frameId: frame.id, pageIndex: frame.page, source: 'frame' as const };
    if (value.status === 'missing') {
      issues.push({ ...location, id: 'image-source:' + frame.id, code: 'image-source-missing', severity: 'error',
        message: frame.name + ': ' + copy.imageMissing });
      continue;
    }
    if (minDpi === null || value.status === 'vector') continue;
    const dpi = value.status === 'measured' && !unsupportedPlacements.has(frame.sourceBlockId)
      ? estimateFrameImageDpi(frame, value.pixels, value.orientationUncertain) : undefined;
    if (dpi === undefined) {
      issues.push({ ...location, id: 'image-dpi:' + frame.id, code: 'image-unmeasured', severity: 'info',
        message: frame.name + ': ' + copy.imageUnmeasured });
    } else if (dpi < minDpi) {
      issues.push({ ...location, id: 'image-dpi:' + frame.id, code: 'image-low-dpi', severity: 'warning',
        message: frame.name + ': ' + copy.imageLowDpi.replace('{dpi}', String(Math.floor(dpi))).replace('{min}', String(minDpi)) });
    }
  }
  return issues;
}
