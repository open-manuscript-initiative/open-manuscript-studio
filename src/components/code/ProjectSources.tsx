import { lazy, Suspense, useMemo, useState } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { checkCopy } from '../../i18n/codeChecks';
import { ListChecks, CodeXml, GitBranch, Plus } from 'lucide-react';
import { projectCopy } from '../../i18n/project';
import { projectFileName, linkedSource, sourceLanguage } from '../../editor/codeDocument';
import { useFormattingStore } from '../../editor/useFormattingEditor';
import { projectPage, projectPageCopy, projectPageSize } from './projectPage';
import './ProjectSources.css';

const DocumentationPanel = lazy(() => import('./DocumentationPanel'));
const ProjectGitHub = lazy(() => import('./ProjectGitHub'));

export function ProjectSources({ editor, locale, open, check, append }: {
  editor: Editor; locale: string; open: () => void; check: () => void; append: () => void;
}) {
  const copy = projectCopy(locale);
  const [github, setGithub] = useState(false);
  const [documentation, setDocumentation] = useState(false);
  const [selected, select] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const paging = projectPageCopy(locale);
  const sources = useEditorState({ editor, selector: ({ editor }) => {
    const entries: { id: string; name: string }[] = [];
    const doc = editor.state.doc;
    doc.forEach((node, pos) => {
      const { omiBlockId: id, omiSourceName, language } = node.attrs;
      if (node.type.name !== 'codeBlock' || linkedSource(doc, id)?.pos !== pos) return;
      const name = typeof omiSourceName === 'string' ? omiSourceName : 'source';
      entries.push({ id, name: projectFileName(name, sourceLanguage(language)) });
    });
    return entries;
  } });
  const visible = useMemo(() => projectPage(sources, query, page), [sources, query, page]);
  const active = sources.find(item => item.id === selected) ?? sources[0];
  const folders = new Map<string, React.ReactElement[]>();
  visible.items.forEach(({ name, id }, index) => {
    const folder = name.slice(0, name.lastIndexOf('/') + 1);
    if (!folders.has(folder)) folders.set(folder, []);
    folders.get(folder)!.push(<option key={id} value={id}>{visible.page * projectPageSize + index + 1} · {name}</option>);
  });

  function launch(create: boolean, action = open) {
    if (editor.isDestroyed || !editor.isEditable) return;
    editor.view.focus();
    if (useFormattingStore.getState().target?.editor !== editor) return;
    if (create) { append(); return; }
    const source = active && linkedSource(editor.state.doc, active.id);
    if (source && editor.commands.setTextSelection(source.pos + 1)) action();
  }

  return <div className="omi-project-sources" role="group" aria-label={copy.sources}>
    <strong>{copy.project}</strong>
    {active && <>
      {sources.length > projectPageSize && <><input aria-label={paging.search} placeholder={paging.search} value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} />
        <button type="button" disabled={visible.page === 0} onClick={() => setPage(visible.page - 1)}>{paging.previous}</button>
        <span>{visible.total}/{sources.length} · {visible.page + 1}/{visible.pages}</span>
        <button type="button" disabled={visible.page + 1 >= visible.pages} onClick={() => setPage(visible.page + 1)}>{paging.next}</button></>}
      <select aria-label={copy.sources} value={active.id} onChange={event => select(event.target.value)}>
        {!visible.items.some(item => item.id === active.id) && <option value={active.id}>{active.name}</option>}
        {[...folders].map(([folder, items]) => folder
          ? <optgroup key={folder} label={folder}>{items}</optgroup> : items)}
      </select>
      <button type="button" onClick={() => launch(false)}><CodeXml size={16} aria-hidden />{copy.edit}</button>
      <button type="button" onClick={() => launch(false, check)}><ListChecks size={16} aria-hidden />{checkCopy(locale.split('-')[0]!).project}</button>
    </>}
    <button type="button" onClick={() => launch(true)}><Plus size={16} aria-hidden />{copy.add}</button>
    <button type="button" onClick={() => setGithub(true)}><GitBranch size={16} aria-hidden />GitHub</button>
    <button type="button" onClick={() => setDocumentation(true)}>{locale.startsWith('hu') ? 'Fejlesztési dokumentáció' : locale.startsWith('de') ? 'Entwicklungsdokumentation' : 'Development documentation'}</button>
    {documentation && <Suspense fallback={null}><DocumentationPanel editor={editor} locale={locale} activeName={active?.name} open={open} close={() => setDocumentation(false)} /></Suspense>}
    {github && <Suspense fallback={null}><ProjectGitHub editor={editor} locale={locale} close={() => setGithub(false)} /></Suspense>}
  </div>;
}
