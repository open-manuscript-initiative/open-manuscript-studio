import { isNativeStudioRuntime, nativeServerRevision } from './nativeServerSelection';
import { PERSONAL_INSPECTION_ORIGINS } from '../services/personalPdfProtocol';
import { normalizeNativeStudioServerOrigin } from '../services/studioServer';

export function nativePdfCaller() {
  const location = globalThis.location;
  const caller = location && location.protocol + '//' + location.host;
  return isNativeStudioRuntime() && globalThis.isSecureContext && PERSONAL_INSPECTION_ORIGINS.includes(caller)
    ? caller : undefined;
}

// Capture the caller as well as the selection generation: A → B → A is a change.
export function capturePdfPlatform(api: string, nativeCaller?: string) {
  const revision = nativeServerRevision();
  const valid = nativeCaller
    ? nativeCaller === nativePdfCaller() && api.startsWith('https://') && normalizeNativeStudioServerOrigin(api) === api
    : !isNativeStudioRuntime() && (!api || api.startsWith('https://') || api === globalThis.location?.origin);
  if (!globalThis.isSecureContext || !valid) return null;
  return () => nativeCaller
    ? nativeCaller === nativePdfCaller() && revision === nativeServerRevision()
    : !isNativeStudioRuntime();
}
