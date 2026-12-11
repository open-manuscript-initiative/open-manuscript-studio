export const SCREEN_IMAGE_MAX_SOURCE_BYTES = 32 * 1024 * 1024;
export const SCREEN_IMAGE_MAX_SOURCE_PIXELS = 40_000_000;
export const SCREEN_IMAGE_MAX_PREVIEW_PIXELS = 8_500_000;
export const SCREEN_IMAGE_WORKER_TIMEOUT_MS = 30_000;

export interface ScreenImageWorkerRequest {
  kind: 'screen-raster/1';
  source: Blob;
  width: number;
  height: number;
}
export type ScreenImageWorkerReply =
  | { kind: 'screen-raster/1'; status: 'completed'; blob: Blob }
  | { kind: 'screen-raster/1'; status: 'unsupported' | 'failed' };

export function decodeScreenImageWorkerReply(value: unknown): ScreenImageWorkerReply | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const reply = value as Partial<ScreenImageWorkerReply>;
  if (reply.kind !== 'screen-raster/1') return undefined;
  if (reply.status === 'unsupported' || reply.status === 'failed') return reply as ScreenImageWorkerReply;
  if (reply.status !== 'completed' || !(reply.blob instanceof Blob) || !reply.blob.size ||
      reply.blob.size > SCREEN_IMAGE_MAX_SOURCE_BYTES || !['image/png', 'image/webp'].includes(reply.blob.type)) return undefined;
  return { kind: 'screen-raster/1', status: 'completed', blob: reply.blob };
}
