import { useState } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { stagePublicationRunningTitle } from '../app/publicationTemplateActions';
import { getDocumentStructureProfile } from '../model/documentProfile';
import { getRunningTitle } from '../model/publicationRunningShortcodes';
import { partitionManuscriptStudies } from '../model/sectionStructure';
import { runningPageLabels } from './RunningHeaderVariablePicker';

export function ArticleRunningTitleEditor({ locale }: { locale: string }) {
  const manuscript = useStudioStore(state => state.manuscript);
  const c = runningPageLabels(locale);
  const profile = getDocumentStructureProfile(manuscript);
  const articles = profile.kind === 'volume' && profile.volumeKind === 'edited-volume'
    ? partitionManuscriptStudies(manuscript.sections).map(study => ({ id: study.rootSectionId, title: study.sections.find(s => s.id === study.rootSectionId)?.title ?? '' }))
    : [{ id: manuscript.id, title: manuscript.title }];
  const [id, setId] = useState('');
  const current = articles.find(item => item.id === id) ?? articles[0];
  if (!current) return null;
  const stored = getRunningTitle(manuscript, current.id);
  return <fieldset><legend>{c.short}</legend>
    {articles.length > 1 && <label>{c.article}<select value={current.id} onChange={event => setId(event.target.value)}>{articles.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
    <label>{articles.length > 1 ? c.short : current.title}<input key={current.id + ':' + stored} aria-label={c.short} maxLength={256} placeholder={c.auto} defaultValue={stored}
      onBlur={event => { if (event.target.value.trim() !== stored) stagePublicationRunningTitle(current.id, event.target.value); }}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} /></label>
  </fieldset>;
}
