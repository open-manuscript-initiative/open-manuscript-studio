import type { SubscriptionSnapshot } from './subscriptionPolicy.js';
export function expiryMailStage(sub: SubscriptionSnapshot | null, now: Date): 'expiring' | 'expired' | null {
  if (!sub || !['trial','active'].includes(sub.status) || now < sub.startsAt) return null;
  const delta = sub.endsAt.getTime()-now.getTime();
  return delta > 0 && delta <= 7*86400000 ? 'expiring' : delta <= 0 && delta > -7*86400000 ? 'expired' : null;
}
function unsafeHeader(value: string): boolean {
  return Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
}
export function formatExpiryMail(to:string, from:string, locale:string):string {
  // Plain ASCII envelope recipient, no line breaks or sendmail option injection.
  if (!/^[A-Za-z0-9][A-Za-z0-9._+%-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(to) || to.length>320 || unsafeHeader(to) || unsafeHeader(from)) throw new Error('Invalid mail headers');
  const lang=locale.toLowerCase().split('-')[0];
  const body=lang==='hu'?'Az egyik intézményi szolgáltatás érvényességi ideje hamarosan lejárhat vagy lejárt. Ellenőrizze a saját Studio-profilját. Ez az üzenet nem fizetési felszólítás. Az OMI Personal ingyenes marad.':lang==='de'?'Ein institutioneller Dienst läuft möglicherweise bald ab oder ist abgelaufen. Bitte prüfen Sie Ihr Studio-Profil. Dies ist keine Zahlungsaufforderung. OMI Personal bleibt kostenlos.':'An institutional service may be expiring soon or may have expired. Please check your Studio profile. This is not a payment request. OMI Personal remains free.';
  return ['From: '+from,'To: '+to,'Subject: OMI Studio - service reminder','MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',Buffer.from(body,'utf8').toString('base64').match(/.{1,76}/g)?.join('\r\n')??'',''].join('\r\n');
}
