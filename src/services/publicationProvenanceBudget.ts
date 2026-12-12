const MIB = 1024 * 1024;

export interface PublicationProvenanceLimits {
  readonly maxActiveBuilds: number;
  readonly maxInputBytes: number;
}

/** A conservative admission policy, not a measurement of available browser RAM.
 * Browsers without a usable device-memory hint keep the middle policy.
 */
export function publicationProvenanceLimits(reportedMemoryGiB: unknown): PublicationProvenanceLimits {
  const memory = typeof reportedMemoryGiB === 'number' &&
    Number.isFinite(reportedMemoryGiB) && reportedMemoryGiB > 0
    ? reportedMemoryGiB : undefined;
  if (memory !== undefined && memory <= 2) return { maxActiveBuilds: 1, maxInputBytes: 128 * MIB };
  return { maxActiveBuilds: 2, maxInputBytes: (memory !== undefined && memory >= 8 ? 512 : 256) * MIB };
}

export class PublicationProvenanceBudgetError extends Error {
  readonly reason: 'busy' | 'size';

  constructor(reason: 'busy' | 'size') {
    super(reason === 'busy'
      ? 'Another publication export is still being verified. Wait for it to finish and try again.'
      : 'Publication verification exceeds this device’s input budget. Export a smaller document or use a device with more memory.');
    this.name = 'PublicationProvenanceBudgetError';
    this.reason = reason;
  }
}

export interface PublicationProvenanceReservation {
  /** Reserve additional exact input bytes before allocating/submitting them. */
  reserve(bytes: number): void;
  release(): void;
}

/** Synchronous, per-context admission. There is deliberately no waiting queue:
 * delaying a mutable caller-owned input would change its accepted snapshot, or
 * require another full retained copy. Only numeric accounting is stored here.
 */
export class PublicationProvenanceBudget {
  readonly limits: PublicationProvenanceLimits;
  private active = 0;
  private bytes = 0;

  constructor(limits: PublicationProvenanceLimits) {
    if (!Number.isSafeInteger(limits.maxActiveBuilds) || limits.maxActiveBuilds <= 0 ||
        !Number.isSafeInteger(limits.maxInputBytes) || limits.maxInputBytes <= 0) {
      throw new RangeError('Invalid publication verification budget.');
    }
    this.limits = Object.freeze({ ...limits });
  }

  get activeBuilds(): number { return this.active; }
  get inputBytes(): number { return this.bytes; }

  /** Advisory before rendering. Always acquire again at the actual read. */
  assertAvailable(): void {
    if (this.active >= this.limits.maxActiveBuilds || this.bytes >= this.limits.maxInputBytes) {
      throw new PublicationProvenanceBudgetError('busy');
    }
  }

  acquire(): PublicationProvenanceReservation {
    this.assertAvailable();
    this.active++;
    let ownedBytes = 0;
    let released = false;
    return {
      reserve: (bytes) => {
        if (released) throw new Error('Publication verification reservation is already released.');
        if (!Number.isSafeInteger(bytes) || bytes < 0) throw new RangeError('Invalid publication verification input size.');
        if (bytes > this.limits.maxInputBytes - ownedBytes) throw new PublicationProvenanceBudgetError('size');
        if (bytes > this.limits.maxInputBytes - this.bytes) throw new PublicationProvenanceBudgetError('busy');
        ownedBytes += bytes;
        this.bytes += bytes;
      },
      release: () => {
        if (released) return;
        released = true;
        this.active--;
        this.bytes -= ownedBytes;
      },
    };
  }
}

/** Count TextEncoder's UTF-8 bytes without allocating an encoded copy. Lone
 * surrogates become U+FFFD; a valid surrogate pair uses four bytes.
 */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index);
    if (unit <= 0x7f) bytes++;
    else if (unit <= 0x7ff) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff &&
        index + 1 < value.length && value.charCodeAt(index + 1) >= 0xdc00 && value.charCodeAt(index + 1) <= 0xdfff) {
      bytes += 4;
      index++;
    } else bytes += 3;
  }
  return bytes;
}

function reportedDeviceMemory(): unknown {
  try {
    return typeof navigator === 'undefined' ? undefined
      : (navigator as Navigator & { deviceMemory?: unknown }).deviceMemory;
  } catch { return undefined; }
}

// Every asynchronous manifest caller in this tab shares the same budget.
// Unrelated hashing, other tabs and native renderer processes are not covered.
export const publicationProvenanceBudget = new PublicationProvenanceBudget(
  publicationProvenanceLimits(reportedDeviceMemory()),
);
