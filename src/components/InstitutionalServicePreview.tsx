import { useState } from 'react';
import { NativeEditorialDecisionPreview } from './NativeEditorialWorkflowPanel';
import { PrintProductionWorkspacePreview } from './PrintProductionFields';
import { IssuePublishingWorkspacePreview } from './IssuePdfReviewFields';
import { AssignmentReportingWorkspacePreview } from './AssignmentRows';
import { CheckCircle, Clock, Lock, AlertCircle } from 'lucide-react';
import { servicePreviewCatalogue, servicePreviewState, type ServicePreviewFeature, type ServicePreviewState } from '../model/servicePreview';
import { subscriptionPlans, type SubscriptionPlan, type SubscriptionAccessOverview, type CentralEntitlementObservation } from '../services/centralAdminApi';

type ServiceExample = { title: string; description: string; fields: readonly [string, string][]; actions: readonly string[] };
type PreviewCopy = {
  title: string; description: string; planFilter: string; allPlans: string; scope: string; noScope: string; sample: string; minimum: string; safety: string;
  states: Record<ServicePreviewState, string>; services: Record<ServicePreviewFeature, ServiceExample>;
};
const copies: Record<string, PreviewCopy> = {
 en: {
  title:'Explore institutional services', description:'Open every managed service preview, even without a subscription. The status refers only to the selected institution’s hosted service entitlement.',
  planFilter:'Show services included in',allPlans:'All plans',scope:'Institution for service status',noScope:'Preview without an institution',sample:'Illustrative sample — not real institution data',minimum:'Available from',safety:'This sample workspace is read-only, even for eligible accounts. Existing working tools and their permissions are unchanged.',
  states:{loading:'Checking',unavailable:'Cannot verify',inactive:'Not active',expired:'Expired',upcoming:'Not started', 'higher-plan':'Higher plan required',trial:'Trial',active:'Eligible (pilot)'},
  services:{
   'managed-editorial':{title:'Managed editorial workflow',description:'Follow a sample manuscript from reviewer assignment through revision requests and editorial decisions.',fields:[['Manuscript','Sample article'],['Editorial stage','Peer review'],['Review model','Double-blind']],actions:['Assign editor','Invite reviewer','Move to next stage']},
   'assignment-reporting':{title:'Assignment reporting',description:'See who is assigned to a sample article, the status of each assignment and the language pair for translation.',fields:[['Issue','Sample issue'],['Completed assignments','8'],['Pending assignments','2']],actions:['Open assignment','Export report']},
   'managed-prepress':{title:'Managed prepress',description:'Inspect the PDF/X target, ICC profile, bleed and preflight settings for a sample print job.',fields:[['Publication','Sample issue'],['Output','PDF/X-4'],['Colour profile','FOGRA51']],actions:['Generate print PDF','Validate print output']},
   'publisher-workflows':{title:'Publisher workflows',description:'Review the first and last PDF pages of two articles before extracting individual PDFs from an issue.',fields:[['Publication','Sample journal'],['Issue','1 / 2026'],['Publication stage','Preparation']],actions:['Prepare issue','Publish issue']},
   'managed-storage':{title:'Managed storage',description:'Explore hosted institutional storage and capacity management.',fields:[['Workspace','Sample institution'],['Storage used','2 GB'],['Capacity','10 GB']],actions:['Upload file','Manage capacity']},
   'institutional-sso':{title:'Institutional single sign-on',description:'Explore institution-managed identity provider configuration.',fields:[['Provider','Sample OIDC provider'],['Connection','Not configured'],['Domain','example.test']],actions:['Configure provider','Test connection']},
   'institutional-administration':{title:'Institutional administration',description:'Explore approved membership and institutional service administration.',fields:[['Institution','Sample institution'],['Members','12'],['Service grants','5']],actions:['Invite member','Manage service grant']},
   'institutional-api':{title:'Institutional API',description:'Explore scoped institutional integration credentials without creating a real key.',fields:[['Integration','Sample integration'],['Scope','members:read'],['Credential','Not generated']],actions:['Create credential','Revoke credential']},
  }
 },
 hu: {
  title:'Intézményi szolgáltatások bemutatója',description:'Előfizetés nélkül is minden menedzselt szolgáltatás bemutatója megnyitható. Az állapot kizárólag a kiválasztott intézmény központi szolgáltatási jogosultságára vonatkozik.',
  planFilter:'Csomag szolgáltatásai',allPlans:'Minden csomag',scope:'Intézmény a szolgáltatási állapothoz',noScope:'Bemutató intézmény nélkül',sample:'Szemléltető minta — nem valódi intézményi adatok',minimum:'Elérhető ettől a csomagtól:',safety:'A mintamunkaterület jogosultság esetén is csak olvasható. A meglévő működő eszközök és jogosultságaik nem változnak.',
  states:{loading:'Ellenőrzés',unavailable:'Nem ellenőrizhető',inactive:'Nem aktív',expired:'Lejárt',upcoming:'Még nem indult el','higher-plan':'Magasabb csomag szükséges',trial:'Próbaidőszak',active:'Jogosult (próbaüzem)'},
  services:{
   'managed-editorial':{title:'Menedzselt szerkesztőségi munkafolyamat',description:'Egy mintakéziraton követheted a lektor kijelölését, a javítás kérését és a szerkesztői döntést.',fields:[['Kézirat','Mintatanulmány'],['Szerkesztési szakasz','Lektorálás'],['Lektorálás típusa','Kettős vak']],actions:['Szerkesztő kijelölése','Lektor meghívása','Tovább a következő szakaszba']},
   'assignment-reporting':{title:'Feladatkimutatások',description:'Egy mintacikknél láthatod a lektorok és a fordító megbízását, a feladatok állapotát és a fordítás nyelvpárját.',fields:[['Lapszám','Minta lapszám'],['Elvégzett feladatok','8'],['Függő feladatok','2']],actions:['Feladat megnyitása','Kimutatás exportálása']},
   'managed-prepress':{title:'Menedzselt nyomdai előkészítés',description:'Egy nyomdai mintafeladatban megtekintheted a PDF/X-célformátumot, az ICC-profilt, a kifutót és a nyomdai előellenőrzés beállításait.',fields:[['Kiadvány','Minta lapszám'],['Kimenet','PDF/X-4'],['Színprofil','FOGRA51']],actions:['Nyomdai PDF készítése','Nyomdai kimenet ellenőrzése']},
   'publisher-workflows':{title:'Kiadói munkafolyamatok',description:'Megnézheted, hogyan ellenőrizhető két tanulmány első és utolsó PDF-oldala, mielőtt a lapszámból külön cikk-PDF készül.',fields:[['Kiadvány','Minta folyóirat'],['Lapszám','1 / 2026'],['Kiadási szakasz','Előkészítés']],actions:['Lapszám előkészítése','Lapszám közzététele']},
   'managed-storage':{title:'Menedzselt intézményi tárhely',description:'Központi intézményi tárhely és kapacitáskezelés áttekintése.',fields:[['Munkaterület','Minta intézmény'],['Felhasznált tárhely','2 GB'],['Kapacitás','10 GB']],actions:['Fájl feltöltése','Kapacitás kezelése']},
   'institutional-sso':{title:'Intézményi egyszeri bejelentkezés',description:'Intézményi identitásszolgáltató konfigurációjának bemutatása.',fields:[['Szolgáltató','Minta OIDC-szolgáltató'],['Kapcsolat','Nincs beállítva'],['Domain','example.test']],actions:['Szolgáltató beállítása','Kapcsolat tesztelése']},
   'institutional-administration':{title:'Intézményi adminisztráció',description:'Jóváhagyott tagságok és szolgáltatási jogosultságok intézményi kezelése.',fields:[['Intézmény','Minta intézmény'],['Tagok','12'],['Szolgáltatási engedélyek','5']],actions:['Tag meghívása','Jogosultság kezelése']},
   'institutional-api':{title:'Intézményi API',description:'Intézményi integrációk korlátozott hatókörű hozzáféréseinek bemutatása valódi kulcs létrehozása nélkül.',fields:[['Integráció','Minta integráció'],['Hatókör','members:read'],['Hozzáférési kulcs','Nincs létrehozva']],actions:['Kulcs létrehozása','Kulcs visszavonása']},
  }
 },
 de: {
  title:'Institutionelle Dienste entdecken',description:'Jede Vorschau ist auch ohne Abonnement zugänglich. Der Status gilt nur für die betreuten Dienste der ausgewählten Institution.',
  planFilter:'Dienste im Tarif anzeigen',allPlans:'Alle Tarife',scope:'Institution für Dienststatus',noScope:'Vorschau ohne Institution',sample:'Illustratives Beispiel — keine echten Institutionsdaten',minimum:'Verfügbar ab',safety:'Der Beispielarbeitsbereich ist auch bei Berechtigung schreibgeschützt. Bestehende Werkzeuge und Berechtigungen bleiben unverändert.',
  states:{loading:'Wird geprüft',unavailable:'Nicht überprüfbar',inactive:'Nicht aktiv',expired:'Abgelaufen',upcoming:'Noch nicht begonnen','higher-plan':'Höherer Tarif erforderlich',trial:'Testphase',active:'Berechtigt (Pilot)'},
  services:{
   'managed-editorial':{title:'Betreuter Redaktionsworkflow',description:'Verfolgen Sie an einem Beispielmanuskript die Zuweisung eines Gutachtens, Überarbeitungsanfragen und redaktionelle Entscheidungen.',fields:[['Manuskript','Beispielartikel'],['Redaktionsphase','Begutachtung'],['Begutachtungsmodell','Doppelblind']],actions:['Redaktion zuweisen','Gutachter einladen','Nächste Phase']},
   'assignment-reporting':{title:'Aufgabenberichte',description:'Sehen Sie an einem Beispielbeitrag die zugewiesenen Personen, den Bearbeitungsstand und das Sprachenpaar der Übersetzung.',fields:[['Ausgabe','Beispielausgabe'],['Erledigte Aufgaben','8'],['Offene Aufgaben','2']],actions:['Aufgabe öffnen','Bericht exportieren']},
   'managed-prepress':{title:'Betreute Druckvorstufe',description:'Prüfen Sie PDF/X-Zielformat, ICC-Profil, Beschnitt und Preflight-Einstellungen an einem Beispieldruckauftrag.',fields:[['Publikation','Beispielausgabe'],['Ausgabeformat','PDF/X-4'],['Farbprofil','FOGRA51']],actions:['Druck-PDF erstellen','Druckausgabe prüfen']},
   'publisher-workflows':{title:'Verlagsworkflows',description:'Prüfen Sie die erste und letzte PDF-Seite zweier Beiträge, bevor einzelne Beitrags-PDFs aus einer Ausgabe erstellt werden.',fields:[['Publikation','Beispielzeitschrift'],['Ausgabe','1 / 2026'],['Publikationsphase','Vorbereitung']],actions:['Ausgabe vorbereiten','Ausgabe veröffentlichen']},
   'managed-storage':{title:'Betreuter institutioneller Speicher',description:'Zentralen Speicher und Kapazitätsverwaltung kennenlernen.',fields:[['Arbeitsbereich','Beispielinstitution'],['Belegter Speicher','2 GB'],['Kapazität','10 GB']],actions:['Datei hochladen','Kapazität verwalten']},
   'institutional-sso':{title:'Institutionelle Einmalanmeldung',description:'Konfiguration institutioneller Identitätsanbieter kennenlernen.',fields:[['Anbieter','Beispiel-OIDC-Anbieter'],['Verbindung','Nicht eingerichtet'],['Domain','example.test']],actions:['Anbieter konfigurieren','Verbindung testen']},
   'institutional-administration':{title:'Institutionelle Verwaltung',description:'Genehmigte Mitgliedschaften und Dienstfreigaben verwalten.',fields:[['Institution','Beispielinstitution'],['Mitglieder','12'],['Dienstfreigaben','5']],actions:['Mitglied einladen','Freigabe verwalten']},
   'institutional-api':{title:'Institutionelle API',description:'Berechtigungsbegrenzte Integrationen ohne echte Schlüssel kennenlernen.',fields:[['Integration','Beispielintegration'],['Berechtigung','members:read'],['Schlüssel','Nicht erstellt']],actions:['Schlüssel erstellen','Schlüssel widerrufen']},
  }
 }
};
const planNames={journal:'Journal',publisher:'Publisher',institutional:'Institutional',enterprise:'Enterprise'} as const;

