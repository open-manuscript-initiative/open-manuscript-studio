import { DOMParser, type Element as XmlElement } from '@xmldom/xmldom';
import { solidRgb } from '../model/publicationSwatches';
import type { PdfInfo } from '../editor/latexAssets';
import type { SvgImageInfo } from './svgImageEditing';
import { multiplyVectorMatrices as multiply, parseVectorTransform, transformVectorPoint,
  vectorArc, vectorArcPoint, vectorShapePath, type VectorBounds, type VectorMatrix, type VectorPathSegment } from './vectorDocumentEditing';

// Only finite decimal operands, generated resource names and fixed PDF
// operators may reach the stream. Reject unsupported effects as a whole.
function num(value: number) {
  if (!Number.isFinite(value) || Math.abs(value) > 1e7) throw Error('coordinate');
  return value.toFixed(8).replace(/\.?0+$/, '');
}
// The PDF to CSS pixel conversion introduces tiny errors around integral
// coordinates. Snap only page geometry, never opacity or gradient offsets.
export function coords(...values: number[]) {
  return values.map(v => num(Math.abs(v) >= 0.5 && Math.abs(Math.round(v) - v) < 1e-6 ? Math.round(v) : v)).join(' ');
}

const named = new Map([['black', '#000000'], ['white', '#ffffff'], ['red', '#ff0000'], ['blue', '#0000ff'], ['green', '#008000']]);
function rgb(value: string) {
  const color = solidRgb(value) ?? named.get(value.toLowerCase());
  if (!color) throw Error('paint');
  return coords(...[1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255));
}

function fraction(value: string | null, fallback = 1) {
  if (value === null) return fallback;
  const n = value.endsWith('%') ? Number(value.slice(0, -1)) / 100 : Number(value);
  if (!(n >= 0 && n <= 1)) throw Error('fraction');
  return n;
}

function check(el: XmlElement, allowed: string[]) {
  for (let i = 0; i < el.attributes.length; i++) {
    const name = el.attributes.item(i)!.name;
    if (name !== 'id' && !name.startsWith('data-omi-') && !allowed.includes(name)) throw Error('attribute');
  }
}

function children(el: XmlElement) {
  const list: XmlElement[] = [];
  for (let node = el.firstChild; node; node = node.nextSibling) if (node.nodeType === 1) list.push(node as XmlElement);
  return list;
}
const identity: VectorMatrix = [1, 0, 0, 1, 0, 0];
function transform(el: XmlElement, attribute = 'transform') {
  const source = el.getAttribute(attribute);
  return source ? parseVectorTransform(source) : identity;
}

