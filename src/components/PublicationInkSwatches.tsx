import { useMemo, useState } from 'react';
import { useTranslation } from '../i18n';
import { frameColorInventory, frameInkColorPatch, matchingFrameInk, type FrameColorChannel } from '../model/publicationFrameColors';
import type { FrameTextStyle, PublicationFrameLayout } from '../model/publicationFrames';
import { cmykScreenPreview, type PrintInk } from '../model/printProduction';

const labels: Record<string, readonly string[]> = {
  en: ['Print ink swatches', 'Custom RGB', 'Process', 'Spot', 'Overprint', 'CMYK screen approximation', 'Frame color inventory', 'Text', 'Fill', 'Stroke', 'No explicit ink mapping', 'RGB selectors are not a color proof. Counts refer to frame properties, not ink plates. Configure inks in print production settings.'],
  hu: ['Nyomdai színminták', 'Egyéni RGB', 'Négyszínnyomás', 'Direkt szín', 'Felülnyomás', 'Közelítő CMYK-képernyőszín', 'Keretszínek áttekintése', 'Szöveg', 'Kitöltés', 'Körvonal', 'Nincs explicit festék-hozzárendelés', 'Az RGB-azonosító nem színpróba. A számok a kerettulajdonságokat jelölik, nem a nyomdai lemezeket. A festékek a nyomdai beállításoknál kezelhetők.'],
  de: ['Druckfarbenmuster', 'Benutzerdefiniertes RGB', 'Prozessfarbe', 'Sonderfarbe', 'Überdrucken', 'CMYK-Bildschirmannäherung', 'Rahmenfarbübersicht', 'Text', 'Füllung', 'Kontur', 'Keine explizite Farbzuordnung', 'RGB-Selektoren sind kein Farbproof. Die Anzahl bezieht sich auf Rahmeneigenschaften, nicht Druckplatten. Druckfarben werden in den Druckeinstellungen verwaltet.'],
};

function InkDetails({ ink, copy }: { ink: PrintInk; copy: readonly string[] }) {
  return <small className="publication-ink-details">
    <span>{ink.kind === 'spot' ? copy[3] : copy[2]} · CMYK {ink.cmyk.join(' / ')} % {ink.overprint ? ' · ' + copy[4] : ''}</span>
    <span title={copy[5]} className="publication-ink-chip" style={{ backgroundColor: cmykScreenPreview(ink.cmyk) }} aria-label={copy[5]} />
  </small>;
}

export function PublicationInkSwatches({ channel, rgb, inks, label, onChange }: {
  channel: FrameColorChannel; rgb: string; inks: readonly PrintInk[]; label: string;
  onChange: (patch: Partial<FrameTextStyle>) => void;
}) {
  const { locale } = useTranslation();
  const copy = labels[locale] ?? labels.en!;
  const selected = matchingFrameInk(rgb, inks);
  if (!inks.length) return null;
  return <div className="publication-ink-selector">
    <label>{label} — {copy[0]}<select value={selected?.sourceRgb.toLowerCase() ?? ''}
      onChange={event => {
        const ink = matchingFrameInk(event.target.value, inks);
        if (ink) onChange(frameInkColorPatch(channel, ink));
      }}>
      <option value="" disabled>{copy[1]}</option>
      {inks.map(ink => <option key={ink.sourceRgb.toLowerCase()} value={ink.sourceRgb.toLowerCase()}>{ink.name} ({ink.kind === 'spot' ? copy[3] : copy[2]})</option>)}
    </select></label>
    {selected ? <InkDetails ink={selected} copy={copy} /> : null}
  </div>;
}

export function PublicationFrameColorInventory({ layout, inks }: { layout: PublicationFrameLayout; inks: readonly PrintInk[] }) {
  const { locale } = useTranslation();
  const copy = labels[locale] ?? labels.en!;
  const [open, setOpen] = useState(false);
  const inventory = useMemo(() => open ? frameColorInventory(layout, inks) : [], [open, layout, inks]);
  return <details className="publication-frame-color-inventory" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{copy[6]}</summary>
    {open ? <>
      <small>{copy[11]}</small>
      <ul>{inventory.map(entry => <li key={entry.rgb}>
        <span className="publication-ink-chip" style={{ backgroundColor: entry.rgb }} aria-hidden="true" />
        <span>{entry.rgb.toUpperCase()} — {entry.ink?.name ?? copy[10]}</span>
        <small>{copy[7]}: {entry.color} · {copy[8]}: {entry.fill} · {copy[9]}: {entry.stroke}</small>
        {entry.ink ? <InkDetails ink={entry.ink} copy={copy} /> : null}
      </li>)}</ul>
    </> : null}
  </details>;
}
