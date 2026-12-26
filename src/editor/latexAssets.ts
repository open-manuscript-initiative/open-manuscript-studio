import { validProjectPath, relativePath } from '../model/codeFiles';
import { sha256HexSync } from '../model/stateDigest';
import { decodeDataUrl } from '../model/assets';
import { escapeLatexText } from '../services/latexEscaping';
import { inspectSvgImage } from '../services/svgImageEditing';
import { group } from './latexMacros';

export type LatexAsset = { name: string; data: string; digest: string };
export const maxAssets = 128;
export const assetBudget = 12 * 1024 * 1024;
export const latexText = /\.(?:tex|sty|cls|bib|def|ltx)$/i;

export function safeName(name: string) {
  return typeof name === 'string' && validProjectPath(name) &&
    !name.split('/').some(s => /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s));
}

export function latexAsset(name: string, bytes: Uint8Array): LatexAsset {
  if (!safeName(name) || latexText.test(name) || bytes.length > assetBudget) throw Error('asset');
  let data = '';
  for (let i = 0; i < bytes.length; i += 24576) data += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)));
  return { name, data, digest: sha256HexSync(bytes) };
}

export function assetBytes(asset: LatexAsset) {
  if (!asset || typeof asset.data !== 'string' || asset.data.length > assetBudget * 4 / 3 ||
      !safeName(asset.name) || latexText.test(asset.name)) throw Error('asset');
  const bytes = Uint8Array.from(atob(asset.data), c => c.charCodeAt(0));
  if (sha256HexSync(bytes) !== asset.digest) throw Error('asset integrity');
  return bytes;
}

export function checkAssets(files: { name: string }[], assets: LatexAsset[]) {
  if (!Array.isArray(assets) || assets.length > maxAssets) throw Error('assets');
  const names = new Set(files.map(f => f.name.normalize().toLowerCase()));
  let total = 0;
  return assets.map(asset => {
    const bytes = assetBytes(asset);
    const key = asset.name.normalize().toLowerCase();
    total += bytes.length;
    if (total > assetBudget || names.has(key)) throw Error('asset conflict');
    names.add(key);
    return { name: asset.name, bytes };
  });
}

// Admit SVG through the same structural checks as Studio's vector editor.
// Incompatible assets stay opaque in the original ZIP.
export function pictureType(asset: LatexAsset) {
  const { name, data } = asset;
  if (/\.svg$/i.test(name)) {
    try { inspectSvgImage(assetBytes(asset)); return 'image/svg+xml'; }
    catch { return; }
  }
  if (/\.png$/i.test(name) && data.startsWith('iVBORw0KGgo')) return 'image/png';
  if (/\.jpe?g$/i.test(name) && data.startsWith('/9j/')) return 'image/jpeg';
  if (/\.gif$/i.test(name) && /^R0lGOD[dl]h/.test(data)) return 'image/gif';
  if (/\.webp$/i.test(name) && data.startsWith('UklGR') && atob(data.slice(0, 16)).slice(8) === 'WEBP') return 'image/webp';
}

export function changedImage(asset: LatexAsset, visual: { src: string; mediaType: string }) {
  const type = pictureType(asset);
  if (!type || visual.mediaType !== type || typeof visual.src !== 'string' ||
      visual.src.length > assetBudget * 4 / 3 + 128) throw Error('image type');
  if (visual.src === 'data:' + type + ';base64,' + asset.data) return asset;
  const decoded = decodeDataUrl(visual.src);
  if (decoded?.mediaType !== type) throw Error('image payload');
  const next = latexAsset(asset.name, decoded.bytes);
  if (pictureType(next) !== type) throw Error('image payload');
  return next;
}

export function findAsset(main: string, spec: string, assets: LatexAsset[], dirs: string[] = []) {
  for (const dir of ['', ...dirs]) {
    const path = relativePath(main, dir + spec)?.normalize();
    if (!path) continue;
    const matches = assets.filter(a => a.name.normalize() === path ||
      (!/\.[^/]+$/.test(spec) && a.name.normalize().replace(/\.(?:png|jpe?g|pdf|webp|gif|svg)$/i, '') === path));
    if (matches.length > 1) return;
    if (matches.length) return matches[0];
  }
}

export function graphicDirs(preamble: string) {
  const result: string[] = [];
  for (const match of preamble.matchAll(/\\graphicspath\s*\{((?:\s*\{[^{}%\n]{1,255}\}){1,32}\s*)\}/g)) {
    result.length = 0;
    for (const dir of match[1]!.matchAll(/\{([^{}]*)\}/g)) result.push(dir[1]!);
  }
  return result;
}

