import type { RequestHandler } from 'express';

export function commercialAdminAllowed(enabled: boolean, role: string | null | undefined): boolean {
  return enabled && role === 'OWNER';
}

// Separate from authentication; route handlers still check the central OWNER grant.
export function requireCommercialAdminEnabled(enabled: () => boolean): RequestHandler {
  return (_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    if (!enabled()) { response.sendStatus(404); return; }
    next();
  };
}
