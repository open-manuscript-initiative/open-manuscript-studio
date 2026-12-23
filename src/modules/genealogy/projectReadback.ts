import { parseReviewJson } from './parseReviewJson';
import { sha256Hex } from '../../model/assets';
import { MAX_RESEARCH_PROJECT_BYTES, parseLinkedResearchProjectFile } from './projectFile';

const profile = 'urn:omi:profile:linked-project-readback:0.1.0';

export interface ProjectReceipt {
  profile: typeof profile;
  placement: 'selected-file';
  sizeBytes: number;
  sha256: string;
}

// The caller validates the envelope separately. Do not normalize whitespace,
// the UTF-8 BOM, line endings or Unicode when verifying the actual file.
export async function confirmProjectWrite(expected: Uint8Array, actual: Uint8Array): Promise<ProjectReceipt | undefined> {
  if (!expected.length || expected.length > MAX_RESEARCH_PROJECT_BYTES ||
      actual.length !== expected.length || !expected.every((byte, i) => byte === actual[i])) return;
  return { profile, placement: 'selected-file', sizeBytes: actual.length, sha256: await sha256Hex(actual) };
}

// Rebuild the closed record from the current observation. Never forward
// arbitrary data from local storage or mint a receipt for a read-only open.
export function checkedReceipt(record: ProjectReceipt | undefined, sizeBytes: number, sha256: string): ProjectReceipt | undefined {
  if (record?.profile !== profile || record.placement !== 'selected-file' || Object.keys(record).length !== 4 ||
      record.sizeBytes !== sizeBytes || record.sha256 !== sha256) return;
  return { profile, placement: 'selected-file', sizeBytes, sha256 };
}

export const receiptLimit = 64 * 1024;

function parseReceipt(bytes: Uint8Array): ProjectReceipt | undefined {
  try {
    const record = parseReviewJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as ProjectReceipt | null;
    if (!record || !Number.isInteger(record.sizeBytes) || record.sizeBytes < 1 ||
        record.sizeBytes > MAX_RESEARCH_PROJECT_BYTES || typeof record.sha256 !== 'string' ||
        !/^[0-9a-f]{64}$/.test(record.sha256)) return;
    return checkedReceipt(record, record.sizeBytes, record.sha256);
  } catch {
    return;
  }
}

// Read-only comparison. Never promote an imported receipt to a verified write.
// A matching original can help recovery even if the primary file is damaged.
export async function reviewProjectReceipt(file: Uint8Array, receipt: Uint8Array, original?: Uint8Array) {
  if (file.length > MAX_RESEARCH_PROJECT_BYTES || receipt.length > receiptLimit ||
      (original && original.length > MAX_RESEARCH_PROJECT_BYTES)) return { code: 'RESOURCE_LIMIT' } as const;
  const record = parseReceipt(receipt);
  if (!record) return { code: 'RECEIPT_INVALID' } as const;
  const sizeBytes = file.length;
  const sha256 = await sha256Hex(file);
  if (!checkedReceipt(record, sizeBytes, sha256)) {
    if (!original) return { code: 'FILE_MISMATCH', sizeBytes, sha256 } as const;
    const matches = original.length === record.sizeBytes && await sha256Hex(original) === record.sha256;
    return { code: matches ? 'ORIGINAL_ONLY_MATCH' : 'NEITHER_MATCH', sizeBytes, sha256 } as const;
  }
  if (!original) return { code: 'RECEIPT_MATCH', sizeBytes, sha256 } as const;
  const same = original.length === sizeBytes && file.every((byte, i) => original[i] === byte);
  return { code: same ? 'ORIGINAL_MATCH' : 'ORIGINAL_MISMATCH', sizeBytes, sha256 } as const;
}

// A receipt is only a byte-level observation. A rescue copy also has to be a
// strictly readable canonical project. Capture immutable bytes for a separate
// download; this function has no file handle, workspace or sync authority.
export async function prepareVerifiedProjectBackup(backup: Uint8Array, receipt: Uint8Array): Promise<Blob | undefined> {
  if (!backup.length || backup.length > MAX_RESEARCH_PROJECT_BYTES || receipt.length > receiptLimit) return;
  const record = parseReceipt(receipt);
  if (!record || record.sizeBytes !== backup.length) return;
  const exact = Uint8Array.from(backup);
  if (await sha256Hex(exact) !== record.sha256) return;
  try {
    parseLinkedResearchProjectFile(new TextDecoder('utf-8', { fatal: true }).decode(exact));
    return new Blob([exact], { type: 'application/json' });
  } catch {
    return;
  }
}

// Tauri JSON transport must reproduce the verified UTF-8 bytes exactly,
// including a leading BOM, non-ASCII characters and every line ending.
export async function serializeProjectRescueTransport(blob: Blob): Promise<{
  serialized: string; sizeBytes: number; expectedSha256: string;
}> {
  if (!blob.size || blob.size > MAX_RESEARCH_PROJECT_BYTES) throw new Error('Invalid project rescue size');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const serialized = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  parseLinkedResearchProjectFile(serialized.replace(/^\uFEFF/, ''));
  const roundtrip = new TextEncoder().encode(serialized);
  if (roundtrip.length !== bytes.length || !roundtrip.every((value, i) => value === bytes[i]))
    throw new Error('Project rescue transport changed verified bytes');
  return { serialized, sizeBytes: bytes.length, expectedSha256: await sha256Hex(bytes) };
}