export function figure(text: string) {
  let pos = 0;
  let graphic: { start: number; end: number; options?: string; arg: number } | undefined;
  const wrapper = /^\\begin\{(figure\*?)\}(?:\[[^\]\n]*\])?/.exec(text);
  if (wrapper) pos = wrapper[0].length;
  let spec = '', caption: { from: number; to: number; raw: string } | undefined;
  while (pos < text.length) {
    const prefix = /^(?:\s+|\\centering\b|\\label\s*\{[^{}\n]*\})/.exec(text.slice(pos));
    if (prefix) { pos += prefix[0].length; continue; }
    const match = /^\\(includegraphics\*?|includesvg|caption)\s*/.exec(text.slice(pos));
    if (!match) break;
    pos += match[0].length;
    const start = pos;
    const options = text[pos] === '[' ? group(text, pos, '[') : undefined;
    if (options) pos = options.to;
    const end = pos;
    const arg = group(text, pos);
    pos = arg.to;
    if (match[1] === 'caption' && !caption && wrapper) {
      caption = { from: pos - 1 - arg.value.length, to: pos - 1, raw: arg.value };
    } else if (match[1] !== 'caption' && !spec) {
      graphic = { start, end, options: options?.value, arg: pos - 1 - arg.value.length };
      spec = match[1] === 'includesvg' && !/\.svg$/i.test(arg.value) ? arg.value + '.svg' : arg.value;
    }
    else return;
  }
  if (!spec || !graphic || text.slice(pos) !== (wrapper ? '\\end{' + wrapper[1] + '}' : '')) return;
  return { spec, caption, graphic, end: pos, wrapped: !!wrapper };
}

export function changeCaption(raw: string, value: string) {
  const parsed = figure(raw);
  if (!parsed) throw Error('figure');
  const text = escapeLatexText(value);
  if (parsed.caption) return raw.slice(0, parsed.caption.from) + text + raw.slice(parsed.caption.to);
  const caption = '\\caption{' + text + '}';
  if (parsed.wrapped) return raw.slice(0, parsed.end) + caption + raw.slice(parsed.end);
  return '\\begin{figure}' + raw + caption + '\\end{figure}';
}

// Resolve only literal graphicx page numbers. Leave computed or ambiguous
// options untouched in the archive instead of silently choosing page one.
export function pdfOption({ graphic }: NonNullable<ReturnType<typeof figure>>) {
  const options = graphic.options ?? '';
  const matches = [...options.matchAll(/(?:^|,)\s*page\s*=\s*(?:\{\s*(\d+)\s*\}|(\d+))\s*(?=,|$)/g)];
  if (matches.length > 1 || (options.match(/\bpage\b/g)?.length ?? 0) !== matches.length) throw Error('page');
  const match = matches[0];
  const page = match ? Number(match[1] ?? match[2]) : 1;
  if (!Number.isSafeInteger(page) || page < 1) throw Error('page');
  return { page, match };
}

export function changePdfReference(raw: string, page: number, spec?: string) {
  const parsed = figure(raw);
  if (!parsed || !Number.isSafeInteger(page) || page < 1) throw Error('graphic');
  const { start, end, options, arg } = parsed.graphic;
  const previous = pdfOption(parsed);
  if (spec) raw = raw.slice(0, arg) + spec + raw.slice(arg + parsed.spec.length);
  if (previous.page === page) return raw;
  if (previous.match) {
    const { index, 0: fragment } = previous.match;
    const from = start + 1 + index!;
    return raw.slice(0, from) + fragment.replace(/\d+/, String(page)) + raw.slice(from + fragment.length);
  }
  return raw.slice(0, start) + '[page=' + page + (options?.trim() ? ',' + options : '') + ']' + raw.slice(end);
}

export type PdfRequest = { name: string; page: number };
export type PdfInfo = { page: number; count: number; width: number; height: number };
export type PdfPage = PdfRequest & PdfInfo & { src: string };
export function pdfImage(page: PdfPage) {
  const type = /^data:(image\/(?:png|svg\+xml));base64,/.exec(page.src)?.[1];
  if (!type || !Number.isSafeInteger(page.page) || !Number.isSafeInteger(page.count) ||
      page.page < 1 || page.page > page.count || ![page.width, page.height].every(n => Number.isFinite(n) && n > 0 && n <= 14400)) {
    throw Error('pdf page');
  }
  const fileName = page.name.split('/').pop()!.replace(/\.pdf$/i, type === 'image/png' ? '.png' : '.svg');
  const data = decodeDataUrl(page.src);
  if (!data || pictureType(latexAsset(fileName, data.bytes)) !== type) throw Error('preview');
  const { width, height, count, page: number } = page;
  return { fileName, mediaType: type, src: page.src,
    pdf: { page: number, count, width, height, digest: sha256HexSync(data.bytes) } };
}
