import { useEffect, useRef, useState } from 'react';
import { requestAutomaticMonitorProof } from '../services/pressProofRequest';
import { restoreLocalMonitorProfile, saveLocalMonitorProfile, deleteLocalMonitorProfile } from '../services/localMonitorProfile';
import { pressProofCopy } from '../i18n/pressProof';
import { MAX_AUTOMATIC_PROOF_PDF_BYTES, inspectMonitorProfile, importMonitorProof, type MonitorProfile, type ImportedMonitorProof, type PressProofBinding } from '../services/pressProofImport';

export default function PressMonitorProof({binding,page,locale,pdf,disabled=false}: {binding:PressProofBinding;page:number;locale:string;pdf:Blob;disabled?:boolean}){
  const copy=pressProofCopy(locale);
  const [profile,setProfile]=useState<MonitorProfile|null>(null);
  const [proof,setProof]=useState<ImportedMonitorProof|null>(null);
  const [mode,setMode]=useState<'relative'|'absolute'>('relative');
  const [busy,setBusy]=useState(false),[error,setError]=useState(false);
  const [automaticError,setAutomaticError]=useState(false);
  const [savedDigest,setSavedDigest]=useState<string|null>(null);
  const [storageBusy,setStorageBusy]=useState(true);
  const [storageError,setStorageError]=useState(false);
  const automatic=useRef<AbortController|null>(null);
  const [url,setUrl]=useState<{blob:Blob;url:string}|null>(null);
  const operation=useRef<AbortController|null>(null);
  const image=proof?.page===page?proof.images.get(mode):undefined;
  useEffect(()=>{
    if(!image){setUrl(null);return;}
    const next=URL.createObjectURL(image);
    setUrl({blob:image,url:next});
    return ()=>URL.revokeObjectURL(next);
  },[image]);
  useEffect(()=>()=>{operation.current?.abort();operation.current=null;},[]);
  useEffect(()=>{
    const controller=new AbortController();
    setStorageBusy(true);
    void restoreLocalMonitorProfile(controller.signal).then(saved=>{
      if(!controller.signal.aborted&&saved){setProfile(saved);setSavedDigest(saved.sha256);}
    }).catch(()=>{if(!controller.signal.aborted)setStorageError(true);})
      .finally(()=>{if(!controller.signal.aborted)setStorageBusy(false);});
    return ()=>controller.abort();
  },[]);
  async function remember(){
    if(!profile||busy||storageBusy)return;
    setStorageBusy(true);setStorageError(false);
    try{await saveLocalMonitorProfile(profile);setSavedDigest(profile.sha256);}
    catch{setStorageError(true);}
    finally{setStorageBusy(false);}
  }
  async function forget(){
    if(busy||storageBusy)return;
    setStorageBusy(true);setStorageError(false);
    try{
      await deleteLocalMonitorProfile();setSavedDigest(null);
      setProfile(null);setProof(null);setError(false);setAutomaticError(false);
    }catch{setStorageError(true);}
    finally{setStorageBusy(false);}
  }
  useEffect(()=>{
    return ()=>{if(automatic.current){automatic.current.abort();automatic.current=null;operation.current=null;setBusy(false);}};
  },[page]);
  function cancel(){
    operation.current?.abort();operation.current=null;automatic.current=null;setBusy(false);
  }
  async function loadProfile(file:File){
    cancel();setError(false);setAutomaticError(false);setProfile(null);setProof(null);
    const controller=new AbortController();operation.current=controller;setBusy(true);
    try{
      const data=await inspectMonitorProfile(file,controller.signal);
      if(!controller.signal.aborted)setProfile(data);
    }catch{if(!controller.signal.aborted)setError(true);}
    finally{if(operation.current===controller){operation.current=null;setBusy(false);}}
  }
  async function loadBundle(files:File[]){
    if(!profile||!files.length)return;
    cancel();setError(false);setAutomaticError(false);setProof(null);
    const controller=new AbortController();operation.current=controller;setBusy(true);
    try{
      const data=await importMonitorProof(files,profile,binding,controller.signal);
      if(!controller.signal.aborted){setProof(data);setMode('relative');}
    }catch{if(!controller.signal.aborted)setError(true);}
    finally{if(operation.current===controller){operation.current=null;setBusy(false);}}
  }
  async function generate(){
    if(!profile||busy||storageBusy||disabled||pdf.size+profile.bytes.length>MAX_AUTOMATIC_PROOF_PDF_BYTES)return;
    cancel();setError(false);setAutomaticError(false);setProof(null);
    const controller=new AbortController();operation.current=controller;automatic.current=controller;setBusy(true);
    const timer=setTimeout(()=>{
      if(operation.current===controller){cancel();setAutomaticError(true);}
    },125_000);
    try{
      const data=await requestAutomaticMonitorProof(pdf,binding,page,profile,controller.signal);
      if(!controller.signal.aborted){setProof(data);setMode('relative');}
    }catch{if(!controller.signal.aborted)setAutomaticError(true);}
    finally{
      clearTimeout(timer);
      if(operation.current===controller){operation.current=null;automatic.current=null;setBusy(false);}
    }
  }
  return <details className="press-monitor-proof">
    <summary>{copy.monitorTitle}</summary>
    <p>{copy.monitorScope}</p>
    <p>{copy.monitorStorageHelp}</p>
    {storageBusy&&<p role="status">{copy.monitorStorageBusy}</p>}
    {storageError&&<p role="alert">{copy.monitorStorageError}</p>}
    {savedDigest&&<p>{copy.monitorSaved} · SHA-256: <code>{savedDigest}</code></p>}
    <button type="button" disabled={busy||storageBusy} onClick={()=>void forget()}>{copy.monitorForget}</button>
    <label>{copy.monitorImport}<input type="file" accept=".icc,.icm" disabled={busy||storageBusy}
      onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void loadProfile(file);}}/></label>
    {profile&&<>
      <p>{copy.monitorAccepted} · SHA-256: <code>{profile.sha256}</code></p>
      <button type="button" disabled={busy||storageBusy||savedDigest===profile.sha256} onClick={()=>void remember()}>{copy.monitorRemember}</button>
      <p>{copy.monitorAutomaticHelp}</p>
      <button type="button" disabled={busy||storageBusy||disabled||pdf.size+profile.bytes.length>MAX_AUTOMATIC_PROOF_PDF_BYTES} onClick={()=>void generate()}>{copy.monitorGenerate}</button>
      {pdf.size+profile.bytes.length>MAX_AUTOMATIC_PROOF_PDF_BYTES&&<p>{copy.monitorTooLarge}</p>}
      <label>{copy.monitorBundle}<input type="file" multiple accept=".json,.png" disabled={busy}
        onChange={event=>{const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value='';void loadBundle(files);}}/></label>
      <button type="button" disabled={storageBusy} onClick={()=>{cancel();setProfile(null);setProof(null);setError(false);setAutomaticError(false);}}>{copy.monitorRemove}</button>
    </>}
    {busy&&<><p role="status">{copy.loading}</p><button type="button" onClick={cancel}>{copy.cancel}</button></>}
    {automaticError&&<p role="alert">{copy.autoFailed}</p>}
    {error&&<p role="alert">{copy.monitorInvalid}</p>}
    {proof&&proof.page!==page&&<p>{copy.otherPage.replace('{page}',String(proof.page))}</p>}
    {proof&&proof.page===page&&<>
      <label>{copy.monitorView}<select aria-label={copy.monitorView} value={mode} onChange={event=>setMode(event.currentTarget.value==='absolute'?'absolute':'relative')}>
        <option value="relative">{copy.monitorRelative}</option>
        <option value="absolute">{copy.monitorAbsolute}</option>
      </select></label>
      {url&&url.blob===image&&<><img src={url.url} alt={mode==='relative'?copy.monitorRelative:copy.monitorAbsolute}
        onError={()=>{setProof(null);setError(true);}} style={{width:'100%',maxWidth:proof.width}}/>
        <a href={url.url} download={'monitor-'+mode+'.png'}>{copy.monitorDownload}</a></>}
    </>}
  </details>;
}
