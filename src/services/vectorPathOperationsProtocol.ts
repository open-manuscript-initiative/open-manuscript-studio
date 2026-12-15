import { ImageEditingError, type ImageEditingErrorCode } from '../model/imageEditing';
import { readVectorPath, type VectorMatrix, type VectorPathSegment } from './vectorDocumentEditing';

export type VectorPathEndpoint = 'start' | 'end';
export type VectorStrokeJoin = 'miter' | 'round' | 'bevel';
export type VectorPathOperation =
  | { type: 'join'; firstEndpoint: VectorPathEndpoint; secondEndpoint: VectorPathEndpoint }
  | { type: 'close' }
  | { type: 'reverse' }
  | { type: 'split'; nodeIndex: number; fraction?: number }
  | { type: 'break-apart' }
  | { type: 'offset'; distance: number; join: VectorStrokeJoin; miterLimit: number; tolerance: number }
  | { type: 'stroke-to-path'; tolerance: number };

export interface VectorStrokeGeometry {
  width: number;
  cap: 'butt' | 'round' | 'square';
  join: VectorStrokeJoin;
  miterLimit: number;
  dashArray: number[];
  dashOffset: number;
}
export interface VectorPathOperationRequest {
  kind: 'vector-path-operation/1';
  operation: VectorPathOperation;
  paths: { d: string; matrix: VectorMatrix; fillRule: 'nonzero' | 'evenodd'; stroke?: VectorStrokeGeometry }[];
}
export interface VectorPathOperationResult {
  operation: VectorPathOperation['type'];
  paths: string[];
  /** Offset/outline outputs are polygons, not the original exact curves. */
  approximate: boolean;
  tolerance?: number;
}
export type VectorPathOperationReply =
  | ({ kind: 'vector-path-operation/1'; status: 'completed' } & VectorPathOperationResult)
  | { kind: 'vector-path-operation/1'; status: 'failed'; code: ImageEditingErrorCode; message: string };

export const VECTOR_PATH_OPERATION_MAX_INPUT_SEGMENTS = 4096;
export const VECTOR_PATH_OPERATION_MAX_OUTPUT_SEGMENTS = 12_000;
export const VECTOR_PATH_OPERATION_MAX_PATHS = 128;
export const VECTOR_PATH_OPERATION_MAX_FLATTENED_POINTS = 8192;
export const VECTOR_PATH_OPERATION_MAX_DASHES = 2048;
export const VECTOR_PATH_OPERATION_MAX_POLYGON_POINTS = 65_536;
export const VECTOR_PATH_OPERATION_TIMEOUT_MS = 10_000;
export const VECTOR_PATH_OPERATION_COORDINATE_LIMIT = 1_000_000;
export const VECTOR_PATH_OPERATION_MAX_TEXT = 2 * 1024 * 1024;
/** Clipper works on integers. At this scale rounding adds at most 0.00005
 * path units per coordinate; the user-facing tolerance is at least 0.01. */
export const VECTOR_PATH_OPERATION_INTEGER_SCALE = 10_000;

const types = ['join', 'reverse', 'close', 'split', 'break-apart', 'offset', 'stroke-to-path'];
const joins = ['miter', 'round', 'bevel'];
const bounded = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
function invalid(message: string): never { throw new ImageEditingError('invalid-source', message); }

export function validateVectorPathOperation(operation: VectorPathOperation): void {
  if (!operation || typeof operation !== 'object' || !types.includes(operation.type)) invalid('Choose a supported path operation.');
  if (operation.type === 'join' && (!['start', 'end'].includes(operation.firstEndpoint) || !['start', 'end'].includes(operation.secondEndpoint)))
    invalid('Choose the start or end of each path to join.');
  if (operation.type === 'split' && (!Number.isSafeInteger(operation.nodeIndex) || operation.nodeIndex < 0 || operation.nodeIndex >= VECTOR_PATH_OPERATION_MAX_INPUT_SEGMENTS))
    invalid('Choose an existing path node to split.');
  if (operation.type === 'split' && operation.fraction !== undefined &&
      (!bounded(operation.fraction, 0, 1) || operation.fraction === 0 || operation.fraction === 1 || operation.nodeIndex === 0))
    invalid('Choose a position inside a drawing segment.');
  if ((operation.type === 'offset' || operation.type === 'stroke-to-path') && !bounded(operation.tolerance, 0.01, 2))
    invalid('The curve approximation tolerance must be between 0.01 and 2 path units.');
  if (operation.type === 'offset' && (!bounded(operation.distance, -10_000, 10_000) || operation.distance === 0 ||
      !joins.includes(operation.join) || !bounded(operation.miterLimit, 1, 100)))
    invalid('Use a nonzero offset up to 10000 path units and a miter limit between 1 and 100.');
}

