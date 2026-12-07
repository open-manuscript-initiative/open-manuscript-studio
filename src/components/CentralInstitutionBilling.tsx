import { getCatalogSurface } from '../i18n/catalogSurface';
import { useEffect, useState, type FormEvent } from 'react';
import { getInstitutionBilling, saveInstitutionBillingProfile, deleteInstitutionBillingProfile, createInstitutionBillingDraft, type CentralInstitution, type InstitutionBillingOverview, type InstitutionBillingProfileInput, type DraftPricedPlan, type DraftBillingInterval } from '../services/centralAdminApi';

const translations = {
en: {title:'Billing preparation',hint:'Internal draft prices only; no invoice, payment, tax calculation or subscription change.',profile:'Billing profile',legalName:'Legal name',billingEmail:'Billing email',countryCode:'Country code (2 letters)',postalCode:'Postal code',city:'City',addressLine:'Address',taxIdentifier:'Tax identifier (optional)',save:'Save billing profile',remove:'Delete billing profile',refresh:'Refresh billing',loading:'Loading billing data…',error:'The billing data or change could not be confirmed.',saved:'Change saved.',confirm:'Confirm this internal billing change?',draft:'Internal price estimate',plan:'Draft plan',interval:'Billing interval',monthly:'Monthly',yearly:'Yearly',start:'Start date (UTC)',create:'Create draft estimate',history:'Recent draft estimates (up to 50)',empty:'No draft estimates.',profileRequired:'Save a billing profile first.',enterprise:'Enterprise: separate quotation. Personal: free.',end:'Exclusive end',amount:'Indicative amount (tax not calculated)'},
hu: {title:'Számlázási előkészítés',hint:'Belső ártervezetek; nem számla, fizetés, adószámítás vagy előfizetés-módosítás.',profile:'Számlázási profil',legalName:'Hivatalos név',billingEmail:'Számlázási e-mail',countryCode:'Országkód (2 betű)',postalCode:'Irányítószám',city:'Település',addressLine:'Cím',taxIdentifier:'Adóazonosító (opcionális)',save:'Számlázási profil mentése',remove:'Számlázási profil törlése',refresh:'Számlázási adatok frissítése',loading:'Számlázási adatok betöltése…',error:'Az adatok vagy a módosítás nem igazolható.',saved:'Módosítás mentve.',confirm:'Jóváhagyod ezt a belső számlázási módosítást?',draft:'Belső díjtervezet',plan:'Díjtervezet csomagja',interval:'Számlázási időszak',monthly:'Havi',yearly:'Éves',start:'Kezdőnap (UTC)',create:'Díjtervezet létrehozása',history:'Legutóbbi díjtervezetek (legfeljebb 50)',empty:'Nincs díjtervezet.',profileRequired:'Először mentsd a számlázási profilt.',enterprise:'Enterprise: egyedi ajánlat. Personal: ingyenes.',end:'Kizáró zárónap',amount:'Tájékoztató összeg (adó nincs kiszámítva)'},
de: {title:'Abrechnungsvorbereitung',hint:'Nur interne Preisentwürfe; keine Rechnung, Zahlung, Steuerberechnung oder Abonnementänderung.',profile:'Abrechnungsprofil',legalName:'Offizieller Name',billingEmail:'Rechnungs-E-Mail',countryCode:'Ländercode (2 Buchstaben)',postalCode:'Postleitzahl',city:'Ort',addressLine:'Adresse',taxIdentifier:'Steuerkennung (optional)',save:'Abrechnungsprofil speichern',remove:'Abrechnungsprofil löschen',refresh:'Abrechnungsdaten aktualisieren',loading:'Abrechnungsdaten werden geladen…',error:'Daten oder Änderung konnten nicht bestätigt werden.',saved:'Änderung gespeichert.',confirm:'Diese interne Abrechnungsänderung bestätigen?',draft:'Interner Preisentwurf',plan:'Entwurfstarif',interval:'Abrechnungsintervall',monthly:'Monatlich',yearly:'Jährlich',start:'Startdatum (UTC)',create:'Preisentwurf erstellen',history:'Letzte Preisentwürfe (bis zu 50)',empty:'Keine Preisentwürfe.',profileRequired:'Zuerst ein Abrechnungsprofil speichern.',enterprise:'Enterprise: separates Angebot. Personal: kostenlos.',end:'Exklusives Enddatum',amount:'Richtbetrag (Steuer nicht berechnet)'},
} as const;
const empty = (): InstitutionBillingProfileInput => ({legalName:'',billingEmail:'',countryCode:'',postalCode:'',city:'',addressLine:'',taxIdentifier:null});
const fields = ['legalName','billingEmail','countryCode','postalCode','city','addressLine','taxIdentifier'] as const;
const lengths = {legalName:300,billingEmail:320,countryCode:2,postalCode:32,city:150,addressLine:300,taxIdentifier:100};
const plans = ['journal','publisher','institutional'] as const;
const planNames = {journal:'Journal',publisher:'Publisher',institutional:'Institutional'} as const;

