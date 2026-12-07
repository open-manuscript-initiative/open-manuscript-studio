import { getCatalogSurface } from '../i18n/catalogSurface';
import type { SupportedLocale } from '../i18n/types';
import { getRichTextCopy } from '../i18n/richText';
import { useVolumeFormattingPreview } from '../editor/volumeFormattingPreviewStore';
import { useFormattingStore } from '../editor/useFormattingEditor';

export function VolumeFormattingStatus({ locale }: { locale: SupportedLocale }) {
  const preview = useVolumeFormattingPreview(state => state.preview);
  const target = useFormattingStore(state => state.target);
  if (!preview || target?.volumeSurface?.() !== preview.surface) return null;
  const copy = getRichTextCopy(locale);
  const labels = getCatalogSurface(locale, 'interface', 'volumeFormattingStatusLabels') ?? (locale === 'hu' ? { selection: 'Kötetszintű kijelölés', mixed: 'Vegyes', on: 'Aktív', off: 'Inaktív', unavailable: 'Nem elérhető', readonly: 'Csak megtekintés' }
    : locale === 'de' ? { selection: 'Bandweite Auswahl', mixed: 'Gemischt', on: 'Aktiv', off: 'Inaktiv', unavailable: 'Nicht verfügbar', readonly: 'Nur Anzeige' }
    : { selection: 'Volume selection', mixed: 'Mixed', on: 'On', off: 'Off', unavailable: 'Unavailable', readonly: 'Read only' });
  const names = { bold: copy.bold, italic: copy.italic, underline: copy.underline, strike: copy.strike };
  return <div className="omi-volume-formatting-status" role="status" aria-live="polite">
    <strong>{labels.selection} ({preview.count}) — {labels.readonly}</strong>
    {' · '}{(Object.keys(names) as (keyof typeof names)[]).map(name => {
      const value = preview.state.marks[name];
      const label = value.kind === 'uniform' ? value.value ? labels.on : labels.off : value.kind === 'mixed' ? labels.mixed : labels.unavailable;
      return <span key={name} data-format-state={value.kind} title={names[name] + ': ' + label}>{names[name]}: {label}{' · '}</span>;
    })}
    <span>{Object.values(preview.state.paragraphs).filter(value => value.kind === 'mixed').length} — {labels.mixed}</span>
  </div>;
}
