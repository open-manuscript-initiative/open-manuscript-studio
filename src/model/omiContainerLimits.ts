/** Shared admission limits: an exported STORE archive must be readable by the
 * same Studio importer. Changing these limits requires reviewing both paths. */
export const MAX_OMI_IMPORT_BYTES = 256 * 1024 * 1024;
export const MAX_OMI_IMPORT_ENTRIES = 2048;
export const MAX_OMI_IMPORT_ENTRY_BYTES = 128 * 1024 * 1024;
export const MAX_OMI_IMPORT_TOTAL_BYTES = 512 * 1024 * 1024;

export interface OmiContainerEntrySize {
  path: string;
  byteLength: number;
}

export interface OmiContainerLimitDiagnostic {
  code: 'container-too-large' | 'container-too-many-entries' | 'container-entry-too-large'
    | 'container-expanded-size-limit' | 'invalid-container-entry-size' | 'container-entry-name-too-long';
  severity: 'error';
  message: string;
  targetId?: string;
}

export class OmiContainerLimitError extends Error {
  readonly diagnostics: readonly OmiContainerLimitDiagnostic[];
  constructor(diagnostics: readonly OmiContainerLimitDiagnostic[]) {
    super(diagnostics.map(item => item.message).join(' '));
    this.name = 'OmiContainerLimitError';
    this.diagnostics = diagnostics;
  }
}

/** Count bytes without allocating any payload or ZIP buffers. The archive size
 * includes each local header, central-directory record, UTF-8 path twice, and
 * the end record used by Studio's STORE writer (no extras or ZIP comments). */
export function inspectOmiContainerEntrySizes(entries: readonly OmiContainerEntrySize[]): {
  diagnostics: OmiContainerLimitDiagnostic[];
  totalBytes: number;
  archiveBytes: number;
} {
  const diagnostics: OmiContainerLimitDiagnostic[] = [];
  if (entries.length > MAX_OMI_IMPORT_ENTRIES) {
    diagnostics.push({ code: 'container-too-many-entries', severity: 'error',
      message: `The OMI package contains more than ${MAX_OMI_IMPORT_ENTRIES} entries and could not be reopened.` });
    return { diagnostics, totalBytes: 0, archiveBytes: 0 };
  }
  let totalBytes = 0, archiveBytes = 22;
  const encoder = new TextEncoder();
  for (const entry of entries) {
    if (!Number.isSafeInteger(entry.byteLength) || entry.byteLength < 0) {
      diagnostics.push({ code: 'invalid-container-entry-size', severity: 'error',
        message: `The OMI entry has an invalid declared size: ${entry.path}.`, targetId: entry.path });
      continue;
    }
    if (entry.byteLength > MAX_OMI_IMPORT_ENTRY_BYTES) {
      diagnostics.push({ code: 'container-entry-too-large', severity: 'error',
        message: `The OMI entry ${entry.path} exceeds the 128 MiB import limit. The package was not created; retained history is unchanged.`,
        targetId: entry.path });
    }
    // UTF-8 needs at least as many bytes as UTF-16 code units; avoid encoding
    // an already oversized path merely to discover the 16-bit ZIP overflow.
    const nameLength = entry.path.length > 65_535 ? 65_536 : encoder.encode(entry.path).byteLength;
    if (nameLength > 65_535) {
      diagnostics.push({ code: 'container-entry-name-too-long', severity: 'error',
        message: 'An OMI entry path is too long for the supported ZIP format.', targetId: entry.path });
    }
    totalBytes += entry.byteLength;
    archiveBytes += 30 + 46 + nameLength * 2 + entry.byteLength;
  }
  if (totalBytes > MAX_OMI_IMPORT_TOTAL_BYTES) {
    diagnostics.push({ code: 'container-expanded-size-limit', severity: 'error',
      message: 'The OMI package exceeds the 512 MiB expanded import limit and could not be reopened.' });
  }
  if (archiveBytes > MAX_OMI_IMPORT_BYTES) {
    diagnostics.push({ code: 'container-too-large', severity: 'error',
      message: 'The OMI package exceeds the 256 MiB archive import limit. No unreadable archive was created.' });
  }
  return { diagnostics, totalBytes, archiveBytes };
}

export function assertOmiContainerEntrySizes(entries: readonly OmiContainerEntrySize[]): void {
  const { diagnostics } = inspectOmiContainerEntrySizes(entries);
  if (diagnostics.length) throw new OmiContainerLimitError(diagnostics);
}
