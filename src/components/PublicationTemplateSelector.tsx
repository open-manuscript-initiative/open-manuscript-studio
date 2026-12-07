import { OJS_ISSUE_TEMPLATE_ID } from '../model/ojsIssuePublication';
import { useCallback, useEffect, useRef, useState } from 'react';
import { publicationTemplatesCopy } from '../i18n/publicationTemplates';
import type { PublicationTemplate } from '../model/publicationTemplates';
import { builtinPublicationTemplates, loadPublicationTemplates, OMP_VOLUME_TEMPLATE_ID, PUBLICATION_TEMPLATES_EVENT } from '../services/publicationTemplates';

export function publicationTemplateName(template: PublicationTemplate, locale: string): string {
  const copy = publicationTemplatesCopy(locale);
  if (template.id === OMP_VOLUME_TEMPLATE_ID) return `OMP · ${copy.series}`;
  if (template.id === OJS_ISSUE_TEMPLATE_ID) return `OJS · ${copy.journal}`;
  return template.id === 'omi-series-a5' ? copy.series : template.id === 'omi-journal-150-240' ? copy.journal : template.name;
}

export function usePublicationTemplates() {
  const [templates, setTemplates] = useState(builtinPublicationTemplates);
  const [loadError, setLoadError] = useState(false);
  const refreshToken = useRef<symbol | null>(null);
  const refresh = useCallback(async () => {
    const token = Symbol();
    refreshToken.current = token;
    try {
      const next = await loadPublicationTemplates();
      if (token === refreshToken.current) { setTemplates(next); setLoadError(false); }
    } catch (error) {
      if (token === refreshToken.current) setLoadError(true);
      throw error;
    }
  }, []);
  useEffect(() => {
    const onChange = () => { void refresh().catch(() => {}); };
    onChange();
    window.addEventListener(PUBLICATION_TEMPLATES_EVENT, onChange);
    return () => { refreshToken.current = null; window.removeEventListener(PUBLICATION_TEMPLATES_EVENT, onChange); };
  }, [refresh]);
  return { templates, loadError, refresh };
}

export function PublicationTemplateSelector({ templates, locale, kind, value, onChange, ojsIssue = false, ompVolume = false, disabled = false }: {
  templates: PublicationTemplate[]; locale: string; kind: PublicationTemplate['kind']; value: string;
  onChange: (template: PublicationTemplate | undefined) => void; disabled?: boolean; ojsIssue?: boolean; ompVolume?: boolean;
}) {
  const copy = publicationTemplatesCopy(locale);
  return <label className="publication-template-selector">{copy.select}
    <select value={value} disabled={disabled} onChange={(event) => onChange(templates.find((item) => item.id === event.target.value && item.kind === kind))}>
      <option value="">{copy.none}</option>
      {templates.filter((template) => template.kind === kind && (ojsIssue || template.id !== OJS_ISSUE_TEMPLATE_ID) && (ompVolume || template.id !== OMP_VOLUME_TEMPLATE_ID)).map((template) => <option value={template.id} key={template.id}>
        {publicationTemplateName(template, locale)}{template.association ? ` · ${template.association}` : ''}
      </option>)}
    </select>
  </label>;
}
