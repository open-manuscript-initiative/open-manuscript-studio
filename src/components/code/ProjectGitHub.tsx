import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import { useStudioStore } from '../../app/useStudioStore';
import { useAuthStore } from '../../store/authStore';
import { linkedSource, manuscriptOutput, projectFiles, readCodeFile } from '../../editor/codeDocument';
import { isExplicitAcceptanceMutationBlocked } from '../../editor/publicationEditorActivity';
import { development } from '../../i18n/development';
import { githubCopy } from '../../i18n/projectGitHub';
import { LineHistory } from './LineHistory';
import { BranchMerge } from './BranchMerge';
import { fileCountLimit, type BranchPlan, github, GitHubError, safePart, type Failure, type Listing, type Repository } from '../../integrations/github/client';
import { changedRange, stagedSource, pullSources, resolveSources, reviewSources, sourcePairs, type Review } from '../../integrations/github/sources';
import { destinationFor } from '../../integrations/github/destination';
import { inspectProject, packageProject } from '../../integrations/github/projectPackage';
import { saveExportBlob } from '../../services/exportFileDelivery';
import { activeSharedResults, hasLocalResultsOwner } from './beforePublication';
import { sharedWritable } from './sharedResults';
import './ProjectGitHub.css';

type Snapshot = { target: Listing; check: () => void; sources: ReturnType<typeof sourcePairs> };
type Backup = { name: string; bytes: Uint8Array; check: () => void };
type Connection = { api: ReturnType<typeof github>; repo: Repository };

