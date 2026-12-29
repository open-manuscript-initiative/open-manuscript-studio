import { projectPage, projectPageCopy, projectPageSize } from './projectPage';
import { WorkspaceTools } from './WorkspaceTools';
import { LatexBuild } from './latex/LatexBuild';
import { type Ref, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { packageLanguages, typePackages } from '../../../scripts/code-tools/project-lsp/packages.mjs';
import { canRun } from './runtime/protocol';
import { toolRuntimes } from '../../model/runRecord';
import { codeTools } from '../../i18n/codeTools';
import { codeEditorCopy } from '../../i18n/codeEditor';
import { connectTools, inspectTools, observeImports, observeTools, referenceTools, sources, type Pairing, type RuntimeHint, type Toolchain } from './runtime/toolchain';
import type { ProjectFile } from './checks/project';

export type LocalNavigation = (mode: 'definition' | 'references') => void;

type Props = {
  latexImages?: File[]; liveLatex?: boolean; navigation: Ref<LocalNavigation>;
  tools?: Toolchain; files: (ProjectFile & { id: string })[]; selected: Set<string>; lang: string; busy: boolean;
  pair: (value?: Pairing) => void; include: (ids: Set<string>) => void; enable: (checked: boolean) => void;
  remember: (hint?: RuntimeHint) => void; cursor: () => number; go: (file: ProjectFile, offset: number, end?: number) => void;
};

export function ToolchainPanel({ latexImages, liveLatex, navigation, tools, files, selected, lang, busy, pair, include, enable, remember, cursor, go }: Props) {
  const copy = codeTools(lang);
  const code = codeEditorCopy(lang);
  const input = useRef<HTMLInputElement>(null);
  const [fileQuery, setFileQuery] = useState('');
  const [filePage, setFilePage] = useState(0);
  const [remote, setRemote] = useState(false);
  const paging = projectPageCopy(lang);
  const visible = useMemo(() => projectPage(files.slice(1), fileQuery, filePage), [files, fileQuery, filePage]);
  const remoteText = lang === 'hu' ? 'Távoli munkagép (saját SSH-alagút)' : lang === 'de' ? 'Remote-Rechner (eigener SSH-Tunnel)' : 'Remote workstation (your SSH tunnel)';
  const remoteHelp = lang === 'hu' ? 'A kijelölt források a saját távoli gépedre kerülnek. Csak előnézeti fejlesztői műveletek; a párosítás nem igazolja a gép személyazonosságát.' :
    lang === 'de' ? 'Ausgewählte Quellen gehen an Ihren Remote-Rechner. Nur Vorschauoperationen; die Kopplung bestätigt nicht die Identität des Rechners.' :
      'Selected sources go to your remote machine. Preview development operations only; pairing does not verify machine identity.';
  const active = useRef<AbortController | null>(null);
  const [last, show] = useState<{ tools?: Toolchain; pending?: boolean; failed?: boolean; unsupported?: boolean;
    references?: Awaited<ReturnType<typeof referenceTools>>;
    imports?: Awaited<ReturnType<typeof observeImports>>;
    observation?: Awaited<ReturnType<typeof observeTools>>; result?: Awaited<ReturnType<typeof inspectTools>> }>();
  const current = last?.tools === tools ? last : undefined;
  const observation = current?.observation;
  const imports = current?.imports;
  useLayoutEffect(() => () => { active.current?.abort(); active.current = null; }, [tools]);
  useImperativeHandle(navigation, () => mode => { if (tools) void request(mode); });
  async function request(mode: 'inspect' | 'imports' | 'observe' | 'definition' | 'references' = 'inspect') {
    const measure = mode === 'observe';
    if (busy || active.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    show({ tools, pending: true });
    try {
      if (tools && mode === 'imports') {
        const imports = await observeImports(tools, signal);
        if (!signal.aborted) show({ tools, imports });
      } else if (tools && measure) {
        const observation = await observeTools(tools, cursor(), signal);
        if (!signal.aborted) {
          remember(observation.status === 'done' ? observation.hint : undefined);
          show({ tools, observation });
        }
      } else if (tools && mode === 'references') {
        const references = await referenceTools(tools, cursor(), signal);
        if (!signal.aborted) show({ tools, references, observation, unsupported: !references });
      } else if (tools) {
        const result = await inspectTools(tools, cursor(), signal, mode === 'definition');
        if (signal.aborted) return;
        show({ tools, result, observation });
        if (mode === 'definition' && result.links.length === 1) {
          const link = result.links[0]!;
          go(tools.files[link.index]!, link.offset);
        }
      } else {
        const key = input.current!.value.trim();
        input.current!.value = '';
        const pairing = await connectTools(key, signal, remote ? 'ssh-tunnel' : 'local');
        if (!signal.aborted) { show(undefined); pair(pairing); }
      }
    } catch {
      if (measure && !signal.aborted) remember();
      if (!signal.aborted && mode === 'imports') show({ tools, imports: { status: 'unavailable' } });
      else if (!signal.aborted) show(measure ? { tools, observation: { status: 'failed' } } : { tools, failed: true });
    }
    finally { if (active.current === controller) active.current = null; }
  }
  const language = files[0]!.language;
  const engine = language === 'java' ? 'javac' : language === 'csharp' ? 'Roslyn' : language === 'python' ? 'Pyright' : undefined;
  const packages = useMemo(() => tools?.pairing.projectServers?.includes(language) && packageLanguages.includes(language) &&
    files.some(f => f.name === 'omi.lock.json' || f.name.startsWith('vendor/' + language + '/'))
    ? typePackages(language, tools.files) : undefined, [tools, language, files]);
  const runtime = toolRuntimes.get(language);
  const supported = tools?.pairing.servers.includes(language);
  const rebuild = runtime && tools && !tools.pairing.remote && !tools.pairing.compilers.includes(language);
  const build = 'docker build -t omi-code-tools:1 scripts/code-tools';
  const valid = tools && !!sources(tools.files);
  return <section className="code-local" aria-label={copy.title}>
    {!tools ? <>
      <p>{copy.setup}</p>
      <label><input type="checkbox" checked={remote} disabled={busy || !!current?.pending} onChange={event => setRemote(event.target.checked)} />{remoteText}</label>
      {remote && <p>{remoteHelp}</p>}
      <pre>{build}{'\n'}node scripts/code-tools/bridge.mjs {window.location.protocol === 'tauri:' ? 'tauri://localhost' : window.location.origin}{remote ? ' --ssh-tunnel' : ''}{remote && '\nssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:39761:127.0.0.1:39761 user@host'}</pre>
      <label>{copy.key}<input type="password" autoComplete="off" ref={input} spellCheck={false} maxLength={64} /></label>
    </> : <>
      <strong>{copy.connected}</strong>
      <button type="button" onClick={() => pair()}>{copy.disconnect}</button>
      <p>{tools.pairing.remote ? remoteHelp : copy.privacy}</p>
      {tools.pairing.remote && <strong>{remoteText}</strong>}
      <code className="code-run-inputs" title={tools.pairing.imageId}>{tools.pairing.imageId}</code>
      <code>{tools.files[0]!.name}</code>
      {rebuild ? <div role="alert"><p>{copy.rebuild}</p><pre>{build}</pre></div> : runtime && <>
        <p>{runtime}</p>
        {language === 'java' && <p>{copy.java}</p>}
        {language === 'go' && <p>{copy.go}</p>}
        {language === 'csharp' && <p>{copy.csharp}</p>}
        {(language === 'jsx' || language === 'tsx') && <p>{copy.react}</p>}
        {['php', 'ruby', 'shell', 'powershell'].includes(language) && <p>{copy.script}</p>}
      </>}
      {files.length > 1 && <fieldset disabled={busy}>
        <legend>{copy.files}</legend>
        {files.length > projectPageSize && <>
          <input aria-label={paging.search} placeholder={paging.search} value={fileQuery} onChange={event => { setFileQuery(event.target.value); setFilePage(0); }} />
          <span>{paging.selected}: {selected.size} · {visible.total}/{files.length - 1} · {visible.page + 1}/{visible.pages}</span>
          <button type="button" disabled={!visible.page} onClick={() => setFilePage(visible.page - 1)}>{paging.previous}</button>
          <button type="button" disabled={visible.page + 1 >= visible.pages} onClick={() => setFilePage(visible.page + 1)}>{paging.next}</button>
          <button type="button" disabled={!sources([files[0]!, ...files.slice(1).filter(file => selected.has(file.id) || visible.items.includes(file))])}
            onClick={() => include(new Set([...selected, ...visible.items.map(file => file.id)]))}>{paging.selectPage}</button>
          <button type="button" onClick={() => include(new Set())}>{paging.clear}</button><p>{paging.scope}</p>
        </>}
        {visible.items.map(file => <label key={file.id}>
          <input type="checkbox" checked={selected.has(file.id)} onChange={event => {
            const next = new Set(selected);
            if (event.target.checked) next.add(file.id); else next.delete(file.id);
            include(next);
          }} />{file.name}
        </label>)}
      </fieldset>}
      {!valid && <p role="alert">{copy.invalid}</p>}
      {tools.pairing.workspaceTools && <WorkspaceTools tools={tools} lang={lang} busy={busy || !!current?.pending} go={go} />}
      {tools.pairing.projectServers?.includes(language) && <p>
        <strong>OMI Project LSP</strong>{' · '}
        {!tools.pairing.typeServers?.includes(language) ? copy.updateTypes :
          engine ? engine + ' · ' + copy.compilerTypes : copy.projectLsp}
      </p>}
      {packages && <details open={packages.invalid || !!packages.missing.length || !!packages.excluded.size || !tools.pairing.typePackages}>
        <summary>{copy.dependencies} · {packages.libraries.size}</summary>
        {!tools.pairing.typePackages ? <p role="alert">{copy.updateTypes}</p> : <>
          <p>{copy.pinHelp}</p>
          {packages.invalid && <p role="alert">{copy.badPins}</p>}
          {!!packages.missing.length && <p role="alert">{copy.missingTypes} · {packages.missing.join(', ')}</p>}
          {!!packages.inactive.length && <p>{copy.inactiveTypes} · {packages.inactive.join(', ')}</p>}
          {[...packages.libraries].map(([path, lib]) =>
            <div key={path}><code>{lib.id}@{lib.version} · {lib.path}</code></div>)}
        </>}
      </details>}
      {language === 'latex' && supported && <strong>TexLab</strong>}
      {language === 'latex' && <LatexBuild key={files[0]!.id + files[0]!.name} attachments={latexImages} live={liveLatex} lang={lang} tools={tools} disabled={busy || !valid} cursor={cursor} go={go} />}
      {supported ? <label><input type="checkbox" checked={tools.lsp} disabled={!valid || busy}
        onChange={event => enable(event.target.checked)} />{copy.complete}</label> : language !== 'latex' && <p>{!rebuild && (runtime || canRun(language)) ? copy.updateLsp : copy.noServer}</p>}
    </>}
    {current?.pending ? <><span role="status">{copy.waiting}</span>
      <button type="button" onClick={() => { active.current?.abort(); active.current = null; show(undefined); }}>{code.stop}</button>
    </> : (!tools || supported) && <button type="button" disabled={busy || (!!tools && !valid)} onClick={() => void request()}>
      {tools ? copy.inspect : copy.connect}
    </button>}
    {supported && tools?.pairing.references && !current?.pending &&
      <button type="button" disabled={busy || !valid} onClick={() => void request('references')}>{copy.references}</button>}
    {current?.unsupported && <p role="status">{copy.noProvider}</p>}
    {tools && current?.references && <>
      <p role="status">{copy.references} · {current.references.hits.length}
        {current.references.truncated && ' · ' + copy.moreReferences}</p>
      {current.references.hits.map(hit => <button type="button" key={[hit.index, hit.offset, hit.end].join(':')}
        disabled={busy} onClick={() => go(tools.files[hit.index]!, hit.offset, hit.end)}>
        {tools.files[hit.index]!.name}:{hit.line}:{hit.column} · <code>{hit.preview}</code>
      </button>)}
    </>}
    {tools && !current?.pending && (tools.pairing.importLanguages?.includes(language) ? <>
      <p>{copy.importHelp}</p>
      <button type="button" disabled={busy || !valid} onClick={() => void request('imports')}>{copy.importRun}</button>
    </> : (runtime || canRun(language)) && <p>{copy.updateImports}</p>)}
    {tools && imports && ('rows' in imports ? <section aria-label={copy.importResults}>
      <strong>{copy.importResults}</strong>
      {imports.status === 'failed' && <p role="alert">{copy.importFailed}</p>}
      {!imports.rows.length && !imports.truncated && imports.status === 'done' && <p>{copy.noImports}</p>}
      {imports.rows.map((row, i) => <div key={i}>
        <button type="button" disabled={busy} onClick={() => go(tools.files[0]!, row.from, row.to)}>
          {tools.files[0]!.name}:{row.line} · <code>{row.value}</code> × {row.count}
        </button>
        {row.targets.slice(0, 16).map(index => <button key={index} type="button" disabled={busy}
          onClick={() => go(tools.files[index]!, 0)}>{tools.files[index]!.name}</button>)}
        {row.targets.length > 16 && <span>+{row.targets.length - 16}</span>}
      </div>)}
      {imports.truncated && <p>{copy.partialImports}</p>}
    </section> : <p role="status">{imports.status === 'unsupported' ? copy.noImportSites :
      imports.status === 'timeout' ? copy.timeout : copy.error}</p>)}
    {tools?.pairing.projectServers?.includes(language) && packageLanguages.includes(language) && !current?.pending &&
      (tools.pairing.observationServers?.includes(language) ? <>
        <p>{copy.observeHelp}</p>
        <button type="button" disabled={busy || !valid} onClick={() => void request('observe')}>{copy.observe}</button>
      </> : <p>{copy.updateObservation}</p>)}
    {observation && (observation.status === 'done' ? <div role="status">
      <strong>{copy.observed} · {observation.name} · {observation.line}</strong>
      {observation.types.map(type => <div key={type.name}><code>{type.name}</code> × {type.count}</div>)}
      {!observation.types.length && !observation.truncated && <p>{copy.noSamples}</p>}
      {!!observation.types.length && !observation.truncated &&
        <p>{observation.hint ? copy.hintsReady : copy.updateObservation}</p>}
      {observation.truncated && <p>{copy.truncated}</p>}
    </div> : <p role="alert">{observation.status === 'unsupported' ? copy.target :
      observation.status === 'timeout' ? copy.timeout : copy.measureFailed}</p>)}
    {current?.failed && <p role="alert">{tools ? copy.failed : copy.error}</p>}
    {tools && current?.result && <>
      {current.result.hover && <pre>{current.result.hover}</pre>}
      {!current.result.hover && !current.result.links.length && <p>{copy.none}</p>}
      {current.result.links.map((link, i) => <button type="button" key={i} disabled={busy}
        onClick={() => go(tools.files[link.index]!, link.offset)}>{link.label} · {link.line}</button>)}
    </>}
  </section>;
}
