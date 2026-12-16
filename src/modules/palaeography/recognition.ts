import { runBoundedLocalWorker, type LocalWorkerPort } from '../../services/boundedLocalWorker';
import { renderEditedImage } from '../../services/imageEditing';
import { DEFAULT_IMAGE_EDITS, IMAGE_EDIT_MAX_SOURCE_BYTES } from '../../model/imageEditing';
import { sha256Hex } from '../../model/assets';
import { EDGE, type Hit, type InkPage, type Query } from './matching';
import { orientedSize, toSource, toView } from './orientation';
import { exclusions, inside, mapBox, MAX_LINES, type Box, type PageInfo, type Project, type Reading, type Sample, type Size } from './model';
import type { Job } from './recognition.worker';

export interface Scan extends Size { page: PageInfo; file: File; canvas: HTMLCanvasElement }
export async function openScan(file: File, signal: AbortSignal, fromStorage = false): Promise<Scan> {
  if (file.size > IMAGE_EDIT_MAX_SOURCE_BYTES || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw new Error('Unsupported file');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sha256 = await sha256Hex(bytes);
  signal.throwIfAborted();
  const image = await renderEditedImage(bytes, file.type, DEFAULT_IMAGE_EDITS, { previewMaxEdge: EDGE, signal });
  const canvas = document.createElement('canvas');
  canvas.width = image.width; canvas.height = image.height;
  const url = URL.createObjectURL(image.blob);
  try {
    const bitmap = new Image(); bitmap.src = url;
    await bitmap.decode(); signal.throwIfAborted();
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas unavailable');
    context.drawImage(bitmap, 0, 0);
  } finally { URL.revokeObjectURL(url); }
  // Firefox may invalidate an IndexedDB-backed File when its record is deleted.
  // Keep the open scan usable for detail views after forgetting the persistent copy.
  const activeFile = fromStorage ? new File([bytes], file.name, { type: file.type, lastModified: file.lastModified }) : file;
  return { page: { sha256, name: file.name, source: file.name, width: image.sourceWidth, height: image.sourceHeight },
    file: activeFile, canvas, width: canvas.width, height: canvas.height };
}
async function run<T>(job: Job, decode: (value: unknown) => T | undefined, signal: AbortSignal) {
  const result = await runBoundedLocalWorker(() => new Worker(new URL('./recognition.worker.ts', import.meta.url),
    { type: 'module', name: 'omi-palaeography' }) as unknown as LocalWorkerPort<Job>, job, decode, 20000, signal);
  if (result.status !== 'completed') throw new Error(result.reason);
  return result.value;
}
export async function prepareInk({ canvas, width, height }: Pick<Scan, 'canvas' | 'width' | 'height'>,
  contrast: number | 'auto', signal: AbortSignal): Promise<InkPage> {
  const rgba = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
  const mask = await run({ action: 'detect', input: { width, height, rgba, contrast } },
    value => value instanceof Uint8Array && value.length === width * height && value.every(n => n <= 1) ? value : undefined, signal);
  return { width, height, mask };
}
export function searchPage(input: Query, signal: AbortSignal) {
  return run<Hit[]>({ action: 'match', input }, value => Array.isArray(value) && value.length <= 30 &&
    value.every(h => h?.box && inside(h.box, input.page) && Number.isInteger(h.similarity) && h.similarity >= 0 && h.similarity <= 100)
    ? value : undefined, signal);
}

export async function searchReading(project: Project, page: PageInfo, ink: InkPage, key: Reading,
  samples: Sample[], signal: AbortSignal) {
  const rotation = page.rotation ?? 0;
  const view = orientedSize(page, rotation);
  const exclude = exclusions(project, page, key).map(box => mapBox(toView(box, page, rotation), view, ink));
  const hits = await searchPage({ page: ink, samples, exclude }, signal);
  return hits.map(h => ({ ...h, box: toSource(mapBox(h.box, ink, view), page, rotation) }));
}

export function locateRows(page: InkPage, area: Box, signal: AbortSignal) {
  return run<Box[]>({ action: 'rows', page, area }, value => Array.isArray(value) && value.length <= MAX_LINES &&
    value.every(b => b && inside(b, page) && inside({ ...b, x: b.x - area.x, y: b.y - area.y }, area))
    ? value : undefined, signal);
}
