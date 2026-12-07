import { useCallback, useEffect, useRef, useState } from 'react';
import { importPublicationMatterImage } from '../app/publicationMatterActions';
import { publicationTemplatesCopy } from '../i18n/publicationTemplates';
import { publicationPageStylesCopy } from '../i18n/publicationPageStyles';
import { translateCatalog } from '../i18n/translate';
import { PUBLICATION_MATTER_EXTENSION, publicationMatterTemplate, type PublicationMatter } from '../model/publicationMatter';
import { resolvePublicationMatterText } from '../model/publicationShortcodes';
import { mapTemplateRichText, publicationTemplateBindings, publicationTemplatePageToken, templateMatterAssetIds, type PublicationTemplate } from '../model/publicationTemplates';
import { isBuiltinPublicationTemplate, linkedTemplatePage, savePublicationTemplate, templateAssetBase64, templateAssetBytes } from '../services/publicationTemplates';
import type { OmiManuscript } from '../types/omi';
import { MatterNumber } from './PublicationMatterControls';
import { PublicationMatterEditor } from './PublicationMatterEditor';
import { PublicationMatterEditingContext, type PublicationMatterEditing } from './publicationMatterEditing';
import { RunningHeaderVariablePicker } from './RunningHeaderVariablePicker';
import type { PublicationStyle } from '../services/publicationStyleExport';

export function PublicationTemplateEditor({ source, sourceName, manuscript, locale, onClose, onSaved }: {
  source: PublicationTemplate; sourceName: string; manuscript: OmiManuscript; locale: string;
  onClose(): void; onSaved(template: PublicationTemplate): void;
}) {
  const copy = publicationTemplatesCopy(locale);
  const headers = publicationPageStylesCopy(locale);
  const [draft, setDraft] = useState(() => structuredClone({ ...source, name: sourceName }));
  const working = useRef(draft);
  // Uploads and their bytes remain local to this dialog until the template is saved.
  const [images] = useState(() => new Map(source.assets.map(image => [image.metadata.id, image])));
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const edit = (patch: Partial<PublicationTemplate>) => {
    working.current = { ...working.current, ...patch };
    setDraft(working.current);
  };
  const current = (): OmiManuscript => ({
    ...manuscript, assets: Array.from(images.values(), image => image.metadata),
    extensions: { ...manuscript.extensions, [PUBLICATION_MATTER_EXTENSION]: working.current.matter },
  });
  const read = useCallback(async (_id: string, assetId: string) => {
    const image = images.get(assetId);
    return image && templateAssetBytes(image.base64);
  }, [images]);
  const editing: PublicationMatterEditing = {
    manuscript: current(), current, read,
    stage: (matter: PublicationMatter) => edit({ matter }),
    async upload(file, id) {
      let base64 = '';
      const metadata = await importPublicationMatterImage(file, id, async (_owner, _assetId, bytes) => {
        base64 = templateAssetBase64(bytes);
      });
      images.set(metadata.id, { metadata, base64 });
      return metadata;
    },
    pageContent: kind => linkedTemplatePage(kind, draft.kind === 'journal-issue'),
    preview(content, language) {
      const state = current();
      const values = publicationTemplateBindings(state);
      const expanded = content === publicationTemplatePageToken('imprint') ? publicationMatterTemplate('imprint-page', state)
        : content === publicationTemplatePageToken('titlePage') ? publicationMatterTemplate('title-page', state)
        : mapTemplateRichText(content, text => text.replace(/\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}/g, (_, key: string) => Object.hasOwn(values, key) ? values[key]! : ''));
      return resolvePublicationMatterText(expanded, state, language).content;
    },
  };
  const style = draft.profile.publicationStyle!;
  const setStyle = (patch: Partial<PublicationStyle>) => edit({ profile: { ...draft.profile, publicationStyle: { ...style, ...patch } } });
  async function save(asCopy: boolean) {
    setBusy(true); setError(false);
    try {
      const value = working.current;
      const used = new Set(templateMatterAssetIds(value));
      const saved = { ...value, id: asCopy ? crypto.randomUUID() : source.id, name: value.name.trim(),
        association: value.association.trim(), assets: [...images.values()].filter(image => used.has(image.metadata.id)) };
      await savePublicationTemplate(saved);
      onSaved(saved);
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="publication-template-editor" aria-label={copy.title} onCancel={event => {
    event.preventDefault(); if (!busy) onClose();
  }}>
    <fieldset disabled={busy}>
      <div className="publication-template-editor-heading"><h2>{copy.title}</h2><button type="button" onClick={onClose}>{translateCatalog(locale, '/common/cancel')}</button></div>
      <div className="publication-template-fields">
        <label>{copy.name}<input value={draft.name} maxLength={200} onChange={event => edit({ name: event.target.value })} /></label>
        <label>{copy.association}<input value={draft.association} maxLength={256} onChange={event => edit({ association: event.target.value })} /></label>
        {(['width', 'height'] as const).map(key => <MatterNumber key={key} label={translateCatalog(locale, '/interface/printProduction/' + key)} min={20} max={1000} value={style.page[key]} disabled={busy} onCommit={value => setStyle({ page: { ...style.page, [key]: value } })} />)}
      </div>
      <details><summary>{headers.headers}</summary>
        <label><input type="checkbox" checked={style.runningHeaders.enabled} onChange={event => setStyle({ runningHeaders: { ...style.runningHeaders, enabled: event.target.checked } })} />{headers.enabled}</label>
        <div className="publication-template-fields">{(['even', 'odd'] as const).flatMap(side => (['left', 'right'] as const).map(position => {
          const label = { even: { left: headers.evenLeft, right: headers.evenRight }, odd: { left: headers.oddLeft, right: headers.oddRight } }[side][position];
          return <label key={side + position}>{label}<input maxLength={512} value={style.runningHeaders[side][position]} onChange={event => setStyle({ runningHeaders: {
            ...style.runningHeaders, [side]: { ...style.runningHeaders[side], [position]: event.target.value },
          } })} /></label>;
        }))}</div>
        <RunningHeaderVariablePicker header={style.runningHeaders} onChange={runningHeaders => setStyle({ runningHeaders })} />
      </details>
      <PublicationMatterEditingContext.Provider value={editing}>
        <PublicationMatterEditor widthMm={style.page.width} heightMm={style.page.height} />
      </PublicationMatterEditingContext.Provider>
      {error && <p role="alert">{copy.error}</p>}
      <div className="publication-template-actions">
        <button type="button" disabled={!draft.name.trim()} onClick={() => void save(true)}>{copy.save}</button>
        {!isBuiltinPublicationTemplate(source.id) && <button type="button" disabled={!draft.name.trim()} onClick={() => void save(false)}>{copy.update}</button>}
      </div>
    </fieldset>
  </dialog>;
}
