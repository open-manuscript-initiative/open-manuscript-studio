export const HISTOGRAM_CHANNELS = ['luma', 'red', 'green', 'blue'] as const;
export type HistogramChannel = typeof HISTOGRAM_CHANNELS[number];

export interface RasterHistogram {
  bins: Record<HistogramChannel, Uint32Array>;
  pixels: number;
  black: number;
  white: number;
  channelLow: number;
  channelHigh: number;
}

/** Measure display-referred 8-bit RGB. Ignore fully transparent pixels
 * (including the corners introduced by rotation); count other pixels once.
 * Endpoint counts describe the sample, not proof of lost source detail. */
export function rasterHistogram(data: Uint8ClampedArray): RasterHistogram {
  if (data.length % 4 !== 0) throw new RangeError('Expected complete RGBA pixels.');
  const bins = { luma: new Uint32Array(256), red: new Uint32Array(256),
    green: new Uint32Array(256), blue: new Uint32Array(256) };
  let pixels = 0, black = 0, white = 0, channelLow = 0, channelHigh = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    pixels++;
    bins.red[r]!++; bins.green[g]!++; bins.blue[b]!++;
    bins.luma[Math.round(.2126 * r + .7152 * g + .0722 * b)]!++;
    if (r === 0 && g === 0 && b === 0) black++;
    if (r === 255 && g === 255 && b === 255) white++;
    if (r === 0 || g === 0 || b === 0) channelLow++;
    if (r === 255 || g === 255 || b === 255) channelHigh++;
  }
  return { bins, pixels, black, white, channelLow, channelHigh };
}

export function histogramFraction(count: number, pixels: number): number | undefined {
  return pixels ? count / pixels : undefined;
}
