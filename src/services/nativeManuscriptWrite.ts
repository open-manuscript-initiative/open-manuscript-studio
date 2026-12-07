import { sha256Hex } from '../model/assets';
import type { NativeFileBinding } from './documentFileLocations';
import { matchesSerializedUtf8 } from './nativeSaveUtf8';

interface NativeManuscriptIo {
  writeTextFile(path: string, text: string): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  replaceTextFile?(path: string, text: string, expectedDigest: string): Promise<void>;
}

// Within this frontend runtime, operations for the same provider path must
// include the read-back in their critical section. A later write must not
// invalidate an earlier write's verification. Different paths may proceed
// independently. This is not a cross-process or canonical-path lock.
const pendingWrites = new Map<string, Promise<string>>();

interface NativeWriteGuard {
  binding: NativeFileBinding;
  isCurrent(): boolean;
  beforeOverwrite?(): Promise<void>;
}


export function persistVerifiedNativeManuscript(
  path: string,
  serialized: string,
  io: NativeManuscriptIo,
  guard?: NativeWriteGuard,
  newCopy?: { isUnbound(): boolean },
): Promise<string> {
  const preceding = pendingWrites.get(path) ?? Promise.resolve();
  const operation = preceding.catch(() => undefined).then(async () => {
    if (guard) {
      if (!guard.isCurrent() || guard.binding.path !== path || guard.binding.digest === null) {
        throw new Error('The working file association changed or is unverified. Use Save As to save a separate copy.');
      }
      // Wait for the application's existing recovery checkpoint before any
      // external working-file write. A rejection is not a successful save.
      await guard.beforeOverwrite?.();
      if (!guard.isCurrent()) {
        throw new Error('The working file association changed. Use Save As to save a separate copy.');
      }
      let observed: string;
      try {
        observed = await sha256Hex(await io.readFile(path));
      } catch {
        throw new Error('The existing manuscript could not be checked. Use Save As to save a separate copy.');
      }
      if (!guard.isCurrent() || observed !== guard.binding.digest) {
        throw new Error('The existing manuscript changed outside this working session. Use Save As to save a separate copy.');
      }
    }
    if (newCopy) {
      if (!newCopy.isUnbound()) throw new Error('Choose a different destination, not an open working file.');
      let empty: boolean;
      try {
        empty = (await io.readFile(path)).byteLength === 0;
      } catch {
        throw new Error('The new document could not be checked. No write was attempted.');
      }
      if (!empty || !newCopy.isUnbound()) {
        throw new Error('The selected document is not empty or is already a working file. Choose a new destination.');
      }
    }
    if (guard) {
      if (!io.replaceTextFile) throw new Error('Atomic working-file Save is unavailable. Use Save As to save a separate copy.');
      await io.replaceTextFile(path, serialized, guard.binding.digest!);
    } else {
      await io.writeTextFile(path, serialized);
    }
    let actual: Uint8Array;
    try {
      actual = await io.readFile(path);
    } catch {
      throw new Error('Manuscript was written but could not be verified by reading the document back. Keep the editor open and save a separate copy.');
    }
    if (!matchesSerializedUtf8(actual, serialized)) {
      throw new Error('Manuscript save failed verification. Keep the editor open and save a separate copy.');
    }
    const digest = await sha256Hex(actual);
    if (guard) guard.binding.digest = digest;
    return digest;
  });
  pendingWrites.set(path, operation);
  return operation.finally(() => {
    if (pendingWrites.get(path) === operation) pendingWrites.delete(path);
  });
}
