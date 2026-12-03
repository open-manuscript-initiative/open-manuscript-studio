import { useEffect, useRef, useState } from 'react';
import { pressProofCopy } from '../i18n/pressProof';
import PressPlateOverlap, { type OverlapPlate } from './PressPlateOverlap';
import type { ImportedPressProof } from '../services/pressProofImport';
import { composeProcessPlates, loadProcessSamples, loadSpotSamples, proofPixelAt, sampleProcessInk, sampleSpotInk, type ProcessSamples, type SpotSamples } from '../services/pressProcessSamples';

const channels = ['C', 'M', 'Y', 'K'] as const;

/** Local diagnostic only. Reads the original sample bytes, independently of
 * browser color conversion and regardless of selected display channels. */
export default function PressProcessInspector({ proof, locale, displayWidth }: {
  proof: ImportedPressProof; locale: string; displayWidth: number;
}) {
  const copy = pressProofCopy(locale);
  const names = [copy.cyan,copy.magenta,copy.yellow,copy.black];
  const canvas = useRef<HTMLCanvasElement>(null);
  const [overlapEnabled,setOverlapEnabled] = useState(false);
  const [selected,setSelected] = useState<readonly boolean[]>([true,true,true,true]);
  const [loaded,setLoaded] = useState<{proof:ImportedPressProof; samples:ProcessSamples} | null>(null);
  const [spotLoaded,setSpotLoaded] = useState<{proof:ImportedPressProof; samples:SpotSamples} | null>(null);
  const [spotFailure,setSpotFailure] = useState<ImportedPressProof | null>(null);
  const [painted,setPainted] = useState<{samples:ProcessSamples; selection:readonly boolean[]} | null>(null);
  const [failure,setFailure] = useState<ImportedPressProof | null>(null);
  const [point,setPoint] = useState({x:Math.floor(proof.width/2),y:Math.floor(proof.height/2)});
  const samples = loaded?.proof === proof ? loaded.samples : null;
  const overlapPlates: OverlapPlate[] = ['cyan','magenta','yellow','black'].map((id,i)=>({
    id,label:names[i]!,ink:samples?.planes[i] ?? null,
  }));
  for (const plate of proof.spotPlates ?? []) overlapPlates.push({
    id:plate.artifact,label:plate.name,
    ink:spotLoaded?.proof===proof ? spotLoaded.samples.plates.find(item=>item.plate.artifact===plate.artifact)?.ink ?? null : null,
  });
  const ready = samples !== null && painted?.samples === samples && painted.selection === selected;
  const reading = samples ? sampleProcessInk(samples,point.x,point.y) : null;
  const spotReading = spotLoaded?.proof === proof ? sampleSpotInk(spotLoaded.samples,point.x,point.y) : null;
  const percent = (n:number) => n.toLocaleString(locale,{maximumFractionDigits:2})+'%';

  useEffect(()=>{
    const controller = new AbortController();
    setLoaded(null); setPainted(null); setFailure(null); setOverlapEnabled(false);
    setPoint({x:Math.floor(proof.width/2),y:Math.floor(proof.height/2)});
    void loadProcessSamples(proof,controller.signal).then(result=>{
      if(!controller.signal.aborted) setLoaded({proof,samples:result});
    }).catch(()=>{if(!controller.signal.aborted) setFailure(proof);});
    return ()=>controller.abort();
  },[proof]);
  useEffect(()=>{
    const controller = new AbortController();
    setSpotLoaded(null); setSpotFailure(null);
    if (proof.spotPlates?.length) {
      void loadSpotSamples(proof,controller.signal).then(result=>{
        if(!controller.signal.aborted) setSpotLoaded({proof,samples:result});
      }).catch(()=>{if(!controller.signal.aborted) setSpotFailure(proof);});
    }
    return ()=>controller.abort();
  },[proof]);
  useEffect(()=>{
    if(overlapEnabled || !samples || !canvas.current) return;
    const target=canvas.current, controller=new AbortController();
    setPainted(null); setFailure(null);
    void composeProcessPlates(samples,selected,controller.signal).then(rgba=>{
      if(controller.signal.aborted) return;
      const ctx=target.getContext('2d');
      if(!ctx) throw new Error('Canvas unavailable');
      ctx.putImageData(new ImageData(rgba,samples.width,samples.height),0,0);
      setPainted({samples,selection:selected});
    }).catch(()=>{if(!controller.signal.aborted) setFailure(proof);});
    return ()=>controller.abort();
  },[samples,selected,proof,overlapEnabled]);

  return <section className="press-process-inspector" aria-label={copy.processInspector}>
    <p>{copy.compositeScope}</p>
    <button type="button" aria-pressed={overlapEnabled} onClick={()=>setOverlapEnabled(value=>!value)}>{copy.overlapTitle}</button>
    <fieldset className="press-process-plates" hidden={overlapEnabled}>
      <legend>{copy.visiblePlates}</legend>
      {channels.map((channel,i)=><label key={channel}>
        <input type="checkbox" checked={selected[i]} onChange={event=>{
          const checked=event.currentTarget.checked;
          setSelected(previous=>previous.map((value,index)=>index===i?checked:value));
        }} />{names[i]}
      </label>)}
      <button type="button" onClick={()=>setSelected([true,true,true,true])}>{copy.allPlates}</button>
      <button type="button" onClick={()=>setSelected([false,false,false,false])}>{copy.noPlates}</button>
    </fieldset>
    <p>{copy.sampleHelp}</p>
    <div className="press-process-readout">
      <label>X <input aria-label={copy.sampleX} type="number" min={0} max={proof.width-1} value={point.x} onChange={event=>{
        const x=event.currentTarget.valueAsNumber;
        if(Number.isInteger(x)&&x>=0&&x<proof.width) setPoint(p=>({...p,x}));
      }}/></label>
      <label>Y <input aria-label={copy.sampleY} type="number" min={0} max={proof.height-1} value={point.y} onChange={event=>{
        const y=event.currentTarget.valueAsNumber;
        if(Number.isInteger(y)&&y>=0&&y<proof.height) setPoint(p=>({...p,y}));
      }}/></label>
      {reading && <div className="press-process-values" role="status" data-testid="press-process-reading">
        {channels.map((name,i)=><span key={name}>{name}: {percent(reading.channels[i]!)}</span>)}
        <strong>{copy.sampleTac}: {percent(reading.tac)}</strong>
        <span>{copy.sampleLimit}: {percent(proof.processTacThresholdPercent)}</span>
        <span>{reading.tac>proof.processTacThresholdPercent?copy.sampleAbove:copy.sampleWithin}</span>
      </div>}
    </div>
    {!!proof.spotPlates?.length && <div className="press-process-readout">
      <strong>{copy.spotSampleTitle}</strong>
      {spotReading ? <div className="press-process-values" role="status" data-testid="press-spot-reading">
        {spotReading.map(spot=><span key={spot.artifact}>{spot.name}: {spot.percent===null?copy.spotSampleUnknown:percent(spot.percent)}</span>)}
      </div> : <span role="status">{spotFailure===proof?copy.spotSampleUnknown:copy.spotSampleLoading}</span>}
      <p>{copy.spotSampleScope}</p>
    </div>}
    {!proof.spotPlates?.length && proof.rgbProof !== 'rendered' && <p>{copy.noSpotImages}</p>}
    {!overlapEnabled && (failure===proof?<p role="alert">{copy.sampleFailed}</p>:!ready?<p role="status">{copy.sampleLoading}</p>:null)}
    <div className="press-process-surface" style={{width:displayWidth,display:ready&&!overlapEnabled?'block':'none'}}>
      <canvas ref={canvas} width={proof.width} height={proof.height} style={{width:displayWidth,height:'auto'}}
        role="img" aria-label={copy.compositeLabel} data-process-ready={ready?'true':'false'}
        onClick={event=>{
          const p=proofPixelAt(event.clientX,event.clientY,event.currentTarget.getBoundingClientRect(),proof.width,proof.height);
          if(p) setPoint(p);
        }}/>
      {reading && <span aria-hidden="true" className="press-process-crosshair" style={{
        left:(point.x+.5)*100/proof.width+'%',top:(point.y+.5)*100/proof.height+'%'
      }}/>}
    </div>
    {overlapEnabled && <PressPlateOverlap plates={overlapPlates} width={proof.width} height={proof.height}
      displayWidth={displayWidth} locale={locale} point={point} onPoint={setPoint} />}
  </section>;
}
