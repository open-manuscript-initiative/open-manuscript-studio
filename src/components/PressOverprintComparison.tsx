import { useEffect, useState } from 'react';
import { pressProofCopy } from '../i18n/pressProof';
import { OVERPRINT_CHANNELS, OVERPRINT_IMAGES, type ImportedOverprintComparison, type OverprintImageName } from '../services/pressProofImport';

export default function PressOverprintComparison({ comparison, locale, displayWidth }: {
  comparison: ImportedOverprintComparison; locale: string; displayWidth: number;
}) {
  const copy = pressProofCopy(locale);
  const [mode,setMode] = useState<OverprintImageName>('original-icc.png');
  const [imageUrl,setImageUrl] = useState<{image:Blob;url:string} | null>(null);
  const [failed,setFailed] = useState(false);
  const image = comparison.images.get(mode);
  const url = imageUrl?.image === image ? imageUrl?.url : undefined;
  useEffect(()=>{
    setFailed(false);
    if(!image) { setImageUrl(null); return; }
    const next=URL.createObjectURL(image);
    setImageUrl({image,url:next});
    return ()=>URL.revokeObjectURL(next);
  },[image]);
  const names = {cyan:copy.cyan,magenta:copy.magenta,yellow:copy.yellow,black:copy.black,icc:copy.relative};
  function label(name:OverprintImageName) {
    if(name==='overprint-difference.png') return copy.comparisonDelta;
    if(name==='overprint-changed-mask.png') return copy.comparisonMask;
    const channel=name.split('-')[1]!.replace('.png','') as keyof typeof names;
    return (name.startsWith('original-')?copy.comparisonOriginal:copy.comparisonDisabled)+' — '+names[channel];
  }
  const number=(n:number)=>n.toLocaleString(locale);
  return <section className="press-overprint-comparison" aria-label={copy.comparisonTitle}>
    <p>{copy.comparisonScope}</p>
    <p>{copy.comparisonStates}: {number(comparison.modifiedGraphicsStates)}</p>
    <p>{copy.comparisonChanged}: {number(comparison.changedPixels)} / {number(comparison.pixelCount)}
      {' ('+(comparison.changedPixels*100/comparison.pixelCount).toLocaleString(locale,{maximumFractionDigits:2})+'%)'}</p>
    <div className="press-overlap-legend">
      {OVERPRINT_CHANNELS.map(channel=><span key={channel}>{names[channel]}: {number(comparison.channels[channel].changedPixels)}
        {' · '+copy.comparisonMaxDelta+': '+(comparison.channels[channel].maxAbsoluteSampleDelta*100/255).toLocaleString(locale,{maximumFractionDigits:2})+'%'}</span>)}
    </div>
    <details className="press-paint-trace">
      <summary>{copy.paintTraceTitle}</summary>
      <p>{copy.paintTraceScope}</p>
      {comparison.paintTrace?.status !== 'scanned' ? <p>{copy.paintTraceUnavailable}</p> : <>
        <p>{copy.paintTraceApplications}: {number(comparison.paintTrace.applications)} · {copy.paintTraceActive}: {number(comparison.paintTrace.activePaints)} · {copy.paintTraceInactive}: {number(comparison.paintTrace.inactivePaints)} · {copy.paintTraceUntracked}: {number(comparison.paintTrace.untrackedPaints)}</p>
        {comparison.paintTrace.activePaints>comparison.paintTrace.records.length && <p>{copy.paintTraceTruncated}</p>}
        {!!comparison.paintTrace.records.length && <div className="press-paint-trace-table"><table>
          <thead><tr><th scope="col">{copy.paintTracePath}</th><th scope="col">{copy.paintTraceKind}</th><th scope="col">{copy.paintTraceFill}</th><th scope="col">{copy.paintTraceStroke}</th><th scope="col">OPM</th></tr></thead>
          <tbody>{comparison.paintTrace.records.map(entry=><tr key={entry.path.join('.')}>
            <td>{entry.path.join('.')}</td><td>{entry.kind==='path'?copy.paintTraceVector:copy.paintTraceText}</td>
            <td>{entry.fill?(entry.fillOverprint?copy.paintTraceOn:copy.paintTraceOff):'—'}</td>
            <td>{entry.stroke?(entry.strokeOverprint?copy.paintTraceOn:copy.paintTraceOff):'—'}</td><td>{entry.mode}</td>
          </tr>)}</tbody>
        </table></div>}
      </>}
    </details>
    <label>{copy.comparisonView}<select aria-label={copy.comparisonView} value={mode} onChange={event=>setMode(event.target.value as OverprintImageName)}>
      {OVERPRINT_IMAGES.map(name=><option key={name} value={name}>{label(name)}</option>)}
    </select></label>
    {failed ? <p role="alert">{copy.invalid}</p> : url ?
      <img className="press-proof-image" src={url} alt={label(mode)} style={{width:displayWidth}} onError={()=>setFailed(true)}/> :
      <p role="status">{copy.loading}</p>}
  </section>;
}
