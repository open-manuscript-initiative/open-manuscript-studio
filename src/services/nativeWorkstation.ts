import { invoke } from '@tauri-apps/api/core';
import { getStudioPlatform } from '../mobile/platform/platform';

export interface NativeWorkstationCapability {
  platform: string;
  architecture: string;
  configured: boolean;
  running: boolean;
  bundledRuntime: boolean;
  signedStore?: boolean;
  signedStoreTrustConfigured?: boolean;
  runningPackageSequence?: number | null;
  packageManagementEnabled?: boolean;
  packageStoreStatus?: 'external' | 'running' | 'busy' | 'unavailable' | 'empty' | 'selected' | 'invalid-or-locked';
  selectedPackageSequence?: number | null;
  previousPackageSequence?: number | null;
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

/** Native OS folder selection and confirmation; no executable path or key is sent. */
export function installNativeWorkstationPackage(locale: string): Promise<boolean> {
  if (getStudioPlatform() !== 'desktop') return Promise.reject(new Error('Native workstation unavailable.'));
  return invoke<boolean>('install_native_workstation_package', { locale });
}

export function rollbackNativeWorkstationPackage(locale: string): Promise<boolean> {
  if (getStudioPlatform() !== 'desktop') return Promise.reject(new Error('Native workstation unavailable.'));
  return invoke<boolean>('rollback_native_workstation_package', { locale });
}