const geometry = ['d', 'points', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry'];
const presentation = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'fill-rule', 'fill-opacity', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset'];
function path(segments: VectorPathSegment[], matrix: VectorMatrix = identity) {
  const point = (x: number, y: number) => {
    const p = transformVectorPoint(matrix, x, y);
    return coords(p.x, p.y);
  };
  const ops: string[] = [];
  let px = 0, py = 0, mx = 0, my = 0;
  for (const segment of segments) {
    const x = segment.x!, y = segment.y!;
    switch (segment.command) {
      case 'Z': ops.push('h'); px = mx; py = my; continue;
      case 'M': mx = x; my = y; ops.push(point(x, y) + ' m'); break;
      case 'L': ops.push(point(x, y) + ' l'); break;
      case 'C': ops.push([point(segment.x1!, segment.y1!), point(segment.x2!, segment.y2!), point(x, y), 'c'].join(' ')); break;
      case 'Q': {
        const a = point((px + 2 * segment.x1!) / 3, (py + 2 * segment.y1!) / 3);
        const b = point((x + 2 * segment.x1!) / 3, (y + 2 * segment.y1!) / 3);
        ops.push([a, b, point(x, y), 'c'].join(' '));
        break;
      }
      case 'A': {
        const arc = vectorArc(px, py, segment);
        if (!arc) {
          if (px !== x || py !== y) ops.push(point(x, y) + ' l');
          break;
        }
        // PDF paths use cubic Béziers. Split elliptical arcs into at most
        // 45-degree pieces and match both endpoint tangents in ellipse space.
        const pieces = Math.max(1, Math.ceil(Math.abs(arc.delta) / (Math.PI / 4)));
        const step = arc.delta / pieces, k = Math.tan(step / 4) * 4 / 3;
        const tangent = (t: number, scale: number) => {
          const p = vectorArcPoint(arc, t), d = vectorArcPoint(arc, t + Math.PI / 2);
          return point(p.x + scale * (d.x - arc.cx), p.y + scale * (d.y - arc.cy));
        };
        for (let i = 0; i < pieces; i++) {
          const t = arc.theta + i * step;
          const p = vectorArcPoint(arc, t + step);
          ops.push([tangent(t, k), tangent(t + step, -k), i === pieces - 1 ? point(x, y) : point(p.x, p.y), 'c'].join(' '));
        }
        break;
      }
    }
    px = x; py = y;
  }
  if (!ops.length) throw Error('empty path');
  return ops.join('\n');
}

function clip(el: XmlElement, viewBox: VectorBounds, matrix: VectorMatrix) {
  if (el.localName !== 'clipPath' || (el.getAttribute('clipPathUnits') ?? 'userSpaceOnUse') !== 'userSpaceOnUse') throw Error('clip');
  check(el, ['clipPathUnits', 'transform', 'clip-rule']);
  const shapes = children(el);
  if (shapes.length !== 1) throw Error('compound clip');
  const shape = shapes[0]!;
  check(shape, [...geometry, 'transform', 'clip-rule', 'fill-rule']);
  const rule = shape.getAttribute('clip-rule') ?? el.getAttribute('clip-rule') ?? 'nonzero';
  if (!['evenodd', 'nonzero'].includes(rule)) throw Error('clip rule');
  // Bake the clip transform into its points. It must not transform the
  // drawing that follows or change its stroke widths.
  return path(vectorShapePath(shape, viewBox), multiply(matrix, multiply(transform(el), transform(shape)))) +
    (rule === 'evenodd' ? '\nW* n' : '\nW n');
}

function gradient(el: XmlElement, matrix: VectorMatrix) {
  const radial = el.localName === 'radialGradient';
  if ((!radial && el.localName !== 'linearGradient') || el.getAttribute('gradientUnits') !== 'userSpaceOnUse') throw Error('gradient');
  const attributes = radial ? ['fx', 'fy', 'cx', 'cy', 'r'] : ['x1', 'y1', 'x2', 'y2'];
  check(el, ['gradientUnits', 'gradientTransform', ...attributes]);
  const points = attributes.map(key => {
    const value = el.getAttribute(key);
    if (!value) throw Error('gradient position');
    return Number(value);
  });
  if (radial) {
    if (!(points[4]! > 0) || Math.hypot(points[0]! - points[2]!, points[1]! - points[3]!) >= points[4]!) throw Error('radial');
    points.splice(2, 0, 0);
  } else if (points[0] === points[2] && points[1] === points[3]) throw Error('linear');
  const stops = children(el).map(stop => {
    check(stop, ['offset', 'stop-color', 'stop-opacity']);
    if (stop.localName !== 'stop' || fraction(stop.getAttribute('stop-opacity')) !== 1) throw Error('stop');
    return { at: fraction(stop.getAttribute('offset'), 0), color: rgb(stop.getAttribute('stop-color') ?? '#000000') };
  });
  if (stops.length < 2 || stops.length > 256 || stops[0]!.at !== 0 || stops.at(-1)!.at !== 1) throw Error('stops');
  const functions = stops.slice(1).map((next, i) => {
    const previous = stops[i]!;
    if (next.at <= previous.at || num(next.at) === num(previous.at)) throw Error('stop order');
    return '<< /FunctionType 2 /Domain [0 1] /N 1 /C0 [' + previous.color + '] /C1 [' + next.color + '] >>';
  });
  const bounds = stops.slice(1, -1).map(s => num(s.at)).join(' ');
  const fn = functions.length === 1 ? functions[0] : '<< /FunctionType 3 /Domain [0 1] /Bounds [' + bounds +
    '] /Encode [' + '0 1 '.repeat(functions.length) + '] /Functions [' + functions.join(' ') + '] >>';
  const space = multiply(matrix, transform(el, 'gradientTransform'));
  return '<< /Type /Pattern /PatternType 2 /Matrix [' + coords(...space) + '] /Shading << /ShadingType ' +
    (radial ? '3' : '2') + ' /ColorSpace /DeviceRGB /Coords [' + coords(...points) + '] /Extend [true true] /Function ' + fn + ' >> >>';
}

function strokeSettings(style: Record<string, string>) {
  const cap = ['butt', 'round', 'square'].indexOf(style['stroke-linecap'] ?? 'butt');
  const join = ['miter', 'round', 'bevel'].indexOf(style['stroke-linejoin'] ?? 'miter');
  const width = Number(style['stroke-width'] ?? 1), limit = Number(style['stroke-miterlimit'] ?? 4);
  if (cap < 0 || join < 0 || !(width > 0) || !(limit >= 1)) throw Error('stroke');
  const ops = [num(width) + ' w', cap + ' J', join + ' j', num(limit) + ' M'];
  const dash = style['stroke-dasharray'];
  if (dash && dash !== 'none') {
    const pattern = dash.trim().split(/[\s,]+/).map(Number);
    if (pattern.length > 128 || pattern.some(n => n < 0)) throw Error('dash');
    const period = pattern.reduce((a, b) => a + b, 0) * (pattern.length % 2 ? 2 : 1);
    const offset = Number(style['stroke-dashoffset'] ?? 0);
    if (period > 0) ops.push('[' + coords(...pattern) + '] ' + num(((offset % period) + period) % period) + ' d');
    else if (!Number.isFinite(period)) throw Error('dash');
  }
  return ops.join('\n');
}

export function vectorContent({ svg, viewBox, width, height }: SvgImageInfo, info: PdfInfo) {
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement!;
  if (root.getElementsByTagNameNS('*', 'style').length) throw Error('stylesheet');
  const defs = new Map<string, XmlElement>();
  for (const section of children(root)) if (section.localName === 'defs') {
    for (const el of children(section)) {
      const id = el.getAttribute('id');
      if (!id || defs.has(id)) throw Error('definition');
      defs.set(id, el);
    }
  }
  const lookup = (value: string) => {
    const el = defs.get(/^url\(#([^)]+)\)$/.exec(value)?.[1] ?? '');
    if (!el) throw Error('reference');
    return el;
  };
  if (Math.abs(viewBox.width / viewBox.height - width / height) > 1e-5) throw Error('viewport');
  const sx = info.width / viewBox.width, sy = info.height / viewBox.height;
  const base: VectorMatrix = [sx, 0, 0, -sy, -sx * viewBox.x, info.height + sy * viewBox.y];
  const out: string[] = [];
  const patterns: string[] = [], states: string[] = [];
  let paths = 0, budget = 8 * 1024 * 1024;
  function emit(value: string) {
    if ((budget -= value.length + 1) < 0) throw Error('drawing limit');
    out.push(value);
  }
  function paint(value: string, stroke: boolean, matrix: VectorMatrix) {
    if (value.startsWith('url(')) {
      const pattern = gradient(lookup(value), matrix);
      if ((budget -= pattern.length) < 0 || patterns.length >= 512) throw Error('pattern limit');
      const name = '/P' + patterns.length;
      patterns.push(name + ' ' + pattern);
      emit((stroke ? '/Pattern CS ' : '/Pattern cs ') + name + (stroke ? ' SCN' : ' scn'));
    } else emit(rgb(value) + (stroke ? ' RG' : ' rg'));
  }
  function draw(el: XmlElement, parent: VectorMatrix, inherited: Record<string, string>) {
    const group = el === root || el.localName === 'g';
    const allowed = el === root ? ['width', 'height', 'viewBox', 'xmlns', 'xmlns:xlink', 'version'] :
      ['transform', 'clip-path', ...(group ? [] : [...geometry, 'opacity'])];
    check(el, [...allowed, ...presentation]);
    const style = { ...inherited };
    for (const key of presentation) if (el.hasAttribute(key)) style[key] = el.getAttribute(key)!;
    const local = transform(el), matrix = multiply(parent, local);
    if (el !== root) emit('q');
    const clipped = el.getAttribute('clip-path');
    if (clipped && clipped !== 'none') emit(clip(lookup(clipped), viewBox, matrix));
    if (group) {
      for (const child of children(el)) {
        if (el === root && child.localName === 'defs') continue;
        if (child.localName !== 'title' && child.localName !== 'desc') draw(child, matrix, style);
      }
    } else {
      if (children(el).length) throw Error('shape');
      // Compose viewport and element transforms before decimal serialization.
      // Otherwise inverse page units can round opposite edges to different pixels.
      emit(coords(...matrix) + ' cm');
      const fill = style.fill ?? '#000000', stroke = style.stroke ?? 'none';
      const opacity = fraction(el.getAttribute('opacity'));
      // Object opacity applies after fill and stroke are composited. Two
      // independent PDF alpha values cannot express their overlap.
      if (opacity !== 1 && fill !== 'none' && stroke !== 'none') throw Error('compositing');
      const ca = opacity * fraction(style['fill-opacity'] ?? null), CA = opacity * fraction(style['stroke-opacity'] ?? null);
      if (ca !== 1 || CA !== 1) {
        const name = '/G' + states.length;
        states.push(name + ' << /Type /ExtGState /ca ' + num(ca) + ' /CA ' + num(CA) + ' >>');
        emit(name + ' gs');
      }
      if (fill !== 'none') paint(fill, false, matrix);
      if (stroke !== 'none') { paint(stroke, true, matrix); emit(strokeSettings(style)); }
      emit(path(vectorShapePath(el, viewBox)));
      const op = fill === 'none' ? stroke === 'none' ? 'n' : 'S' : stroke === 'none' ? 'f' : 'B';
      emit(op + (fill !== 'none' && style['fill-rule'] === 'evenodd' ? '*' : ''));
      paths++;
    }
    if (el !== root) emit('Q');
  }
  draw(root, base, {});
  if (!paths) throw Error('empty');
  const resources = (states.length ? '/ExtGState << ' + states.join(' ') + ' >> ' : '') +
    (patterns.length ? '/Pattern << ' + patterns.join(' ') + ' >>' : '');
  return { content: out.join('\n'), resources };
}
