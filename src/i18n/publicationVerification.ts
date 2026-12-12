import { PublicationProvenanceBudgetError } from '../services/publicationProvenanceBudget';
import { translateCatalog } from './translate';

export function publicationErrorMessage(locale: string, error: unknown, fallback: string): string {
  if (error instanceof PublicationProvenanceBudgetError) {
    return error.reason === 'busy'
      ? translateCatalog(locale, '/interface/publicationVerification/busy')
      : translateCatalog(locale, '/interface/publicationVerification/size');
  }
  return error instanceof Error && error.message ? error.message : fallback;
}