export default function ProjectGitHub({ editor, locale, close }: {
  editor: Editor; locale: string; close: () => void;
}) {
  const copy = githubCopy(locale);
  const dev = development(locale);
  const [omitted, exclude] = useState(new Map<string, Set<number>>());
  const [compareTo, chooseBase] = useState('');
  const [distance, setDistance] = useState<Awaited<ReturnType<Connection['api']['branchDistance']>>>();
  const [historical, setHistorical] = useState<{ item: Review; sha: string; text: string }>();
  const [historyApproved, approveHistory] = useState(false);
  const historyCopy = locale.startsWith('hu') ? {
    preview: 'Verzió előnézete', restore: 'Korábbi verzió alkalmazása helyben', confirm: 'Átnéztem a visszaállítandó változatot',
    help: 'Csak a helyi forrás módosul, egy lépésben visszavonható. A GitHub-ág változatlan marad.', current: 'Helyi forrás', old: 'Korábbi verzió',
  } : locale.startsWith('de') ? {
    preview: 'Revision ansehen', restore: 'Frühere Revision lokal anwenden', confirm: 'Ich habe die frühere Revision geprüft',
    help: 'Nur die lokale Quelle wird geändert, in einem Schritt rückgängig. Der GitHub-Branch bleibt unverändert.', current: 'Lokale Quelle', old: 'Frühere Revision',
  } : {
    preview: 'Preview revision', restore: 'Apply historical revision locally', confirm: 'I reviewed the historical revision',
    help: 'Only the local source changes, undoable in one step. The GitHub branch is unchanged.', current: 'Local source', old: 'Historical revision',
  };
  const [logs, setLogs] = useState(new Map<string, Awaited<ReturnType<Connection['api']['history']>>>());
  const dialog = useRef<HTMLDialogElement>(null);
  const token = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const user = useAuthStore(state => state.session?.userId);
  const id = useStudioStore(state => state.manuscript.id);
  const [owner] = useState({ user, id, editor });
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, fail] = useState<Failure>();
  const [status, report] = useState('');
  const [commitUrl, link] = useState('');
  const [preference] = useState(() => destinationFor(user, id));
  const [saved, remember] = useState(() => preference.read());
  const [address, setAddress] = useState(saved?.name ?? '');
  const [connection, connect] = useState<Connection>();
  const [branch, setBranch] = useState('');
  const [folder, setFolder] = useState('');
  const [localFolder, chooseFolder] = useState('');
  const [folders] = useState(() => [...new Set(projectFiles(editor.state.doc)
    .filter(file => file.name.includes('/')).map(file => file.name.slice(0, file.name.lastIndexOf('/'))))]);
  const [snapshot, show] = useState<Snapshot>();
  const [selected, select] = useState<string[]>([]);
  const [reviews, review] = useState<Review[]>();
  const staged = useMemo(() => new Map(reviews?.filter(row => !row.same && row.local).map(row =>
    [row.name, stagedSource(row, omitted.get(row.name))])), [reviews, omitted]);
  const [full, setFull] = useState(false);
  const [name, rename] = useState('project.omi');
  const [backup, prepare] = useState<Backup>();
  const [approved, approve] = useState(false);
  const [message, describe] = useState('');
  const [plan, setPlan] = useState<BranchPlan>();
  const [workBranch, setWorkBranch] = useState('');
  const [base, setBase] = useState('');
  const [title, setTitle] = useState('');
  const [edits, setEdits] = useState(new Map<string, string>());
  const target = snapshot?.target;
  const api = connection?.api;
  const changes = reviews?.filter(item => !item.same) ?? [];
  const canPull = !omitted.size && changes.length > 0 && changes.every(item => item.remote);
  const canPush = hasLocalResultsOwner(id) && !edits.size && api?.authenticated && (backup || (changes.some(item => staged.get(item.name)?.bytes) && changes.every(item => item.local && !item.remote?.executable)));
  const existing = target?.files.find(item => item.name === name);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => { controller.current?.abort(); element.close(); };
  }, []);
  useLayoutEffect(() => {
    if (owner.editor !== editor || owner.id !== id || owner.user !== user) close();
  }, [owner, editor, id, user, close]);

  function resetReview() {
    setPlan(undefined); setEdits(new Map()); setHistorical(undefined); approveHistory(false);
    exclude(new Map()); setLogs(new Map());
    review(undefined); prepare(undefined); approve(false); describe(''); fail(undefined);
  }
  function resetFiles() {
    setDistance(undefined); setWorkBranch(''); setTitle(''); setBase('');
    resetReview(); select([]); show(undefined); report(''); link(''); setFull(false);
  }
  function disconnect() {
    if (preference.save()) { remember(undefined); setAddress(''); }
    else if (saved) window.alert(copy.storage);
    controller.current?.abort(); connect(undefined); setFolder(''); setBranch(''); resetFiles(); rename('project.omi');
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true); fail(undefined); report(''); link('');
    try { await action(); }
    catch (error) {
      const code = error instanceof GitHubError ? error.code : 'network';
      if (['unknown', 'changed', 'stale'].includes(code)) resetFiles();
      fail(code);
    } finally { setBusy(false); setSending(false); }
  }
  async function openRepo() {
    controller.current?.abort();
    controller.current = new AbortController();
    const secret = token.current!.value;
    token.current!.value = '';
    const client = github(secret, controller.current.signal);
    const repo = await client.repository(address);
    connect({ repo, api: client });
    const previous = saved?.name === repo.name ? saved : undefined;
    setBranch(previous?.branch ?? repo.branch);
    setFolder(previous?.folder ?? '');
  }
  async function browse() {
    if (!connection) return;
    resetFiles();
    const target = await connection.api.list(connection.repo, branch, folder);
    const doc = editor.state.doc;
    const shared = activeSharedResults(id);
    const signal = controller.current!.signal;
    function check() {
      const state = useStudioStore.getState();
      if (signal.aborted || editor.isDestroyed || !editor.isEditable || !editor.view.dom.isConnected ||
        !editor.state.doc.eq(doc) || !state.hasOpenDocument || state.manuscript.id !== id ||
        useAuthStore.getState().session?.userId !== user || isExplicitAcceptanceMutationBlocked(id) ||
        activeSharedResults(id) !== shared || (shared && (!sharedWritable(shared) || shared.provider.hasUnsyncedChanges))) {
        throw new GitHubError('stale');
      }
    }
    check();
    chooseBase(target.repo.branch === branch ? '' : target.repo.branch);
    setBase(target.repo.branch === branch ? '' : target.repo.branch);
    show({ target, check, sources: sourcePairs(doc, target, localFolder) });
  }
  async function createBranch() {
    if (!snapshot || !connection) return;
    setSending(true);
    await connection.api.createBranch(snapshot.target, workBranch, snapshot.check);
    connect({ ...connection, repo: { ...connection.repo, branches: [...connection.repo.branches, workBranch] } });
    resetFiles();
    setBranch(workBranch);
    report(copy.created + ' · ' + workBranch);
  }
  async function openPull() {
    if (!snapshot || !api) return;
    setSending(true);
    const url = await api.openPull(snapshot.target, base, title, snapshot.check);
    resetFiles();
    report(copy.opened);
    link(url);
  }
  function edit(name: string, text?: string) {
    const next = new Map(edits);
    if (text === undefined) next.delete(name);
    else next.set(name, text);
    setEdits(next);
    approve(false);
  }
  async function compare() {
    if (!snapshot || !api) return;
    snapshot.check();
    const pairs = snapshot.sources.pairs.filter(item => selected.includes(item.name));
    const result = await reviewSources(pairs, file => api.read(snapshot.target, file));
    snapshot.check();
    review(result);
  }
  async function pull() {
    if (!snapshot || !api || !canPull || !approved) return;
    await api.ensureCurrent(snapshot.target);
    snapshot.check();
    const resolved = resolveSources(changes, edits);
    const tr = pullSources(editor.state, resolved, localFolder);
    editor.view.dispatch(tr);
    // The structure plugin can append normalizing transactions. Verify
    // the imported sources instead of comparing unrelated paragraph attrs.
    const expected = sourcePairs(tr.doc, snapshot.target, localFolder).pairs;
    for (const change of resolved) {
      const node = expected.find(pair => pair.name === change.name)?.local?.node;
      const actual = node && linkedSource(editor.state.doc, node.attrs.omiBlockId)?.node;
      if (!actual || actual.textContent !== change.text ||
        actual.attrs.omiHideFromPublication !== node?.attrs.omiHideFromPublication) throw new GitHubError('stale');
    }
    resetFiles(); report(copy.applied);
  }
  async function previewRevision(item: Review, sha: string) {
    if (!api || !snapshot || edits.size || omitted.size || !item.remote || !item.local || !logs.get(item.name)?.some(row => row.sha === sha)) return;
    snapshot.check();
    const bytes = await api.readRevision(snapshot.target, item.remote, sha);
    const file = readCodeFile(bytes.buffer);
    if (manuscriptOutput(file.text) !== file.text || file.text.includes('\0')) throw new GitHubError('binary');
    snapshot.check();
    approve(false); approveHistory(false);
    setHistorical({ item, sha, text: file.text });
  }
  async function restoreRevision() {
    if (!api || !snapshot || edits.size || omitted.size || !historical || !historyApproved || !historical.item.local) return;
    await api.ensureCurrent(snapshot.target);
    snapshot.check();
    const changes = resolveSources([historical.item], new Map([[historical.item.name, historical.text]]));
    const tr = pullSources(editor.state, changes, localFolder);
    editor.view.dispatch(tr);
    const actual = linkedSource(editor.state.doc, historical.item.local.node.attrs.omiBlockId)?.node;
    if (!actual || actual.textContent !== historical.text) throw new GitHubError('stale');
    resetFiles(); report(copy.applied);
  }
  async function prepareBackup() {
    if (!api?.authenticated || !snapshot) return;
    snapshot.check();
    if (!snapshot.target.repo.private || !hasLocalResultsOwner(id)) throw new GitHubError('denied');
    if (!safePart(name) || !/\.omi$/i.test(name) || existing?.executable ||
      snapshot.target.blocked.some(item => item.toLowerCase() === name.toLowerCase()) ||
      snapshot.target.files.some(item => item.name !== name && item.name.toLowerCase() === name.toLowerCase())) {
      throw new GitHubError('invalid');
    }
    if (existing) await inspectProject(await api.read(snapshot.target, existing), id);
    snapshot.check();
    useStudioStore.getState().checkpoint('manual');
    const manuscript = useStudioStore.getState().manuscript;
    const bytes = await packageProject(manuscript);
    function check() {
      snapshot!.check();
      if (!hasLocalResultsOwner(id) || useStudioStore.getState().manuscript !== manuscript) throw new GitHubError('stale');
    }
    check();
    prepare({ name, bytes, check });
  }
  async function download() {
    if (!api || !snapshot || !existing) return;
    const bytes = await api.read(snapshot.target, existing);
    await inspectProject(bytes);
    await api.ensureCurrent(snapshot.target);
    const delivery = await saveExportBlob(new Blob([bytes]), existing.name, snapshot.check);
    if (delivery.saved) report(copy.saved);
  }
  async function push() {
    if (!api || !snapshot || !canPush || !approved) return;
    const check = () => {
      (backup?.check ?? snapshot.check)();
      if (!hasLocalResultsOwner(id)) throw new GitHubError('denied');
    };
    check();
    const files = backup ? [backup] : changes.flatMap(item => {
      const bytes = staged.get(item.name)?.bytes;
      return bytes ? [{ name: item.name, bytes }] : [];
    });
    setSending(true);
    const oid = await api.commit(snapshot.target, files, message, check);
    resetFiles();
    report(copy.committed + ' · ' + oid.slice(0, 10));
    link('https://github.com/' + snapshot.target.repo.name + '/commit/' + oid);
  }

  return createPortal(<dialog ref={dialog} className="omi-github" aria-label={copy.title}
    onCancel={event => { event.preventDefault(); close(); }}>
    <header><strong>{copy.title}</strong><button type="button" onClick={close}>{copy.close}</button></header>
    <fieldset disabled={busy}>
      {!connection ? <>
        <label>{copy.repository}<input value={address} placeholder="owner/repo" autoCapitalize="none" spellCheck={false}
          onChange={event => setAddress(event.target.value)} /></label>
        <label>{copy.token}<input ref={token} type="password" autoComplete="off" spellCheck={false} /></label>
        <p>{copy.help}</p>
        <button className="primary" disabled={!address.trim()} onClick={() => void run(openRepo)}>{copy.connect}</button>
      </> : <>
        <div className="row"><strong>{connection.repo.name} · {connection.repo.private ? copy.private : copy.public}</strong>
          <button onClick={disconnect}>{copy.disconnect}</button></div>
        {!connection.repo.private && <p className="notice">{copy.visibility}</p>}
        <div className="row">
          <label>{copy.branch}<input list="omi-gh-branches" value={branch} autoCapitalize="none"
            onChange={e => { resetFiles(); setBranch(e.target.value); }} /></label>
          <datalist id="omi-gh-branches">{connection.repo.branches.map(b => <option value={b} key={b} />)}</datalist>
          {!!folders.length && <label>{copy.localFolder}<select value={localFolder}
            onChange={event => { resetFiles(); chooseFolder(event.target.value); }}>
            <option value="">/</option>
            {folders.map(path => <option key={path} value={path}>{path}</option>)}
          </select></label>}
          <label>{copy.folder}<input value={folder} placeholder="/" autoCapitalize="none"
            onChange={e => { resetFiles(); setFolder(e.target.value); }} /></label>
          <button disabled={!branch} onClick={() => void run(browse)}>{copy.browse}</button>
        </div>
      </>}
      {snapshot && plan && api && <BranchMerge plan={plan} locale={locale} cancel={() => setPlan(undefined)}
        save={(answers, message) => void run(async () => {
          snapshot.check();
          setSending(true);
          const oid = await api.mergeBranches(plan, answers, message, snapshot.check);
          resetFiles();
          report(copy.committed + ' · ' + oid.slice(0, 10));
          link('https://github.com/' + plan.listing.repo.name + '/commit/' + oid);
        })} />}
      {snapshot && target && !plan && <>
        <label className="choice"><input type="checkbox"
          checked={saved?.name === target.repo.name && saved?.branch === branch && saved?.folder === folder}
          onChange={event => {
            if (preference.save(event.target.checked ? target : undefined)) remember(preference.read());
            else report(copy.storage);
          }} />{copy.remember}</label>
        {api && !reviews && !backup && !full && <details className="github-branches">
          <summary>{dev.compareBranches}</summary>
          <div className="row">
            <label>{dev.relativeTo}<input list="omi-gh-branches" autoCapitalize="none" value={compareTo}
              onChange={event => { setDistance(undefined); chooseBase(event.target.value); }} /></label>
            <button disabled={!compareTo || compareTo === branch} onClick={() => void run(async () => {
              setDistance(undefined);
              const result = await api.branchDistance(target, compareTo);
              snapshot.check();
              setDistance(result);
            })}>{dev.compareBranches}</button>
          </div>
          {distance?.base === compareTo && distance.head === target.head && <p role="status">
            <a href={distance.url} target="_blank" rel="noopener noreferrer">
              {branch} ({distance.head.slice(0, 7)}) · {compareTo} ({distance.other.slice(0, 7)})
            </a> · {dev.ahead} {distance.ahead} · {dev.behind} {distance.behind}
          </p>}
        </details>}
        {api?.authenticated && !reviews && !backup && !full && <details className="github-branches">
          <summary>{copy.branches}</summary>
          <div className="row">
            <label>{copy.newBranch}<input value={workBranch} autoCapitalize="none" maxLength={255}
              onChange={event => setWorkBranch(event.target.value)} /></label>
            <button disabled={!workBranch || workBranch === branch} onClick={() => void run(createBranch)}>{copy.createBranch}</button>
          </div>
          <p>{branch} · {target.head.slice(0, 10)} → {workBranch}</p>
          <p>{copy.pullHint}</p>
          <div className="row">
            <label>{copy.base}<input list="omi-gh-branches" value={base} autoCapitalize="none"
              onChange={event => setBase(event.target.value)} /></label>
            <label>{copy.pullTitle}<input value={title} maxLength={200} onChange={event => setTitle(event.target.value)} /></label>
          </div>
          <p>{branch} → {base}</p>
          <button disabled={!title.trim() || !base || base === branch} onClick={() => void run(openPull)}>{copy.openPull}</button>
          {branch !== target.repo.branch && <>
            <p>{copy.mergeHint}</p>
            {folder ? <p>{copy.rootOnly}</p> : <button disabled={!base || base === branch}
              onClick={() => void run(async () => {
                snapshot.check();
                const comparison = await api.compareBranches(target, base);
                snapshot.check();
                setPlan(comparison);
              })}>{copy.checkMerge} · {base} → {branch}</button>}
          </>}
        </details>}
        {target.folders.length > 0 && <div className="row">
          <label><select aria-label={copy.folder + " /"} value="" onChange={e => {
            resetFiles(); setFolder([folder, e.target.value].filter(Boolean).join('/'));
          }}><option value="" disabled>{folder || '/'}</option>
            {target.folders.map(item => <option key={item} value={item}>{item}</option>)}
          </select></label>
        </div>}
        <div className="row">
          <button aria-pressed={!full} onClick={() => { resetReview(); setFull(false); }}>{copy.sources}</button>
          <button aria-pressed={full} onClick={() => { resetReview(); setFull(true); }}>{copy.backup}</button>
          <code>{target.head.slice(0, 10)}</code>
        </div>
        {target.newFolder && <p>{copy.newFolder}</p>}
        {full ? <>
          <p className="notice">{copy.warning}</p>
          {(!target.repo.private || !hasLocalResultsOwner(id)) && <p role="alert">{copy.backupRestricted}</p>}
          <label>{copy.backupName}<input list="omi-gh-backups" value={name} disabled={!!backup} autoCapitalize="none"
            onChange={e => { rename(e.target.value); fail(undefined); }} /></label>
          <datalist id="omi-gh-backups">{target.files.filter(file => /\.omi$/i.test(file.name)).map(file =>
            <option key={file.name} value={file.name} />)}</datalist>
          {backup ? <strong>{backup.name} · {backup.bytes.length.toLocaleString(locale)} B</strong> :
            <div className="row">
              <button disabled={!api?.authenticated || !target.repo.private || !hasLocalResultsOwner(id)} onClick={() => void run(prepareBackup)}>{copy.prepare}</button>
              <button disabled={!existing || !/\.omi$/i.test(name)} onClick={() => void run(download)}>{copy.download}</button>
            </div>}
        </> : <>
          <p>{copy.hint}</p>
          {!hasLocalResultsOwner(id) && <p role="alert">{copy.sharedUploadRestricted}</p>}
          {!reviews ? <>
            {snapshot.sources.skipped.length > 0 && <p className="notice">{copy.skipped} · {snapshot.sources.skipped.join(', ')}</p>}
            {!snapshot.sources.pairs.length && <p>{copy.empty}</p>}
            <div className="files">{snapshot.sources.pairs.map(({ name, local, remote }) =>
              <label className="choice" key={name}><input type="checkbox" checked={selected.includes(name)}
                disabled={selected.length >= fileCountLimit && !selected.includes(name)}
                onChange={e => select(e.target.checked ? [...selected, name] : selected.filter(item => item !== name))} />
                <b>{name}</b>
                <small>{[local && copy.local, remote && copy.remote, local?.node.attrs.omiHideFromPublication && copy.hidden,
                  remote?.executable && copy.readOnly].filter(Boolean).join(' · ')}</small>
              </label>)}</div>
            <button disabled={!selected.length} onClick={() => void run(compare)}>{copy.review} ({selected.length})</button>
          </> : reviews.map(item => {
            const local = item.local?.node.textContent;
            const remote = item.text;
            return <section key={item.name}>
              <b>{item.name}</b> · {item.same ? copy.same : !item.local ? copy.remote : !item.remote ? copy.local : copy.changed}
              {item.local?.node.attrs.omiHideFromPublication && <small> · {copy.hidden}</small>}
              {!item.same && <div className="diff">{[local, remote].map((value, i) => {
                if (value === undefined) return null;
                const [before, diff, after] = changedRange(value, (i ? local : remote) ?? '');
                return <div key={i}><small>{i ? copy.remote : copy.local}</small>
                  <pre>{before}<mark>{diff}</mark>{after}</pre></div>;
              })}</div>}
              {api && item.remote && <>
                <button onClick={() => void run(async () => {
                  const rows = await api.history(target, item.remote!);
                  snapshot.check();
                  setLogs(new Map(logs).set(item.name, rows));
                })}>{dev.history} · {item.name}</button>
                {api.authenticated && remote && <LineHistory api={api} target={target} file={item.remote}
                  source={remote} locale={locale} check={snapshot.check} run={run} />}
                {logs.has(item.name) && <ol>{logs.get(item.name)!.length ? logs.get(item.name)!.map(row =>
                  <li key={row.sha}><a href={row.url} target="_blank" rel="noopener noreferrer">{row.sha.slice(0, 7)} · {row.title}</a>
                    {' · '}{row.author} · {new Date(row.date).toLocaleDateString(locale)}
                    {item.local && !item.remote?.executable && <button type="button" disabled={!!edits.size || !!omitted.size} onClick={() => void run(() => previewRevision(item, row.sha))}>{historyCopy.preview}</button>}</li>) : <li>{dev.empty}</li>}</ol>}
              </>}
              {historical?.item === item && local !== undefined && <details open>
                <summary>{historyCopy.old} · {historical.sha.slice(0, 10)}</summary>
                <p>{historyCopy.help}</p>
                <div className="diff">{[local, historical.text].map((value, i) => <div key={i}>
                  <small>{i ? historyCopy.old : historyCopy.current}</small><pre>{value}</pre>
                </div>)}</div>
                <label className="choice"><input type="checkbox" checked={historyApproved} onChange={event => approveHistory(event.target.checked)} />{historyCopy.confirm}</label>
                <button type="button" disabled={!historyApproved || !!edits.size || !!omitted.size || historical.text === local} onClick={() => void run(restoreRevision)}>{historyCopy.restore}</button>
              </details>}
              {!item.same && local !== undefined && remote !== undefined && !edits.size && (item.changes ?
                <details className="github-lines"><summary>{dev.lines} · {item.changes.length}</summary>
                  {item.changes.map((row, i) => <label className="choice" key={i}>
                    {api?.authenticated && !item.remote?.executable && <input type="checkbox"
                      checked={!omitted.get(item.name)?.has(i)} onChange={event => {
                        const next = new Map(omitted), skip = new Set(next.get(item.name));
                        if (event.target.checked) skip.delete(i); else skip.add(i);
                        if (skip.size) next.set(item.name, skip); else next.delete(item.name);
                        exclude(next); approve(false);
                      }} />}
                    <code>{row.before !== undefined && <del>− {row.at + 1} · {row.before}</del>}
                      {row.after !== undefined && <ins>+ {row.next + 1} · {row.after}</ins>}</code>
                  </label>)}
                </details> : <p>{dev.limited}</p>)}
              {omitted.has(item.name) && <><strong>{dev.staged} · {item.name}</strong><pre>{staged.get(item.name)?.text}</pre></>}
              {canPull && !item.same && local !== undefined && remote !== undefined &&
                (edits.has(item.name) ? <>
                  <label>{copy.resolution} · {item.name}
                    <textarea rows={7} spellCheck={false} value={edits.get(item.name)}
                      onChange={event => edit(item.name, event.target.value)} />
                  </label>
                  <button onClick={() => edit(item.name, local)}>{copy.local}</button>
                  <button onClick={() => edit(item.name, remote)}>{copy.remote}</button>
                  <button onClick={() => edit(item.name)}>{copy.cancelEdit}</button>
                  <p>{copy.editHint}</p>
                </> : <button onClick={() => edit(item.name, local)}>{copy.resolve}</button>)}
            </section>;
          })}
        </>}
        {(reviews || backup) && <>
          {!!omitted.size && <p className="notice">{dev.partial}</p>}
          <button onClick={resetReview}>{copy.back}</button>
          {(canPush || canPull) && <label className="choice"><input type="checkbox" checked={approved}
            onChange={e => approve(e.target.checked)} />{backup ? copy.approve : copy.confirm}</label>}
          {canPull && <button disabled={!approved} onClick={() => void run(pull)}>{copy.pull}</button>}
          {canPush && <div className="row">
            <label>{copy.message}<input maxLength={200} value={message} onChange={e => describe(e.target.value)} /></label>
            <button className="primary" disabled={!approved || !message.trim()} onClick={() => void run(push)}>{copy.push}</button>
          </div>}
        </>}
      </>}
    </fieldset>
    {busy && !status && <p role="status">{copy.busy} {sending && copy.pending}</p>}
    {error && <p role="alert">{copy.errors[error]}</p>}
    {status && <p role="status">{commitUrl ? <a href={commitUrl} target="_blank" rel="noopener noreferrer">{status}</a> : status}</p>}
  </dialog>, document.body);
}
