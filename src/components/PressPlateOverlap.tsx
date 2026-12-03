import { useEffect, useRef, useState } from 'react';
import { pressProofCopy } from '../i18n/pressProof';
import { inspectPlateOverlap, proofPixelAt, type PlateOverlap } from '../services/pressProcessSamples';

export interface OverlapPlate { id: string; label: string; ink: Uint8Array | null }
type Counts = Omit<PlateOverlap, 'rgba'>;

export default function PressPlateOverlap({ plates, width, height, displayWidth, locale, point, onPoint }: {
  plates: readonly OverlapPlate[]; width: number; height: number; displayWidth: number; locale: string;
  point: {x:number;y:number}; onPoint: (point:{x:number;y:number})=>void;
}) {
  const copy = pressProofCopy(locale);
  const [firstId,setFirstId] = useState('cyan');
  const [secondId,setSecondId] = useState('magenta');
  const [minSample,setMinSample] = useState(1);
  const canvas = useRef<HTMLCanvasElement>(null);
  const first = plates.find(plate=>plate.id===firstId)?.ink ?? null;
  const second = plates.find(plate=>plate.id===secondId)?.ink ?? null;
  const [result,setResult] = useState<{first:Uint8Array;second:Uint8Array;min:number;counts:Counts} | null>(null);
  const [failure,setFailure] = useState(false);
  const valid = first !== null && second !== null && firstId !== secondId;
  const ready = valid && result !== null && result.first===first && result.second===second && result.min===minSample &&
    result.counts.width===width && result.counts.height===height;
  const counts = ready && result ? result.counts : null;
  const format = (n:number)=>n.toLocaleString(locale);
  const percentage = (n:number)=>(n*100/(width*height)).toLocaleString(locale,{maximumFractionDigits:2})+'%';

  useEffect(()=>{
    const target=canvas.current;
    setResult(null); setFailure(false);
    if(!valid || !first || !second || !target) return;
    const controller = new AbortController();
    void inspectPlateOverlap(width,height,first,second,minSample,controller.signal).then(result=>{
      if(controller.signal.aborted) return;
      const ctx=target.getContext('2d');
      if(!ctx) throw new Error('Canvas unavailable');
      ctx.putImageData(new ImageData(result.rgba,width,height),0,0);
      setResult({first,second,min:minSample,counts:{width,height,firstOnly:result.firstOnly,
        secondOnly:result.secondOnly,both:result.both,neither:result.neither}});
    }).catch(()=>{if(!controller.signal.aborted) setFailure(true);});
    return ()=>controller.abort();
  },[first,second,valid,width,height,minSample]);

  const entries = [
    { label:copy.overlapFirstOnly,color:'#006eb4',count:counts?.firstOnly },
    { label:copy.overlapSecondOnly,color:'#dc8200',count:counts?.secondOnly },
    { label:copy.overlapBoth,color:'#642d91',count:counts?.both },
    { label:copy.overlapNeither,color:'#ffffff',count:counts?.neither },
  ];
  return <section aria-label={copy.overlapTitle} className="press-plate-overlap">
    <p>{copy.overlapScope}</p>
    <div className="press-process-readout">
      <label>{copy.overlapFirst}<select aria-label={copy.overlapFirst} value={firstId} onChange={event=>setFirstId(event.target.value)}>
        {plates.map(plate=><option key={plate.id} value={plate.id} disabled={!plate.ink||plate.id===secondId}>{plate.label}</option>)}
      </select></label>
      <label>{copy.overlapSecond}<select aria-label={copy.overlapSecond} value={secondId} onChange={event=>setSecondId(event.target.value)}>
        {plates.map(plate=><option key={plate.id} value={plate.id} disabled={!plate.ink||plate.id===firstId}>{plate.label}</option>)}
      </select></label>
      <label>{copy.overlapThreshold}<select aria-label={copy.overlapThreshold} value={minSample} onChange={event=>setMinSample(Number(event.target.value))}>
        {[1,13,26,64,128,255].map(n=><option key={n} value={n}>{(n*100/255).toLocaleString(locale,{maximumFractionDigits:2})}%</option>)}
      </select></label>
    </div>
    {!valid ? <p role="status">{copy.overlapUnavailable}</p> : failure ? <p role="alert">{copy.sampleFailed}</p> :
      !ready ? <p role="status">{copy.sampleLoading}</p> : null}
    {counts && <div className="press-overlap-legend" data-testid="press-overlap-counts" role="status">
      {entries.map(item=><span key={item.label}>
        <i aria-hidden="true" style={{background:item.color}} />{item.label}: {format(item.count!)} ({percentage(item.count!)})
      </span>)}
    </div>}
    <div className="press-process-surface" style={{width:displayWidth,display:ready?'block':'none'}}>
      <canvas ref={canvas} width={width} height={height} style={{width:displayWidth,height:'auto'}}
        role="img" aria-label={copy.overlapTitle} data-overlap-ready={ready?'true':'false'}
        onClick={event=>{
          const p=proofPixelAt(event.clientX,event.clientY,event.currentTarget.getBoundingClientRect(),width,height);
          if(p) onPoint(p);
        }}/>
      <span aria-hidden="true" className="press-process-crosshair" style={{
        left:(point.x+.5)*100/width+'%',top:(point.y+.5)*100/height+'%'
      }}/>
    </div>
  </section>;
}
