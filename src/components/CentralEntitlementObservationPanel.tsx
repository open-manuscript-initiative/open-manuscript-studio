import { useState } from 'react';
import { getCentralEntitlementObservation, type CentralEntitlementObservation } from '../services/centralAdminApi';
const translations = {
 en: { check:'Compare central access', checking:'Checking central access…', note:'Advisory comparison only; local access is unchanged.', unavailable:'Central service unavailable', eligible:'Central: eligible', denied:'Central: not eligible', match:'Matches local service access', differs:'Differs from local service access' },
 hu: { check:'Központi jogosultság összehasonlítása', checking:'Központi jogosultság ellenőrzése…', note:'Tájékoztató összehasonlítás; a helyi hozzáférés nem változik.', unavailable:'A központi szolgáltatás nem érhető el', eligible:'Központi: jogosult', denied:'Központi: nem jogosult', match:'Egyezik a helyi szolgáltatási jogosultsággal', differs:'Eltér a helyi szolgáltatási jogosultságtól' },
 de: { check:'Zentralen Zugang vergleichen', checking:'Zentraler Zugang wird geprüft…', note:'Nur Vergleich; lokaler Zugang bleibt unverändert.', unavailable:'Zentraler Dienst nicht verfügbar', eligible:'Zentral: berechtigt', denied:'Zentral: nicht berechtigt', match:'Stimmt mit lokalem Dienstzugang überein', differs:'Weicht vom lokalen Dienstzugang ab' },
} as const;
export function CentralEntitlementObservationPanel({ institutionId, locale, localEligible, localFeatures }: { institutionId: string; locale: string; localEligible: boolean; localFeatures: string[] }) {
 const copy = translations[locale.toLowerCase().split('-')[0] as keyof typeof translations] ?? translations.en;
 const [result,setResult] = useState<CentralEntitlementObservation | null>(null);
 const [busy,setBusy] = useState(false);
 async function check() {
   if (busy) return;
   setBusy(true); setResult(null);
   try { setResult(await getCentralEntitlementObservation(institutionId)); }
   catch { setResult({ status:'unavailable', features:[] }); }
   finally { setBusy(false); }
 }
 const matches = result && (result.status === 'eligible') === localEligible && result.features.length === localFeatures.length && result.features.every(feature => localFeatures.includes(feature));
 return <section>
   <small>{copy.note}</small>
   <button type="button" className="account-identity-action" disabled={busy} onClick={() => void check()}>{busy ? copy.checking : copy.check}</button>
   {result ? <p role="status">{result.status === 'unavailable' ? copy.unavailable : (result.status === 'eligible' ? copy.eligible : copy.denied) + ' · ' + (matches ? copy.match : copy.differs)}</p> : null}
 </section>;
}
