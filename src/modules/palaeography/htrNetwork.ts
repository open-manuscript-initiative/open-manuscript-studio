import type { InkPage } from './matching';
import { encodeLine, ENCODER_HEIGHT } from './pretrainedHtr';
import { FILTERS, HEIGHT, ENCODER_UNITS, INPUTS, MAX_FRAMES, WINDOW, profileOf, weightCount, type HtrModel, type HtrProfile } from './htrModel';

// Both encoders consume whole lines, without letter cuts or label positions.
export function features({ width, height, mask }: InkPage, rtl: boolean, profile?: HtrProfile) {
  let left = width, right = -1, top = height, bottom = -1, count = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!mask[y * width + x]) continue;
    count++; top = Math.min(top, y); bottom = y;
    left = Math.min(left, x); right = Math.max(right, x);
  }
  const h = bottom - top + 1, w = right - left + 1;
  if (count < 8 || h < 4 || w < 2 || count > .95 * w * h) return;
  const steps = Math.max(3, Math.round(8 * w / h));
  if (steps > MAX_FRAMES) return;
  const cols = profile ? 2 * steps : steps, rows = profile ? ENCODER_HEIGHT : HEIGHT;
  const pad = profile ? 0 : WINDOW >> 1;
  const pixels = new Float32Array((cols + 2 * pad) * rows);
  // Integrate fractional coverage so a thin pen stroke survives resampling.
  for (let t = 0; t < cols; t++) {
    const col = rtl ? cols - 1 - t : t;
    const x0 = col * w / cols, x1 = (col + 1) * w / cols;
    for (let j = 0; j < rows; j++) {
      const y0 = j * h / rows, y1 = (j + 1) * h / rows;
      let ink = 0;
      for (let y = Math.floor(y0); y < y1; y++) for (let x = Math.floor(x0); x < x1; x++) {
        if (mask[(top + y) * width + left + x]) ink += (Math.min(x1, x + 1) - Math.max(x0, x)) *
          (Math.min(y1, y + 1) - Math.max(y0, y));
      }
      pixels[(t + pad) * rows + j] = ink / ((x1 - x0) * (y1 - y0));
    }
  }
  return { steps, profile, pixels: profile ? encodeLine(pixels, steps, profile) : pixels };
}

type Frames = NonNullable<ReturnType<typeof features>>;
export interface Example extends Frames { labels: number[] }

const HEAD = INPUTS * FILTERS;
function forward({ steps, pixels, profile }: Frames, weights: ArrayLike<number>, classes: number) {
  const units = profile ? ENCODER_UNITS : FILTERS, head = profile ? 0 : HEAD;
  const hidden = profile ? pixels : new Float32Array(steps * units);
  const scores = new Float64Array(steps * classes);
  for (let t = 0; t < steps; t++) {
    const offset = t * units;
    if (!profile) for (let i = 0; i < FILTERS; i++) {
      const base = i * INPUTS;
      let sum = weights[base + INPUTS - 1];
      for (let j = 0; j < INPUTS - 1; j++) sum += weights[base + j] * pixels[t * HEIGHT + j];
      hidden[offset + i] = Math.tanh(sum);
    }
    let peak = -Infinity;
    for (let k = 0; k < classes; k++) {
      const base = head + k * (units + 1);
      let value = weights[base + units];
      for (let i = 0; i < units; i++) value += weights[base + i] * hidden[offset + i];
      scores[t * classes + k] = value;
      peak = Math.max(peak, value);
    }
    let sum = 0;
    for (let k = 0; k < classes; k++) sum += Math.exp(scores[t * classes + k] - peak);
    const norm = peak + Math.log(sum);
    for (let k = 0; k < classes; k++) scores[t * classes + k] -= norm;
  }
  return { hidden, scores, head, units };
}

function add(a: number, b: number, c: number) {
  const max = Math.max(a, b, c);
  return max === -Infinity ? max : max + Math.log(Math.exp(a - max) + Math.exp(b - max) + Math.exp(c - max));
}

// CTC forward/backward in log space. Paths may stay, advance one state,
// or skip a blank between distinct labels. Subtract the alignment posterior
// from softmax to obtain the gradient with respect to the network logits.
export function ctc(scores: Float64Array, classes: number, labels: number[]) {
  const steps = scores.length / classes, states = labels.length * 2 + 1;
  const sequence = new Uint16Array(states);
  labels.forEach((v, i) => { sequence[2 * i + 1] = v; });
  const skip = (s: number) => s >= 2 && sequence[s] && sequence[s] !== sequence[s - 2];
  const alpha = new Float64Array(steps * states).fill(-Infinity);
  alpha[0] = scores[0]; alpha[1] = scores[sequence[1]];
  for (let t = 1; t < steps; t++) for (let s = 0; s < states; s++) {
    const prev = (t - 1) * states + s;
    alpha[prev + states] = scores[t * classes + sequence[s]] + add(alpha[prev],
      s > 0 ? alpha[prev - 1] : -Infinity, skip(s) ? alpha[prev - 2] : -Infinity);
  }
  const logP = add(alpha[alpha.length - 1], alpha[alpha.length - 2], -Infinity);
  if (!Number.isFinite(logP)) throw new RangeError('Cannot align line');
  const beta = new Float64Array(states).fill(-Infinity);
  beta[states - 1] = beta[states - 2] = 0;
  const gradient = scores.map(Math.exp);
  for (let t = steps - 1; t >= 0; t--) {
    for (let s = 0; s < states; s++) {
      const k = t * classes + sequence[s];
      gradient[k] -= Math.exp(alpha[t * states + s] + beta[s] - logP);
      beta[s] += scores[k];
    }
    // Ascending order keeps successors from the next time step intact.
    for (let s = 0; s < states; s++) beta[s] = add(beta[s], s + 1 < states ? beta[s + 1] : -Infinity,
      s + 2 < states && skip(s + 2) ? beta[s + 2] : -Infinity);
  }
  return { loss: -logP, gradient };
}

