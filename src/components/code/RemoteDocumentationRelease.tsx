import { useLayoutEffect, useRef, useState } from 'react';
import { github, type Repository, type CoordinatedDraft } from '../../integrations/github/client';
import type { StoreZipEntry } from '../../services/simpleZip';
import { nativeDocumentationFile } from './nativeDocumentation';

export function RemoteDocumentationRelease({ locale, entries, version, check, approved }: {
  locale: string; entries: StoreZipEntry[]; version: string; check: () => void; approved: boolean;
}) {
  const copy = locale.startsWith('hu') ? {
    title: 'Összehangolt GitHub-kiadás', repo:'Meglévő GitHub-tár', token:'Hozzáférési token (csak erre a munkamenetre)', connect:'Cél ellenőrzése', draft:'Kiadási piszkozat létrehozása', publish:'Kiadás közzététele', public:'Nyilvános tár', private:'Privát tár', review:'A felsorolt fájlok teljes tartalmát jóváhagyom a kiválasztott távoli tárhoz.', confirm:'Jóváhagyom a tag és a kiadás közzétételét. Ez értesítéseket és távoli munkafolyamatokat indíthat.', hint:'A forrás és a dokumentáció egy önálló, pontosan ellenőrzött Git-pillanatképben lesz. Nem módosít ágakat vagy létező tageket. A GitHub forrásarchívuma ezt a pillanatképet tartalmazza.', native:'Natív bekezdéseket tartalmazó kiadás csak privát tárba küldhető.', error:'A művelet nem igazolható. Ellenőrizd a távoli kiadásokat és tageket, mielőtt újra próbálkozol; részleges távoli állapot maradhatott.', inspect:'Kiadások ellenőrzése a GitHubon', done:'Közzétett kiadás', draftReady:'Piszkozat elkészült', status:'Folyamatban…',
  } : locale.startsWith('de') ? {
    title:'Koordinierter GitHub-Release',repo:'Vorhandenes GitHub-Repository',token:'Zugriffstoken (nur diese Sitzung)',connect:'Ziel prüfen',draft:'Release-Entwurf erstellen',publish:'Release veröffentlichen',public:'Öffentliches Repository',private:'Privates Repository',review:'Alle aufgeführten Dateiinhalte für dieses Remote-Repository genehmigen.',confirm:'Tag und Veröffentlichung genehmigen. Benachrichtigungen und Remote-Workflows können ausgelöst werden.',hint:'Quellen und Dokumentation bilden eine eigenständige, exakt geprüfte Git-Momentaufnahme. Keine vorhandenen Branches oder Tags werden geändert. GitHub-Quellarchive enthalten diese Momentaufnahme.',native:'Native Absätze dürfen nur in private Repositories übertragen werden.',error:'Aktion nicht verifizierbar. Vor einem erneuten Versuch Remote-Releases und Tags prüfen; ein Teilzustand kann bestehen.',inspect:'GitHub-Releases prüfen',done:'Veröffentlichter Release',draftReady:'Entwurf erstellt',status:'In Arbeit…',
  } : {
    title:'Coordinated GitHub release',repo:'Existing GitHub repository',token:'Access token (this session only)',connect:'Verify target',draft:'Create release draft',publish:'Publish release',public:'Public repository',private:'Private repository',review:'I approve all listed file contents for this remote repository.',confirm:'I approve the tag and release publication. This may trigger notifications and remote workflows.',hint:'Source and documentation form a standalone, exactly verified Git snapshot. No existing branches or tags are modified. GitHub source archives contain that snapshot.',native:'Native paragraphs may only be transferred to private repositories.',error:'The operation could not be verified. Inspect remote releases and tags before retrying; partial remote state may remain.',inspect:'Inspect GitHub releases',done:'Published release',draftReady:'Draft created',status:'Working…',
  };
  const token = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const approval = useRef(approved);
  useLayoutEffect(()=>{approval.current=approved;},[approved]);
  const [inspection,setInspection] = useState('omi-release.json');
  const [address,setAddress] = useState('');
  const [connection,setConnection] = useState<{ api:ReturnType<typeof github>; repo:Repository }>();
  const [draft,setDraft] = useState<CoordinatedDraft>();
  const [accepted,accept] = useState(false);
  const [confirmed,confirm] = useState(false);
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  const [locked,setLocked] = useState(false);
  const [url,setUrl] = useState('');
  const native = entries.some(e=>e.name===nativeDocumentationFile);
  useLayoutEffect(()=>()=>controller.current?.abort(),[]);
  function guard() { if (!approval.current) throw Error('Approval revoked'); check(); }
  async function run(action:()=>Promise<void>, mutation=false) {
    if (busy) return;
    setBusy(true);setFailed(false);
    try { guard(); await action(); }
    catch { setFailed(true); if(mutation) setLocked(true); }
    finally { setBusy(false); }
  }
  return <section><strong>{copy.title}</strong><p>{copy.hint}</p>{native && <p className="notice">{copy.native}</p>}
    <details><summary>{locale.startsWith('hu') ? 'Pontos kiadási tartalom előnézete' : locale.startsWith('de') ? 'Exakte Release-Inhalte ansehen' : 'Preview exact release contents'}</summary>
      <select aria-label={locale.startsWith('hu') ? 'Kiadási fájl' : locale.startsWith('de') ? 'Release-Datei' : 'Release file'} value={inspection} onChange={event=>setInspection(event.target.value)}>{entries.map(e=><option key={e.name}>{e.name}</option>)}</select>
      <pre>{new TextDecoder().decode(entries.find(e=>e.name===inspection)?.bytes)}</pre>
    </details>
    <fieldset disabled={busy || locked || !!draft}>
      <label>{copy.repo}<input value={address} onChange={event=>{setAddress(event.target.value);controller.current?.abort();setConnection(undefined);accept(false);}} /></label>
      <label>{copy.token}<input ref={token} type="password" autoComplete="off" /></label>
      <button type="button" disabled={!approved} onClick={()=>void run(async()=>{
        setConnection(undefined); accept(false); controller.current?.abort(); const active = new AbortController(); controller.current=active;
        const secret=token.current!.value;token.current!.value='';
        const api=github(secret,active.signal);
        if(!api.authenticated) throw Error('Authentication required');
        const repo=await api.repository(address);guard();setConnection({api,repo});accept(false);
      })}>{copy.connect}</button>
      {connection && <><p>{connection.repo.name} · {connection.repo.private?copy.private:copy.public} · omi-v{version}</p>
        <label><input type="checkbox" checked={accepted} onChange={event=>accept(event.target.checked)} />{copy.review}</label>
        <button type="button" disabled={!approved || !accepted || (native && !connection.repo.private)} onClick={()=>void run(async()=>{
          const created=await connection.api.prepareCoordinatedRelease(connection.repo,version,entries,guard);
          setDraft(created);confirm(false);
        },true)}>{copy.draft}</button></>}
    </fieldset>
    {draft && connection && <><p>{copy.draftReady} · {draft.tag} · {draft.commit}</p>
      <label><input type="checkbox" checked={confirmed} disabled={busy||locked||!!url} onChange={event=>confirm(event.target.checked)} />{copy.confirm}</label>
      <button type="button" disabled={!approved||!confirmed||busy||locked||!!url} onClick={()=>void run(async()=>{
        setUrl(await connection.api.publishCoordinatedRelease(draft,guard));
      },true)}>{copy.publish}</button></>}
    {busy && <p role="status">{copy.status}</p>}{failed && <p role="alert">{copy.error}</p>}
    {connection && <a href={'https://github.com/'+connection.repo.name+'/releases'} target="_blank" rel="noreferrer">{copy.inspect}</a>}
    {url && <p role="status"><a href={url} target="_blank" rel="noreferrer">{copy.done}</a></p>}
  </section>;
}
