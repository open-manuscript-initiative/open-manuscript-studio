import type { PrintPreflightProfile } from '../model/printProduction';
import type { PartialProductionMetrics, PressOutputReport } from './printProductionExport';

export type PrinterCheckResult = { key: 'vector' | 'image' | 'dpi' | 'overprint'; limit: number;
  observed: number | null; status: 'observed-within-limit' | 'warning' | 'not-measured' };

export function assessPrinterProfile(profile: PrintPreflightProfile | undefined, m: PartialProductionMetrics | undefined): PrinterCheckResult[] {
  if (!profile) return [];
  const checks: PrinterCheckResult[] = [];
  function add(key: PrinterCheckResult['key'], limit: number | null, observed: number | null | undefined, minimum = false) {
    if (limit === null) return;
    checks.push({ key, limit, observed: observed ?? null, status: observed == null ? 'not-measured'
      : (minimum ? observed < limit : observed > limit) ? 'warning' : 'observed-within-limit' });
  }
  add('vector', profile.maxVectorCmykPercent, m?.maxExplicitVectorCmykPercent);
  add('image', profile.maxSampledCmykPercent, m?.maxSampledCmykPercent);
  add('dpi', profile.minImageAxisDpi, m?.minImageAxisDpi, true);
  if (profile.warnInvalidOverprint) add('overprint', 0,
    m && m.status === 'sampled' ? m.invalidOverprintStateCount : m?.invalidOverprintStateCount ? m.invalidOverprintStateCount : null);
  return checks;
}

/** Fixed English, ASCII, one-page audit summary. No manuscript data or dynamic PDF syntax.
 * The JSON evidence remains the authoritative detailed record. */
export function buildPrintValidationPdf(report: PressOutputReport): Blob {
  const m = report.partialPreflight?.productionMetrics;
  const checks = assessPrinterProfile(report.settings.preflightProfile, m);
  const number = (v: number | null | undefined) => v == null ? 'not measured' : String(v);
  const lines = [
    'OMI Studio | Print validation summary',
    'Advisory report - not a certificate or printer approval',
    '',
    'PDF/X target: ' + report.standard,
    'Printing condition: ' + report.settings.condition,
    'Publication SHA-256:',
    report.pdfSha256,
    'Output ICC SHA-256:',
    report.iccSha256,
    'Pages: ' + report.pages.length + ' | Embedded fonts: ' + report.embeddedFontCount,
    'Ghostscript: ' + report.engine.version,
    'Internal structural inspection: ' + report.structuralChecks,
    'Independent partial preflight: ' + (report.partialPreflight ? 'passed' : 'not run'),
    'Full independent ISO validation: ' + report.independentPdfXValidation,
    ...(report.validator ? ['Validator: ' + report.validator.name + ' ' + report.validator.version] : []),
    '',
    'Production observations (not RIP measurements)',
    'Sample status: ' + (m?.status ?? 'not measured'),
    'Max explicit vector CMYK sum (%): ' + number(m?.maxExplicitVectorCmykPercent),
    'Max sampled image CMYK sum (%): ' + number(m?.maxSampledCmykPercent),
    'Min measured image-axis DPI: ' + number(m?.minImageAxisDpi),
    'Unsampled images: ' + number(m?.unsampledImageCount),
    'Unsupported placements: ' + number(m?.unsupportedPlacementCount),
    'Invalid overprint declarations: ' + number(m?.invalidOverprintStateCount),
    '',
    'Printer-defined advisory thresholds',
    ...(checks.length ? checks.map(c => c.key + ': ' + number(c.observed) + ' / limit ' + c.limit + ' - ' + c.status)
      : ['No configured thresholds']),
    '',
    'Within limit applies only to observed values, never the whole PDF.',
    'Global TAC, complete image coverage, trapping and artwork bleed',
    'require printer preflight. See print-report.json for full evidence.',
  ];
  const ascii = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '?');
  const literal = (s: string) => ascii(s).replace(/[\\()]/g, '\\$&');
  // Fixed width Helvetica-compatible Courier; bounded line length and count.
  const text = lines.flatMap(line => {
    const clean = ascii(line);
    return clean.match(/.{1,76}/g) ?? [''];
  });
  const commands = 'BT /F1 10 Tf 13 TL 42 790 Td\n'
    + text.map((line, i) => (i ? 'T* ' : '') + '(' + literal(line) + ') Tj').join('\n') + '\nET\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',
    '<< /Length ' + commands.length + ' >>\nstream\n' + commands + 'endstream',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((obj, i) => { offsets.push(pdf.length); pdf += (i+1) + ' 0 obj\n' + obj + '\nendobj\n'; });
  const xref = pdf.length;
  pdf += 'xref\n0 6\n0000000000 65535 f \n' + offsets.slice(1).map(n => String(n).padStart(10,'0') + ' 00000 n \n').join('')
    + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return new Blob([pdf], { type: 'application/pdf' });
}
