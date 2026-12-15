import { invertVectorMatrix, multiplyVectorMatrices, type VectorMatrix } from './vectorDocumentEditing';

export type ImportWarning = 'images' | 'text' | 'effects' | 'layers' | 'unsupported';
export type Paint = string | { matrix: VectorMatrix; shading: unknown[] } | null;
export interface PdfPaintState {
  matrix: VectorMatrix;
  groups: string[];
  mask?: string;
  hidden: boolean;
  fill: Paint;
  stroke: Paint;
  fillAlpha: number;
  strokeAlpha: number;
  width: number;
  join: number;
  cap: number;
  miter: number;
  dash: string;
}

export function checked(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1_000_000) {
    throw new RangeError('PDF coordinate outside SVG limits');
  }
  return value;
}
export function numbers(data: unknown, length: number): number[] {
  if ((!Array.isArray(data) && !ArrayBuffer.isView(data)) || (data as ArrayLike<number>).length !== length) {
    throw new RangeError('Invalid PDF coordinates');
  }
  return Array.from(data as ArrayLike<number>, checked);
}
export function matrix(data: unknown): VectorMatrix {
  return numbers(data, 6) as VectorMatrix;
}
export function color(value: unknown): string | null {
  return typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value) ? value : null;
}
const fmt = (n: number) => Number(checked(n).toPrecision(9)).toString();
const transform = (m: VectorMatrix) => `matrix(${m.map(fmt).join(' ')})`;

// PDF.js 6 DrawOPS are packed into typed arrays. Only numeric arguments and
// locally generated identifiers may enter SVG, never a PDF string or resource ID.
const commands = ['M', 'L', 'C', 'Q', 'Z'];
const arities = [2, 2, 6, 4, 0];
export class PdfVectorPaths {
  private definitions: string[] = [];
  private content: string[] = [];
  private openGroups: string[] = [];
  private size = 0;
  private values = 0;
  readonly warnings = new Set<ImportWarning>();
  private mask?: { content: string[]; groups: string[]; inverse: boolean; invalid: boolean };
  private stencil = 0;
  paths = 0;
  glyphs = 0;

  warn(reason: ImportWarning) {
    this.warnings.add(reason);
    if (this.mask) this.mask.invalid = true;
  }

  // Capture an alpha soft mask in a separate display list. White shapes
  // produce coverage, black shapes on white produce its exact inverse.
  // Never publish the mask artwork as visible page paths.
  beginMask(inverse: boolean) {
    if (this.mask) throw new RangeError('Nested PDF soft masks');
    this.mask = { content: this.content, groups: this.openGroups, inverse, invalid: false };
    this.openGroups = [];
    this.content = [];
  }

  endMask(width: number, height: number) {
    const saved = this.mask!;
    this.switchGroups([]);
    const shapes = this.content.join('');
    this.content = saved.content;
    this.openGroups = saved.groups;
    this.mask = undefined;
    if (saved.invalid || !shapes) { this.warn('effects'); return; }
    const id = `pdf-mask-${this.definitions.length + 1}`;
    const size = `x="0" y="0" width="${fmt(width)}" height="${fmt(height)}"`;
    const backdrop = saved.inverse ? `<rect ${size} fill="#ffffff"/>` : '';
    this.append(this.definitions, `<mask id="${id}" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" ${size}>${backdrop}${shapes}</mask>`);
    return `<g mask="url(#${id})">`;
  }

  private append(target: string[], entry: string) {
    this.size += entry.length;
    if (this.size > 4 * 1024 * 1024 || target.length >= 16_384) throw new RangeError('PDF artwork too large');
    target.push(entry);
  }

  decode(input: unknown, close = false) {
    if (!Array.isArray(input) && !ArrayBuffer.isView(input)) throw new TypeError('Expected PDF drawing data');
    const data = input as ArrayLike<number>;
    if (data.length > 150_000) throw new RangeError('PDF path too long');
    let d = '', segments = 0;
    for (let i = 0; i < data.length;) {
      const op = checked(data[i++]);
      const count = arities[op];
      this.values += count;
      if (count === undefined || i + count > data.length || ++segments > 20_000 || this.values > 100_000) {
        throw new RangeError('Invalid or complex PDF path');
      }
      d += commands[op];
      for (let j = 0; j < count; j++) d += (j ? ' ' : '') + fmt(data[i++]);
    }
    return close && d && !d.endsWith('Z') ? d + 'Z' : d;
  }

