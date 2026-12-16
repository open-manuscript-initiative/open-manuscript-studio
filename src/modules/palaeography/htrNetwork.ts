import type { InkPage } from './matching';
import { FILTERS, HEIGHT, INPUTS, MAX_FRAMES, WINDOW, weightCount, type HtrModel } from './htrModel';

// Each time step sees the same seven-column receptive field. No letter cuts,
// label positions or word dictionary are required, even for joined writing.
export function features({ width, height, mask }: InkPage, rtl: boolean) {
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
  const pixels = new Float32Array((steps + WINDOW - 1) * HEIGHT);
  // Integrate fractional coverage so a thin pen stroke survives resampling.
  for (let t = 0; t < steps; t++) {
    const col = rtl ? steps - 1 - t : t;
    const x0 = col * w / steps, x1 = (col + 1) * w / steps;
    for (let j = 0; j < HEIGHT; j++) {
      const y0 = j * h / HEIGHT, y1 = (j + 1) * h / HEIGHT;
      let ink = 0;
      for (let y = Math.floor(y0); y < y1; y++) for (let x = Math.floor(x0); x < x1; x++) {
        if (mask[(top + y) * width + left + x]) ink += (Math.min(x1, x + 1) - Math.max(x0, x)) *
          (Math.min(y1, y + 1) - Math.max(y0, y));
      }
      pixels[(t + (WINDOW >> 1)) * HEIGHT + j] = ink / ((x1 - x0) * (y1 - y0));
    }
  }
  return { steps, pixels };
}

type Frames = NonNullable<ReturnType<typeof features>>;
export interface Example extends Frames { labels: number[] }

const HEAD = INPUTS * FILTERS;
function forward({ steps, pixels }: Frames, weights: ArrayLike<number>, classes: number) {
  const hidden = new Float32Array(steps * FILTERS), scores = new Float64Array(steps * classes);
  for (let t = 0; t < steps; t++) {
    const offset = t * FILTERS;
    for (let i = 0; i < FILTERS; i++) {
      const base = i * INPUTS;
      let sum = weights[base + INPUTS - 1];
      for (let j = 0; j < INPUTS - 1; j++) sum += weights[base + j] * pixels[t * HEIGHT + j];
      hidden[offset + i] = Math.tanh(sum);
    }
    let peak = -Infinity;
    for (let k = 0; k < classes; k++) {
      const base = HEAD + k * (FILTERS + 1);
      let value = weights[base + FILTERS];
      for (let i = 0; i < FILTERS; i++) value += weights[base + i] * hidden[offset + i];
      scores[t * classes + k] = value;
      peak = Math.max(peak, value);
    }
    let sum = 0;
    for (let k = 0; k < classes; k++) sum += Math.exp(scores[t * classes + k] - peak);
    const norm = peak + Math.log(sum);
    for (let k = 0; k < classes; k++) scores[t * classes + k] -= norm;
  }
  return { hidden, scores };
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
  const { hidden, scores } = forward(line, weights, classes);
  const { gradient } = ctc(scores, classes, line.labels);
  const delta = new Float64Array(FILTERS);
  for (let t = 0; t < line.steps; t++) {
    delta.fill(0);
    for (let k = 0; k < classes; k++) {
      const base = HEAD + k * (FILTERS + 1), d = gradient[t * classes + k] / line.steps;
      for (let i = 0; i < FILTERS; i++) {
        grad[base + i] += d * hidden[t * FILTERS + i];
        delta[i] += d * weights[base + i];
      }
      grad[base + FILTERS] += d;
    }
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
  const weights = new Float64Array(weightCount(alphabet.length));
  for (let i = 0; i < weights.length; i++) weights[i] = (random() - .5) * (i < HEAD ? .42 : .24);
  if (previous) weights.set(previous.weights);
  const grad = new Float64Array(weights.length), m = grad.slice(), v = grad.slice();
  const frames = lines.reduce((n, l) => n + l.steps, 0);
  const epochs = Math.min(previous ? 65 : 100, Math.floor(100_000 / frames));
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
      const rate = (previous ? .004 : .009) * Math.sqrt(1 - .999 ** step) / (1 - .9 ** step);
      for (let i = 0; i < weights.length; i++) {
        m[i] = .9 * m[i] + .1 * grad[i];
        v[i] = .999 * v[i] + .001 * grad[i] ** 2;
        weights[i] = Math.max(-32, Math.min(32, weights[i] - rate * m[i] / (Math.sqrt(v[i]) + 1e-8)));
      }
    }
  }
  return { format: 'omi-line-htr', version: 1, hand, rtl, rounds: (previous?.rounds ?? 0) + 1,
    alphabet, weights: Array.from(weights) };
}

export function predict(frames: Frames, model: HtrModel) {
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
