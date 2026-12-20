export type Timing = { file: string; name: string; line: number; calls: number; ms: number };
export type Measurements = { ms: number; bytes: number; functions: Timing[]; truncated: boolean };
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const time = (n: number) => Number.isFinite(n) && n >= 0;
export function validMeasurements(data: Measurements) {
  return !!data && time(data.ms) && positive(data.bytes) && data.bytes <= 64 * 1024 * 1024 &&
    typeof data.truncated === 'boolean' && Array.isArray(data.functions) && data.functions.length <= 20 &&
    data.functions.every(row => row && typeof row.file === 'string' && row.file.length <= 512 &&
      typeof row.name === 'string' && row.name.length <= 96 && positive(row.line) && positive(row.calls) && time(row.ms));
}
