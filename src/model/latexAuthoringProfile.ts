import validate from '../schemas/generated/latexAuthoring.js';

const mapLimit = 2 * 1024 * 1024;
const attachmentLimit = 34 * 1024 * 1024;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

// The serialized editor compatibility profile is not the portable content AST.
// A stale source ID, range or digest remains recoverable authoring data. Checked
// source replay and attachment integrity are separate requirements before use.
export function readLatexMap(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'string' || value.length > mapLimit) return;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!record(parsed) || !Number.isSafeInteger(parsed.version) || Number(parsed.version) < 1) return;
    if (parsed.version === 1 || parsed.version === 2) {
      if (!validate({ kind: 'map', value: parsed })) return;
    }
    return parsed; // future maps are opaque and cannot be interpreted by this reader
  } catch { return; }
}

export function readLatexAttachments(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'string' || value.length > attachmentLimit) return;
  try {
    const parsed: unknown = JSON.parse(value);
    return record(parsed) && validate({ kind: 'attachments', value: parsed }) ? parsed : undefined;
  } catch { return; }
}

export function invalidLatexNodeFields(node: Record<string, unknown>): string[] {
  const issues: string[] = [];
  if (record(node.attrs)) {
    const { omiLatexMap, omiLatexAssets, omiLatexRecords } = node.attrs;
    if (omiLatexRecords != null && (node.type !== 'codeBlock' || !Array.isArray(omiLatexRecords) ||
        omiLatexRecords.length > 2000 || new Set(omiLatexRecords).size !== omiLatexRecords.length ||
        omiLatexRecords.some(id => typeof id !== 'string' || !/^bib-[0-9a-f]{32}$/.test(id)))) issues.push('omiLatexRecords');
    const map = omiLatexMap == null ? undefined : readLatexMap(omiLatexMap);
    if (omiLatexMap != null && (node.type !== 'codeBlock' || !map)) issues.push('omiLatexMap');
    // Unknown future map versions may carry opaque attachment representations.
    if (omiLatexAssets != null && (node.type !== 'codeBlock' ||
        (map && Number(map.version) > 2 ? typeof omiLatexAssets !== 'string' || omiLatexAssets.length > attachmentLimit : !readLatexAttachments(omiLatexAssets)))) issues.push('omiLatexAssets');
  }
  if (Array.isArray(node.marks)) for (const mark of node.marks) {
    if (record(mark) && mark.type === 'omiInlineMath' &&
        !validate({ kind: 'inlineMath', value: mark.attrs ?? { index: 0 } })) issues.push('omiInlineMath');
  }
  return issues;
}
