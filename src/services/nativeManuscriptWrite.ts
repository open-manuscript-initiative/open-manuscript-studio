interface NativeManuscriptIo {
  writeTextFile(path: string, text: string): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
}

// Within this frontend runtime, operations for the same provider path must
// include the read-back in their critical section. A later write must not
// invalidate an earlier write's verification. Different paths may proceed
// independently. This is not a cross-process or canonical-path lock.
const pendingWrites = new Map<string, Promise<void>>();

export function persistVerifiedNativeManuscript(
  path: string,
  serialized: string,
  io: NativeManuscriptIo,
): Promise<void> {
  const preceding = pendingWrites.get(path) ?? Promise.resolve();
  const operation = preceding.catch(() => undefined).then(async () => {
    await io.writeTextFile(path, serialized);
    let actual: Uint8Array;
    try {
      actual = await io.readFile(path);
    } catch {
      throw new Error('Manuscript was written but could not be verified by reading the document back. Keep the editor open and save a separate copy.');
    }
    // ignoreBOM=true preserves a leading BOM rather than hiding a byte-level
    // difference. Fatal UTF-8 decoding rejects truncated or malformed data.
    let verified = false;
    try {
      verified = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(actual) === serialized;
    } catch {
      // An invalid encoding is a failed verification, not a successful save.
    }
    if (!verified) {
      throw new Error('Manuscript save failed verification. Keep the editor open and save a separate copy.');
    }
  });
  pendingWrites.set(path, operation);
  return operation.finally(() => {
    if (pendingWrites.get(path) === operation) pendingWrites.delete(path);
  });
}
