import validate from '../schemas/generated/latexAuthoring.js';
import validateV2 from '../schemas/generated/latexAuthoringV2.js';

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
    if (omiLatexRecords != null && (node.type !== 'codeBlock' ||
        !validateV2({ kind: 'records', value: omiLatexRecords }))) issues.push('omiLatexRecords');
    const { omiLatexCommand, omiLatexMembers } = node.attrs;
    if (omiLatexCommand != null && !(
        (node.type === 'omiCitation' && validateV2({ kind: 'citationCommand', value: omiLatexCommand })) ||
        (node.type === 'omiCrossReference' && validateV2({ kind: 'crossReferenceCommand', value: omiLatexCommand })))) issues.push('omiLatexCommand');
    if (omiLatexMembers != null && (node.type !== 'omiCrossReference' ||
        !validateV2({ kind: 'crossReferenceMembers', value: omiLatexMembers }))) issues.push('omiLatexMembers');
    if (node.type === 'omiNestedFootnote' &&
        !validateV2({ kind: 'nestedFootnote', value: { number: node.attrs.number ?? null } })) issues.push('omiNestedFootnote');
    const map = omiLatexMap == null ? undefined : readLatexMap(omiLatexMap);
    if (omiLatexMap != null && (node.type !== 'codeBlock' || !map)) issues.push('omiLatexMap');
    // Unknown future map versions may carry opaque attachment representations.
    if (omiLatexAssets != null && (node.type !== 'codeBlock' ||
        (map && Number(map.version) > 2 ? typeof omiLatexAssets !== 'string' || omiLatexAssets.length > attachmentLimit : !readLatexAttachments(omiLatexAssets)))) issues.push('omiLatexAssets');
  }
  if (Array.isArray(node.marks)) for (const mark of node.marks) {
    if (!record(mark)) continue;
    if (mark.type === 'omiInlineMath' &&
        !validate({ kind: 'inlineMath', value: mark.attrs ?? { index: 0 } })) issues.push('omiInlineMath');
    if (mark.type === 'omiNoteDisplayMath' &&
        !validateV2({ kind: 'displayMath', value: mark.attrs ?? { index: 0 } })) issues.push('omiNoteDisplayMath');
    if (mark.type === 'omiLatexCitation' &&
        !validateV2({ kind: 'noteCitation', value: mark.attrs ?? { index: 0 } })) issues.push('omiLatexCitation');
  }
  return issues;
}
