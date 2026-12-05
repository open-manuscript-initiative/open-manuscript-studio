import { Eye, EyeOff, Lock, Unlock } from 'lucide-react';
import { useTranslation } from '../i18n';
import type { PublicationFrame } from '../model/publicationFrames';

export interface FrameEditingFlags { hidden?: boolean; locked?: boolean }
export type FrameEditingFlagsById = Record<string, FrameEditingFlags>;

const labels: Record<string, readonly string[]> = {
  en: ['Page object stack', 'Hide in editor', 'Show in editor', 'Lock direct editing', 'Unlock direct editing', 'Visibility and locking are editing aids only. All objects remain in export. Shared style and page operations are unaffected.'],
  hu: ['Oldal objektumrétegei', 'Elrejtés a szerkesztőben', 'Megjelenítés a szerkesztőben', 'Közvetlen szerkesztés zárolása', 'Közvetlen szerkesztés feloldása', 'A láthatóság és a zárolás szerkesztési segédeszköz. Minden objektum megmarad az exportban. A közös stílus- és oldalműveleteket nem korlátozza.'],
  de: ['Objektstapel der Seite', 'Im Editor ausblenden', 'Im Editor einblenden', 'Direkte Bearbeitung sperren', 'Direkte Bearbeitung entsperren', 'Sichtbarkeit und Sperre sind Bearbeitungshilfen. Alle Objekte bleiben im Export. Gemeinsame Stil- und Seitenoperationen bleiben unverändert.'],
};

export function PublicationFrameLayers({ frames, selectedId, flags, onSelect, onToggle }: {
  frames: readonly PublicationFrame[];
  selectedId?: string;
  flags: FrameEditingFlagsById;
  onSelect: (id: string) => void;
  onToggle: (id: string, key: keyof FrameEditingFlags) => void;
}) {
  const { locale } = useTranslation();
  const copy = labels[locale] ?? labels.en!;
  return <details className="publication-frame-layers" open>
    <summary>{copy[0]} ({frames.length})</summary>
    <small>{copy[5]}</small>
    <div role="group" aria-label={copy[0]} className="publication-frame-layer-list">
      {[...frames].reverse().map(frame => {
        const hidden = flags[frame.id]?.hidden === true;
        const locked = flags[frame.id]?.locked === true;
        return <div className="publication-frame-layer-row" key={frame.id} data-layer-frame-id={frame.id}>
          <button type="button" aria-label={frame.name} aria-pressed={selectedId === frame.id} title={frame.name} onClick={() => onSelect(frame.id)}>{frame.name}</button>
          <button type="button" aria-label={`${hidden ? copy[2] : copy[1]}: ${frame.name}`} title={hidden ? copy[2] : copy[1]}
            aria-pressed={hidden} onClick={() => onToggle(frame.id, 'hidden')}>{hidden ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}</button>
          <button type="button" aria-label={`${locked ? copy[4] : copy[3]}: ${frame.name}`} title={locked ? copy[4] : copy[3]}
            aria-pressed={locked} onClick={() => onToggle(frame.id, 'locked')}>{locked ? <Lock size={16} aria-hidden="true" /> : <Unlock size={16} aria-hidden="true" />}</button>
        </div>;
      })}
    </div>
  </details>;
}
