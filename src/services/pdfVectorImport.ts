import { AnnotationMode, OPS, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { normalizeVectorArtboard } from '../model/imageEditing';
import { inspectVectorDocument, multiplyVectorMatrices as multiply, type VectorMatrix } from './vectorDocumentEditing';
import { checked, color, matrix, numbers, PdfVectorPaths, type Paint, type PdfPaintState } from './pdfVectorPaths';

interface State extends PdfPaintState {
  base: VectorMatrix;
  masked: boolean;
  textMatrix: VectorMatrix;
  font: string;
  fontSize: number;
  textMode: number;
  rise: number;
  scale: number;
  charSpacing: number;
  wordSpacing: number;
  leading: number;
}
const identity: VectorMatrix = [1, 0, 0, 1, 0, 0];
const fillOps: number[] = [OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke];
const strokeOps: number[] = [OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke];
const closeOps: number[] = [OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke];
const oddOps: number[] = [OPS.eoFill, OPS.eoFillStroke, OPS.closeEOFillStroke];

function dash(pattern: unknown, offset: unknown) {
  if (!Array.isArray(pattern) || pattern.length > 128 || pattern.some(n => checked(n) < 0)) throw new RangeError('PDF dash');
  return pattern.some(n => n > 0) ? ` stroke-dasharray="${pattern.join(' ')}" stroke-dashoffset="${checked(offset)}"` : '';
}

function alpha(n: unknown) {
  const value = checked(n);
  if (value < 0 || value > 1) throw new RangeError('PDF opacity');
  return value;
}

// Some PDF producers encode gradient opacity as a coloured tile with a
// luminosity soft mask. Collapse it only for two full-cell fills, a black
// backdrop and a grayscale ramp. Any repeat, extra operation or other
// transfer function must use the partial-import path.
function opacityTile(args: unknown[], page: PDFPageProxy, base: VectorMatrix): Paint {
  const [, , list, transform, box, dx, dy, paintType] = args;
  if (paintType !== 1 || !list || typeof list !== 'object' || !('fnArray' in list) || !('argsArray' in list)) return null;
  const { fnArray, argsArray } = list;
  if (!Array.isArray(fnArray) || !Array.isArray(argsArray) || fnArray.length > 12 || fnArray.length !== argsArray.length) return null;
  const bounds = numbers(box, 4), [l, b, r, t] = bounds;
  if (l >= r || b >= t || checked(dx) < r - l || checked(dy) < t - b) return null;
  const cell = multiply(base, matrix(transform));
  const rect = [0, l, b, 1, r, b, 1, r, t, 1, l, t, 4];
  let index = 0;
  const take = (op: number) => fnArray[index] === op ? argsArray[index++] : undefined;
  function fullCell() {
    take(OPS.setStrokeColorN);
    const paint = take(OPS.setFillColorN);
    const path = take(OPS.constructPath);
    if (paint?.[0] !== 'Shading' || typeof paint[1] !== 'string' || !page.objs.has(paint[1]) ||
        !path || (path[0] !== OPS.fill && path[0] !== OPS.eoFill) || path[1]?.[0]?.length !== rect.length ||
        !rect.every((v, i) => path[1][0][i] === v)) return;
    const shading = page.objs.get(paint[1]);
    return Array.isArray(shading) && shading[0] === 'RadialAxial' && !shading[2]
      ? { shading, matrix: paint[2] ? multiply(cell, matrix(paint[2])) : cell } : undefined;
  }
  const group = take(OPS.beginGroup)?.[0];
  const form = take(OPS.paintFormXObjectBegin);
  if (!group || group.matrix || group.knockout || group.smask?.subtype !== 'Luminosity' ||
      group.smask.transferMap || (group.smask.backdrop && group.smask.backdrop !== '#000000') ||
      !bounds.every((v, i) => group.bbox?.[i] === v) || !form || form[0] || form[1]) return null;
  const ramp = fullCell();
  if (!ramp || !take(OPS.paintFormXObjectEnd) || !take(OPS.endGroup)) return null;
  const settings = take(OPS.setGState)?.[0];
  if (settings?.length !== 1 || settings[0][0] !== 'SMask' || settings[0][1] !== true) return null;
  const stops = fullCell()?.shading[3];
  if (index !== fnArray.length || !Array.isArray(stops) || stops.length < 2 || stops.length > 256 ||
      stops.some(s => s?.[1] !== '#ffffff')) return null;
  return { ...ramp, tile: { bounds, cell } };
}

// Use PDF.js' resolved page coordinates, colours and embedded outlines. A
// page is read before rendering it, as rendering can consume glyph resources.
export async function extractPdfVectors(page: PDFPageProxy, outlines = true, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const viewport = page.getViewport({ scale: 96 / 72 });
  const base = matrix(viewport.transform);
  const { width, height } = normalizeVectorArtboard({ width: viewport.width, height: viewport.height });
  const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
  signal?.throwIfAborted();
  if (fnArray.length > 100_000 || fnArray.length !== argsArray.length) throw new RangeError('PDF operator limit');
  const writer = new PdfVectorPaths();
  let maskDepth = 0, pendingMask: string | undefined;
  let state: State = {
    matrix: base, base, groups: [], hidden: false, masked: false, fill: '#000000', stroke: '#000000',
    fillAlpha: 1, strokeAlpha: 1, width: 1, miter: 10, join: 0, cap: 0, dash: '',
    textMatrix: identity, font: '', fontSize: 0, textMode: 0, rise: 0, scale: 1, charSpacing: 0, wordSpacing: 0, leading: 0,
  };
  const stack: { kind: number; state: State }[] = [];
  let clip = 0, optionalDepth = 0, work = 0;
  let lineX = 0, x = 0, y = 0, textClip = false;
  function save(kind: number) {
    if (stack.length >= 96) throw new RangeError('PDF graphics stack');
    stack.push({ kind, state });
    state = { ...state };
  }
  function restore(kind: number) {
    const prior = stack.pop();
    if (prior?.kind !== kind) throw new RangeError('Unbalanced PDF graphics state');
    state = prior.state;
  }
  function clipBox(box: unknown, transform?: unknown) {
    const [l, b, r, t] = numbers(box, 4);
    const previous = state.matrix;
    if (transform) state.matrix = multiply(previous, matrix(transform));
    writer.clip(state, `M${l} ${b}L${r} ${b}L${r} ${t}L${l} ${t}Z`, false, [l, b, r, t]);
    state.matrix = previous;
  }
  function pattern(args: unknown[]): Paint {
    const [kind, id, transform] = args;
    if (kind === 'TilingPattern' && maskDepth) return opacityTile(args, page, state.base);
    if (kind !== 'Shading' || typeof id !== 'string' || !page.objs.has(id)) return null;
    const shading = page.objs.get(id);
    return Array.isArray(shading) ? { shading, matrix: transform ? multiply(state.base, matrix(transform)) : state.base } : null;
  }
  function font(name: unknown, size: unknown) {
    state.font = typeof name === 'string' ? name : '';
    state.fontSize = checked(size);
  }
  function move(dx: number, dy: number) {
    x = lineX = checked(lineX + checked(dx));
    y = checked(y + checked(dy));
  }
  function show(glyphs: unknown) {
    if (!Array.isArray(glyphs) || (work += glyphs.length) > 100_000) throw new RangeError('PDF text limit');
    if (state.textMode >= 4) textClip = true;
    const size = state.fontSize;
    if (state.hidden || size === 0) return;
    const face = page.commonObjs.has(state.font) && page.commonObjs.get(state.font);
    if (!outlines || !face || face.vertical || face.isType3Font || face.missingFile ||
      face.isInvalidPDFjsFont || size < 0 || state.masked) {
      if (state.textMode !== 3) writer.warn('text');
      return;
    }
    const tm = multiply(state.matrix, state.textMatrix);
    const unit = checked(face.fontMatrix?.[0] ?? 0.001);
    for (const glyph of glyphs) {
      if (typeof glyph === 'number') { x -= checked(glyph) * size * state.scale / 1000; continue; }
      const blank = glyph.isSpace || /^\s+$/u.test(glyph.unicode);
      if (state.textMode === 0 && !glyph.accent && glyph.isInFont) {
        const key = `${face.loadedName}_path_${glyph.fontChar}`;
        const path = page.commonObjs.has(key) && page.commonObjs.get(key)?.path;
        if (path?.length) {
          const ctm = multiply(tm, [size * state.scale, 0, 0, size, x, y + state.rise]);
          writer.draw({ ...state, matrix: ctm }, writer.decode(path), true, false, false, true);
        } else if (!blank) writer.warn('text');
      } else if (state.textMode !== 3 && !blank) writer.warn('text');
      x += (checked(glyph.width) * size * unit + state.charSpacing + (glyph.isSpace ? state.wordSpacing : 0)) * state.scale;
    }
  }

  for (let i = 0; i < fnArray.length; i++) {
    if (i && i % 2048 === 0) {
      await new Promise<void>(resolve => { setTimeout(resolve, 0); });
      signal?.throwIfAborted();
    }
    const op = fnArray[i], args = argsArray[i] ?? [];
    const [a, b] = args;
    // Optional-content streams can contain deliberately hidden layers.
    if (optionalDepth) {
      if (op === OPS.beginMarkedContent || op === OPS.beginMarkedContentProps) optionalDepth++;
      if (op === OPS.endMarkedContent) optionalDepth--;
      continue;
    }
    switch (op) {
      case OPS.beginMarkedContentProps:
        if (a === 'OC') { writer.warn('layers'); optionalDepth++; }
        break;
      case OPS.save: save(op); break;
      case OPS.restore: restore(OPS.save); break;
      case OPS.transform: state.matrix = multiply(state.matrix, matrix(args)); break;
      case OPS.paintFormXObjectBegin:
        save(op);
        if (a) state.matrix = multiply(state.matrix, matrix(a));
        state.base = state.matrix;
        if (b) clipBox(b);
        break;
      case OPS.paintFormXObjectEnd: restore(OPS.paintFormXObjectBegin); break;
      case OPS.beginGroup:
        save(op);
        if (a.smask) {
          pendingMask = undefined;
          const map = a.smask.transferMap;
          // Some PDF producers round sampled 8-bit inverse values down.
          const inverse = map && map.length === 256 && map[0] === 255 && map[255] === 0 &&
            Array.from(map).every((v, j) => typeof v === 'number' && Math.abs(v - (255 - j)) <= 1);
          if (maskDepth || state.hidden || a.smask.subtype !== 'Alpha' || (map && !inverse) || a.smask.backdrop) {
            writer.warn('effects');
            state.hidden = true;
            break;
          }
          maskDepth = stack.length;
          writer.beginMask(Boolean(inverse));
          state.mask = undefined;
          state.masked = false;
          state.groups = [];
          state.fillAlpha = state.strokeAlpha = 1;
        }
        if (a.knockout || a.isGray || state.masked) { writer.warn('effects'); state.hidden = true; break; }
        if (a.bbox) clipBox(a.bbox, a.matrix);
        if (state.fillAlpha !== 1) {
          state.groups = [...state.groups, `<g id="pdf-group-${i}" opacity="${state.fillAlpha}">`];
          state.fillAlpha = state.strokeAlpha = 1;
        }
        break;
      case OPS.endGroup:
        if (maskDepth && maskDepth === stack.length) {
          pendingMask = writer.endMask(width, height);
          maskDepth = 0;
        }
        restore(OPS.beginGroup);
        break;
      case OPS.setLineWidth: state.width = checked(a); break;
      case OPS.setLineCap: state.cap = checked(a); break;
      case OPS.setLineJoin: state.join = checked(a); break;
      case OPS.setMiterLimit: state.miter = checked(a); break;
      case OPS.setDash: state.dash = dash(a, b); break;
      case OPS.setFillRGBColor: state.fill = color(a); break;
      case OPS.setStrokeRGBColor: state.stroke = color(a); break;
      case OPS.setFillColorN: state.fill = pattern(args); break;
      case OPS.setStrokeColorN: state.stroke = pattern(args); break;
      case OPS.setFillTransparent: state.fill = 'none'; break;
      case OPS.setStrokeTransparent: state.stroke = 'none'; break;
      case OPS.setGState:
        if (!Array.isArray(a) || (work += a.length) > 100_000) throw new RangeError('PDF state limit');
        for (const [key, value] of a) {
          switch (key) {
            case 'ca': state.fillAlpha = alpha(value); break;
            case 'CA': state.strokeAlpha = alpha(value); break;
            case 'LW': state.width = checked(value); break;
            case 'LC': state.cap = checked(value); break;
            case 'LJ': state.join = checked(value); break;
            case 'ML': state.miter = checked(value); break;
            case 'D': state.dash = dash(value[0], value[1]); break;
            case 'Font': font(value[0], value[1]); break;
            case 'BM': if (value !== 'source-over') writer.warn('effects'); break;
            case 'SMask':
              state.mask = value ? pendingMask : undefined;
              state.masked = Boolean(value) && !state.mask;
              pendingMask = undefined;
              if (state.masked) writer.warn('effects');
              break;
            case 'RI': case 'FL': break;
            default: writer.warn('effects');
          }
        }
        break;
      case OPS.clip: case OPS.eoClip: clip = op; break;
      case OPS.constructPath: {
        const d = args[2] ? writer.decode(b[0], closeOps.includes(a)) : '';
        const fill = fillOps.includes(a), stroke = strokeOps.includes(a);
        if (!fill && !stroke && a !== OPS.endPath) throw new Error('Unsupported PDF path operator');
        if (!state.masked && (fill || stroke)) writer.draw(state, d, fill, stroke, oddOps.includes(a), false, args[2]);
        // W and W* become effective *after* the current path is painted.
        if (clip) writer.clip(state, d, clip === OPS.eoClip);
        clip = 0;
        break;
      }
      case OPS.beginText: state.textMatrix = identity; x = lineX = y = 0; textClip = false; break;
      case OPS.setTextMatrix: state.textMatrix = matrix(a); x = lineX = y = 0; break;
      case OPS.setTextRise: state.rise = checked(a); break;
      case OPS.setCharSpacing: state.charSpacing = checked(a); break;
      case OPS.setWordSpacing: state.wordSpacing = checked(a); break;
      case OPS.setHScale: state.scale = checked(a) / 100; break;
      case OPS.setLeading: state.leading = checked(a); break;
      case OPS.setTextRenderingMode: state.textMode = checked(a); break;
      case OPS.setFont: font(a, b); break;
      case OPS.moveText: move(a, b); break;
      case OPS.setLeadingMoveText: state.leading = -checked(b); move(a, b); break;
      case OPS.nextLine: move(0, -state.leading); break;
      case OPS.showText: case OPS.showSpacedText: show(a); break;
      case OPS.endText: if (textClip) { writer.warn('effects'); state.hidden = true; } break;
      case OPS.paintImageXObject: case OPS.paintImageXObjectRepeat: case OPS.paintInlineImageXObject:
      case OPS.paintInlineImageXObjectGroup: case OPS.paintImageMaskXObject: case OPS.paintImageMaskXObjectGroup:
      case OPS.paintImageMaskXObjectRepeat: case OPS.paintSolidColorImageMask: writer.warn('images'); break;
      case OPS.shadingFill: writer.warn('effects'); break;
      case OPS.dependency: case OPS.beginMarkedContent: case OPS.endMarkedContent:
      case OPS.markPoint: case OPS.markPointProps: case OPS.setRenderingIntent: case OPS.setFlatness:
      case OPS.beginCompat: case OPS.endCompat: break;
      default: writer.warn('unsupported');
    }
  }
  if (optionalDepth || clip || stack.length) throw new RangeError('Incomplete PDF drawing');
  const source = writer.finish(width, height);
  // Exercise the same static SVG and editable-object gates as the image editor.
  const svg = writer.paths || writer.glyphs ? inspectVectorDocument(source).svg : '';
  return { svg, width, height, paths: writer.paths, glyphs: writer.glyphs, warnings: [...writer.warnings] };
}
