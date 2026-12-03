import { framePages, framePageStyles } from './publicationFramePages';
import type { PublicationFrame, PublicationFrameFlow, PublicationFrameLayout } from './publicationFrames';

export type LayoutIssueSeverity = 'error' | 'warning' | 'info';
export type LayoutIssueCode = 'story-overflow' | 'missing-graphic' | 'frame-outside-page' | 'section-fit' | 'missing-insertion-anchor' | 'block-overflow';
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
