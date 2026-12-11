import { invoke } from '@tauri-apps/api/core';
import { getStudioPlatform } from '../mobile/platform/platform';

export interface NativeWorkstationCapability {
  platform: string;
  architecture: string;
  configured: boolean;
  running: boolean;
  cleanupRequired?: boolean;
  bundledRuntime: boolean;
  signedStore?: boolean;
  signedStoreTrustConfigured?: boolean;
  runningPackageSequence?: number | null;
  packageManagerAvailable?: boolean;
  onlinePackageAvailable?: boolean;
  externalStore?: boolean;
  packageStoreStatus?: 'empty' | 'selected' | 'running' | 'busy' | 'unavailable' | WorkstationStoreIssue;
  selectedPackageSequence?: number | null;
  previousPackageSequence?: number | null;
}

export type WorkstationStoreIssue = 'locked' | 'parent-locked' | 'invalid' | 'integrity-failed' | 'invalid-or-locked';

/** Only fixed native diagnostic codes are exposed; never render raw paths/errors. */
export function workstationStoreIssue(error: unknown): WorkstationStoreIssue {
  switch (error) {
    case 'WORKSTATION_STORE_LOCKED': return 'locked';
    case 'WORKSTATION_STORE_PARENT_LOCKED': return 'parent-locked';
    case 'WORKSTATION_STORE_INVALID': return 'invalid';
    case 'WORKSTATION_STORE_INTEGRITY_FAILED': return 'integrity-failed';
    default: return 'invalid-or-locked';
  }
}

export interface NativeProcessResources {
  protocol: 'omi-workstation-process-resources/1';
  scope: 'windows-job-lifetime' | 'unix-tree-snapshot';
  activeProcesses: number;
  cpuMs: number;
  memoryMiB: number;
}

export function parseNativeProcessResources(value: unknown): NativeProcessResources {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Invalid native process resource report.');
  }
  const v = value as Record<string, unknown>;
  const bounded = (n: unknown, min: number, max: number): n is number =>
    typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
  if (v.protocol !== 'omi-workstation-process-resources/1' ||
      (v.scope !== 'windows-job-lifetime' && v.scope !== 'unix-tree-snapshot') ||
      !bounded(v.activeProcesses, 1, 2 ** 32 - 1) ||
      !bounded(v.cpuMs, 0, Number.MAX_SAFE_INTEGER) || !bounded(v.memoryMiB, 0, 2 ** 31)) {
    throw new Error('Invalid native process resource report.');
  }
  return { protocol: v.protocol, scope: v.scope, activeProcesses: v.activeProcesses,
    cpuMs: v.cpuMs, memoryMiB: v.memoryMiB };
}

/** Explicit desktop-only aggregate; no arbitrary process identifiers in IPC. */
export async function inspectNativeProcessResources(): Promise<NativeProcessResources | null> {
  if (getStudioPlatform() !== 'desktop') throw new Error('Native workstation unavailable.');
  const result = await invoke<unknown>('native_workstation_process_resources');
  return result === null ? null : parseNativeProcessResources(result);
}

export interface NativeWorkstationLaunch {
  code: string;
  started: boolean;
}

/** Never probe a browser or mobile device as though it had a desktop sidecar. */
export async function inspectNativeWorkstation(): Promise<NativeWorkstationCapability | null> {
  if (getStudioPlatform() !== 'desktop') return null;
  try {
    return await invoke<NativeWorkstationCapability>('native_workstation_capability');
  } catch {
    // Older builds and unsupported desktop installations disclose absence.
    return null;
  }
}

export function startNativeWorkstation(): Promise<NativeWorkstationLaunch> {
  if (getStudioPlatform() !== 'desktop') return Promise.reject(new Error('Native workstation unavailable.'));
  // Custom-scheme URL.origin can be "null" on some WebViews.
  const { protocol, host, origin } = window.location;
  const nativeOrigin = protocol === 'tauri:' && host === 'localhost' ? 'tauri://localhost' : origin;
  return invoke<NativeWorkstationLaunch>('start_native_workstation', { origin: nativeOrigin });
}

export function stopNativeWorkstation(expectedCode?: string): Promise<void> {
  if (getStudioPlatform() !== 'desktop') return Promise.reject(new Error('Native workstation unavailable.'));
  return invoke('stop_native_workstation', { expectedCode: expectedCode ?? null });
}


export interface WorkstationPackageStatus {
  initialized: boolean;
  currentSequence: number | null;
  previousSequence: number | null;
  highWater: number;
}

