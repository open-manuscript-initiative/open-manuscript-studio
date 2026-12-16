import { sha256Hex } from '../../model/assets';
import { IMAGE_EDIT_MAX_SOURCE_BYTES } from '../../model/imageEditing';
import { openRasterDetail } from '../../services/imageEditing';
import { rotatedCanvas, type Rotation } from './orientation';
import type { Box, PageInfo, Reading } from './model';

export type SourceFile = (page: PageInfo, signal: AbortSignal) => Promise<File | undefined>;
type PreviewError = 'detached' | 'mismatch' | 'failed';
export type Preview = { url: string } | { error: PreviewError };

function crop(image: CanvasImageSource, box: Box, angle: Rotation) {
  const canvas = document.createElement('canvas');
  const sideways = angle === 90 || angle === 270;
  const scale = Math.min(1, (sideways ? 320 : 600) / box.width, (sideways ? 600 : 320) / box.height);
  canvas.width = Math.max(1, Math.round(box.width * scale));
  canvas.height = Math.max(1, Math.round(box.height * scale));
  const context = canvas.getContext('2d')!;
  context.drawImage(image, box.x, box.y, box.width, box.height, 0, 0, canvas.width, canvas.height);
  return rotatedCanvas(canvas, angle).toDataURL('image/png');
}

async function renderPage(page: PageInfo, examples: Reading[], sourceFile: SourceFile, signal: AbortSignal) {
  const fail = (error: PreviewError) => new Map<string, Preview>(examples.map(r => [r.id, { error }]));
  try {
    const file = await sourceFile(page, signal);
    signal.throwIfAborted();
    if (!file) return fail('detached');
    if (file.size > IMAGE_EDIT_MAX_SOURCE_BYTES) return fail('failed');
    const bytes = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    // PDF pages come from the matching local decoder or a separately
    // checksum-verified cached rendering. Their ids are not PNG digests.
    if (!page.pdf && await sha256Hex(bytes) !== page.sha256) return fail('mismatch');
    const image = await openRasterDetail(bytes, file.type, signal);
    try {
      signal.throwIfAborted();
      if (page.width !== image.sourceWidth || page.height !== image.sourceHeight) return fail('mismatch');
      return new Map<string, Preview>(examples.map(r => [r.id, { url: crop(image.decoded, r.box, page.rotation ?? 0) }]));
    } finally { image.dispose(); }
  } catch { return fail('failed'); }
}

// Decode one authenticated, oriented source at a time for the visible cards.
export async function renderSpecimens(
  visible: Reading[], pages: Map<string, PageInfo>, sourceFile: SourceFile, signal: AbortSignal,
  onPage: (crops: Map<string, Preview>) => void,
) {
  const batches = new Map<string, Reading[]>();
  for (const r of visible) {
    const list = batches.get(r.page) ?? [];
    list.push(r);
    batches.set(r.page, list);
  }
  for (const [hash, examples] of batches) {
    if (signal.aborted) return;
    const crops = await renderPage(pages.get(hash)!, examples, sourceFile, signal);
    if (!signal.aborted) onPage(crops);
  }
}
