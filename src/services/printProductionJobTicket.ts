import { defaultPrintControlMarks, validatePrintProductionSettings, type PrintProductionSettings } from '../model/printProduction';

/** Human and machine readable handoff, not a JDF file or an executed RIP command. */
export function buildPrintJobTicket(settings: PrintProductionSettings, pdfSha256: string) {
  validatePrintProductionSettings(settings);
  if (!/^[a-f0-9]{64}$/.test(pdfSha256)) throw new Error('Invalid job ticket PDF digest.');
  return { protocol: 'omi-print-job/1' as const, pdfFile: 'publication.pdf', pdfSha256,
    standard: settings.standard, printingCondition: settings.condition,
    screening: { requested: structuredClone(settings.screening ?? { method: 'printer-default' as const }),
      execution: 'printer-rip' as const, appliedToPdf: false as const,
      requiresPrinterConfirmation: (settings.screening?.method ?? 'printer-default') !== 'printer-default' },
    ...(settings.preflightProfile ? { preflightProfile: structuredClone(settings.preflightProfile) } : {}),
    marks: { cropMarks: settings.cropMarks, ...structuredClone(settings.marks ?? defaultPrintControlMarks()) },
  };
}
export function printJobTicketText(ticket: ReturnType<typeof buildPrintJobTicket>): string {
  const s = ticket.screening.requested;
  return ['OMI PRINT JOB INSTRUCTIONS', `PDF: ${ticket.pdfFile}`, `SHA-256: ${ticket.pdfSha256}`,
    `PDF/X target: ${ticket.standard}`, `Printing condition: ${ticket.printingCondition}`,
    `Screening request: ${s.method}`, ...('frequencyLpi' in s ? [`AM ruling: ${s.frequencyLpi} lpi (${(s.frequencyLpi / 2.54).toFixed(2)} lines/cm)`,
      `Dot shape: ${s.dotShape}`, `CMYK angles (degrees): C=${s.angles.cyan}, M=${s.angles.magenta}, Y=${s.angles.yellow}, K=${s.angles.black}`] : []),
    ...('dotSizeUm' in s ? [`FM / minimum dot size request: ${s.dotSizeUm} micrometres`] : []),
    'Screening is a request for the printer RIP. It has NOT been applied to this PDF. Confirm compatibility and actual setup with the printer.',
    'The PDF retains vector text and graphics; no halftone dictionary or page rasterization is imposed.',
    'Printed color and gray controls are generic OMI patches, not a certified color wedge or a machine-specific press control strip.', ''].join('\n');
}
