import { getCatalogSurface } from '../i18n/catalogSurface';
import { projectCopy } from '../i18n/project';
import { languageNames } from '../i18n/codeLanguages';
import { runnable, type Runnable } from './code/runtime/protocol';
import { FolderPlus, BookOpen, FilePlus2, LibraryBig } from 'lucide-react';
import { useState } from 'react';

import { createAndOpenBlankOmiDocument, createAndOpenPublicationFromTemplate } from '../app/newDocumentActions';
import { useTranslation } from '../i18n';
import type { OmiVolumeKind } from '../model/documentProfile';
import { PublicationIdentifierFields } from './PublicationIdentifierFields';
import type { OmiTitleMatter } from '../model/frontMatter';
import type { PublicationKind } from '../model/publicationIdentifiers';
import { getPublicationMatterCopy } from '../i18n/publicationMatter';
import { publicationTemplatesCopy } from '../i18n/publicationTemplates';
import type { PublicationTemplate } from '../model/publicationTemplates';
import { PublicationTemplateSelector, usePublicationTemplates } from './PublicationTemplateSelector';
import './NewDocumentActions.css';

interface NewDocumentActionsProps {
  onCreated?: () => void;
  variant?: 'menu' | 'empty-workspace';
}

export function NewDocumentActions({
  onCreated,
  variant = 'menu',
}: NewDocumentActionsProps) {
  const { locale } = useTranslation();
  const copy = getCopy(locale);
  const project = projectCopy(locale);
  const [creatingProject, setCreatingProject] = useState(false);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [language, setLanguage] = useState<Runnable | 'latex' | ''>('');
  const [volumeKind, setVolumeKind] = useState<OmiVolumeKind | null>(null);
  const [publicationKind, setPublicationKind] = useState<PublicationKind>('volume');
  const [title, setTitle] = useState('');
  const [titleMatter, setTitleMatter] = useState<OmiTitleMatter>({});
  const publicationCopy = getPublicationMatterCopy(locale);
  const templateCopy = publicationTemplatesCopy(locale);
  const { templates, loadError } = usePublicationTemplates();
  const [template, setTemplate] = useState<PublicationTemplate>();
  const [busy, setBusy] = useState(false);
  const [templateError, setTemplateError] = useState(false);

  const createProject = () => {
    if (busy || !name.trim()) return;
    createAndOpenBlankOmiDocument({ kind: 'project', locale, title: name.trim(), project: { notes, language: language || undefined } });
    setCreatingProject(false);
    setName('');
    setNotes('');
    setLanguage('');
    onCreated?.();
  };

  const createStudy = () => {
    createAndOpenBlankOmiDocument({ kind: 'study', locale });
    onCreated?.();
  };

  const createVolume = async (volumeKind: OmiVolumeKind) => {
    if (busy) return;
    setBusy(true); setTemplateError(false);
    try {
      const input = { kind: 'volume' as const, volumeKind: publicationKind === 'journal-issue' ? 'edited-volume' as const : volumeKind,
        publicationKind, title, titleMatter, locale };
      if (template?.kind === publicationKind) await createAndOpenPublicationFromTemplate(input, template);
      else createAndOpenBlankOmiDocument(input);
      onCreated?.();
      setVolumeKind(null);
      setTitle('');
      setTitleMatter({});
      setTemplate(undefined);
    } catch { setTemplateError(true); }
    finally { setBusy(false); }
  };

  return (
    <section
      className={`omi-new-document-actions omi-new-document-actions--${variant}`}
      aria-labelledby={`omi-new-document-title-${variant}`}
    >
      <div className="omi-new-document-heading">
        <strong id={`omi-new-document-title-${variant}`}>{copy.title}</strong>
        <p>{/^(en|hu|de)\b/.test(locale) ? project.create : copy.description}</p>
      </div>

      <div className="omi-new-document-grid">
        <button type="button" disabled={busy} onClick={createStudy}>
          <FilePlus2 size={20} aria-hidden="true" />
          <span><strong>{copy.study}</strong><small>{copy.studyDescription}</small></span>
        </button>
        <button type="button" disabled={busy} onClick={() => { setCreatingProject(false); setPublicationKind('volume'); setTemplate(undefined); setVolumeKind('monograph'); }}>
          <BookOpen size={20} aria-hidden="true" />
          <span><strong>{copy.monograph}</strong><small>{copy.monographDescription}</small></span>
        </button>
        <button type="button" disabled={busy} onClick={() => { setCreatingProject(false); setPublicationKind('volume'); setTemplate(undefined); setVolumeKind('edited-volume'); }}>
          <LibraryBig size={20} aria-hidden="true" />
          <span><strong>{copy.editedVolume}</strong><small>{copy.editedVolumeDescription}</small></span>
        </button>
        <button type="button" disabled={busy} aria-expanded={creatingProject}
          onClick={() => { setVolumeKind(null); setCreatingProject(true); }}>
          <FolderPlus size={20} aria-hidden="true" />
          <span><strong>{project.newProject}</strong><small>{project.description}</small></span>
        </button>
      </div>
      {creatingProject && <form className="omi-new-publication-form omi-project-form"
        onSubmit={event => { event.preventDefault(); createProject(); }}>
        <label>{project.name}<input required maxLength={256} value={name} onChange={event => setName(event.target.value)} /></label>
        <label>{project.notes}<textarea rows={3} maxLength={8192} value={notes} onChange={event => setNotes(event.target.value)} /></label>
        <label>{project.starter}<select value={language} onChange={event => setLanguage(event.target.value as Runnable | 'latex' | '')}>
          <option value="">{project.none}</option>
          <option value="latex">{languageNames.latex}</option>
          {runnable.map(id => <option key={id} value={id}>{languageNames[id]}</option>)}
        </select></label>
        <div className="omi-new-publication-form-actions">
          <button type="submit" disabled={!name.trim() || busy}>{copy.create}</button>
          <button type="button" onClick={() => setCreatingProject(false)}>{copy.cancel}</button>
        </div>
      </form>}
      {volumeKind ? <form className="omi-new-publication-form" onSubmit={(event) => { event.preventDefault(); void createVolume(volumeKind); }}>
        <fieldset disabled={busy} className="omi-new-publication-template-fields">
        <label>{publicationCopy.kind}<select value={publicationKind} onChange={(event) => { setPublicationKind(event.target.value as PublicationKind); setTemplate(undefined); }}>
          <option value="volume">{publicationCopy.volume}</option>
          <option value="journal-issue">{publicationCopy.journal}</option>
        </select></label>
        <PublicationTemplateSelector templates={templates} locale={locale} kind={publicationKind} value={template?.id ?? ''} onChange={setTemplate} />
        {loadError ? <p role="alert">{templateCopy.loadError}</p> : null}
        <label>{copy.publicationTitle}<input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        {publicationKind === 'volume' ? <label>{templateCopy.seriesTitle}<input value={titleMatter.seriesTitle ?? template?.defaults.seriesTitle ?? ''}
          onChange={(event) => setTitleMatter((previous) => ({ ...previous, seriesTitle: event.target.value }))} /></label> : null}
        <PublicationIdentifierFields locale={locale} kind={publicationKind} values={{ ...template?.defaults, ...titleMatter }}
          onChange={(field, value) => setTitleMatter((previous) => ({ ...previous, [field]: value }))} />
        <div className="omi-new-publication-form-actions">
          <button type="submit">{copy.create}</button>
          <button type="button" onClick={() => setVolumeKind(null)}>{copy.cancel}</button>
        </div>
        </fieldset>
        {templateError ? <p role="alert">{templateCopy.error}</p> : null}
        {busy ? <p role="status">{templateCopy.busy}</p> : null}
      </form> : null}
    </section>
  );
}

