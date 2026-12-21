import { sha256Hex } from '../../model/assets';
import { MAX_RESEARCH_PROJECT_BYTES } from './projectFile';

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
