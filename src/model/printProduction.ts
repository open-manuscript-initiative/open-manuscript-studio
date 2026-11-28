/** Press targets are independent of the screen/interactive PDF export. */
export const PRINT_PAGE_FORMATS = [
  { id: 'a3', name: 'ISO A3', width: 297, height: 420 },
  { id: 'a4', name: 'ISO A4', width: 210, height: 297 },
  { id: 'a5', name: 'ISO A5', width: 148, height: 210 },
  { id: 'a6', name: 'ISO A6', width: 105, height: 148 },
  { id: 'b4', name: 'ISO B4', width: 250, height: 353 },
  { id: 'b5', name: 'ISO B5', width: 176, height: 250 },
  { id: 'b6', name: 'ISO B6', width: 125, height: 176 },
  { id: 'letter', name: 'US Letter', width: 215.9, height: 279.4 },
  { id: 'legal', name: 'US Legal', width: 215.9, height: 355.6 },
  { id: 'trade', name: '6 × 9 in', width: 152.4, height: 228.6 },
] as const;
export type PrintStandard = 'pdfx-4' | 'pdfx-1a';
export type PrintCondition = 'fogra51' | 'fogra52' | 'fogra39' | 'printer-cmyk';
export interface PrintInk {
  name: string;
  kind: 'process' | 'spot';
  /** Exact vector RGB selector, not a colorimetric ICC proof. */
  sourceRgb: string;
  cmyk: [number, number, number, number];
  overprint: boolean;
}
export interface PrintProductionSettings {
  version: 1;
  standard: PrintStandard;
  condition: PrintCondition;
  intent: 'relative' | 'perceptual' | 'absolute' | 'saturation';
  blackPointCompensation: boolean;
  preserveBlack: boolean;
  overprint: 'preserve' | 'knockout';
  bleedMm: number;
  cropMarks: boolean;
  /** A printer limit for explicit process swatches; not a fabricated image TAC measurement. */
  maxInkPercent: number;
  inks: PrintInk[];
}
export function defaultPrintProductionSettings(): PrintProductionSettings {
  return { version: 1, standard: 'pdfx-4', condition: 'fogra51', intent: 'relative',
    blackPointCompensation: true, preserveBlack: true, overprint: 'preserve',
    bleedMm: 3, cropMarks: true, maxInkPercent: 300, inks: [] };
}
export function validatePrintProductionSettings(value: unknown): asserts value is PrintProductionSettings {
  const s = value as PrintProductionSettings;
  if (!s || s.version !== 1 || !['pdfx-4', 'pdfx-1a'].includes(s.standard)
    || !['fogra51', 'fogra52', 'fogra39', 'printer-cmyk'].includes(s.condition)
    || !['relative', 'perceptual', 'absolute', 'saturation'].includes(s.intent)
    || !['preserve', 'knockout'].includes(s.overprint)
    || ![s.blackPointCompensation, s.preserveBlack, s.cropMarks].every(x => typeof x === 'boolean')
    || !Number.isFinite(s.bleedMm) || s.bleedMm < 0 || s.bleedMm > 20
    || !Number.isFinite(s.maxInkPercent) || s.maxInkPercent < 100 || s.maxInkPercent > 400
    || !Array.isArray(s.inks) || s.inks.length > 32) throw new Error('Invalid print production settings.');
  if (Object.keys(s).some(key => !['version','standard','condition','intent','blackPointCompensation','preserveBlack','overprint','bleedMm','cropMarks','maxInkPercent','inks'].includes(key))) throw new Error('Unknown print production setting.');
  const names = new Set<string>(), colors = new Set<string>();
  for (const ink of s.inks) {
    if (!ink || typeof ink.name !== 'string' || !/^[\p{L}\p{N} ._+-]{1,80}$/u.test(ink.name)
      || ['All', 'None', 'Cyan', 'Magenta', 'Yellow', 'Black'].includes(ink.name)
      || !['process', 'spot'].includes(ink.kind) || !/^#[0-9a-f]{6}$/i.test(ink.sourceRgb)
      || typeof ink.overprint !== 'boolean' || !Array.isArray(ink.cmyk) || ink.cmyk.length !== 4
      || !ink.cmyk.every(x => Number.isFinite(x) && x >= 0 && x <= 100)
      || (ink.kind === 'process' && ink.cmyk.reduce((a, b) => a + b, 0) > s.maxInkPercent)
      || (ink.kind === 'process' && ink.overprint && ink.cmyk.every(x => x === 0))
      || names.has(ink.name) || colors.has(ink.sourceRgb.toLowerCase())) throw new Error('Invalid, duplicate or over-limit print ink.');
    if (Object.keys(ink).some(key => !['name','kind','sourceRgb','cmyk','overprint'].includes(key))) throw new Error('Unknown print ink setting.');
    names.add(ink.name); colors.add(ink.sourceRgb.toLowerCase());
  }
}
/** An RGB approximation for the editing screen. Actual press conversion uses ICC. */
export function cmykScreenPreview(cmyk: readonly number[]): string {
  return '#' + cmyk.slice(0, 3).map(x => Math.round(255 * (1 - x / 100) * (1 - cmyk[3]! / 100)).toString(16).padStart(2, '0')).join('');
}

/** Stable comparison across JSON objects with different insertion order. */
export function canonicalPrintSettings(s: PrintProductionSettings): string {
  return JSON.stringify([s.version,s.standard,s.condition,s.intent,s.blackPointCompensation,s.preserveBlack,s.overprint,s.bleedMm,s.cropMarks,s.maxInkPercent,
    s.inks.map(ink => [ink.name,ink.kind,ink.sourceRgb,ink.cmyk,ink.overprint])]);
}
