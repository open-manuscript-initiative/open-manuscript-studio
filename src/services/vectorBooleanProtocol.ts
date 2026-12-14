import { ImageEditingError, type ImageEditingErrorCode } from '../model/imageEditing';
import { readVectorPath, type VectorMatrix } from '../model/vectorDocumentEditing';

export type VectorBooleanOperation = 'union' | 'intersection' | 'subtract' | 'exclude';
export const VECTOR_BOOLEAN_MAX_INPUT_SEGMENTS = 4096;
export const VECTOR_BOOLEAN_MAX_OUTPUT_SEGMENTS = 12_000;
export const VECTOR_BOOLEAN_TIMEOUT_MS = 8_000;
export interface VectorBooleanRequest {
  kind: 'vector-boolean/1'; operation: VectorBooleanOperation;
  paths: { d: string; matrix: VectorMatrix; fillRule: 'nonzero' | 'evenodd' }[];
}
export type VectorBooleanReply =
  | { kind: 'vector-boolean/1'; status: 'completed'; d: string }
  | { kind: 'vector-boolean/1'; status: 'failed'; code: ImageEditingErrorCode; message: string };

export function validateVectorBooleanRequest(request: VectorBooleanRequest): void {
  if (!request || request.kind !== 'vector-boolean/1' || !['union', 'intersection', 'subtract', 'exclude'].includes(request.operation) ||
      !Array.isArray(request.paths) || request.paths.length < 2 || request.paths.length > 32)
    throw new ImageEditingError('invalid-source', 'Select between 2 and 32 filled paths for a geometric operation.');
  let total = 0;
  for (const path of request.paths) {
    if (!path || !Array.isArray(path.matrix) || path.matrix.length !== 6 || !path.matrix.every(value => Number.isFinite(value) && Math.abs(value) <= 1_000_000) ||
        !['nonzero', 'evenodd'].includes(path.fillRule))
      throw new ImageEditingError('invalid-source', 'A geometric operation has invalid coordinates or a fill rule.');
    const segments = readVectorPath(path.d);
    total += segments.length;
    if (total > VECTOR_BOOLEAN_MAX_INPUT_SEGMENTS)
      throw new ImageEditingError('source-limit', 'These paths have too many nodes for a bounded geometric operation. Select fewer shapes.');
    if (!segments.length || segments.at(-1)?.command !== 'Z' || segments.some((segment, index) => segment.command === 'M' && index > 0 && segments[index - 1]!.command !== 'Z'))
      throw new ImageEditingError('unsupported-source', 'Close every selected path before combining its filled area.');
  }
}
export function decodeVectorBooleanReply(value: unknown): VectorBooleanReply | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const reply = value as VectorBooleanReply;
  if (reply.kind !== 'vector-boolean/1') return undefined;
  if (reply.status === 'failed') return typeof reply.message === 'string' && reply.message.length <= 2048 &&
    ['invalid-source', 'unsupported-source', 'source-limit', 'output-limit', 'render-failed'].includes(reply.code) ? reply : undefined;
  return reply.status === 'completed' && typeof reply.d === 'string' && reply.d.length <= 3 * 1024 * 1024 ? reply : undefined;
}
