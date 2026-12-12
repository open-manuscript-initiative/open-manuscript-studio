import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { addManuscriptTranslation, archiveTranslationAlignment, removeManuscriptTranslation, saveTranslationAlignment, synchronizeManuscriptTranslation } from '../app/translationActions';
import { translateCatalog, useTranslation } from '../i18n';
import { getManuscriptLanguageOptions } from '../model/manuscriptLanguage';
import { currentUnits, getTranslationModel, translationFreshness, translationProgress, translationTargetUnits, translationReviewHistory, translationReviewMatches, type TranslationModel, type TranslationEdit, type ManuscriptTranslation, type TranslationAlignment, type TranslationEquivalence } from '../model/translation';
import { saveExportText } from '../services/exportFileDelivery';
import { isPublicTranslationProofReady, renderTranslationHtml } from '../services/translationExport';
import { DeepLTranslationWorkspace } from './DeepLTranslationWorkspace';
import './TranslationPanel.css';

export function TranslationPanel({ active = true }: { active?: boolean }) {
  const { locale } = useTranslation();
  const copy = (key: string) => translateCatalog(locale, `/translationModel/${key}`);
  const manuscript = useStudioStore((state) => state.manuscript);
  const selectedSectionId = useStudioStore((state) => state.selectedSectionId);
  const [target, setTarget] = useState(manuscript.locale === 'en' ? 'de' : 'en');
  const [scopeKind, setScopeKind] = useState<'manuscript' | 'section'>('manuscript');
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [page, setPage] = useState(0);
  const result = useMemo(() => {
    try { return { model: getTranslationModel(manuscript), error: '' }; }
    catch { return { model: null, error: copy('invalid') }; }
    // Locale changes translate validation messages as well.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manuscript, locale]);
  const variant = result.model?.variants.find((item) => item.id === selectedId) ?? result.model?.variants[0];
  const progress = variant ? translationProgress(manuscript, variant) : null;
  const proofReady = variant ? isPublicTranslationProofReady(manuscript, variant.id) : false;
  const units = useMemo(() => variant ? currentUnits(manuscript, variant) : new Map(), [manuscript, variant]);
  const languageOptions = getManuscriptLanguageOptions(locale).filter((item) => item.source === 'iso-639-1' && item.tag !== manuscript.locale);

  function run(action: () => void): void {
    setError(''); setNotice('');
    try { action(); setNotice(copy('saved')); }
    catch { setError(copy('actionFailed')); }
  }
  async function exportHtml(mode: 'parallel' | 'target'): Promise<void> {
    if (!variant) return;
    setError('');
    try {
      const html = renderTranslationHtml(manuscript, variant.id, mode);
      await saveExportText(html, `translation-${variant.targetLanguage}-${mode}.html`, 'text/html;charset=utf-8');
    } catch { setError(copy('exportFailed')); }
  }
  const totalPages = Math.max(1, Math.ceil((variant?.alignments.length ?? 0) / 20));
  const currentPage = Math.min(page, totalPages - 1);
  return <section className="panel omi-translation-panel">
    <h3>{copy('title')}</h3><p>{copy('description')}</p>
    <div className="omi-translation-controls">
      <label>{copy('targetLanguage')}<input list="translation-languages" value={target} onChange={(event) => setTarget(event.target.value)} /></label>
      <datalist id="translation-languages">{languageOptions.map((item) => <option key={item.tag} value={item.tag}>{item.label}</option>)}</datalist>
      <label>{copy('scope')}<select value={scopeKind} onChange={(event) => setScopeKind(event.target.value as typeof scopeKind)}><option value="manuscript">{copy('manuscript')}</option><option value="section">{copy('section')}</option></select></label>
      <button type="button" className="studio-menu-primary-action" disabled={!result.model || (scopeKind === 'section' && !selectedSectionId)} onClick={() => run(() => {
        const id = addManuscriptTranslation({ kind: scopeKind, id: scopeKind === 'manuscript' ? manuscript.id : selectedSectionId! }, target);
        setSelectedId(id); setPage(0);
      })}>{copy('create')}</button>
    </div>
    {result.error || error ? <p role="alert">{result.error || error}</p> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {active ? <DeepLTranslationWorkspace
      scope={scopeKind === 'manuscript' ? { kind: 'manuscript', id: manuscript.id } : selectedSectionId ? { kind: 'section', id: selectedSectionId } : null}
      targetLanguage={target}
      disabled={!result.model}
      onAccepted={(id) => { setSelectedId(id); setPage(0); setNotice(copy('saved')); }}
    /> : null}
    {!variant ? <p>{copy('empty')}</p> : <>
      <label>{copy('variant')}<select value={variant.id} onChange={(event) => { setSelectedId(event.target.value); setPage(0); }}>
        {result.model?.variants.map((item) => <option key={item.id} value={item.id}>{item.sourceLanguage} → {item.targetLanguage} · {copy(item.scope.kind)} · {new Date(item.createdAt).toLocaleString(locale)}</option>)}
      </select></label>
      <p>{copy('reviewed')}: {progress?.reviewed}/{progress?.total} · {copy('stale')}: {progress?.stale} · {copy('added')}: {progress?.added}</p>
      <div className="omi-translation-controls">
        <button type="button" className="studio-menu-secondary-action" onClick={() => run(() => synchronizeManuscriptTranslation(variant.id))}>{copy('synchronize')}</button>
        <button type="button" className="studio-menu-secondary-action" disabled={!proofReady} onClick={() => void exportHtml('parallel')}>{copy('parallelExport')}</button>
        <button type="button" className="studio-menu-secondary-action" disabled={!proofReady} onClick={() => void exportHtml('target')}>{copy('targetExport')}</button>
        <button type="button" className="studio-menu-secondary-action" onClick={() => { if (window.confirm(copy('removeConfirm'))) run(() => removeManuscriptTranslation(variant.id)); }}>{copy('remove')}</button>
      </div>
      <p>{copy('syncHint')}</p>
      <p>{copy('archived')}: {variant.archivedAlignments.length}</p>
      {variant.alignments.slice(currentPage * 20, (currentPage + 1) * 20).map((alignment) => <AlignmentEditor key={`${variant.id}:${alignment.id}:${alignment.modifiedAt}`} variant={variant} alignment={alignment} profile={result.model?.profile} freshness={translationFreshness(manuscript, variant, alignment, units)} onSave={(input) => run(() => saveTranslationAlignment(variant.id, alignment.id, input))} onArchive={() => run(() => archiveTranslationAlignment(variant.id, alignment.id))} copy={copy} />)}
      {totalPages > 1 ? <div className="omi-translation-controls">
        <button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>{copy('previous')}</button>
        <span>{currentPage + 1}/{totalPages}</span>
        <button type="button" disabled={currentPage + 1 >= totalPages} onClick={() => setPage(currentPage + 1)}>{copy('next')}</button>
      </div> : null}
    </>}
  </section>;
}

function AlignmentEditor({ variant, alignment, profile, freshness, onSave, onArchive, copy }: {
  variant: ManuscriptTranslation; alignment: TranslationAlignment; freshness: string;
  profile?: TranslationModel['profile'];
  onSave: (input: TranslationEdit) => void;
  onArchive: () => void;
  copy: (key: string) => string;
}) {
  const { locale } = useTranslation();
  const [paragraphs, setParagraphs] = useState(() => translationTargetUnits(alignment));
  const fields = useRef(new Map<string, HTMLTextAreaElement>());
  const splitFocus = useRef<string | null>(null);
  // Focus the new field as it mounts. A later animation frame could steal
  // focus back from the notes field after the translator has moved on.
  useLayoutEffect(() => {
    const id = splitFocus.current;
    if (id === null) return;
    splitFocus.current = null;
    fields.current.get(id)?.focus();
  }, [paragraphs]);
  const initial = translationTargetUnits(alignment);
  const targetChanged = initial.length !== paragraphs.length
    || paragraphs.some((part, i) => part.id !== initial[i].id || part.text !== initial[i].text);
  const history = translationReviewHistory(alignment);
  const reviewed = freshness === 'current' && translationReviewMatches(variant, alignment, profile);

  function split(index: number) {
    const part = paragraphs[index];
    const cursor = fields.current.get(part.id)?.selectionStart ?? part.text.length;
    const id = crypto.randomUUID();
    splitFocus.current = id;
    setParagraphs([...paragraphs.slice(0, index), {...part, text: part.text.slice(0, cursor)},
      { id, text: part.text.slice(cursor) }, ...paragraphs.slice(index + 1)]);
  }
  const [notes, setNotes] = useState(alignment.notes);
  const [equivalence, setEquivalence] = useState(alignment.equivalence);
  const dirty = targetChanged || notes !== alignment.notes || equivalence !== alignment.equivalence;
  const canReview = !dirty && paragraphs.every(part => part.text.trim()) && equivalence !== 'unassessed' && freshness === 'current';
  return <article className="omi-translation-alignment">
    <p><strong>{copy(reviewed ? 'reviewed' : 'draft')}</strong> · <span>{copy(freshness)}</span> · <span>{copy(alignment.origin.method)}</span>{alignment.origin.provider ? ` · ${alignment.origin.provider}` : ''}</p>
    <div className="omi-translation-columns">
      <div><strong>{copy('sourceText')}</strong><p lang={variant.sourceLanguage} dir="auto">{alignment.sourceText}</p></div>
      <div className="omi-translation-paragraphs">{paragraphs.map((part, index) => {
        const label = paragraphs.length === 1 ? copy('targetText') : `${copy('targetText')} ${index + 1}`;
        return <div key={part.id}>
          <label>{label}<textarea aria-label={label} lang={variant.targetLanguage} dir="auto" value={part.text}
            ref={element => { if (element) fields.current.set(part.id, element); else fields.current.delete(part.id); }}
            onChange={event => setParagraphs(paragraphs.map(unit => unit.id === part.id ? {...unit, text: event.target.value} : unit))} /></label>
          <div className="omi-translation-controls">
            <button type="button" disabled={paragraphs.length >= 256} onClick={() => split(index)}>{translateCatalog(locale, '/editor/addParagraph')}</button>
            {index > 0 && <button type="button" onClick={() => setParagraphs([
              ...paragraphs.slice(0, index - 1), part, paragraphs[index - 1], ...paragraphs.slice(index + 1),
            ])}>{translateCatalog(locale, '/interface/workspaceLayoutControlsCopy/up')}</button>}
            {paragraphs.length > 1 && part.text === '' && <button type="button" onClick={() => setParagraphs(paragraphs.filter(unit => unit.id !== part.id))}>{translateCatalog(locale, '/common/delete')}</button>}
          </div>
        </div>;
      })}</div>
    </div>
    {history.length > 0 && <details>
      <summary>{translateCatalog(locale, '/studio/navigation/history')} ({history.length})</summary>
      <ol>{history.map((review, i) => <li key={i}>
        <time dateTime={review.reviewedAt}>{new Date(review.reviewedAt).toLocaleString(locale)}</time>
        {review.reviewedByAgentId && ` · ${review.reviewedByAgentId}`}
      </li>)}</ol>
    </details>}
    <label>{copy('notes')}<textarea aria-label={copy('notes')} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
    <label>{copy('equivalence')}<select aria-label={copy('equivalence')} value={equivalence} onChange={(event) => setEquivalence(event.target.value as TranslationEquivalence)}>
      {(['unassessed', 'equivalent', 'adapted'] as const).map((value) => <option key={value} value={value}>{copy(value)}</option>)}
    </select></label>
    <div className="omi-translation-controls">
      <button type="button" className="studio-menu-secondary-action" disabled={!dirty} onClick={() => onSave({ ...(targetChanged && { targetUnits: paragraphs }), notes, equivalence })}>{copy('save')}</button>
      <button type="button" className="studio-menu-secondary-action" disabled={!canReview || reviewed} onClick={() => onSave({ status: 'reviewed' })}>{copy('markReviewed')}</button>
      {freshness === 'missing' ? <button type="button" className="studio-menu-secondary-action" onClick={onArchive}>{copy('archive')}</button> : null}
    </div>
  </article>;
}