function getCopy(locale: string) {
  const catalogCopy = getCatalogSurface(locale, 'interface', 'newDocumentActions');
  if (catalogCopy) return catalogCopy;

  if (locale === 'hu') return {
    title: 'Új dokumentum',
    description: 'Új OMI-tanulmány, kötet vagy folyóiratszám létrehozása.',
    publicationTitle: 'A kötet vagy folyóiratszám címe', create: 'Létrehozás', cancel: 'Mégse',
    study: 'Új OMI tanulmány',
    studyDescription: 'Önálló tanulmány saját címmel, metaadatokkal és tartalommal.',
    monograph: 'Új OMI monográfia',
    monographDescription: 'Egyszerzős kötet fejezetekkel és közös apparátussal.',
    editedVolume: 'Új kötet / folyóiratszám',
    editedVolumeDescription: 'Több szerző külön szerkeszthető tanulmányai egy kiadványban.',
  };
  if (locale === 'de') return {
    title: 'Neues Dokument',
    description: 'Neuen OMI-Beitrag, Band oder neues Zeitschriftenheft erstellen.',
    publicationTitle: 'Titel des Bandes oder Zeitschriftenhefts', create: 'Erstellen', cancel: 'Abbrechen',
    study: 'Neue OMI-Studie',
    studyDescription: 'Eigenständiger Beitrag mit eigenem Titel, Metadaten und Inhalt.',
    monograph: 'Neue OMI-Monografie',
    monographDescription: 'Ein einbändiges Werk mit Kapiteln und gemeinsamem Apparat.',
    editedVolume: 'Neuer Band oder Heft',
    editedVolumeDescription: 'Getrennt bearbeitbare Beiträge mehrerer Autorinnen und Autoren.',
  };
  return {
    title: 'New document',
    description: 'Create an OMI study, volume or journal issue.',
    publicationTitle: 'Volume or journal issue title', create: 'Create', cancel: 'Cancel',
    study: 'New OMI study',
    studyDescription: 'A standalone study with its own title, metadata, and content.',
    monograph: 'New OMI monograph',
    monographDescription: 'A single-author volume with chapters and shared scholarly apparatus.',
    editedVolume: 'New volume or issue',
    editedVolumeDescription: 'A volume or journal issue with independently editable studies.',
  };
}