  // A PDF clip is frozen in page space when it is applied. Subsequent CTM
  // changes affect the painted object only. Nested groups implement intersection.
  clip(state: PdfPaintState, d: string, evenOdd = false) {
    if (!d) { state.hidden = true; return; }
    if (state.groups.length >= 36) throw new RangeError('Deeply nested PDF clips');
    const id = `pdf-clip-${this.definitions.length + 1}`;
    const rule = evenOdd ? ' clip-rule="evenodd" fill-rule="evenodd"' : '';
    this.append(this.definitions, `<clipPath id="${id}" clipPathUnits="userSpaceOnUse"><path d="${d}" transform="${transform(state.matrix)}"${rule}/></clipPath>`);
    state.groups = [...state.groups, `<g clip-path="url(#${id})">`];
  }

  private paint(paint: Paint, ctm: VectorMatrix): string {
    if (this.mask && paint !== 'none') {
      if (typeof paint !== 'string') { this.warn('effects'); return 'none'; }
      return this.mask.inverse ? '#000000' : '#ffffff';
    }
    if (typeof paint === 'string') return paint;
    if (!paint) { this.warn('effects'); return 'none'; }
    const [kind, type, box, stops, start, end, r0, r1] = paint.shading;
    const radial = type === 'radial';
    if (kind !== 'RadialAxial' || box || (!radial && type !== 'axial') ||
      !Array.isArray(stops) || stops.length < 2 || stops.length > 256 ||
      (radial && (r0 !== 0 || checked(r1) <= 0))) return this.paint(null, ctm);
    const [x, y] = numbers(start, 2), [u, v] = numbers(end, 2);
    const coords = radial ? `fx="${x}" fy="${y}" cx="${u}" cy="${v}" r="${checked(r1)}"`
      : `x1="${x}" y1="${y}" x2="${u}" y2="${v}"`;
    const tag = radial ? 'radialGradient' : 'linearGradient';
    const id = `pdf-gradient-${this.definitions.length + 1}`;
    const local = multiplyVectorMatrices(invertVectorMatrix(ctm), paint.matrix);
    let body = '';
    for (const stop of stops) {
      if (!Array.isArray(stop) || !color(stop[1]) || checked(stop[0]) < 0 || stop[0] > 1) return this.paint(null, ctm);
      body += `<stop offset="${fmt(stop[0])}" stop-color="${color(stop[1])}"/>`;
    }
    this.append(this.definitions, `<${tag} id="${id}" gradientUnits="userSpaceOnUse" gradientTransform="${transform(local)}" ${coords}>${body}</${tag}>`);
    return `url(#${id})`;
  }

  private switchGroups(groups: string[]) {
    let common = 0;
    while (common < groups.length && groups[common] === this.openGroups[common]) common++;
    for (let i = common; i < this.openGroups.length; i++) this.append(this.content, '</g>');
    for (const group of groups.slice(common)) this.append(this.content, group);
    this.openGroups = groups;
  }

  draw(state: PdfPaintState, d: string, fill: boolean, stroke: boolean, evenOdd = false, glyph = false) {
    if (!d || state.hidden) return;
    const inside = fill && state.fillAlpha > 0 ? this.paint(state.fill, state.matrix) : 'none';
    const line = stroke && state.strokeAlpha > 0 ? this.paint(state.stroke, state.matrix) : 'none';
    if (inside === 'none' && line === 'none') return;
    this.switchGroups(state.mask ? [state.mask, ...state.groups] : state.groups);
    const id = this.mask ? `pdf-stencil-${++this.stencil}` : glyph ? `pdf-glyph-${++this.glyphs}` : `pdf-path-${++this.paths}`;
    let attrs = `fill="${inside}"`;
    if (evenOdd) attrs += ' fill-rule="evenodd"';
    if (inside !== 'none' && state.fillAlpha !== 1) attrs += ` fill-opacity="${fmt(state.fillAlpha)}"`;
    if (line !== 'none') {
      const cap = ['butt', 'round', 'square'][state.cap], join = ['miter', 'round', 'bevel'][state.join];
      if (!cap || !join || state.width < 0 || state.miter < 1) throw new RangeError('Invalid PDF stroke');
      attrs += ` stroke="${line}" stroke-width="${fmt(state.width || 1)}" stroke-linecap="${cap}" stroke-linejoin="${join}" stroke-miterlimit="${fmt(state.miter)}"${state.dash}`;
      if (!state.width) { attrs += ' vector-effect="non-scaling-stroke"'; this.warn('effects'); }
      if (state.strokeAlpha !== 1) attrs += ` stroke-opacity="${fmt(state.strokeAlpha)}"`;
    }
    this.append(this.content, `<path id="${id}" transform="${transform(state.matrix)}" d="${d}" ${attrs}/>`);
  }

  finish(width: number, height: number) {
    this.switchGroups([]);
    const defs = this.definitions.length ? `<defs>${this.definitions.join('')}</defs>` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}" height="${fmt(height)}" viewBox="0 0 ${fmt(width)} ${fmt(height)}">${defs}${this.content.join('')}</svg>`;
  }
}