export function CentralInstitutionBilling({institution,locale}:{institution:CentralInstitution;locale:string}) {
  const copy = getCatalogSurface(locale, 'interface', 'centralInstitutionBillingTranslations') ?? translations[locale.toLowerCase().split('-')[0] as keyof typeof translations] ?? translations.en;
  const [data,setData] = useState<InstitutionBillingOverview|null>(null);
  const [profile,setProfile] = useState<InstitutionBillingProfileInput>(empty);
  const [plan,setPlan] = useState<DraftPricedPlan>('journal');
  const [interval,setInterval] = useState<DraftBillingInterval>('monthly');
  const [start,setStart] = useState(() => new Date().toISOString().slice(0,10));
  const [revision,setRevision] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  const [saved,setSaved] = useState(false);
  useEffect(() => {
    let current = true;
    void getInstitutionBilling(institution.id).then(result => {
      if (!current) return;
      setData(result);
      const source = result.profile;
      // Strip server metadata before sending the strict profile schema back.
      setProfile(source ? { legalName:source.legalName,billingEmail:source.billingEmail,countryCode:source.countryCode,postalCode:source.postalCode,city:source.city,addressLine:source.addressLine,taxIdentifier:source.taxIdentifier } : empty());
    }).catch(() => { if (current) {setError(true);setData(null);} });
    return () => {current=false;};
  },[institution.id,revision]);
  function reload(){setData(null);setRevision(value=>value+1);}
  async function change(operation:()=>Promise<void>){
    if (busy || !data || !window.confirm(copy.confirm+'\n'+institution.name)) return;
    setBusy(true);setSaved(false);setError(false);
    try {await operation();setSaved(true);} catch {setError(true);} finally {reload();setBusy(false);}
  }
  function save(event:FormEvent){
    event.preventDefault();
    void change(()=>saveInstitutionBillingProfile(institution.id,{...profile,countryCode:profile.countryCode.trim().toUpperCase(),taxIdentifier:profile.taxIdentifier?.trim() || null}));
  }
  function create(event:FormEvent){
    event.preventDefault();
    if (!data?.profile || institution.status!=='ACTIVE' || !start) return;
    void change(()=>createInstitutionBillingDraft(institution.id,{planCode:plan,billingInterval:interval,periodStart:start}));
  }
  const money = (minor:number) => new Intl.NumberFormat(locale,{style:'currency',currency:'EUR'}).format(minor/100);
  return <section aria-label={copy.title} className="account-institutional-settings">
    <h4>{copy.title}</h4><p>{copy.hint}</p>
    <button className="account-identity-action" type="button" disabled={busy} onClick={()=>{setError(false);setSaved(false);reload();}}>{copy.refresh}</button>
    {error?<p role="alert">{copy.error}</p>:null}{saved?<p role="status">{copy.saved}</p>:null}
    {!data&&!error?<p role="status">{copy.loading}</p>:null}
    {data?<>
      <h4>{copy.profile}</h4>
      <form className="account-institution-form" onSubmit={save}>
        {fields.map(field=><label key={field}>{copy[field]}<input type={field==='billingEmail'?'email':'text'} required={field!=='taxIdentifier'} maxLength={lengths[field]} pattern={field==='countryCode'?'[A-Za-z]{2}':undefined} disabled={busy} value={profile[field]??''} onChange={event=>setProfile(previous=>({...previous,[field]:event.target.value}))}/></label>)}
        <button type="submit" className="account-primary" disabled={busy}>{copy.save}</button>
        <button type="button" className="account-identity-action" disabled={busy||!data.profile} onClick={()=>void change(()=>deleteInstitutionBillingProfile(institution.id))}>{copy.remove}</button>
      </form>
      <h4>{copy.draft}</h4><p>{copy.enterprise}</p>
      {!data.profile?<p>{copy.profileRequired}</p>:null}
      <form className="account-institution-form" onSubmit={create}>
        <label>{copy.plan}<select aria-label={copy.plan} disabled={busy} value={plan} onChange={event=>setPlan(event.target.value as DraftPricedPlan)}>{plans.map(value=><option key={value} value={value}>{planNames[value]}</option>)}</select></label>
        <label>{copy.interval}<select aria-label={copy.interval} disabled={busy} value={interval} onChange={event=>setInterval(event.target.value as DraftBillingInterval)}><option value="monthly">{copy.monthly}</option><option value="yearly">{copy.yearly}</option></select></label>
        <label>{copy.start}<input required type="date" disabled={busy} value={start} onChange={event=>setStart(event.target.value)}/></label>
        <p>{copy.amount}: {money(data.catalogue[plan][interval])}</p>
        <button className="account-primary" type="submit" disabled={busy||!data.profile||!start||institution.status!=='ACTIVE'}>{copy.create}</button>
      </form>
      <h4>{copy.history}</h4>
      {data.drafts.length===0?<p>{copy.empty}</p>:data.drafts.map(item=><article key={item.id} className="account-institution-card"><div className="account-institution-copy"><strong>{planNames[item.planCode]} · {money(item.amountMinor)}</strong><small>{item.periodStart} — {item.periodEnd} ({copy.end})</small><small>{item.catalogueVersion} · {copy.draft}</small></div></article>)}
    </>:null}
  </section>;
}
