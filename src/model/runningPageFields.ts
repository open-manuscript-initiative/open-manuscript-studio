export const runningPositions = ['left', 'center', 'right'] as const;
export type RunningPosition = typeof runningPositions[number];
export interface RunningSlots { left: string; center?: string; right: string }
export interface RunningBand { enabled: boolean; even: RunningSlots; odd: RunningSlots }
export interface ArticleOpeningFooter { enabled: boolean; fields: RunningSlots; fontSize?: number }
export interface RunningFooter extends RunningBand { showFirstPage: boolean }
export interface RunningPageFields extends RunningBand { footer?: RunningFooter }

export function emptyRunningFooter(): RunningFooter {
  return { enabled: false, showFirstPage: true, even: { left: '', right: '' }, odd: { left: '', right: '' } };
}

export function runningTemplates(fields: RunningPageFields): string[] {
  return [fields, fields.footer].flatMap(band => band?.enabled
    ? [band.even, band.odd].flatMap(side => runningPositions.map(pos => side[pos] ?? '')) : []);
}

export function validateRunningPageFields(value: unknown): void {
  const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  function band(v: unknown) {
    if (!record(v) || typeof v.enabled !== 'boolean') throw new Error('Invalid running matter.');
    for (const fields of [v.even, v.odd]) {
      validateRunningSlots(fields);
    }
  }
  band(value);
  if (record(value) && value.footer !== undefined) {
    band(value.footer);
    if (!record(value.footer) || typeof value.footer.showFirstPage !== 'boolean') throw new Error('Invalid footer visibility.');
  }
}

export function validateRunningSlots(fields: unknown): void {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields) || !runningPositions.every(pos => {
    const text = (fields as Record<string, unknown>)[pos];
    return (pos === 'center' && text === undefined) || (typeof text === 'string' && text.length <= 1000);
  })) throw new Error('Invalid running text fields.');
}

/** A DOI label on its own line is optional when an article has no DOI. */
export function openingFooterLines(template: string, doi?: string, issueDoi?: string): string[] {
  return template.split(/\r?\n/).filter(line => {
    const field = /^\s*DOI\s*:\s*\[omi:(article-doi|issue-doi)\]\s*$/i.exec(line)?.[1]?.toLowerCase();
    return field === 'article-doi' ? !!doi : field === 'issue-doi' ? !!issueDoi : true;
  });
}
