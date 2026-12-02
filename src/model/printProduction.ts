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
export interface PrintScreenAngles { cyan: number; magenta: number; yellow: number; black: number }
interface PrintAmScreen { frequencyLpi: number; dotShape: 'round' | 'elliptical' | 'square'; angles: PrintScreenAngles }
export type PrintScreening = { method: 'printer-default' }
  | ({ method: 'am' } & PrintAmScreen)
  | { method: 'fm'; dotSizeUm: number }
  | ({ method: 'hybrid'; dotSizeUm: number } & PrintAmScreen);
/** Starting values for an explicit printer request, never a simulated RIP setting. */
export function printScreeningForMethod(method: PrintScreening['method']): PrintScreening {
  const am: PrintAmScreen = { frequencyLpi: 150, dotShape: 'round', angles: { cyan: 15, magenta: 75, yellow: 0, black: 45 } };
  return method === 'printer-default' ? { method } : method === 'fm' ? { method, dotSizeUm: 20 }
    : method === 'am' ? { method, ...am } : { method, ...am, dotSizeUm: 20 };
}
export function validatePrintScreening(value: unknown): asserts value is PrintScreening {
  const s = value as PrintScreening;
  if (!s || !['printer-default','am','fm','hybrid'].includes(s.method)) throw new Error('Invalid screening request.');
  const allowed = ['method'];
  if (s.method === 'am' || s.method === 'hybrid') {
    allowed.push('frequencyLpi','dotShape','angles');
    if (!Number.isFinite(s.frequencyLpi) || s.frequencyLpi < 20 || s.frequencyLpi > 600
      || !['round','elliptical','square'].includes(s.dotShape) || !s.angles
      || Object.keys(s.angles).length !== 4 || !['cyan','magenta','yellow','black'].every(key => {
        const angle = s.angles[key as keyof PrintScreenAngles]; return Number.isFinite(angle) && angle >= 0 && angle <= 180;
      })) throw new Error('Invalid AM screening request.');
  }
  if (s.method === 'fm' || s.method === 'hybrid') {
    allowed.push('dotSizeUm');
    if (!Number.isFinite(s.dotSizeUm) || s.dotSizeUm < 1 || s.dotSizeUm > 200) throw new Error('Invalid FM screening request.');
  }
  if (Object.keys(s).some(key => !allowed.includes(key))) throw new Error('Unknown screening setting.');
}
export interface PrintControlMarks {
  registrationMarks: boolean;
  bleedMarks: boolean;
  colorBars: boolean;
  grayScale: boolean;
  pageInformation: boolean;
  /** Distances from the left/top trim edge; applied to every physical PDF page. */
  foldMarks: { axis: 'vertical' | 'horizontal'; positionMm: number }[];
  /** Gap measured outwards from the BleedBox, never from the trim line. */
  offsetMm: number;
  lengthMm: number;
  lineWidthPt: number;
}
export function defaultPrintControlMarks(): PrintControlMarks {
  return { registrationMarks: false, bleedMarks: false, colorBars: false, grayScale: false,
    pageInformation: false, foldMarks: [], offsetMm: 1.1, lengthMm: 4.2, lineWidthPt: .25 };
}
export function validatePrintControlMarks(value: unknown): asserts value is PrintControlMarks {
  const m = value as PrintControlMarks;
  if (!m || ![m.registrationMarks,m.bleedMarks,m.colorBars,m.grayScale,m.pageInformation].every(x => typeof x === 'boolean')
    || !Number.isFinite(m.offsetMm) || m.offsetMm < .5 || m.offsetMm > 20
    || !Number.isFinite(m.lengthMm) || m.lengthMm < 2 || m.lengthMm > 15
    || !Number.isFinite(m.lineWidthPt) || m.lineWidthPt < .1 || m.lineWidthPt > 2
    || !Array.isArray(m.foldMarks) || m.foldMarks.length > 16
    || Object.keys(m).some(key => !['registrationMarks','bleedMarks','colorBars','grayScale','pageInformation','foldMarks','offsetMm','lengthMm','lineWidthPt'].includes(key))) throw new Error('Invalid printer marks.');
  const positions = new Set<string>();
  for (const fold of m.foldMarks) {
    const key = `${fold?.axis}:${fold?.positionMm}`;
    if (!fold || !['vertical','horizontal'].includes(fold.axis) || !Number.isFinite(fold.positionMm)
      || fold.positionMm < .5 || fold.positionMm > 1200 || positions.has(key)
      || Object.keys(fold).some(key => !['axis','positionMm'].includes(key))) throw new Error('Invalid fold mark.');
    positions.add(key);
  }
}
export interface PrintInk {
  name: string;
  kind: 'process' | 'spot';
  /** Exact vector RGB selector, not a colorimetric ICC proof. */
  sourceRgb: string;
  cmyk: [number, number, number, number];
  overprint: boolean;
}
/** Advisory printer-defined limits for measured subsets, never an ISO gate. */
export interface PrintPreflightProfile {
  name: string;
  maxVectorCmykPercent: number | null;
  maxSampledCmykPercent: number | null;
  minImageAxisDpi: number | null;
  warnInvalidOverprint: boolean;
}
export function defaultPrintPreflightProfile(): PrintPreflightProfile {
  return { name: 'Custom', maxVectorCmykPercent: null, maxSampledCmykPercent: null,
    minImageAxisDpi: null, warnInvalidOverprint: true };
}
export function validatePrintPreflightProfile(value: unknown): asserts value is PrintPreflightProfile {
  const p = value as PrintPreflightProfile;
  const limit = (v: unknown, min: number, max: number) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max);
  if (!p || typeof p.name !== 'string' || !/^[\\p{L}\\p{N} ._+-]{1,80}$/u.test(p.name)
    || !limit(p.maxVectorCmykPercent, 0, 400) || !limit(p.maxSampledCmykPercent, 0, 400)
    || !limit(p.minImageAxisDpi, 1, 9600) || typeof p.warnInvalidOverprint !== 'boolean'
    || Object.keys(p).some(k => !['name','maxVectorCmykPercent','maxSampledCmykPercent','minImageAxisDpi','warnInvalidOverprint'].includes(k))) {
    throw new Error('Invalid printer preflight profile.');
  }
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
  /** Absent in older documents: all additional marks are disabled. */
  marks?: PrintControlMarks;
  /** Requested printer/RIP setup, carried in the job ticket, not applied to PDF objects. */
  screening?: PrintScreening;
  preflightProfile?: PrintPreflightProfile;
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
  if (Object.keys(s).some(key => !['version','standard','condition','intent','blackPointCompensation','preserveBlack','overprint','bleedMm','cropMarks','marks','screening','preflightProfile','maxInkPercent','inks'].includes(key))) throw new Error('Unknown print production setting.');
  if (s.marks !== undefined) validatePrintControlMarks(s.marks);
  if (s.screening !== undefined) validatePrintScreening(s.screening);
  if (s.preflightProfile !== undefined) validatePrintPreflightProfile(s.preflightProfile);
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
/** Seed editable ink values from a screen RGB color; this is not an ICC separation. */
export function rgbToCmykApproximation(rgb: string): PrintInk['cmyk'] {
  if (!/^#[0-9a-f]{6}$/i.test(rgb)) throw new Error('Invalid RGB ink color.');
  const channels = [1, 3, 5].map(offset => parseInt(rgb.slice(offset, offset + 2), 16));
  const maximum = Math.max(...channels);
  if (maximum === 0) return [0, 0, 0, 100];
  const percent = (value: number) => Math.round(value * 10000) / 100;
  return [...channels.map(value => percent(1 - value / maximum)), percent(1 - maximum / 255)] as PrintInk['cmyk'];
}

/** An RGB approximation for the editing screen. Actual press conversion uses ICC. */
export function cmykScreenPreview(cmyk: readonly number[]): string {
  return '#' + cmyk.slice(0, 3).map(x => Math.round(255 * (1 - x / 100) * (1 - cmyk[3]! / 100)).toString(16).padStart(2, '0')).join('');
}

/** Stable comparison across JSON objects with different insertion order. */
export function canonicalPrintSettings(s: PrintProductionSettings): string {
  const m = s.marks ?? defaultPrintControlMarks();
  const preflight = s.preflightProfile;
  const screen = s.screening ?? { method: 'printer-default' };
  return JSON.stringify([s.version,s.standard,s.condition,s.intent,s.blackPointCompensation,s.preserveBlack,s.overprint,s.bleedMm,s.cropMarks,s.maxInkPercent,
    s.inks.map(ink => [ink.name,ink.kind,ink.sourceRgb,ink.cmyk,ink.overprint]),
    [m.registrationMarks,m.bleedMarks,m.colorBars,m.grayScale,m.pageInformation,m.offsetMm,m.lengthMm,m.lineWidthPt,
      m.foldMarks.map(fold => [fold.axis,fold.positionMm])],
    [screen.method, 'frequencyLpi' in screen ? screen.frequencyLpi : null, 'dotSizeUm' in screen ? screen.dotSizeUm : null,
      'dotShape' in screen ? screen.dotShape : null, 'angles' in screen ? [screen.angles.cyan,screen.angles.magenta,screen.angles.yellow,screen.angles.black] : null],
    preflight ? [preflight.name,preflight.maxVectorCmykPercent,preflight.maxSampledCmykPercent,preflight.minImageAxisDpi,preflight.warnInvalidOverprint] : null]);
}