export function InstitutionalServicePreview({locale,data,failed,observations={}}:{locale:string;data:SubscriptionAccessOverview|null;failed:boolean;observations?:Record<string,CentralEntitlementObservation|null>}) {
 const copy=copies[locale.toLowerCase().split('-')[0] ?? 'en'] ?? copies.en!;
 const [selection,setSelection]=useState<string|null>(null);
 const [planFilter, setPlanFilter] = useState<SubscriptionPlan | ''>('');
 const visibleServices = planFilter
   ? servicePreviewCatalogue.filter(({ minimumPlan }) => subscriptionPlans.indexOf(minimumPlan) <= subscriptionPlans.indexOf(planFilter))
   : servicePreviewCatalogue;
 const institutions=data?.institutions ?? [];
 // Never combine features across institutions. An explicitly selected missing institution falls back to the neutral preview.
 const selectedId=selection===null&&institutions.length===1 ? institutions[0]?.institutionId ?? '' : selection ?? '';
 const access=institutions.find(item=>item.institutionId===selectedId) ?? null;
 const phase=failed?'unavailable':data?'ready':'loading';
 const observed=access&&data?.centralObservationEnabled?observations[access.institutionId]:null;
 const freeCopy=({en:{free:'Central: complimentary access (advisory)',label:'Last central comparison; local status is unchanged.'},hu:{free:'Központi: díjmentes hozzáférés (tájékoztató)',label:'Legutóbbi központi összehasonlítás; a helyi állapot nem változik.'},de:{free:'Zentral: kostenloser Zugang (informativ)',label:'Letzter zentraler Vergleich; lokaler Status bleibt unverändert.'}} as Record<string,{free:string;label:string}>)[locale.toLowerCase().split('-')[0] ?? 'en'] ?? {free:'Central: complimentary access (advisory)',label:'Last central comparison; local status is unchanged.'};
 return <section className="account-service-preview" aria-label={copy.title}>
  <h4>{copy.title}</h4>
  <p>{copy.description}</p>
  {institutions.length>0?<label className="account-service-preview-scope">{copy.scope}<select value={access?.institutionId ?? ''} onChange={event=>setSelection(event.target.value)}><option value="">{copy.noScope}</option>{institutions.map(item=><option key={item.institutionId} value={item.institutionId}>{item.name}</option>)}</select></label>:null}
  <p className="account-service-preview-note">{copy.safety}</p>
  <label className="account-service-preview-scope">{copy.planFilter}
    <select value={planFilter} onChange={event => setPlanFilter(subscriptionPlans.find(plan => plan === event.target.value) ?? '')}>
      <option value="">{copy.allPlans}</option>
      {subscriptionPlans.map(plan => <option key={plan} value={plan}>{planNames[plan]}</option>)}
    </select>
  </label>
  {visibleServices.map(({feature,minimumPlan})=>{
   const example=copy.services[feature],state=servicePreviewState(feature,access,phase);
   const complimentary=observed?.status==='eligible'&&observed.complimentaryFeatures?.includes(feature)&&observed.features.includes(feature);
   const Icon=state==='active'?CheckCircle:state==='trial'||state==='upcoming'||state==='expired'?Clock:state==='unavailable'||state==='loading'?AlertCircle:Lock;
   return <details className="account-service-preview-item" key={feature} data-service-feature={feature} data-service-state={state}>
    <summary><span className="account-service-preview-title">{example.title}<small>{copy.minimum} {planNames[minimumPlan]}</small></span><span className="account-service-preview-status"><Icon size={16} aria-hidden="true"/>{copy.states[state]}</span>{complimentary?<span className="account-service-preview-complimentary" title={freeCopy.label} data-central-complimentary="true"><CheckCircle size={16} aria-hidden="true"/>{freeCopy.free}</span>:null}</summary>
    <div className="account-service-preview-body">
     <p>{example.description}</p><strong className="account-service-preview-sample">{copy.sample}</strong>
     {feature === 'managed-editorial' ? <NativeEditorialDecisionPreview locale={locale} /> : feature === 'managed-prepress' ? <PrintProductionWorkspacePreview locale={locale} /> : feature === 'publisher-workflows' ? <IssuePublishingWorkspacePreview locale={locale}/> : feature === 'assignment-reporting' ? <AssignmentReportingWorkspacePreview locale={locale}/> : <>
     <dl>{example.fields.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
     <div className="account-service-preview-actions">{example.actions.map(action=><button type="button" className="account-identity-action" key={action} disabled>{action}</button>)}</div>
     </>}
    </div>
   </details>;
  })}
 </section>;
}
