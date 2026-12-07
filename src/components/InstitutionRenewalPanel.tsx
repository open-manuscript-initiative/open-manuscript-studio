import { getCatalogSurface } from '../i18n/catalogSurface';
import { useEffect, useState } from 'react';
import { setInstitutionExpiryEmail, subscriptionPlans, requestInstitutionRenewal, getInstitutionRenewalRequest, closeInstitutionRenewalRequest, type SubscriptionPlan, type SubscriptionAccessOverview, type CentralInstitution, type RenewalRequest } from '../services/centralAdminApi';

const translations = {
en:{emailLabel:"Email expiry reminders",emailHint:"Allow generic expiry emails to your account address. No institution or payment information is included.",title:'Renewal request',hint:'Non-binding request only. No payment or automatic renewal.',ends:'Ends (UTC)',days:'Days remaining',plan:'Requested plan',interval:'Requested interval',monthly:'Monthly',yearly:'Yearly',send:'Request renewal',confirm:'Send a non-binding renewal request?',refresh:'Refresh renewal request',none:'No renewal request.',handled:'Mark handled',decline:'Decline request',close:'Close this request without changing the subscription?',error:'Request could not be confirmed. Refresh and retry.',loading:'Loading request…',states:{pending:'Pending',handled:'Handled',declined:'Declined'},notices:{upcoming:'Upcoming',active:'Active',expiring:'Expires soon',expired:'Expired',inactive:'Inactive'}},
hu:{emailLabel:"Lejárati e-mail-értesítések",emailHint:"Általános lejárati emlékeztető engedélyezése a fiók e-mail-címére. Intézményi vagy fizetési adatot nem tartalmaz.",title:'Megújítási igény',hint:'Nem kötelező érvényű igény. Nincs fizetés vagy automatikus megújítás.',ends:'Lejárat (UTC)',days:'Hátralévő napok',plan:'Igényelt csomag',interval:'Igényelt időszak',monthly:'Havi',yearly:'Éves',send:'Megújítás igénylése',confirm:'Elküldöd a nem kötelező érvényű megújítási igényt?',refresh:'Megújítási igény frissítése',none:'Nincs megújítási igény.',handled:'Kezeltként megjelölés',decline:'Igény elutasítása',close:'Lezárod az igényt az előfizetés módosítása nélkül?',error:'Az igény nem igazolható. Frissítsd az adatokat.',loading:'Igény betöltése…',states:{pending:'Függőben',handled:'Kezelve',declined:'Elutasítva'},notices:{upcoming:'Hamarosan indul',active:'Aktív',expiring:'Hamarosan lejár',expired:'Lejárt',inactive:'Inaktív'}},
de:{emailLabel:"Ablaufhinweise per E-Mail",emailHint:"Allgemeine Ablaufhinweise an die Konto-E-Mail erlauben. Keine Institutions- oder Zahlungsdaten.",title:'Verlängerungsanfrage',hint:'Unverbindliche Anfrage. Keine Zahlung oder automatische Verlängerung.',ends:'Ende (UTC)',days:'Verbleibende Tage',plan:'Gewünschter Tarif',interval:'Gewünschter Zeitraum',monthly:'Monatlich',yearly:'Jährlich',send:'Verlängerung anfragen',confirm:'Unverbindliche Verlängerungsanfrage senden?',refresh:'Anfrage aktualisieren',none:'Keine Verlängerungsanfrage.',handled:'Als bearbeitet markieren',decline:'Anfrage ablehnen',close:'Anfrage ohne Änderung des Abonnements schließen?',error:'Anfrage konnte nicht bestätigt werden. Bitte aktualisieren.',loading:'Anfrage wird geladen…',states:{pending:'Offen',handled:'Bearbeitet',declined:'Abgelehnt'},notices:{upcoming:'Bevorstehend',active:'Aktiv',expiring:'Läuft bald ab',expired:'Abgelaufen',inactive:'Inaktiv'}}
} as const;
const copyFor = (locale:string) => getCatalogSurface(locale, 'interface', 'institutionRenewalPanelTranslations') ?? translations[locale.toLowerCase().split('-')[0] as keyof typeof translations] ?? translations.en;
export function OwnRenewalPanel({item,locale,refresh}:{item:SubscriptionAccessOverview['institutions'][number];locale:string;refresh:()=>void}){
  const copy=copyFor(locale);
  const [plan,setPlan]=useState<SubscriptionPlan>(()=>subscriptionPlans.includes(item.planCode as SubscriptionPlan)?item.planCode as SubscriptionPlan:'journal');
  const [interval,setInterval]=useState<'monthly'|'yearly'>('monthly');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  async function toggleEmail(enabled:boolean){
    if(busy||!item.canManageExpiryEmail)return;
    setBusy(true);setError(false);
    try{await setInstitutionExpiryEmail(item.institutionId,enabled);refresh();}catch{setError(true);}finally{setBusy(false);}
  }
  async function send(){
    if(busy||!item.canRequestRenewal||item.renewalRequest?.status==='pending'||!window.confirm(copy.confirm+'\n'+item.name+' · '+plan+' · '+copy[interval]))return;
    setBusy(true);setError(false);
    try{await requestInstitutionRenewal(item.institutionId,plan,interval);refresh();}catch{setError(true);}finally{setBusy(false);}
  }
  return <section aria-label={copy.title}>
    {item.canManageExpiryEmail?<><label><input type="checkbox" checked={item.expiryEmailEnabled===true} disabled={busy} onChange={event=>void toggleEmail(event.target.checked)}/>{copy.emailLabel}</label><small>{copy.emailHint}</small></>:null}
    {item.notice?<p>{copy.notices[item.notice.status]} · {copy.ends}: {item.notice.endsAt} · {copy.days}: {item.notice.daysRemaining}</p>:null}
    {item.renewalRequest?<p>{copy.states[item.renewalRequest.status]} · {item.renewalRequest.planCode} · {copy[item.renewalRequest.billingInterval]}</p>:null}
    {item.canRequestRenewal&&item.renewalRequest?.status!=='pending'?<>
      <p>{copy.hint}</p>
      <label>{copy.plan}<select aria-label={copy.plan} disabled={busy} value={plan} onChange={event=>setPlan(event.target.value as SubscriptionPlan)}>{subscriptionPlans.map(value=><option key={value} value={value}>{value}</option>)}</select></label>
      <label>{copy.interval}<select aria-label={copy.interval} disabled={busy} value={interval} onChange={event=>setInterval(event.target.value as 'monthly'|'yearly')}><option value="monthly">{copy.monthly}</option><option value="yearly">{copy.yearly}</option></select></label>
      <button type="button" className="account-identity-action" disabled={busy} onClick={()=>void send()}>{copy.send}</button>
    </>:null}
    {error?<p role="alert">{copy.error}</p>:null}
  </section>;
}
export function CentralRenewalPanel({institution,locale}:{institution:CentralInstitution;locale:string}){
  const copy=copyFor(locale);
  const [data,setData]=useState<RenewalRequest|null|undefined>(undefined);
  const [revision,setRevision]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  useEffect(()=>{
    let current=true;
    void getInstitutionRenewalRequest(institution.id).then(result=>{if(current)setData(result.request);}).catch(()=>{if(current)setError(true);});
    return()=>{current=false;};
  },[institution.id,revision]);
  function reload(){setData(undefined);setRevision(value=>value+1);}
  async function close(status:'handled'|'declined'){
    if(busy||data?.status!=='pending'||!window.confirm(copy.close+'\n'+institution.name))return;
    setBusy(true);setError(false);
    try{await closeInstitutionRenewalRequest(institution.id,data.id,status);}catch{setError(true);}finally{reload();setBusy(false);}
  }
  return <section aria-label={copy.title} className="account-institutional-settings">
    <h4>{copy.title}</h4><p>{copy.hint}</p>
    <button type="button" className="account-identity-action" disabled={busy} onClick={()=>{setError(false);reload();}}>{copy.refresh}</button>
    {error?<p role="alert">{copy.error}</p>:null}
    {data===undefined&&!error?<p role="status">{copy.loading}</p>:data===null?<p>{copy.none}</p>:data?<><p>{copy.states[data.status]} · {data.planCode} · {copy[data.billingInterval]}</p><p>{copy.ends}: {data.subscriptionEndsAt}</p>
    {data.status==='pending'?<><button type="button" className="account-identity-action" disabled={busy} onClick={()=>void close('handled')}>{copy.handled}</button><button type="button" className="account-identity-action" disabled={busy} onClick={()=>void close('declined')}>{copy.decline}</button></>:null}</>:null}
  </section>;
}
