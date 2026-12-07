import { getCatalogSurface } from '../i18n/catalogSurface';
import { useEffect, useState, type FormEvent } from 'react';
import { getInstitutionUsage, saveInstitutionUsageLimit, type CentralInstitution, type InstitutionUsageMetric, type InstitutionUsageOverview } from '../services/centralAdminApi';

const translations = {
en: {title:'Monthly service usage',hint:'Advisory request counts only; no charges or access restrictions. Counts may be incomplete.',month:'UTC month',refresh:'Refresh usage',on:'Metering enabled',off:'Metering disabled; no new counts',loading:'Loading usage…',error:'Usage data or change could not be confirmed.',total:'Observed requests',eligible:'Eligible',ineligible:'Not eligible',unavailable:'Unavailable',limit:'Monthly advisory limit',none:'No limit',save:'Save limit',clear:'Clear limit',confirm:'Save this advisory limit? No charge or restriction is applied.',saved:'Limit saved.',readonly:'Past months are read-only.',names:{'institutional-administration':'Institution administration','institutional-api':'Institution API'},states:{unset:'No limit',below:'Below limit',reached:'Limit reached',exceeded:'Limit exceeded'}},
hu: {title:'Havi intézményi használat',hint:'Tájékoztató kérésszámok; nincs díj vagy hozzáférés-korlátozás. A mérés hiányos lehet.',month:'Hónap (UTC)',refresh:'Használat frissítése',on:'Mérés engedélyezve',off:'Mérés kikapcsolva; nincs új számlálás',loading:'Használati adatok betöltése…',error:'A használati adatok vagy a módosítás nem igazolható.',total:'Megfigyelt kérések',eligible:'Jogosult',ineligible:'Nem jogosult',unavailable:'Nem ellenőrizhető',limit:'Havi tájékoztató kvóta',none:'Nincs kvóta',save:'Kvóta mentése',clear:'Kvóta törlése',confirm:'Mented ezt a tájékoztató kvótát? Díj vagy korlátozás nem történik.',saved:'Kvóta mentve.',readonly:'A korábbi hónapok csak olvashatók.',names:{'institutional-administration':'Intézményi adminisztráció','institutional-api':'Intézményi API'},states:{unset:'Nincs kvóta',below:'Kvóta alatt',reached:'Kvóta elérve',exceeded:'Kvóta túllépve'}},
de: {title:'Monatliche Dienstnutzung',hint:'Informative Anfragezahlen; keine Gebühren oder Zugriffsbeschränkungen. Die Messung kann unvollständig sein.',month:'Monat (UTC)',refresh:'Nutzung aktualisieren',on:'Messung aktiviert',off:'Messung deaktiviert; keine neuen Zählungen',loading:'Nutzung wird geladen…',error:'Nutzungsdaten oder Änderung konnten nicht bestätigt werden.',total:'Beobachtete Anfragen',eligible:'Berechtigt',ineligible:'Nicht berechtigt',unavailable:'Nicht prüfbar',limit:'Monatliches Hinweiskontingent',none:'Kein Kontingent',save:'Kontingent speichern',clear:'Kontingent löschen',confirm:'Dieses Hinweiskontingent speichern? Keine Gebühr oder Einschränkung.',saved:'Kontingent gespeichert.',readonly:'Vergangene Monate sind schreibgeschützt.',names:{'institutional-administration':'Institutionelle Verwaltung','institutional-api':'Institutionelle API'},states:{unset:'Kein Kontingent',below:'Unter dem Kontingent',reached:'Kontingent erreicht',exceeded:'Kontingent überschritten'}}
} as const;
const monthNow = () => new Date().toISOString().slice(0,7);
export function CentralInstitutionUsage({ institution, locale }: { institution: CentralInstitution; locale: string }) {
  const copy = getCatalogSurface(locale, 'interface', 'centralInstitutionUsageTranslations') ?? translations[locale.toLowerCase().split('-')[0] as keyof typeof translations] ?? translations.en;
  const [month, setMonth] = useState(monthNow);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<InstitutionUsageOverview | null>(null);
  const [limits, setLimits] = useState<Partial<Record<InstitutionUsageMetric,string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const validMonth = /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month);
  useEffect(() => {
    if (!validMonth) return;
    let current = true;
    void getInstitutionUsage(institution.id, month).then(value => {
      if (!current) return;
      setData(value);
      setLimits(Object.fromEntries(value.metrics.map(item => [item.metric, item.limit === null ? '' : String(item.limit)])));
    }).catch(() => { if (current) { setError(true); setData(null); } });
    return () => { current = false; };
  }, [institution.id, month, revision, validMonth]);
  function reload() { setData(null); setRevision(value => value + 1); }
  async function save(event: FormEvent, metric: InstitutionUsageMetric, clear = false) {
    event.preventDefault();
    if (busy || !data || data.month !== month || month < monthNow()) return;
    const value = limits[metric] ?? '';
    if (!clear && (!/^[0-9]+$/.test(value) || Number(value) > 1000000000)) return;
    if (!window.confirm(copy.confirm + '\n' + institution.name + ' · ' + month + '\n' + copy.names[metric] + ': ' + (clear ? copy.none : value))) return;
    setBusy(true); setSaved(false); setError(false);
    try { await saveInstitutionUsageLimit(institution.id, month, metric, clear ? null : Number(value)); setSaved(true); }
    catch { setError(true); } finally { reload(); setBusy(false); }
  }
  return <section aria-label={copy.title} className="account-institutional-settings">
    <h4>{copy.title}</h4><p>{copy.hint}</p>
    <label>{copy.month}<input type="month" disabled={busy} value={month} onChange={event => { setData(null); setError(false); setSaved(false); setMonth(event.target.value); }} /></label>
    <button type="button" className="account-identity-action" disabled={busy || !validMonth} onClick={() => { setError(false); setSaved(false); reload(); }}>{copy.refresh}</button>
    {error ? <p role="alert">{copy.error}</p> : null}
    {saved ? <p role="status">{copy.saved}</p> : null}
    {!data && !error && validMonth ? <p role="status">{copy.loading}</p> : null}
    {data && data.month === month ? <>
      <p>{data.meteringEnabled ? copy.on : copy.off}</p>
      {month < monthNow() ? <p>{copy.readonly}</p> : null}
      {data.metrics.map(item => <article className="account-institution-card" key={item.metric}>
        <div className="account-institution-copy">
          <strong>{copy.names[item.metric]}</strong>
          <span>{copy.total}: {item.total}</span>
          <small>{copy.eligible}: {item.eligible} · {copy.ineligible}: {item.ineligible} · {copy.unavailable}: {item.unavailable}</small>
          <small>{copy.states[item.threshold]}{item.limit === null ? '' : ': ' + item.limit}</small>
          <form className="account-institution-form" onSubmit={event => void save(event,item.metric)}>
            <label>{copy.limit}<input type="number" min="0" max="1000000000" step="1" disabled={busy || month < monthNow()} value={limits[item.metric] ?? ''} onChange={event => setLimits(previous => ({...previous,[item.metric]:event.target.value}))} /></label>
            <button type="submit" className="account-primary" disabled={busy || month < monthNow() || !/^[0-9]+$/.test(limits[item.metric] ?? '') || Number(limits[item.metric]) > 1000000000}>{copy.save}</button>
            <button type="button" className="account-identity-action" disabled={busy || month < monthNow() || item.limit === null} onClick={event => void save(event,item.metric,true)}>{copy.clear}</button>
          </form>
        </div>
      </article>)}
    </> : null}
  </section>;
}
