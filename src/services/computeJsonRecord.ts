import { readBoundedResponseBlob } from './boundedResponseBlob';

type Scalar = string | number | boolean | null;

// All compute discovery, receipt and Studio coordination envelopes are flat
// scalar records. Tokenize within the existing byte ceiling; parse only scalar
// literals, detecting decoded duplicate member names before building a record.
// Whitespace and member order are not meaningful in these responses.
export async function readComputeJsonRecord(response: Response, maxBytes: number, signal: AbortSignal): Promise<Record<string, Scalar>> {
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    void response.body?.cancel().catch(() => {});
    throw new Error('Invalid compute record.');
  }
  const blob = await readBoundedResponseBlob(response, maxBytes, signal);
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await blob.arrayBuffer());
  signal.throwIfAborted();

  // Sticky matching avoids skipping invalid characters. Strings are matched
  // as complete JSON literals; punctuation inside them is just data. The
  // scalar JSON.parse below validates raw control characters in the token.
  const space = /[ \t\r\n]*/y;
  const literal = /"(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
  let at = 0;
  function fail(): never { throw new Error('Invalid compute record.'); }
  function skipSpace() {
    space.lastIndex = at;
    space.exec(raw);
    at = space.lastIndex;
  }
  function consume(token: string) {
    skipSpace();
    if (raw[at] !== token) fail();
    at++;
  }
  function scalar(): Scalar {
    skipSpace();
    literal.lastIndex = at;
    const match = literal.exec(raw);
    if (!match) fail();
    at = literal.lastIndex;
    const value = JSON.parse(match[0]) as Scalar;
    if (typeof value === 'number') {
      // Every numeric field in these records is integral. Do not let IEEE-754
      // rounding (or underflow) convert a fractional cost/progress into one.
      if (!Number.isSafeInteger(value)) fail();
      const [coefficient, exponent = '0'] = match[0].toLowerCase().split('e');
      const [whole, fraction = ''] = coefficient.replace(/^-/, '').split('.');
      const digits = whole + fraction;
      const shift = Number(exponent) - fraction.length;
      if (/[1-9]/.test(digits) && (!Number.isSafeInteger(shift) ||
          (shift < 0 && (-shift > digits.length || !digits.endsWith('0'.repeat(-shift)))))) fail();
    }
    return value;
  }
  const entries = new Map<string, Scalar>();
  consume('{');
  skipSpace();
  if (raw[at] !== '}') {
    while (true) {
      const key = scalar();
      if (typeof key !== 'string' || entries.has(key)) fail();
      consume(':');
      entries.set(key, scalar());
      skipSpace();
      if (raw[at] === '}') break;
      consume(',');
    }
  }
  consume('}');
  skipSpace();
  if (at !== raw.length) fail();
  return Object.fromEntries(entries);
}
