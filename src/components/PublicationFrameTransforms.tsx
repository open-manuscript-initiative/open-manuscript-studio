import { useState } from 'react';
import { useTranslation } from '../i18n';
import type { PublicationFrame } from '../model/publicationFrames';
import { mirrorFrameOutline, regularFramePolygon, rotatePublicationFrame, scalePublicationFrame, type FrameTransformAnchor } from '../model/publicationFrameTransforms';

const labels: Record<string, readonly string[]> = {
  en: ['Vector and transform tools', 'Scale (%)', 'Fixed point', 'Top left', 'Center', 'Bottom right', 'Scale frame', 'Rotate left 90°', 'Rotate right 90°', 'Polygon sides', 'Create regular polygon', 'Mirror outline horizontally', 'Mirror outline vertically', 'Transformation outside allowed bounds.'],
  hu: ['Vektoros és transzformációs eszközök', 'Méretezés (%)', 'Rögzített pont', 'Bal felső', 'Középpont', 'Jobb alsó', 'Keret méretezése', 'Forgatás balra 90°', 'Forgatás jobbra 90°', 'Sokszög oldalainak száma', 'Szabályos sokszög létrehozása', 'Körvonal vízszintes tükrözése', 'Körvonal függőleges tükrözése', 'A transzformáció meghaladja a megengedett határokat.'],
  de: ['Vektor- und Transformationswerkzeuge', 'Skalierung (%)', 'Fixpunkt', 'Oben links', 'Mitte', 'Unten rechts', 'Rahmen skalieren', '90° nach links drehen', '90° nach rechts drehen', 'Polygonseiten', 'Regelmäßiges Polygon erstellen', 'Kontur horizontal spiegeln', 'Kontur vertikal spiegeln', 'Transformation außerhalb der zulässigen Grenzen.'],
};

export function PublicationFrameTransforms({ frame, onChange }: { frame: PublicationFrame; onChange: (patch: Partial<PublicationFrame>) => void }) {
  const { locale } = useTranslation();
  const copy = labels[locale] ?? labels.en!;
  const [scale, setScale] = useState('100');
  const [sides, setSides] = useState('6');
  const [anchor, setAnchor] = useState<FrameTransformAnchor>('center');
  const [error, setError] = useState(false);
  function apply(operation: () => Partial<PublicationFrame>) {
    try { onChange(operation()); setError(false); }
    catch { setError(true); }
  }
  return <details className="publication-frame-transforms">
    <summary>{copy[0]}</summary>
    <div className="omi-frame-fields">
      <label>{copy[1]}<input type="number" min={1} max={1000} step={1} value={scale} onChange={event => setScale(event.target.value)} /></label>
      <label>{copy[2]}<select value={anchor} onChange={event => setAnchor(event.target.value as FrameTransformAnchor)}>
        <option value="top-left">{copy[3]}</option><option value="center">{copy[4]}</option><option value="bottom-right">{copy[5]}</option>
      </select></label>
    </div>
    <button type="button" disabled={!scale || Number(scale) < 1 || Number(scale) > 1000} onClick={() => apply(() => scalePublicationFrame(frame, Number(scale) / 100, anchor))}>{copy[6]}</button>
    <div className="omi-frame-fields">
      <button type="button" onClick={() => apply(() => rotatePublicationFrame(frame, -90))}>{copy[7]}</button>
      <button type="button" onClick={() => apply(() => rotatePublicationFrame(frame, 90))}>{copy[8]}</button>
    </div>
    <label>{copy[9]}<input type="number" min={3} max={128} step={1} value={sides} onChange={event => setSides(event.target.value)} /></label>
    <button type="button" disabled={!Number.isInteger(Number(sides)) || Number(sides) < 3 || Number(sides) > 128} onClick={() => apply(() => ({ shape: 'polygon', points: regularFramePolygon(Number(sides)) }))}>{copy[10]}</button>
    <button type="button" disabled={frame.shape !== 'polygon'} onClick={() => apply(() => ({ points: mirrorFrameOutline(frame, 'horizontal') }))}>{copy[11]}</button>
    <button type="button" disabled={frame.shape !== 'polygon'} onClick={() => apply(() => ({ points: mirrorFrameOutline(frame, 'vertical') }))}>{copy[12]}</button>
    {error ? <p role="alert">{copy[13]}</p> : null}
  </details>;
}
