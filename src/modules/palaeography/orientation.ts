import type { Box, PageInfo, Project, Size, TranscriptLine } from './model';
import type { Scan } from './recognition';

export type Rotation = 0 | NonNullable<PageInfo['rotation']>;
const angles = [0, 90, 180, 270] as const;
export function turn(angle: Rotation, step: 1 | -1): Rotation {
  return angles[(angle / 90 + step + 4) % 4];
}

export function orientedSize({ width, height }: Size, angle: Rotation): Size {
  return angle === 90 || angle === 270 ? { width: height, height: width } : { width, height };
}

// Map the edges of a half-open source rectangle, not its pixel centres.
export function toView(box: Box, size: Size, angle: Rotation): Box {
  const { x, y, width, height } = box;
  switch (angle) {
    case 0: return box;
    case 90: return { x: size.height - y - height, y: x, width: height, height: width };
    case 180: return { x: size.width - x - width, y: size.height - y - height, width, height };
    case 270: return { x: y, y: size.width - x - width, width: height, height: width };
  }
}

export function toSource(box: Box, size: Size, angle: Rotation): Box {
  return toView(box, orientedSize(size, angle), angle === 90 ? 270 : angle === 270 ? 90 : angle);
}

export function withRotation(project: Project, page: PageInfo, angle: Rotation): Project {
  if ((page.rotation ?? 0) === angle) return project;
  return { ...project, version: project.version < 5 ? 5 : project.version, pages: project.pages.map(p => p.sha256 === page.sha256
    ? { ...p, rotation: angle || undefined } : p) };
}

// Always redraw from the original bounded preview. A sequence of rotations
// must never resample the previous frame or change the file used for relinking.
export function rotatedCanvas(image: HTMLCanvasElement, angle: Rotation) {
  if (!angle) return image;
  const canvas = document.createElement('canvas');
  const { width, height } = orientedSize(image, angle);
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  if (angle === 90) context.setTransform(0, 1, -1, 0, width, 0);
  else if (angle === 180) context.setTransform(-1, 0, 0, -1, width, height);
  else context.setTransform(0, -1, 1, 0, 0, height);
  context.drawImage(image, 0, 0);
  context.resetTransform();
  return canvas;
}

export function viewScan(scan: Scan, angle: Rotation): Scan {
  const canvas = rotatedCanvas(scan.canvas, angle);
  return { ...scan, canvas, width: canvas.width, height: canvas.height,
    page: { ...scan.page, ...orientedSize(scan.page, angle), rotation: angle || undefined } };
}

// Transient view for the line matcher, which orders positions along the
// horizontal axis. Other leaves still need their original boxes for decoding.
export function lineView(project: Project, source: PageInfo, angle: Rotation, lines: TranscriptLine[]) {
  const page = { ...source, ...orientedSize(source, angle), rotation: angle || undefined, lines };
  const readings = angle ? project.readings.map(r => r.page === source.sha256
    ? { ...r, box: toView(r.box, source, angle) } : r) : project.readings;
  return { ...project, pages: project.pages.map(p => p.sha256 === source.sha256 ? page : p), readings };
}
