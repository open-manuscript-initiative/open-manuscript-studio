import type { inspectArchive } from './archive.js';

const day = 86400000;
export const renewalIntervalDays = 365;
export const expiryLeadDays = 30;

export type ArchiveReport = Awaited<ReturnType<typeof inspectArchive>>;
export interface RenewalPlan {
  next: string | null;
  expiry: string | null;
  issue: 'capacity' | 'expiry' | 'short' | null;
}

// A fresh stamp must move the deadline into the future. If the provider
// keeps using a nearly expired certificate, do not consume all 24 slots.
export function planRenewal(report: ArchiveReport, hasCades: boolean, justRenewed: boolean,
  now = Date.now()): RenewalPlan {
  const expiry = report.signerExpiresAt ?? null;
  if (report.times.length >= 24) return { next: null, issue: 'capacity', expiry };
  const time = report.times.at(-1) ?? report.originalTime;
  if (!time || (hasCades && !report.coversCades)) return { next: new Date(now).toISOString(), issue: null, expiry };
  if (!expiry || !Number.isFinite(Date.parse(expiry)) || !Number.isFinite(Date.parse(time)))
    return { next: null, issue: 'expiry', expiry: null };
  const deadline = Math.min(Date.parse(time) + renewalIntervalDays * day, Date.parse(expiry) - expiryLeadDays * day);
  if (justRenewed && deadline <= now) return { next: null, issue: 'short', expiry };
  return { next: new Date(Math.max(now, deadline)).toISOString(), issue: null, expiry };
}
