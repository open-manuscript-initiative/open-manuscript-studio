import { useCallback, useEffect, useRef, useState } from 'react';
import { currentOfficeWorkspace, stageReviewedOfficeImport, commitReviewedOfficeImport, type ApplyDocxImportOptions } from './docxImportActions';
import { cancelStagedOfficeImport, type OfficeImportWorkspace, type StagedOfficeImport } from '../services/reviewedOfficeCommit';
import type { OfficeImportReceipt } from '../services/exchangeSession';
import type { ExchangeReport } from '../model/exchange';

type ConfirmationResult =
  | { status: 'committed'; id: string; report: ExchangeReport }
  | { status: 'failed'; error: 'changed' | 'invalidReview' | 'failed'; report: ExchangeReport };

/** Shared confirmation path for desktop/web DOCX, ODT and Android Word. */
export async function confirmReviewedOfficeImport(
  receipt: OfficeImportReceipt,
  options: ApplyDocxImportOptions,
  base: OfficeImportWorkspace,
  signal: AbortSignal,
): Promise<ConfirmationResult | null> {
  if (signal.aborted) return null;
  const sourceReport = structuredClone(receipt.report);
  let staged: StagedOfficeImport | undefined;
  try {
    const yieldToUi = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    await yieldToUi();
    if (signal.aborted) return null;
    const current = currentOfficeWorkspace();
    if (current.manuscript !== base.manuscript || current.hasOpenDocument !== base.hasOpenDocument) {
      throw new Error('IMPORT_WORKSPACE_CHANGED');
    }
    staged = await stageReviewedOfficeImport(receipt, options, yieldToUi);
    if (signal.aborted) {
      cancelStagedOfficeImport(staged);
      return null;
    }
    const result = commitReviewedOfficeImport(staged, sourceReport);
    return { status: 'committed', ...result };
  } catch (cause) {
    if (staged) cancelStagedOfficeImport(staged);
    if (signal.aborted) return null;
    const code = cause instanceof Error ? cause.message : '';
    const error = code === 'IMPORT_WORKSPACE_CHANGED' ? 'changed' :
      code.startsWith('IMPORT_') ? 'invalidReview' : 'failed';
    const validation = staged?.validation;
    return {
      status: 'failed', error,
      report: { ...sourceReport, status: 'failed',
        ...(validation ? { workingValidation: validation, workingStateReview: staged?.review, validation: {
          status: validation.summary.outcome === 'valid' ? 'passed' : 'failed',
          scope: 'Studio authoring checks only; no canonical exchange or persistence validation.',
          evidenceId: validation.id,
        } } : {}),
        events: [...sourceReport.events, {
          code: error === 'changed' ? 'IMPORT_WORKSPACE_CHANGED' : 'IMPORT_CONFIRMATION_FAILED',
          severity: 'error', disposition: 'unverifiable', sourceLocator: '/',
          feature: 'office-confirmation', consequence: 'Import confirmation did not complete; no durable rollback is asserted.',
        }],
      },
    };
  }
}

export function useReviewedOfficeConfirmation() {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const cancel = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setBusy(false);
  }, []);
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  async function confirm(
    receipt: OfficeImportReceipt,
    options: ApplyDocxImportOptions,
    base: OfficeImportWorkspace,
    onResult: (result: ConfirmationResult) => void,
  ): Promise<void> {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    let result: ConfirmationResult | null;
    try {
      result = await confirmReviewedOfficeImport(receipt, options, base, controller.signal);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
    if (!controller.signal.aborted && result) onResult(result);
  }
  return { busy, cancel, confirm };
}
