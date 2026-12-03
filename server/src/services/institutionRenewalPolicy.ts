import type { SubscriptionSnapshot } from './subscriptionPolicy.js';
export const renewalIntervals = ['monthly','yearly'] as const;
const day = 86400000;
export function renewalNotice(subscription: SubscriptionSnapshot | null, now: Date) {
  if (!subscription) return null;
  const remaining = subscription.endsAt.getTime() - now.getTime();
  const status = !['trial','active'].includes(subscription.status) ? 'inactive' : remaining <= 0 ? 'expired' : now < subscription.startsAt ? 'upcoming' : remaining <= 7 * day ? 'expiring' : 'active';
  return { status, endsAt: subscription.endsAt.toISOString(), daysRemaining: Math.max(0, Math.ceil(remaining/day)) };
}
export function canRequestRenewal(input: {accountActive:boolean; institutionActive:boolean; explicitlyGranted:boolean; role:string; subscription:SubscriptionSnapshot|null}, now:Date):boolean {
  if (!input.accountActive || !input.institutionActive || !input.explicitlyGranted || input.role !== 'OWNER') return false;
  const notice = renewalNotice(input.subscription,now);
  return notice?.status === 'expiring' || notice?.status === 'expired';
}
