import { identityPrisma } from '../lib/identityPrisma.js';
import { canApplyPaymentOutcome, matchesSyntheticPayment, type VerifiedSyntheticPaymentEvent } from './institutionPaymentPolicy.js';

export async function applySandboxPaymentEvent(input: { actorUserId: string; institutionId: string; draftId: string; event: VerifiedSyntheticPaymentEvent }): Promise<'applied' | 'duplicate' | 'missing' | 'conflict'> {
  const { actorUserId, institutionId, draftId, event } = input;
  return identityPrisma.$transaction(async tx => {
    const payment = await tx.institutionSandboxPayment.findFirst({ where: { id: event.paymentId, draftId, draft: { institutionId } } });
    if (!payment) return 'missing' as const;
    if (!matchesSyntheticPayment(payment, event)) return 'conflict' as const;
    const existing = await tx.institutionSandboxPaymentEvent.findUnique({ where: { id: event.eventId } });
    if (existing) return existing.paymentId === payment.id && existing.fingerprint === event.fingerprint && existing.outcome === event.outcome ? 'duplicate' as const : 'conflict' as const;
    if (!canApplyPaymentOutcome(payment.status, event.outcome)) return 'conflict' as const;
    const changed = await tx.institutionSandboxPayment.updateMany({ where: { id: payment.id, status: payment.status }, data: { status: event.outcome } });
    if (changed.count !== 1) return 'conflict' as const;
    await tx.institutionSandboxPaymentEvent.create({ data: { id: event.eventId, paymentId: payment.id, outcome: event.outcome, fingerprint: event.fingerprint } });
    await tx.adminAuditEvent.create({ data: { actorUserId, institutionId, action: 'central.billing.sandbox_payment.event', targetType: 'institution_sandbox_payment', targetId: payment.id, details: { outcome: event.outcome } } });
    return 'applied' as const;
  }, { isolationLevel: 'Serializable' });
}
