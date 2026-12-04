import { useMemo, useState } from 'react';
import { useTranslation } from '../i18n';
import { duplicateFrameStyle, frameStyleUsage, replaceAndRemoveFrameStyle, type PublicationFrameLayout } from '../model/publicationFrames';

const labels: Record<string, readonly string[]> = {
  en: ['Object styles', 'Style to manage', 'Frames using this style', 'Duplicate object style', 'Replacement style', 'Remove style and preserve appearance', 'Style operation could not be completed.'],
  hu: ['Objektumstílusok', 'Kezelendő stílus', 'A stílust használó keretek', 'Objektumstílus másolása', 'Helyettesítő stílus', 'Stílus törlése a megjelenés megőrzésével', 'A stílusművelet nem hajtható végre.'],
  de: ['Objektstile', 'Zu verwaltender Stil', 'Rahmen mit diesem Stil', 'Objektstil duplizieren', 'Ersatzstil', 'Stil entfernen und Aussehen beibehalten', 'Stiloperation fehlgeschlagen.'],
  fr: ['Styles d’objet', 'Style à gérer', 'Cadres utilisant ce style', 'Dupliquer le style', 'Style de remplacement', 'Supprimer en conservant l’apparence', 'Opération impossible.'],
  it: ['Stili oggetto', 'Stile da gestire', 'Cornici con questo stile', 'Duplica stile oggetto', 'Stile sostitutivo', 'Rimuovi preservando l’aspetto', 'Operazione non riuscita.'],
  es: ['Estilos de objeto', 'Estilo a gestionar', 'Marcos con este estilo', 'Duplicar estilo de objeto', 'Estilo de reemplazo', 'Eliminar conservando la apariencia', 'No se pudo completar la operación.'],
  nl: ['Objectstijlen', 'Te beheren stijl', 'Kaders met deze stijl', 'Objectstijl dupliceren', 'Vervangende stijl', 'Verwijderen met behoud van uiterlijk', 'Stijlbewerking mislukt.'],
  pl: ['Style obiektowe', 'Zarządzany styl', 'Ramki z tym stylem', 'Powiel styl obiektowy', 'Styl zastępczy', 'Usuń z zachowaniem wyglądu', 'Operacja nie powiodła się.'],
};

export function PublicationObjectStyles({ layout, onChange }: { layout: PublicationFrameLayout; onChange: (layout: PublicationFrameLayout) => void }) {
  const { locale } = useTranslation();
  const copy = labels[locale] ?? labels.en!;
  const [selectedId, setSelectedId] = useState('');
  const [replacementId, setReplacementId] = useState('');
  const [error, setError] = useState(false);
  const selected = layout.styles.find(style => style.id === selectedId) ?? layout.styles[0];
  const alternatives = layout.styles.filter(style => style.id !== selected?.id);
  const replacement = alternatives.find(style => style.id === replacementId) ?? alternatives[0];
  const usage = useMemo(() => frameStyleUsage(layout), [layout]);
  function duplicate() {
    if (!selected) return;
    try {
      const id = crypto.randomUUID();
      onChange(duplicateFrameStyle(layout, selected.id, id, selected.name.slice(0, 190) + ' (2)'));
      setSelectedId(id); setError(false);
    } catch { setError(true); }
  }
  function remove() {
    if (!selected || !replacement) return;
    try {
      onChange(replaceAndRemoveFrameStyle(layout, selected.id, replacement.id));
      setSelectedId(replacement.id); setError(false);
    } catch { setError(true); }
  }
  return <details className="publication-object-styles">
    <summary>{copy[0]}</summary>
    {selected ? <>
      <label>{copy[1]}<select value={selected.id} onChange={event => { setSelectedId(event.target.value); setError(false); }}>
        {layout.styles.map(style => <option key={style.id} value={style.id}>{style.name}</option>)}
      </select></label>
      <small>{copy[2]}: {usage.get(selected.id) ?? 0}</small>
      <button type="button" disabled={layout.styles.length >= 500} onClick={duplicate}>{copy[3]}</button>
      {replacement ? <>
        <label>{copy[4]}<select value={replacement.id} onChange={event => setReplacementId(event.target.value)}>
          {alternatives.map(style => <option key={style.id} value={style.id}>{style.name}</option>)}
        </select></label>
        <button type="button" onClick={remove}>{copy[5]}</button>
      </> : null}
      {error ? <p role="alert">{copy[6]}</p> : null}
    </> : null}
  </details>;
}
