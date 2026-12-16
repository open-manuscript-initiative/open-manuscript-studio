import medieval from './medievalLatin.json' with { type: 'json' };
import bullinger from './bullingerLatin.json' with { type: 'json' };
import hanse from './hanseGerman.json' with { type: 'json' };
import mikes from './hungarianSynthetic.json' with { type: 'json' };
import { catalog, ENCODER_UNITS, type HtrModel, type HtrProfile } from './htrModel';

const assets = { medieval, bullinger, hanse, mikes };
// Worker only. Each row has its own int8 scale. The head includes an extra
// bias coefficient per row to match the local CTC trainer's weight layout.
function unpack({ values, scales, bias }: typeof medieval.head, includeBias = false) {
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

export function pretrainedModel(hand: string, profile: HtrProfile): Extract<HtrModel, { version: 2 }> {
  if (!Object.hasOwn(assets, profile)) throw new RangeError('Unknown HTR model');
  const meta = catalog[profile], packed = assets[profile];
  return { format: 'omi-line-htr', version: 2, hand, rtl: false, rounds: 0,
    ...meta, alphabet: meta.alphabet.slice(), weights: Array.from(unpack(packed.head, true)) };
}

export const ENCODER_HEIGHT = 24;
// A worker handles one job. Expand only its selected encoder and reuse it across lines.
function expand(profile: HtrProfile) {
  return { profile, layers: assets[profile].layers.map(layer => ({ ...layer, weights: unpack(layer) })) };
}
let active: ReturnType<typeof expand> | undefined;

// The 2× raster is reduced to one vector per CTC frame by the first stride.
// Each layer uses zero padding, fused batch normalization and SiLU activation.
export function encodeLine(pixels: Float32Array, steps: number, profile: HtrProfile) {
  if (active?.profile !== profile) active = expand(profile);
  const { layers } = active;
  let channels = ENCODER_HEIGHT;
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
  if (channels !== ENCODER_UNITS) throw new RangeError('Incorrect HTR encoder width');
  return pixels;
}