function backward(line: Example, weights: Float64Array, classes: number, grad: Float64Array) {
  const { hidden, scores, head, units } = forward(line, weights, classes);
  const { gradient } = ctc(scores, classes, line.labels);
  const delta = new Float64Array(FILTERS);
  for (let t = 0; t < line.steps; t++) {
    delta.fill(0);
    for (let k = 0; k < classes; k++) {
      const base = head + k * (units + 1), d = gradient[t * classes + k] / line.steps;
      for (let i = 0; i < units; i++) {
        grad[base + i] += d * hidden[t * units + i];
        if (!line.profile) delta[i] += d * weights[base + i];
      }
      grad[base + units] += d;
    }
    if (line.profile) continue;
    for (let i = 0; i < FILTERS; i++) {
      const d = delta[i] * (1 - hidden[t * FILTERS + i] ** 2), base = i * INPUTS;
      for (let j = 0; j < INPUTS - 1; j++) grad[base + j] += d * line.pixels[t * HEIGHT + j];
      grad[base + INPUTS - 1] += d;
    }
  }
}

// Appending classes preserves all prior filters and label indices. Fine-tune
// a private copy so cancelling a job cannot corrupt the active checkpoint.
export function fit(lines: Example[], alphabet: string[], hand: string, rtl: boolean, previous?: HtrModel): HtrModel {
  let seed = 913;
  const random = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
  const profile = profileOf(previous);
  if (lines.some(line => line.profile !== profile)) throw new RangeError('Wrong HTR encoder');
  const weights = new Float64Array(weightCount(alphabet.length, previous?.version));
  for (let i = 0; i < weights.length; i++) weights[i] = (random() - .5) * (profile ? .02 : i < HEAD ? .42 : .24);
  if (previous) weights.set(previous.weights);
  const grad = new Float64Array(weights.length), m = grad.slice(), v = grad.slice();
  const frames = lines.reduce((n, l) => n + l.steps, 0);
  // Many passes on a single page can quickly erase a pretrained head’s
  // generalization. Limit adaptation by update count as well as total work.
  const passes = profile ? Math.ceil(24 / Math.ceil(lines.length / 4)) : previous ? 65 : 100;
  const epochs = Math.min(passes, Math.floor(100_000 / frames));
  const order = lines.slice();
  let step = 0;
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (let start = 0; start < order.length; start += 4) {
      grad.fill(0);
      for (const line of order.slice(start, start + 4)) backward(line, weights, alphabet.length + 1, grad);
      step++;
      const rate = (profile ? .0015 : previous ? .004 : .009) * Math.sqrt(1 - .999 ** step) / (1 - .9 ** step);
      for (let i = 0; i < weights.length; i++) {
        m[i] = .9 * m[i] + .1 * grad[i];
        v[i] = .999 * v[i] + .001 * grad[i] ** 2;
        const scale = previous?.version === 2 && i >= previous.weights.length ? 4 : 1;
        weights[i] = Math.max(-32, Math.min(32, weights[i] - scale * rate * m[i] / (Math.sqrt(v[i]) + 1e-8)));
      }
    }
  }
  if (previous?.version === 2) return { ...previous, rounds: previous.rounds + 1, alphabet, weights: Array.from(weights) };
  return { format: 'omi-line-htr', version: 1, hand, rtl, rounds: (previous?.rounds ?? 0) + 1,
    alphabet, weights: Array.from(weights) };
}

export function predict(frames: Frames, model: HtrModel) {
  if (frames.profile !== profileOf(model)) throw new RangeError('Wrong HTR encoder');
  const classes = model.alphabet.length + 1;
  const { scores } = forward(frames, model.weights, classes);
  const tokens: string[] = [];
  for (let t = 0, last = 0; t < frames.steps; t++) {
    const offset = t * classes;
    let best = 0;
    for (let i = 1; i < classes; i++) if (scores[offset + i] > scores[offset + best]) best = i;
    if (best && best !== last) tokens.push(model.alphabet[best - 1]);
    last = best;
  }
  return tokens.join('').trim();
}
