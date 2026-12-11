export const workstationOperations = [
  'renderPdf', 'inspectPdf', 'slicePdf', 'importPdf',
  'validateJats', 'validateEpub', 'pressPdf', 'pressProof',
] as const;
export type WorkstationOperation = typeof workstationOperations[number];
export type WorkstationDependencyStatus = 'detected' | 'missing-or-incompatible' | 'not-checked';
export interface WorkstationCapabilities {
  protocol: 'omi-workstation-capabilities/1';
  platform: 'linux' | 'win32' | 'darwin' | 'other';
  runtime: 'node24' | 'unsupported';
  operations: Record<WorkstationOperation, WorkstationDependencyStatus>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isStatus(value: unknown): value is WorkstationDependencyStatus {
  return value === 'detected' || value === 'missing-or-incompatible' || value === 'not-checked';
}

/** Rebuild the fixed report shape; never display server-supplied arbitrary text. */
export function parseWorkstationCapabilities(value: unknown): WorkstationCapabilities {
  if (!isRecord(value) || value.protocol !== 'omi-workstation-capabilities/1' ||
      (value.platform !== 'linux' && value.platform !== 'win32' && value.platform !== 'darwin' && value.platform !== 'other') ||
      (value.runtime !== 'node24' && value.runtime !== 'unsupported') || !isRecord(value.operations)) {
    throw new Error('Unsupported workstation capability report.');
  }
  const operations = {} as WorkstationCapabilities['operations'];
  for (const key of workstationOperations) {
    const status = value.operations[key];
    if (!isStatus(status)) throw new Error('Invalid workstation dependency status.');
    operations[key] = status;
  }
  return { protocol: value.protocol, platform: value.platform, runtime: value.runtime, operations };
}
