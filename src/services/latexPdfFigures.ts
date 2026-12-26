import { assetBudget, assetBytes, pdfImage, type LatexAsset, type PdfInfo, type PdfPage, type PdfRequest } from '../editor/latexAssets';
import { linkedPdfFigures } from '../editor/latexSource';
import type { Projection } from '../editor/latexManuscript';
import { decodeDataUrl } from '../model/assets';
import { sha256HexSync } from '../model/stateDigest';
import { inspectSvgImage } from './svgImageEditing';
import { readVectorPath, parseVectorTransform } from './vectorDocumentEditing';
import { DOMParser, type Element as XmlElement } from '@xmldom/xmldom';

export async function renderPdfPages(requests: PdfRequest[], assets: LatexAsset[], signal: AbortSignal) {
  const pages: PdfPage[] = [];
  if (!requests.length) return pages;
  const { previewPdfVectors } = await import('./pdfVectorPreview');
  let budget = 32 * 1024 * 1024;
  const cancel = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  for (const { name, page } of requests.slice(0, 32)) {
    if (cancel.aborted || budget <= 0) break;
    const asset = assets.find(a => a.name === name);
    if (!asset || !/\.pdf$/i.test(name) || pages.some(p => p.name === name && p.page === page)) continue;
    try {
      const file = new File([assetBytes(asset)], name, { type: 'application/pdf' });
      let count = 0;
      const view = await previewPdfVectors(file, page, true, cancel, n => { count = n; }, true);
      const src = view.src && !view.differs && !view.warnings.length ? view.src : view.original;
      const result = { name, page, count, src, width: view.width * 0.75, height: view.height * 0.75 };
      if ((budget -= src.length) < 0) break;
      pdfImage(result);
      pages.push(result);
    } catch { /* Encrypted, inaccessible and invalid pages stay in the original ZIP. */ }
  }
  signal.throwIfAborted();
  return pages;
}

