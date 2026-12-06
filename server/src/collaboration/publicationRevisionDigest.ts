import { createHash } from 'node:crypto';

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const fail = (): never => { throw new Error('Invalid revision state for digest verification.'); };

/** OMI manuscript-state-json-v1, matching the Studio revision digest scope.
 * Bound recursion for untrusted persisted JSON. Array order is significant. */
export function canonicalRevisionJson(value: unknown, depth = 0): string {
  if (depth > 128) return fail();
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return fail();
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(item => canonicalRevisionJson(item, depth + 1)).join(',') + ']';
  if (!record(value)) return fail();
  return '{' + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ':' + canonicalRevisionJson(value[key], depth + 1)).join(',') + '}';
}

function normalizeBlocks(value: unknown, depth = 0): unknown[] {
  if (depth > 128 || !Array.isArray(value)) return fail();
  return value.map(block => {
    if (!record(block)) return fail();
    const next = { ...block };
    if (record(next.visual) && next.visual.kind === 'image' && next.visual.assetId) {
      next.visual = { ...next.visual, src: '' };
    }
    if (next.children !== undefined) next.children = normalizeBlocks(next.children, depth + 1);
    return next;
  });
}

export function canonicalRevisionState(state: Record<string, unknown>): string {
  if (!Array.isArray(state.sections)) return fail();
  return canonicalRevisionJson({
    ...state,
    sections: state.sections.map(section => {
      if (!record(section)) return fail();
      return { ...section, blocks: normalizeBlocks(section.blocks) };
    }),
  });
}

/** Missing evidence is distinct from verified evidence. Never repair a
 * mismatch or silently accept an unsupported digest declaration. */
export function verifyDeclaredRevisionDigest(
  state: Record<string, unknown>, declaration: unknown,
): 'missing' | 'verified' | 'invalid' {
  if (declaration === undefined) return 'missing';
  try {
    if (!record(declaration) || declaration.algorithm !== 'sha256'
      || declaration.canonicalization !== 'omi-manuscript-state-json-v1'
      || declaration.scope !== 'revision.snapshot.state'
      || declaration.mediaType !== 'application/vnd.openmanuscript.manuscript-state+json'
      || declaration.schema !== state.schema || !Array.isArray(declaration.exclusions)
      || declaration.exclusions.length !== 2 || declaration.exclusions[0] !== 'versioning-envelope'
      || declaration.exclusions[1] !== 'asset-backed-image-authoring-preview-src'
      || typeof declaration.value !== 'string' || !/^[0-9a-f]{64}$/i.test(declaration.value)) return 'invalid';
    const actual = createHash('sha256').update(canonicalRevisionState(state), 'utf8').digest('hex');
    return actual === declaration.value.toLowerCase() ? 'verified' : 'invalid';
  } catch { return 'invalid'; }
}