// A verified absent store supports atomic first installation. A malformed
// status must never be treated as an empty store.
function usableStatus(status: WorkstationPackageStatus): boolean {
  return status.initialized || (status.highWater === 0 && status.currentSequence === null &&
    status.previousSequence === null);
}

/** All paths and trust inputs remain native; install opens an OS folder picker. */
function packageCommand<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (getStudioPlatform() !== 'desktop') return Promise.reject(new Error('Native package management unavailable.'));
  return invoke<T>(command, args);
}
export function inspectWorkstationPackageStore(): Promise<WorkstationPackageStatus> {
  return packageCommand('native_workstation_package_status');
}
export function initializeWorkstationPackageStore(language: string): Promise<WorkstationPackageStatus | null> {
  return packageCommand('initialize_native_workstation_store', { language });
}
export function installWorkstationPackage(status: WorkstationPackageStatus, language: string): Promise<WorkstationPackageStatus | null> {
  if (!usableStatus(status)) return Promise.reject(new Error('Initialize or verify the package store first.'));
  return packageCommand('install_native_workstation_package', {
    expectedHighWater: status.highWater, expectedCurrent: status.currentSequence, language,
  });
}
export function installWorkstationArchive(status: WorkstationPackageStatus, language: string): Promise<WorkstationPackageStatus | null> {
  if (!usableStatus(status)) return Promise.reject(new Error('Initialize or verify the package store first.'));
  return packageCommand('install_native_workstation_archive', {
    expectedHighWater: status.highWater, expectedCurrent: status.currentSequence, language,
  });
}
export function rollbackWorkstationPackage(status: WorkstationPackageStatus, language: string): Promise<WorkstationPackageStatus | null> {
  if (status.currentSequence == null || status.previousSequence == null) {
    return Promise.reject(new Error('No verified previous package.'));
  }
  return packageCommand('rollback_native_workstation_package', {
    expectedCurrent: status.currentSequence, expectedPrevious: status.previousSequence,
    expectedHighWater: status.highWater, language,
  });
}


export interface WorkstationPackageOffer {
  target: string;
  sourceSha: string;
  moduleSha256: string;
  releaseSequence: number;
  manifestSha256: string;
  archiveSha256: string;
  bytes: number;
  expiresAt: number;
}

export function checkWorkstationCatalog(status: WorkstationPackageStatus): Promise<WorkstationPackageOffer | null> {
  if (!usableStatus(status)) return Promise.reject(new Error('Initialize or verify the package store first.'));
  return packageCommand('check_native_workstation_catalog', {
    expectedHighWater: status.highWater, expectedCurrent: status.currentSequence,
  });
}
export function installOnlineWorkstationPackage(status: WorkstationPackageStatus, offer: WorkstationPackageOffer,
  language: string, operationId: string): Promise<WorkstationPackageStatus | null> {
  if (!/^[a-f0-9]{32}$/.test(operationId)) return Promise.reject(new Error('Invalid download operation identifier.'));
  if (!usableStatus(status) || !Number.isSafeInteger(offer.releaseSequence) || offer.releaseSequence <= status.highWater ||
      !/^[a-f0-9]{64}$/.test(offer.archiveSha256)) return Promise.reject(new Error('Check the signed catalog again.'));
  // Only sequence and digest expectations cross IPC. Rust fetches and verifies
  // the catalog again and constructs the URL from a compile-time base.
  return packageCommand('install_native_workstation_online', {
    expectedHighWater: status.highWater, expectedCurrent: status.currentSequence,
    expectedSequence: offer.releaseSequence, expectedArchiveSha256: offer.archiveSha256, language, operationId,
  });
}


export type WorkstationDownloadPhase = 'checking' | 'confirming' | 'downloading' | 'retrying' | 'verifying' | 'installing';
export interface WorkstationDownloadProgress {
  operationId: string;
  phase: WorkstationDownloadPhase;
  receivedBytes: number;
  totalBytes: number;
  attempt: number;
  cancelRequested: boolean;
}
export function newWorkstationDownloadId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}
export function getWorkstationDownloadProgress(operationId: string): Promise<WorkstationDownloadProgress | null> {
  if (!/^[a-f0-9]{32}$/.test(operationId)) return Promise.reject(new Error('Invalid download operation identifier.'));
  return packageCommand('native_workstation_download_progress', { operationId });
}
export function cancelWorkstationDownload(operationId: string): Promise<boolean> {
  if (!/^[a-f0-9]{32}$/.test(operationId)) return Promise.reject(new Error('Invalid download operation identifier.'));
  return packageCommand('cancel_native_workstation_download', { operationId });
}
