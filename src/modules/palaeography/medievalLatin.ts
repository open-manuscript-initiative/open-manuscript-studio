import packed from './medievalLatin.json' with { type: 'json' };
import meta from './medievalLatin.meta.json' with { type: 'json' };
import { LATIN_UNITS, type HtrModel } from './htrModel';

// Worker only. Each row has its own int8 scale. The head includes an extra
// bias coefficient per row to match the local CTC trainer's weight layout.
function unpack({ values, scales, bias }: typeof packed.head, includeBias = false) {
  const raw = atob(values), width = raw.length / scales.length;
  const stride = width + Number(includeBias);
  const weights = new Float32Array(stride * scales.length);
  for (let k = 0; k < scales.length; k++) {
    for (let i = 0; i < width; i++) {
      const n = raw.charCodeAt(k * width + i);
      weights[k * stride + i] = (n > 127 ? n - 256 : n) * scales[k];
    }
    if (includeBias) weights[k * stride + width] = bias[k];
  }
  return weights;
}

export function latinModel(hand: string): HtrModel {
  return { format: 'omi-line-htr', version: 2, hand, rtl: false, rounds: 0,
    ...meta, alphabet: meta.alphabet.slice(), weights: Array.from(unpack(packed.head, true)) };
}

export const LATIN_HEIGHT = 24;
const layers = packed.layers.map(layer => ({ ...layer, weights: unpack(layer) }));

// The 2× raster is reduced to one vector per CTC frame by the first stride.
// Each layer uses zero padding, fused batch normalization and SiLU activation.
export function encodeLatin(pixels: Float32Array, steps: number) {
  let channels = LATIN_HEIGHT;
  for (const { weights, size, stride, dilation, bias } of layers) {
    const outputs = bias.length, width = size * channels;
    const next = new Float32Array(steps * outputs);
    const window = new Float32Array(width);
    for (let t = 0; t < steps; t++) {
      for (let i = 0; i < size; i++) {
        const pos = (t * stride + (i - (size >> 1)) * dilation) * channels;
        if (pos < 0 || pos >= pixels.length) window.fill(0, i * channels, (i + 1) * channels);
        else window.set(pixels.subarray(pos, pos + channels), i * channels);
      }
      for (let k = 0; k < outputs; k++) {
        let value = bias[k];
        const start = k * width;
        for (let j = 0; j < width; j++) value += weights[start + j] * window[j];
        next[t * outputs + k] = value / (1 + Math.exp(-value));
      }
    }
    pixels = next;
    channels = outputs;
  }
  if (channels !== LATIN_UNITS) throw new RangeError('Incorrect HTR encoder width');
  return pixels;
}
