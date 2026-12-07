import { getCatalogSurface } from '../i18n/catalogSurface';
import {useEffect,useState} from 'react';
import {getCentralSubscriptionOverview,type SubscriptionOverviewRow} from '../services/centralAdminApi';
const translations={
en:{title:'Subscription overview',refresh:'Refresh overview',next:'Next page',first:'First page',loading:'Loading…',error:'Overview unavailable.',empty:'No institutions.',none:'No subscription',trial:'Trial used',pending:'Renewal pending',disabled:'Institution disabled',states:{upcoming:'Upcoming',active:'Active',expiring:'Expires soon',expired:'Expired',inactive:'Inactive'}},
hu:{title:'Előfizetések áttekintése',refresh:'Áttekintés frissítése',next:'Következő oldal',first:'Első oldal',loading:'Betöltés…',error:'Az áttekintés nem érhető el.',empty:'Nincs intézmény.',none:'Nincs előfizetés',trial:'Próbaidőszak felhasználva',pending:'Megújítás függőben',disabled:'Inaktív intézmény',states:{upcoming:'Hamarosan indul',active:'Aktív',expiring:'Hamarosan lejár',expired:'Lejárt',inactive:'Inaktív'}},
de:{title:'Abonnementübersicht',refresh:'Übersicht aktualisieren',next:'Nächste Seite',first:'Erste Seite',loading:'Wird geladen…',error:'Übersicht nicht verfügbar.',empty:'Keine Institutionen.',none:'Kein Abonnement',trial:'Testphase genutzt',pending:'Verlängerung offen',disabled:'Institution deaktiviert',states:{upcoming:'Bevorstehend',active:'Aktiv',expiring:'Läuft bald ab',expired:'Abgelaufen',inactive:'Inaktiv'}}
} as const;
export function CentralSubscriptionOverview({locale}:{locale:string}){
 const copy=getCatalogSurface(locale, 'interface', 'centralSubscriptionOverviewTranslations') ?? translations[locale.toLowerCase().split('-')[0] as keyof typeof translations]??translations.en;
 const [rows,setRows]=useState<SubscriptionOverviewRow[]|null>(null);
 const [after,setAfter]=useState<string|undefined>();
 const [next,setNext]=useState<string|null>(null);
 const [revision,setRevision]=useState(0);
 const [error,setError]=useState(false);
 useEffect(()=>{let current=true;void getCentralSubscriptionOverview(after).then(value=>{if(current){setRows(value.rows);setNext(value.nextCursor);}}).catch(()=>{if(current)setError(true);});return()=>{current=false;};},[after,revision]);
 function reload(cursor?:string){setRows(null);setNext(null);setError(false);setAfter(cursor);setRevision(value=>value+1);}
 return <section aria-label={copy.title} className="account-institutional-settings">
 <h3>{copy.title}</h3><button type="button" className="account-identity-action" onClick={()=>reload()}>{copy.refresh}</button>
 {error?<p role="alert">{copy.error}</p>:!rows?<p role="status">{copy.loading}</p>:rows.length===0?<p>{copy.empty}</p>:rows.map(row=><article key={row.institutionId} className="account-institution-card"><div className="account-institution-copy"><strong>{row.name}</strong><small>{row.planCode??copy.none} · {row.notice?copy.states[row.notice.status]:copy.none}{row.notice?' · '+row.notice.endsAt:''}</small><small>{[!row.institutionActive?copy.disabled:'',row.trialUsed?copy.trial:'',row.renewalPending?copy.pending:''].filter(Boolean).join(' · ')}</small></div></article>)}
 {after?<button type="button" className="account-identity-action" onClick={()=>reload()}>{copy.first}</button>:null}{next?<button type="button" className="account-identity-action" onClick={()=>reload(next)}>{copy.next}</button>:null}
 </section>;
}
