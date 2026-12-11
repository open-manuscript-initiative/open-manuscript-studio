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


export type WorkstationResourceProfile = 'conservative' | 'balanced' | 'compact' | 'custom';
export interface WorkstationResourceReport {
  protocol: 'omi-workstation-resources/1';
  profile: WorkstationResourceProfile;
  reserveMiB: number;
  availableMiB: number;
  logicalParallelism: number;
  nodeRssMiB: number;
  busy: boolean;
  cpuBusyPercent?: number;
  priority?: 'lowered' | 'unavailable';
  queueWaiting?: number;
  queueReserved?: boolean;
  cancellationPending?: boolean;
  recoveryRequired?: boolean;
  lastAttempt: null | {
    kind: 'document' | 'dependency-check';
    elapsedMs: number;
    nodeCpuMs: number;
    nodeRssMiB: number;
  };
}

function boundedInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

/** Rebuild the fixed report; do not retain arbitrary fields or hardware identifiers. */
export function parseWorkstationResources(value: unknown): WorkstationResourceReport {
  const maxMiB = 2 ** 31;
  if (!isRecord(value) || value.protocol !== 'omi-workstation-resources/1' ||
      (value.profile !== 'conservative' && value.profile !== 'balanced' &&
        value.profile !== 'compact' && value.profile !== 'custom') ||
      !boundedInteger(value.reserveMiB, 128, 16384) || !boundedInteger(value.availableMiB, 0, maxMiB) ||
      !boundedInteger(value.logicalParallelism, 1, 65536) || !boundedInteger(value.nodeRssMiB, 0, maxMiB) ||
      typeof value.busy !== 'boolean') throw new Error('Invalid workstation resource report.');
  const expected = { conservative: 512, balanced: 256, compact: 128 };
  if (value.profile !== 'custom' && value.reserveMiB !== expected[value.profile]) {
    throw new Error('Invalid workstation resource profile.');
  }
  if ((value.cpuBusyPercent !== undefined && !boundedInteger(value.cpuBusyPercent, 50, 100)) ||
      (value.priority !== undefined && value.priority !== 'lowered' && value.priority !== 'unavailable')) {
    throw new Error('Invalid workstation scheduling report.');
  }
  if ((value.queueWaiting !== undefined || value.queueReserved !== undefined) &&
      (!boundedInteger(value.queueWaiting, 0, 8) || typeof value.queueReserved !== 'boolean')) {
    throw new Error('Invalid workstation queue report.');
  }
  if (value.cancellationPending !== undefined && (typeof value.cancellationPending !== 'boolean' || (value.cancellationPending && !value.busy))) {
    throw new Error('Invalid workstation cancellation report.');
  }
  if (value.recoveryRequired !== undefined && typeof value.recoveryRequired !== 'boolean') {
    throw new Error('Invalid workstation recovery report.');
  }
  let lastAttempt: WorkstationResourceReport['lastAttempt'] = null;
  if (value.lastAttempt !== null) {
    const attempt = value.lastAttempt;
    if (!isRecord(attempt) || (attempt.kind !== 'document' && attempt.kind !== 'dependency-check') ||
        !boundedInteger(attempt.elapsedMs, 0, Number.MAX_SAFE_INTEGER) ||
        !boundedInteger(attempt.nodeCpuMs, 0, Number.MAX_SAFE_INTEGER) ||
        !boundedInteger(attempt.nodeRssMiB, 0, maxMiB)) throw new Error('Invalid workstation attempt measurement.');
    lastAttempt = { kind: attempt.kind, elapsedMs: attempt.elapsedMs,
      nodeCpuMs: attempt.nodeCpuMs, nodeRssMiB: attempt.nodeRssMiB };
  }
  return { protocol: value.protocol, profile: value.profile, reserveMiB: value.reserveMiB,
    availableMiB: value.availableMiB, logicalParallelism: value.logicalParallelism,
    nodeRssMiB: value.nodeRssMiB, busy: value.busy, lastAttempt,
    ...(value.cpuBusyPercent !== undefined ? { cpuBusyPercent: value.cpuBusyPercent } : {}),
    ...(value.priority !== undefined ? { priority: value.priority } : {}),
    ...(typeof value.cancellationPending === 'boolean' ? { cancellationPending: value.cancellationPending } : {}),
    ...(typeof value.recoveryRequired === 'boolean' ? { recoveryRequired: value.recoveryRequired } : {}),
    ...(value.queueWaiting !== undefined && typeof value.queueReserved === 'boolean'
      ? { queueWaiting: value.queueWaiting as number, queueReserved: value.queueReserved } : {}) };
}
