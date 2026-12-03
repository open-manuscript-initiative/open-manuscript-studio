import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const paymentOutcomes = ['succeeded','failed','cancelled','refunded'] as const;
export type PaymentOutcome = typeof paymentOutcomes[number];
export type PaymentState = 'pending' | PaymentOutcome;
export interface SyntheticPaymentInput { paymentId: string; amountMinor: number; currency: 'EUR'; outcome: PaymentOutcome }
export interface SignedPaymentEnvelope { payload: string; signature: string }
export interface VerifiedSyntheticPaymentEvent extends SyntheticPaymentInput { provider: 'sandbox'; eventId: string; fingerprint: string }
export interface PaymentVerificationAdapter<T> { verify(envelope: SignedPaymentEnvelope): T | null }

function validInput(value: unknown): value is SyntheticPaymentInput {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return Object.keys(item).length === 4 && typeof item.paymentId === 'string'
    && item.paymentId.length === 36 && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(item.paymentId)
    && typeof item.amountMinor === 'number' && Number.isSafeInteger(item.amountMinor) && item.amountMinor >= 0 && item.amountMinor <= 2147483647
    && item.currency === 'EUR' && paymentOutcomes.includes(item.outcome as PaymentOutcome);
}
function canonical(input: SyntheticPaymentInput): string {
  return JSON.stringify({ paymentId: input.paymentId, amountMinor: input.amountMinor, currency: input.currency, outcome: input.outcome });
}
export function createSandboxPaymentAdapter(key: Uint8Array): PaymentVerificationAdapter<VerifiedSyntheticPaymentEvent> & { simulate(input: SyntheticPaymentInput): SignedPaymentEnvelope } {
  if (key.byteLength < 32) throw new Error('Sandbox signing key too short');
  const secret = Buffer.from(key);
  const sign = (payload: string) => createHmac('sha256', secret).update('omi-sandbox-v1\n').update(payload).digest();
  return {
    simulate(input) {
      if (!validInput(input)) throw new Error('Invalid synthetic payment input');
      const payload = canonical(input);
      return { payload, signature: sign(payload).toString('hex') };
    },
    verify(envelope) {
      if (typeof envelope.payload !== 'string' || envelope.payload.length > 512 || typeof envelope.signature !== 'string' || envelope.signature.length !== 64 || !/^[0-9a-f]{64}$/.test(envelope.signature)) return null;
      if (!timingSafeEqual(sign(envelope.payload), Buffer.from(envelope.signature, 'hex'))) return null;
      let value: unknown;
      try { value = JSON.parse(envelope.payload); } catch { return null; }
      if (!validInput(value) || canonical(value) !== envelope.payload) return null;
      return { ...value, provider: 'sandbox', eventId: 'sandbox:' + value.paymentId + ':' + value.outcome, fingerprint: createHash('sha256').update(envelope.payload).digest('hex') };
    },
  };
}

export function canApplyPaymentOutcome(status: string, outcome: PaymentOutcome): boolean {
  return (status === 'pending' && (outcome === 'succeeded' || outcome === 'failed' || outcome === 'cancelled'))
    || (status === 'succeeded' && outcome === 'refunded');
}
export function matchesSyntheticPayment(payment: { id: string; amountMinor: number; currency: string }, event: VerifiedSyntheticPaymentEvent): boolean {
  return event.provider === 'sandbox' && payment.id === event.paymentId && payment.amountMinor === event.amountMinor && payment.currency === event.currency;
}
