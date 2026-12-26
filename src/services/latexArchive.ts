import { sha256Hex } from '../model/assets';
import { MAX_OMI_IMPORT_BYTES } from '../model/omiContainerLimits';

const encoder = new TextEncoder();
const marker = '% OMI-ARCHIVE/1 ';
const start = '\n% OMI-PACKAGE\n';
const end = '% OMI-END\n';
const chunk = 12288;
const maxText = 2 * 1024 * 1024 + 128;

// This format is deliberately opt-in. The archive includes private history
// and assets. Never put it in a compiler, LSP or ordinary publication export.
export function isLatexArchive(bytes: Uint8Array) {
  return bytes.length >= marker.length && encoder.encode(marker).every((v, i) => bytes[i] === v);
}

export async function packLatex(source: string, bytes: Uint8Array) {
  if (source.includes(start) || source.length > maxText || !source.endsWith('\\end{document}') ||
      bytes.length * 4 / 3 > MAX_OMI_IMPORT_BYTES || !zip(bytes)) throw Error('Invalid LaTeX archive');
  const header = marker + await sha256Hex(encoder.encode(source)) + ' ' + await sha256Hex(bytes) + ' ' + bytes.length;
  const parts: BlobPart[] = [header, '\n', source, start];
  for (let i = 0; i < bytes.length; i += chunk) {
    parts.push('%' + btoa(String.fromCharCode(...bytes.subarray(i, i + chunk))) + '\n');
  }
  parts.push(end);
  const blob = new Blob(parts, { type: 'text/x-tex' });
  if (blob.size > MAX_OMI_IMPORT_BYTES) throw Error('LaTeX archive exceeds import limit');
  return blob;
}

function zip(bytes: Uint8Array) {
  return bytes[0] === 80 && bytes[1] === 75 && bytes[2] === 3 && bytes[3] === 4;
}

export async function unpackLatex(input: Uint8Array) {
  const invalid = () => Error('Incomplete or damaged OMI LaTeX archive');
  if (input.length > MAX_OMI_IMPORT_BYTES || !isLatexArchive(input)) throw invalid();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const line = input.indexOf(10);
  if (line < marker.length || line > 175) throw invalid();
  const header = decoder.decode(input.subarray(marker.length, line)).trimEnd();
  const fields = /^([a-f0-9]{64}) ([a-f0-9]{64}) ([1-9]\d{0,8})$/.exec(header);
  if (!fields || Number(fields[3]) * 4 / 3 > input.length) throw invalid();
  const bytes = new Uint8Array(Number(fields[3]));
  let offset = line + 1, written = 0;
  let source = '';
  while (offset < input.length) {
    const next = input.indexOf(10, offset);
    if (next < 0 || next > maxText * 4) throw invalid();
    if (input[offset] === 37 && next - offset < 20 &&
        decoder.decode(input.subarray(offset, next)).trimEnd() === start.trim()) {
      source = decoder.decode(input.subarray(line + 1, offset - 1)).replace(/\r\n/g, '\n').replace(/\r$/, '');
      offset = next + 1;
      break;
    }
    offset = next + 1;
  }
  if (!source || source.length > maxText) throw invalid();
  while (written < bytes.length) {
    const next = input.indexOf(10, offset);
    if (input[offset] !== 37 || next <= offset || next - offset > 2 + chunk * 4 / 3) throw invalid();
    const data = decoder.decode(input.subarray(offset + 1, next)).replace(/\r$/, '');
    const part = atob(data);
    if (part.length !== Math.min(chunk, bytes.length - written) || btoa(part) !== data) throw invalid();
    for (let i = 0; i < part.length; i++) bytes[written++] = part.charCodeAt(i);
    offset = next + 1;
  }
  if (input.length - offset > end.length + 1 || decoder.decode(input.subarray(offset)).replace(/\r\n/g, '\n') !== end ||
      !zip(bytes) || await sha256Hex(bytes) !== fields[2]) throw invalid();
  return { bytes, source, originalDigest: fields[1], edited: await sha256Hex(encoder.encode(source)) !== fields[1] };
}
