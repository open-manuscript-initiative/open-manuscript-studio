import { getCatalogSurface } from '../i18n/catalogSurface';
import { useEffect, useState } from 'react';
import { getSubscriptionAccess, type SubscriptionAccessOverview, type CentralEntitlementObservation } from '../services/centralAdminApi';
import { OwnRenewalPanel } from './InstitutionRenewalPanel';
import { CentralEntitlementObservationPanel } from './CentralEntitlementObservationPanel';
import { InstitutionalServicePreview } from './InstitutionalServicePreview';

const translations = {
  en: { title: 'Institutional service access', personal: 'OMI Personal — always free', description: 'Authors and researchers can use personal authoring, research and document export without a subscription.', pilot: 'Pilot information only. Existing access is not restricted and no payment is requested.', loading: 'Checking institutional access…', error: 'Institutional access could not be checked. Personal functionality is unaffected.', empty: 'No explicitly approved institutional service grant.', eligible: 'Eligible', inactive: 'Not currently eligible', refresh: 'Refresh service access', labels: { 'managed-editorial': 'Managed editorial workflow', 'assignment-reporting': 'Assignment reporting', 'managed-prepress': 'Managed prepress', 'publisher-workflows': 'Publisher workflows', 'managed-storage': 'Managed storage', 'institutional-sso': 'Institutional single sign-on', 'institutional-administration': 'Institutional administration', 'institutional-api': 'Institutional API' } },
  hu: { title: 'Intézményi szolgáltatások', personal: 'OMI Personal — mindig ingyenes', description: 'A szerzők és kutatók előfizetés nélkül használhatják a személyes kéziratszerkesztést, kutatást és dokumentumexportot.', pilot: 'Tájékoztató próbaüzem. A meglévő hozzáférés nem korlátozott, fizetés nem szükséges.', loading: 'Intézményi hozzáférés ellenőrzése…', error: 'Az intézményi hozzáférés nem ellenőrizhető. A személyes funkciókat ez nem érinti.', empty: 'Nincs külön jóváhagyott intézményi szolgáltatási engedély.', eligible: 'Jogosult', inactive: 'Jelenleg nem jogosult', refresh: 'Szolgáltatási hozzáférés frissítése', labels: { 'managed-editorial': 'Menedzselt szerkesztőségi munkafolyamat', 'assignment-reporting': 'Feladatkimutatások', 'managed-prepress': 'Menedzselt nyomdai előkészítés', 'publisher-workflows': 'Kiadói munkafolyamatok', 'managed-storage': 'Menedzselt tárhely', 'institutional-sso': 'Intézményi egyszeri bejelentkezés', 'institutional-administration': 'Intézményi adminisztráció', 'institutional-api': 'Intézményi API' } },
  de: { title: 'Institutionelle Dienste', personal: 'OMI Personal — dauerhaft kostenlos', description: 'Autorinnen, Autoren und Forschende können persönliche Manuskriptarbeit, Forschung und Dokumentexport ohne Abonnement nutzen.', pilot: 'Pilotinformation. Bestehender Zugang bleibt unverändert; keine Zahlung erforderlich.', loading: 'Institutionellen Zugang prüfen…', error: 'Institutioneller Zugang konnte nicht geprüft werden. Persönliche Funktionen bleiben unverändert.', empty: 'Keine ausdrücklich genehmigte institutionelle Dienstfreigabe.', eligible: 'Berechtigt', inactive: 'Derzeit nicht berechtigt', refresh: 'Dienstzugang aktualisieren', labels: { 'managed-editorial': 'Betreuter Redaktionsworkflow', 'assignment-reporting': 'Aufgabenberichte', 'managed-prepress': 'Betreute Druckvorstufe', 'publisher-workflows': 'Verlagsworkflows', 'managed-storage': 'Betreuter Speicher', 'institutional-sso': 'Institutionelle Einmalanmeldung', 'institutional-administration': 'Institutionelle Verwaltung', 'institutional-api': 'Institutionelle API' } },
} as const;

export function SubscriptionAccessPanel({ locale }: { locale: string }) {
  const copy = getCatalogSurface(locale, 'interface', 'subscriptionAccessPanelTranslations') ?? translations[locale.split('-')[0] as keyof typeof translations] ?? translations.en;
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<SubscriptionAccessOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [observationBatch,setObservationBatch] = useState<{revision:number; results:Record<string,CentralEntitlementObservation | null>}>({revision:0,results:{}});
  useEffect(() => {
    let current = true;
    void getSubscriptionAccess().then(value => {
      if (current) { setData(value); setFailed(false); }
    }).catch(() => {
      if (current) { setData(null); setFailed(true); }
    });
    return () => { current = false; };
  }, [revision]);
  const refresh = () => { setObservationBatch(current=>({revision:current.revision+1,results:{}})); setData(null); setFailed(false); setRevision(value => value + 1); };
  return <section className="account-institutional-settings">
    <h3>{copy.title}</h3>
    <p><strong>{copy.personal}</strong></p><p>{copy.description}</p><small>{copy.pilot}</small>
    <div><button type="button" className="account-identity-action" onClick={refresh}>{copy.refresh}</button></div>
    {failed ? <p role="status">{copy.error}</p> : !data ? <p role="status">{copy.loading}</p> : data.institutions.length === 0 ? <p>{copy.empty}</p> : <div className="account-institution-list">
      {data.institutions.map(item => <article className="account-institution-card" key={item.institutionId}>
        <div className="account-institution-copy"><strong>{item.name}</strong><span>{item.planCode ?? '—'} · {item.eligible ? copy.eligible : copy.inactive}</span>
        {item.eligible && item.features.length > 0 ? <ul>{item.features.map(feature => <li key={feature}>{(copy.labels as Record<string, string>)[feature] ?? feature}</li>)}</ul> : null}{data.centralObservationEnabled ? <CentralEntitlementObservationPanel key={revision} institutionId={item.institutionId} locale={locale} localEligible={item.eligible} localFeatures={item.features} onObservation={result=>setObservationBatch(current=>current.revision===revision?{...current,results:{...current.results,[item.institutionId]:result}}:current)} /> : null}<OwnRenewalPanel item={item} locale={locale} refresh={refresh} /></div>
      </article>)}
    </div>}
    <InstitutionalServicePreview locale={locale} data={data} failed={failed} observations={observationBatch.revision===revision?observationBatch.results:{}} />
  </section>;
}
