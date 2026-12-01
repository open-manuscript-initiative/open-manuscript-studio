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
  commit: (handle: StagedOfficeImport, report: ExchangeReport, signal: AbortSignal) => Promise<{ id: string; report: ExchangeReport }> | { id: string; report: ExchangeReport } = commitReviewedOfficeImport,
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
    const result = await commit(staged, sourceReport, signal);
    return { status: 'committed', ...result };
  } catch (cause) {
    if (staged) cancelStagedOfficeImport(staged);
    const code = cause instanceof Error ? cause.message : '';
    const uncertain = code === 'IMPORT_RECOVERY_OUTCOME_UNCERTAIN' || code === 'IMPORT_RECOVERY_INSTALL_UNCERTAIN';
    if (signal.aborted && !uncertain) return null;
    const error = code === 'IMPORT_WORKSPACE_CHANGED' ? 'changed' :
      code.startsWith('IMPORT_') ? 'invalidReview' : 'failed';
    const validation = staged?.validation;
    return {
      status: 'failed', error,
      report: { ...sourceReport, status: 'failed',
        ...(uncertain ? { localPersistence: { status: 'uncertain' as const } } : {}),
        ...(validation ? { workingValidation: validation, workingStateReview: staged?.review, validation: {
          status: validation.summary.outcome === 'valid' ? 'passed' : 'failed',
          scope: 'Studio authoring checks only; no canonical exchange or persistence validation.',
          evidenceId: validation.id,
        } } : {}),
        events: [...sourceReport.events, {
          code: uncertain ? code : error === 'changed' ? 'IMPORT_WORKSPACE_CHANGED' : 'IMPORT_CONFIRMATION_FAILED',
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
    let stillActive: boolean;
    try {
      result = await confirmReviewedOfficeImport(receipt, options, base, controller.signal);
    } finally {
      stillActive = active.current === controller;
      if (stillActive) {
        active.current = null;
        setBusy(false);
      }
    }
    if (stillActive && result && !controller.signal.aborted) onResult(result);
  }
  return { busy, cancel, confirm };
}