export function validateVectorPathOperationCoordinates(segments: VectorPathSegment[]): void {
  for (const segment of segments) for (const [key, value] of Object.entries(segment)) {
    if (key !== 'command' && (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > VECTOR_PATH_OPERATION_COORDINATE_LIMIT))
      invalid('The path coordinates exceed the supported local geometry range.');
  }
}

export function validateVectorPathOperationRequest(request: VectorPathOperationRequest): void {
  if (!request || request.kind !== 'vector-path-operation/1') invalid('The local path request is invalid.');
  validateVectorPathOperation(request.operation);
  if (!Array.isArray(request.paths) || request.paths.length !== (request.operation.type === 'join' ? 2 : 1))
    invalid(request.operation.type === 'join' ? 'Select two paths to join.' : 'Select one path for this operation.');
  let total = 0;
  for (const path of request.paths) {
    if (!path || typeof path.d !== 'string' || path.d.length > VECTOR_PATH_OPERATION_MAX_TEXT ||
        !Array.isArray(path.matrix) || path.matrix.length !== 6 || !path.matrix.every(value => bounded(value, -1_000_000, 1_000_000)) ||
        !['nonzero', 'evenodd'].includes(path.fillRule)) invalid('The selected path has invalid geometry or a fill rule.');
    const determinant = path.matrix[0] * path.matrix[3] - path.matrix[1] * path.matrix[2];
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) invalid('A path with a singular transform cannot be edited geometrically.');
    const segments = readVectorPath(path.d);
    validateVectorPathOperationCoordinates(segments);
    total += segments.length;
    if (total > VECTOR_PATH_OPERATION_MAX_INPUT_SEGMENTS)
      throw new ImageEditingError('source-limit', 'The selected paths exceed 4096 input nodes. Simplify the paths before this operation.');
    if (!segments.length) invalid('Select a nonempty path.');
  }
  if (request.operation.type === 'stroke-to-path') {
    const stroke = request.paths[0]!.stroke;
    if (!stroke || !bounded(stroke.width, 0.0001, 10_000) || !['butt', 'round', 'square'].includes(stroke.cap) ||
        !joins.includes(stroke.join) || !bounded(stroke.miterLimit, 1, 100) || !bounded(stroke.dashOffset, -1_000_000, 1_000_000) ||
        !Array.isArray(stroke.dashArray) || stroke.dashArray.length > 64 || !stroke.dashArray.every(value => bounded(value, 0, 1_000_000)))
      invalid('The stroke width, caps, joins, miter limit, or dash pattern is outside the supported range.');
    const period = stroke.dashArray.reduce((sum, value) => sum + value, 0);
    if (period > 0 && period < 0.0001) throw new ImageEditingError('source-limit', 'The dash pattern is too small for a bounded outline operation.');
  }
}

export function decodeVectorPathOperationReply(value: unknown, request?: VectorPathOperationRequest): VectorPathOperationReply | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const reply = value as VectorPathOperationReply;
  if (reply.kind !== 'vector-path-operation/1') return undefined;
  if (reply.status === 'failed') return typeof reply.message === 'string' && reply.message.length > 0 && reply.message.length <= 2048 &&
    ['invalid-source', 'unsupported-source', 'source-limit', 'output-limit', 'render-failed'].includes(reply.code) ? reply : undefined;
  if (reply.status !== 'completed' || !types.includes(reply.operation) || !Array.isArray(reply.paths) || !reply.paths.length ||
      reply.paths.length > VECTOR_PATH_OPERATION_MAX_PATHS || typeof reply.approximate !== 'boolean') return undefined;
  const approximate = reply.operation === 'offset' || reply.operation === 'stroke-to-path';
  if (reply.approximate !== approximate || (approximate ? !bounded(reply.tolerance, 0.01, 2) : reply.tolerance !== undefined)) return undefined;
  if (request && (reply.operation !== request.operation.type || approximate && reply.tolerance !== (request.operation as { tolerance: number }).tolerance)) return undefined;
  if (['join', 'reverse', 'close', 'offset', 'stroke-to-path'].includes(reply.operation) && reply.paths.length !== 1 || reply.operation === 'split' && reply.paths.length > 2) return undefined;
  let count = 0, length = 0;
  try {
    for (const d of reply.paths) {
      if (typeof d !== 'string' || (length += d.length) > VECTOR_PATH_OPERATION_MAX_TEXT) return undefined;
      const segments = readVectorPath(d);
      validateVectorPathOperationCoordinates(segments);
      if ((count += segments.length) > VECTOR_PATH_OPERATION_MAX_OUTPUT_SEGMENTS) return undefined;
      if (!segments.length && !approximate) return undefined;
      if (approximate && segments.some((segment, index) => !['M', 'L', 'Z'].includes(segment.command) ||
          segment.command === 'M' && index > 0 && segments[index - 1]!.command !== 'Z')) return undefined;
      if (approximate && segments.length && segments.at(-1)!.command !== 'Z') return undefined;
    }
  } catch { return undefined; }
  return reply;
}
