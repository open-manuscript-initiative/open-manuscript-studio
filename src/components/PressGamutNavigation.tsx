import { useEffect, useRef, useState } from 'react';
import { pressProofCopy } from '../i18n/pressProof';
import { requestSourceGamutPage } from '../services/pressProofRequest';
import type { RetainedGamutSource, SourceGamutMapPreview } from '../services/printProductionExport';
import PressSourceGamutMap from './PressSourceGamutMap';

export default function PressGamutNavigation({source,initial,initialPage,locale}:{
  source:RetainedGamutSource;initial?:SourceGamutMapPreview;initialPage:number;locale:string;
}){
  const copy=pressProofCopy(locale);
  const [page,setPage]=useState(String(initialPage));
  const [preview,setPreview]=useState(initial);
  const [busy,setBusy]=useState(false),[error,setError]=useState(false);
  const operation=useRef<AbortController|null>(null);
  useEffect(()=>()=>{operation.current?.abort();operation.current=null;},[]);
  const number=Number(page);
  const valid=/^\d+$/.test(page)&&Number.isInteger(number)&&number>=1&&number<=2000;
  function cancel(){
    operation.current?.abort();operation.current=null;setBusy(false);
  }
  async function inspect(){
    if(!valid||operation.current)return;
    const controller=new AbortController();operation.current=controller;setBusy(true);setError(false);setPreview(undefined);
    const timer=setTimeout(()=>{if(operation.current===controller){cancel();setError(true);}},30_000);
    try{
      const data=await requestSourceGamutPage(source,number,controller.signal);
      if(!controller.signal.aborted)setPreview(data);
    }catch{if(!controller.signal.aborted)setError(true);}
    finally{clearTimeout(timer);if(operation.current===controller){operation.current=null;setBusy(false);}}
  }
  return <section className="press-gamut-navigation">
    <p>{copy.gamutNavigationHelp}</p>
    <label>{copy.gamutNavigationPage}<input type="number" min={1} max={2000} step={1} value={page} disabled={busy}
      onChange={event=>{setPage(event.currentTarget.value);setError(false);}}/></label>
    <button type="button" disabled={!valid||busy} onClick={()=>void inspect()}>{copy.gamutNavigationGenerate}</button>
    {busy&&<><p role="status">{copy.loading}</p><button type="button" onClick={cancel}>{copy.cancel}</button></>}
    {error&&<p role="alert">{copy.gamutNavigationError}</p>}
    {preview&&preview.report.page===number&&!busy&&<PressSourceGamutMap preview={preview} locale={locale}/>}
  </section>;
}