// One local PDF per changed use. Never modify a source PDF or embed any of
// its objects, actions, fonts or links in the new drawing.
const ascii = (s: string) => new TextEncoder().encode(s);
function join(parts: Uint8Array[]) {
  const bytes = new Uint8Array(parts.reduce((size, p) => size + p.byteLength, 0));
  let pos = 0;
  for (const part of parts) { bytes.set(part, pos); pos += part.length; }
  return bytes;
}
function stream(body: Uint8Array, fields = '') {
  return join([ascii('<< ' + fields + ' /Length ' + body.length + ' >>\nstream\n'), body, ascii('\nendstream')]);
}
function num(value: number) {
  if (!Number.isFinite(value) || Math.abs(value) > 1e7) throw Error('coordinate');
  return value.toFixed(8).replace(/\.?0+$/, '');
}
function coords(...values: number[]) { return values.map(num).join(' '); }
function sheet(info: PdfInfo, content: string, images: Uint8Array[] = []) {
  if (![info.width, info.height].every(n => n >= 0.01 && n <= 14400)) throw Error('page');
  const media = coords(info.width, info.height);
  const resources = images.length ? '/XObject << /Im 5 0 R >>' : '';
  const objects = [
    ascii('<< /Type /Catalog /Pages 2 0 R >>'),
    ascii('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    ascii(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${media}] /Resources << ${resources} >> /Contents 4 0 R >>`),
    stream(ascii(content)), ...images,
  ];
  const parts = [ascii('%PDF-1.7\n%'), new Uint8Array([226, 227, 207, 211, 10])];
  let offset = parts[0]!.length + parts[1]!.length;
  const size = objects.length + 1;
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  objects.forEach((obj, i) => {
    xref += String(offset).padStart(10, '0') + ' 00000 n \n';
    const body = join([ascii(i + 1 + ' 0 obj\n'), obj, ascii('\nendobj\n')]);
    parts.push(body);
    offset += body.length;
  });
  parts.push(ascii(xref + `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`));
  return join(parts);
}

function rgb(value: string) {
  if (!/^#[a-f\d]{6}$/i.test(value)) throw Error('paint');
  return coords(...[1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16) / 255));
}

function simpleAttributes(el: XmlElement, allowed: string[]) {
  for (let i = 0; i < el.attributes.length; i++) {
    const name = el.attributes.item(i)!.name;
    if (name !== 'id' && !name.startsWith('data-omi-') && !allowed.includes(name)) throw Error('attribute');
  }
}

// Emit only numeric PDF operands and fixed operators. An unsupported SVG
// feature must send the whole drawing through the reviewed bitmap path.
export function vectorSheet(bytes: Uint8Array, info: PdfInfo) {
  return vectorPage(inspectSvgImage(bytes), info);
}

function vectorPage({ svg, viewBox, width, height }: ReturnType<typeof inspectSvgImage>, info: PdfInfo) {
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement!;
  simpleAttributes(root, ['width', 'height', 'viewBox', 'xmlns', 'xmlns:xlink', 'version']);
  if (Math.abs(viewBox.width / viewBox.height - width / height) > 1e-5) throw Error('viewport');
  const sx = info.width / viewBox.width, sy = info.height / viewBox.height;
  const out = [coords(sx, 0, 0, -sy, -sx * viewBox.x, info.height + sy * viewBox.y) + ' cm'];
  let paths = 0;
  function draw(el: XmlElement) {
    if (el !== root) {
      out.push('q');
      const transform = el.getAttribute('transform');
      if (transform) out.push(coords(...parseVectorTransform(transform)) + ' cm');
    }
    if (el === root || el.localName === 'g') {
      if (el !== root) simpleAttributes(el, ['transform']);
      for (let i = 0; i < el.childNodes.length; i++) {
        const child = el.childNodes.item(i)!;
        if (child.nodeType === 1) draw(child as XmlElement);
      }
    } else {
      if (el.localName !== 'path' || el.getElementsByTagName('*').length) throw Error('shape');
      simpleAttributes(el, ['d', 'transform', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'fill-rule']);
      const fill = el.getAttribute('fill') || '#000000', stroke = el.getAttribute('stroke') || 'none';
      if (fill !== 'none') out.push(rgb(fill) + ' rg');
      if (stroke !== 'none') {
        const cap = ['butt', 'round', 'square'].indexOf(el.getAttribute('stroke-linecap') || 'butt');
        const join = ['miter', 'round', 'bevel'].indexOf(el.getAttribute('stroke-linejoin') || 'miter');
        const width = Number(el.getAttribute('stroke-width') || 1);
        if (cap < 0 || join < 0 || !(width > 0)) throw Error('stroke');
        out.push(rgb(stroke) + ' RG', num(width) + ' w', cap + ' J', join + ' j', num(Number(el.getAttribute('stroke-miterlimit') || 4)) + ' M');
      }
      for (const segment of readVectorPath(el.getAttribute('d') ?? '')) {
        const { command, x, y, x1, y1, x2, y2 } = segment;
        if (command === 'M' || command === 'L') out.push(coords(x!, y!) + (command === 'M' ? ' m' : ' l'));
        else if (command === 'C') out.push(coords(x1!, y1!, x2!, y2!, x!, y!) + ' c');
        else if (command === 'Z') out.push('h');
        else throw Error('curve');
      }
      const op = fill === 'none' ? stroke === 'none' ? 'n' : 'S' : stroke === 'none' ? 'f' : 'B';
      out.push(op + (fill !== 'none' && el.getAttribute('fill-rule') === 'evenodd' ? '*' : ''));
      paths++;
    }
    if (el !== root) out.push('Q');
  }
  draw(root);
  if (!paths) throw Error('empty');
  return sheet(info, out.join('\n'));
}

async function bitmapSheet(src: string, info: PdfInfo) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const canvas = document.createElement('canvas');
  const scale = Math.min(300 / 72, 4096 / Math.max(info.width, info.height), Math.sqrt(8e6 / (info.width * info.height)));
  const w = canvas.width = Math.max(1, Math.round(info.width * scale));
  const h = canvas.height = Math.max(1, Math.round(info.height * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  const bytes = ctx.getImageData(0, 0, w, h).data;
  const colors = new Uint8Array(w * h * 3);
  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < alpha.length; i++) {
    colors[i * 3] = bytes[i * 4]!;
    colors[i * 3 + 1] = bytes[i * 4 + 1]!;
    colors[i * 3 + 2] = bytes[i * 4 + 2]!;
    alpha[i] = bytes[i * 4 + 3]!;
  }
  async function image(data: Uint8Array<ArrayBuffer>, space: string) {
    const compressed = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'));
    return stream(new Uint8Array(await new Response(compressed).arrayBuffer()),
      `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /BitsPerComponent 8 /Filter /FlateDecode /ColorSpace /${space}`);
  }
  const mask = alpha.some(v => v !== 255);
  const images = [await image(colors, mask ? 'DeviceRGB /SMask 6 0 R' : 'DeviceRGB')];
  if (mask) images.push(await image(alpha, 'DeviceGray'));
  return sheet(info, 'q ' + coords(info.width, 0, 0, info.height, 0, 0) + ' cm /Im Do Q', images);
}

// Keep one confirmation and one byte budget across the entire export.
function figureWriter(allowBitmap: () => boolean) {
  let approved = false, budget = assetBudget;
  return async (visual: { src: string; mediaType: string }, original?: PdfInfo & { digest: string }) => {
    const data = decodeDataUrl(visual.src);
    if (!data || data.mediaType !== visual.mediaType) throw Error('image');
    if (original && sha256HexSync(data.bytes) === original.digest) return;
    const svg = data.mediaType === 'image/svg+xml' ? inspectSvgImage(data.bytes) : undefined;
    if (!svg && data.mediaType !== 'image/png') throw Error('picture');
    const info = original ?? { page: 1, count: 1, width: svg!.width * 0.75, height: svg!.height * 0.75 };
    if (![info.width, info.height].every(n => Number.isFinite(n) && n >= 0.01 && n <= 14400)) throw Error('page');
    let bytes;
    if (svg) {
      try { bytes = vectorPage(svg, info); } catch { /* Ask before rasterizing. */ }
    }
    if (!bytes) {
      if (!approved && !allowBitmap()) throw new DOMException('cancelled', 'AbortError');
      approved = true;
      bytes = await bitmapSheet(visual.src, info);
    }
    if ((budget -= bytes.length) < 0) throw Error('budget');
    return bytes;
  };
}

// Build publication-only copies from visible pictures. Never forward a
// complete multipage PDF (which may contain unrelated or private pages).
export async function standalonePdfs(base: Projection, allowBitmap: () => boolean) {
  const result = new Map<number, Uint8Array>();
  const write = figureWriter(allowBitmap);
  for (const [i, block] of base.blocks.entries()) {
    const visual = block.node.attrs.omiVisual;
    if (visual?.kind !== 'image' || visual.mediaType !== 'image/svg+xml') continue;
    const bytes = await write(visual);
    if (bytes) result.set(i, bytes);
  }
  return result;
}

export async function pdfEdits(base: Projection, index: number, allowBitmap: () => boolean) {
  const result = new Map<string, Uint8Array>();
  const write = figureWriter(allowBitmap);
  for (const { visual, info, id } of linkedPdfFigures(base, index)) {
    const bytes = await write(visual, info);
    if (bytes) result.set(id, bytes);
  }
  return result;
}
