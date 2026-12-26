import { useMemo, useState } from 'react';
import { canRemoveProjectRecord, stageAddBibliographicRecord, stageRemoveProjectRecord, stageUpdateBibliographicRecord } from '../../../app/citationActions';
import { stageRenameLatexLabel, stageUpdateCrossReference } from '../../../app/crossReferenceActions';
import { useStudioStore } from '../../../app/useStudioStore';
import { citationKey, newProjectRecord } from '../../../editor/latexBibliography';
import { projectLatex, type Projection } from '../../../editor/latexManuscript';
import { exportLatexProject, linkedDatabases, linkedTargets, projectMain, updateSource } from '../../../editor/latexSource';
import { useFormattingStore } from '../../../editor/useFormattingEditor';
import { latexCopy } from '../../../i18n/latex';
import { labelKey, type CrossData } from '../../../model/latexCrossReferences';
import { noteBibliography } from '../../../model/latexNoteBibliography';
import { renameNamedAnchor } from '../../../model/namedAnchors';
import type { OmiBibliographicRecord } from '../../../types/omi';

type Props = { base: Projection; index: number; lang: string; disabled: boolean; current: () => boolean; reload: () => void };

export function LatexLinks({ base, index, lang, disabled, current, reload }: Props) {
  const copy = latexCopy(lang);
  const data = useMemo(() => {
    try { return { ...linkedTargets(base, index), databases: linkedDatabases(base, index) }; }
    catch { return; }
  }, [base, index]);
  const [labelId, selectLabel] = useState('');
  const [label, setLabel] = useState('');
  const [refId, selectRef] = useState('');
  const [targetId, selectTarget] = useState('');
  const [file, selectFile] = useState('');
  const [recordId, selectRecord] = useState('');
  const [key, setKey] = useState('');
  const [title, setTitle] = useState('');
  const [type, setType] = useState('book');
  const [error, fail] = useState('');
  if (!data) return <div role="alert">{copy.conflict}</div>;
  const { labels, references, databases } = data;
  const anchor = labels.find(a => a.id === labelId) ?? labels[0];
  const ref = references.find(item => item.id === refId) ?? references[0];
  const db = databases.find(item => item.ref.id === file) ?? databases[0];
  const record = db?.records.find(item => item.id === recordId);
  const library = base.bibliography;
  const target = useFormattingStore.getState().target;
  const name = (id: string) => base.links.originals.get(id) ?? base.links.keys.get(id);
  const canDelete = record && db?.canDelete(record.id) && canRemoveProjectRecord(useStudioStore.getState().manuscript, record.id);

  // Replay the entire linked project before changing the library. In particular,
  // a protected paragraph, an ambiguous key or a changed source must fail first.
  function commit(save: () => boolean, links: CrossData, records?: OmiBibliographicRecord[]) {
    if (disabled || !current()) return fail(copy.stale);
    try {
      const proposed = records && library ? noteBibliography(records, library.style, library.locale,
        [...library.occurrences.values()], library.bodyStyle) : library;
      const next = projectLatex(base.doc, [...base.notes.values()], proposed, links);
      if (projectMain(base, index)) exportLatexProject(next, index, false);
      else updateSource(next, index);
      if (!current() || !save()) return fail(copy.blockedEdit);
      reload();
    } catch { fail(copy.blockedEdit); }
  }
  function changeRecord(remove = false) {
    if (!db || !library || !target?.canImportReferences?.()) return fail(copy.referencesUnavailable);
    if (remove) {
      if (!record || !canDelete || !window.confirm(copy.confirmRemove)) return;
      return commit(() => stageRemoveProjectRecord(record.id), base.crossData, library.records.filter(r => r.id !== record.id));
    }
    if (!citationKey.test(key) || library.targets.has(key)) return fail(copy.blockedEdit);
    if (record) {
      const updated = { ...record, identifiers: record.identifiers.map(item => item.scheme === 'bibtex' ? { ...item, value: key } : item) };
      commit(() => stageUpdateBibliographicRecord(record.id, updated), base.crossData,
        library.records.map(r => r.id === record.id ? updated : r));
    } else {
      if (!title.trim()) return fail(copy.blockedEdit);
      const added = newProjectRecord(db.ref, key, title, type);
      commit(() => stageAddBibliographicRecord(added), base.crossData, [...library.records, added]);
    }
  }
  return <div className="tex-link-tools">
    {!anchor && !db && <div className="tex-help">{copy.noLinks}</div>}
    {anchor && <fieldset disabled={disabled || !target?.canImportCrossReferences?.()}>
      <label>{copy.label}<select value={anchor.id} onChange={e => { selectLabel(e.target.value); setLabel(''); }}>
        {labels.map(a => <option key={a.id} value={a.id}>{name(a.targetId)}</option>)}
      </select></label>
      <label>{copy.key}<input value={label} maxLength={256} onChange={e => setLabel(e.target.value)} /></label>
      <button type="button" disabled={!labelKey.test(label)} onClick={() => commit(() => stageRenameLatexLabel(anchor.id, label),
        { ...base.crossData, namedAnchors: base.crossData.namedAnchors?.map(a => a.id === anchor.id ? renameNamedAnchor(a, label) : a) })}>
        {copy.rename}</button>
    </fieldset>}
    {ref && labels.length > 0 && <fieldset disabled={disabled || !target?.canImportCrossReferences?.()}>
      <label>{copy.occurrence}<select value={ref.id} onChange={e => { selectRef(e.target.value); selectTarget(''); }}>
        {references.map((r, i) => <option key={r.id} value={r.id}>{i + 1} · {name(r.targetId)}</option>)}
      </select></label>
      <label>{copy.destination}<select value={targetId || ref.targetId} onChange={e => selectTarget(e.target.value)}>
        {labels.map(a => <option key={a.id} value={a.targetId}>{name(a.targetId)}</option>)}
      </select></label>
      <button type="button" disabled={!targetId || targetId === ref.targetId} onClick={() => {
        const targetKind = base.links.targets.get(base.links.keys.get(targetId) ?? '')?.kind;
        if (!targetKind) return fail(copy.blockedEdit);
        commit(() => stageUpdateCrossReference(ref.id, { targetId, targetKind }),
          { ...base.crossData, crossReferences: base.crossData.crossReferences?.map(r => r.id === ref.id ? { ...r, targetId, targetKind } : r) });
      }}>{copy.retarget}</button>
    </fieldset>}
    {db && <fieldset disabled={disabled || !target?.canImportReferences?.()}>
      <label>{copy.database}<select value={db.ref.id} onChange={e => { selectFile(e.target.value); selectRecord(''); setKey(''); }}>
        {databases.map(d => <option key={d.ref.id} value={d.ref.id}>{d.ref.name}</option>)}
      </select></label>
      <label>{copy.record}<select value={recordId} onChange={e => { selectRecord(e.target.value); setKey(''); }}>
        <option value="">{copy.newRecord}</option>
        {db.records.map(r => <option key={r.id} value={r.id}>{library?.keys.get(r.id)} · {r.title}</option>)}
      </select></label>
      <label>{copy.key}<input value={key} maxLength={256} onChange={e => setKey(e.target.value)} /></label>
      {!record && <>
        <label>{copy.type}<select value={type} onChange={e => setType(e.target.value)}>
          <option value="book">{copy.book}</option><option value="journal-article">{copy.article}</option>
          <option value="book-chapter">{copy.chapter}</option>
        </select></label>
        <label>{copy.recordTitle}<input value={title} maxLength={8192} onChange={e => setTitle(e.target.value)} /></label>
      </>}
      <button type="button" disabled={!citationKey.test(key) || (!record && !title.trim())} onClick={() => changeRecord()}>
        {record ? copy.rename : copy.create}</button>
      {record && <button type="button" disabled={!canDelete} onClick={() => changeRecord(true)}>{copy.remove}</button>}
    </fieldset>}
    {error && <div role="alert">{error}</div>}
  </div>;
}
