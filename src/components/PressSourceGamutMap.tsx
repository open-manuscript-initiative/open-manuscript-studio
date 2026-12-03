import { useEffect, useRef, useState } from 'react';
import { pressProofCopy } from '../i18n/pressProof';
import type { SourceGamutMapPreview } from '../services/printProductionExport';

export default function PressSourceGamutMap({preview,locale}:{preview:SourceGamutMapPreview;locale:string}){
  const copy=pressProofCopy(locale);
  const [mode,setMode]=useState<'original'|'overlay'|'mask'>('overlay');
  const [failed,setFailed]=useState(false);
  const canvas=useRef<HTMLCanvasElement>(null);
  const {report:m,rgb,mask}=preview;
  useEffect(()=>{
    const target=canvas.current;
    if(!target) return;
    try {
      const ctx=target.getContext('2d',{alpha:false});
      if(!ctx) throw new Error('Canvas unavailable');
      const pixels=new Uint8ClampedArray(m.pixelCount*4);
      for(let i=0;i<m.pixelCount;i++){
        const alarm=!!(mask[i>>3]! & (128>>(i&7)));
        const j=i*4,k=i*3;
        if(mode==='mask'){
          pixels[j]=pixels[j+1]=pixels[j+2]=alarm?255:0;
        }else if(mode==='overlay'&&alarm){
          // Diagnostic alarm color only, not a simulated printable ink.
          pixels[j]=Math.round(rgb[k]!*.25+255*.75);
          pixels[j+1]=Math.round(rgb[k+1]!*.25+190*.75);
          pixels[j+2]=Math.round(rgb[k+2]!*.25);
        }else{
          pixels[j]=rgb[k]!;pixels[j+1]=rgb[k+1]!;pixels[j+2]=rgb[k+2]!;
        }
        pixels[j+3]=255;
      }
      ctx.putImageData(new ImageData(pixels,m.width,m.height),0,0);
      setFailed(false);
    }catch{setFailed(true);}
  },[m,rgb,mask,mode]);
  const pct=(m.alarmPixels*100/m.pixelCount).toLocaleString(locale,{maximumFractionDigits:2});
  return <section className="press-source-gamut-map" aria-label={copy.gamutMapTitle}>
    <p>{copy.gamutMapScope}</p>
    <p>{copy.gamutMapPage}: {m.page} · {m.dpi} DPI · {m.width} × {m.height} px</p>
    <p role="status">{copy.gamutMapAlarms}: {m.alarmPixels.toLocaleString(locale)} / {m.pixelCount.toLocaleString(locale)} ({pct}%)</p>
    <label>{copy.gamutMapView}<select aria-label={copy.gamutMapView} value={mode}
      onChange={event=>{const next=event.currentTarget.value;if(next==='original'||next==='overlay'||next==='mask')setMode(next);}}>
      <option value="original">{copy.gamutMapOriginal}</option>
      <option value="overlay">{copy.gamutMapOverlay}</option>
      <option value="mask">{copy.gamutMapMask}</option>
    </select></label>
    {failed&&<p role="alert">{copy.gamutUnavailable}</p>}
    <canvas ref={canvas} width={m.width} height={m.height} role="img"
      aria-label={mode==='original'?copy.gamutMapOriginal:mode==='overlay'?copy.gamutMapOverlay:copy.gamutMapMask}
      hidden={failed} />
  </section>;
}
