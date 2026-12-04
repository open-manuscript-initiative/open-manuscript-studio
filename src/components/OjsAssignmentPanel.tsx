import { translationTaskCopy, translationLanguage } from '../model/translationAssignmentProfile';
import { useEffect, useMemo, useState } from 'react';

import { useTranslation } from '../i18n';
import { AssignmentRows, getCopy } from './AssignmentRows';
import {
  reconnectOjsAssignment,
  completeExternalAssignment,
  createOjsAssignment,
  listOjsAssignments,
  type OjsAssignmentLaunchContext,
  type OjsAssignmentSummary,
  type OjsAssignmentType,
} from '../services/ojsAssignmentApi';

export function OjsAssignmentPanel({
  actorMode,
  context,
}: {
  actorMode: 'editor' | 'author';
  context: OjsAssignmentLaunchContext;
}) {
  const { locale } = useTranslation();
  const platform = context.platform ?? 'ojs';
  const copy = Object.fromEntries(Object.entries(getCopy(locale)).map(([key, value]) => [key, value.replaceAll('OJS', platform.toUpperCase())])) as ReturnType<typeof getCopy>;
  const platformText = (text: string) => text.replaceAll('OJS', platform.toUpperCase());
  const [assignments, setAssignments] = useState<OjsAssignmentSummary[]>([]);
  const [reviewerEmail, setReviewerEmail] = useState(context.candidates[0]?.email ?? '');
  const [assignmentType, setAssignmentType] = useState<OjsAssignmentType>('scientific_review');
  const [sourceLanguage, setSourceLanguage] = useState('');
  const [targetLanguage, setTargetLanguage] = useState('');
  const [publicationLanguages, setPublicationLanguages] = useState(context.publicationLanguages ?? []);
  let canonicalTarget = '';
  try { canonicalTarget = translationLanguage(targetLanguage); } catch { /* Still entering a language. */ }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const visibleAssignments = useMemo(
    () => actorMode === 'author'
      ? assignments.filter((item) => item.assignmentType === 'language_review' || item.assignmentType === 'translation')
      : assignments,
    [actorMode, assignments],
  );

  useEffect(() => {
    let active = true;
    void listOjsAssignments(context.grant, platform)
      .then((result) => {
        if (active) setAssignments(result.assignments);
      })
      .catch((caught) => {
        if (active) setError(caught instanceof Error ? caught.message : copy.loadError);
      });
    return () => { active = false; };
  }, [context.grant, platform, copy.loadError]);

  async function addAssignment(): Promise<void> {
    if (actorMode !== 'editor' || !reviewerEmail) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const candidate = context.candidates.find((item) => item.email === reviewerEmail);
      const assignment = await createOjsAssignment({
        context,
        reviewerEmail,
        reviewerFullName: candidate?.fullName,
        assignmentType,
        publicationLanguages,
        sourceLanguage: sourceLanguage || undefined,
        targetLanguage: targetLanguage || undefined,
      });
      setAssignments((current) => [...current, assignment]);
      if (assignment.accountStatus === 'pending') {
        setNotice(assignment.invitationSent === false ? copy.inviteFailed : copy.inviteSent);
      } else {
        setNotice(copy.assignmentCreated);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : copy.createError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="studio-menu-view">
      <div className="studio-menu-view-header">
        <div>
          <h3>{copy.title}</h3>
          <p>{actorMode === 'editor' ? copy.editorDescription : copy.authorDescription}</p>
        </div>
      </div>

      {error ? <p role="alert" className="studio-settings-future-note">{error}</p> : null}
      {notice ? <p role="status" className="studio-settings-hint">{notice}</p> : null}

      {actorMode === 'editor' ? (
        <section className="studio-settings-card">
          <div className="studio-settings-card-header">
            <div><h4>{copy.add}</h4><p>{platformText(copy.ojsCandidates)}</p></div>
          </div>
          <div className="studio-manuscript-fields">
            <label>
              <span>{copy.person}</span>
              <select value={reviewerEmail} onChange={(event) => setReviewerEmail(event.target.value)}>
                <option value="">{copy.choose}</option>
                {context.candidates.map((candidate) => (
                  <option key={candidate.externalId} value={candidate.email}>
                    {candidate.fullName} — {candidate.email}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{copy.role}</span>
              <select value={assignmentType} onChange={(event) => setAssignmentType(event.target.value as OjsAssignmentType)}>
                <option value="scientific_review">{copy.scientific}</option>
                <option value="language_review">{copy.language}</option>
                <option value="translation">{copy.translation}</option>
              </select>
            </label>
            {assignmentType === 'translation' ? (
              <>
                <label><span>{copy.sourceLanguage}</span><input value={sourceLanguage} onChange={(event) => setSourceLanguage(event.target.value)} /></label>
                <label><span>{copy.targetLanguage}</span><input value={targetLanguage} onChange={(event) => setTargetLanguage(event.target.value)} /></label>
                <label><input type="checkbox" checked={Boolean(canonicalTarget && publicationLanguages.includes(canonicalTarget))} onChange={event => {
                  try { const language = translationLanguage(targetLanguage); setPublicationLanguages(current => event.target.checked ? [...new Set([...current, language])] : current.filter(item => item !== language)); } catch { setError(copy.createError); }
                }} disabled={!canonicalTarget || (context.publicationLanguages ?? []).includes(canonicalTarget)} />{translationTaskCopy(locale).fullTextLanguage}</label>
              </>
            ) : null}
          </div>
          <button type="button" className="studio-menu-primary-action" disabled={busy || !reviewerEmail} onClick={() => void addAssignment()}>
            {busy ? copy.adding : copy.add}
          </button>
          <p className="studio-settings-hint">{copy.accountHint}</p>
        </section>
      ) : null}

      <section className="studio-settings-card">
        <div className="studio-settings-card-header"><div><h4>{copy.current}</h4></div></div>
        <AssignmentRows mode="live" copy={copy} assignments={visibleAssignments} actions={assignment=><>
                {actorMode === 'editor' && assignment.status === 'submitted' && assignment.assignmentType !== 'scientific_review' ? <button disabled={busy} onClick={() => {
                  setBusy(true); setError('');
                  void completeExternalAssignment(context, assignment.id)
                    .then(() => setAssignments(current => current.map(item => item.id === assignment.id ? { ...item, status: 'completed' } : item)))
                    .catch(caught => setError(caught instanceof Error ? caught.message : copy.createError))
                    .finally(() => setBusy(false));
                }}>{locale === 'hu' ? 'Munka elfogadása és lezárása' : locale === 'de' ? 'Arbeit annehmen und abschließen' : 'Accept and complete work'}</button> : null}
                {actorMode === 'editor' ? <button disabled={busy} onClick={() => {
                  setBusy(true); setError(''); setNotice('');
                  void reconnectOjsAssignment(context.grant, assignment.id, platform)
                    .then(() => setNotice(platformText(locale === 'hu' ? 'Az OJS-kapcsolat helyreállt. A közreműködő újrapróbálhatja a visszaküldést.' : locale === 'de' ? 'OJS-Verbindung wiederhergestellt. Die Übertragung kann erneut versucht werden.' : 'OJS connection restored. The participant can retry returning the task.')))
                    .catch(caught => setError(caught instanceof Error ? caught.message : copy.createError))
                    .finally(() => setBusy(false));
                }}>{platformText(locale === 'hu' ? 'OJS-kapcsolat helyreállítása' : locale === 'de' ? 'OJS-Verbindung wiederherstellen' : 'Restore OJS connection')}</button> : null}
        </>}/>
      </section>
    </section>
  );
}

