import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditorState, type Editor } from '@tiptap/react';
import { closeHistory } from '@tiptap/pm/history';
import { useStudioStore } from '../../app/useStudioStore';
import { useAuthStore } from '../../store/authStore';
import { validProjectPath } from '../../model/codeFiles';
import { codeTransaction, linkedSource, projectFiles, manuscriptOutput, type SourceUnit } from '../../editor/codeDocument';
import { isExplicitAcceptanceMutationBlocked } from '../../editor/publicationEditorActivity';
import { useFormattingStore } from '../../editor/useFormattingEditor';
import { saveExportBlob } from '../../services/exportFileDelivery';
import { hasLocalResultsOwner } from './beforePublication';
import { canRun } from './runtime/protocol';
import { runLocalSource, type ModuleCache } from './runtime/localRun';
import { apiDocumentation, apiFile, documentationFile, documentationSources, docSymbols, evidenceFile, evidenceMarkdown, evidenceTable, linkKey, linkStatus, readDocumentation, releaseSnapshot, releaseZip, reviewLink, sourceOffset, testDocumentation, testSnapshot, uniqueFile, type Evidence } from './documentation';
import { nativeParagraphs, nativeDocumentationFile } from './nativeDocumentation';
import { ApiInspectionPanel } from './ApiInspectionPanel';
import { observationFile } from './apiInspection';
import { RemoteDocumentationRelease } from './RemoteDocumentationRelease';
import './ProjectGitHub.css';

const labels = {
  en: {
    title: 'Development documentation', close: 'Close', intro: 'Versioned Markdown documentation, source links and local test evidence. Nothing runs or publishes automatically.',
    doc: 'Markdown document', source: 'Source module', symbol: 'Declaration', module: 'Entire module', link: 'Review and save link', links: 'Documentation links', current: 'Reviewed', changed: 'Review required', missing: 'Missing or duplicate path', ambiguous: 'Missing or ambiguous declaration',
    open: 'Open', remove: 'Remove link', api: 'Generate API declaration index', apply: 'Save reviewed file', test: 'Run project tests and documentation examples', testHint: 'Use .test.json suites with explicit runnable entry files and expected output, including examples referenced by Markdown. Use a fenced block labelled python omi-test (or javascript, typescript, lua, sql, r), immediately followed by an omi-output fence. Ordinary fences never execute. All tests run locally.',
    cancel: 'Cancel run', report: 'Save test evidence to project', insert: 'Insert test evidence into manuscript', release: 'Prepare coordinated release', version: 'Release version', approval: 'I reviewed all listed release contents, including hidden source files, for secrets and private data.', download: 'Download source + documentation ZIP',
    noDocs: 'Add a Markdown source file in the project (e.g. README.md) first.', local: 'This operation requires an editable local project, not a shared replica.', error: 'Operation unavailable, invalid, stale or incomplete. Review paths, links, tests and permissions.', stale: 'Test evidence is outdated.', partial: 'Declaration list unavailable or partial; module-level link only.', generated: 'Generated files are project sources. Review changes in GitHub like other source files; publishing is not automatic.', saved: 'Saved', releaseHint: 'Requires reviewed links, successful tests on the current snapshot and an up-to-date generated API index if present. The ZIP is a local release candidate, not an uploaded release.', preview: 'Preview proposed file', existing: 'Existing file', confirm: 'I reviewed the proposed file and any replacement.', results: 'Test evidence', newDoc: 'New Markdown file', create: 'Create Markdown file', name: 'File path', content: 'Documentation text',
  },
  hu: {
    title: 'Fejlesztési dokumentáció', close: 'Bezárás', intro: 'Verziózható Markdown-dokumentáció, forráskapcsolatok és helyi tesztbizonyíték. Semmi nem fut vagy jelenik meg automatikusan.',
    doc: 'Markdown-dokumentum', source: 'Forrásmodul', symbol: 'Deklaráció', module: 'Teljes modul', link: 'Kapcsolat ellenőrzése és mentése', links: 'Dokumentációs kapcsolatok', current: 'Ellenőrzött', changed: 'Felülvizsgálandó', missing: 'Hiányzó vagy többszörös fájlútvonal', ambiguous: 'Hiányzó vagy nem egyértelmű deklaráció',
    open: 'Megnyitás', remove: 'Kapcsolat törlése', api: 'API-deklarációs jegyzék készítése', apply: 'Ellenőrzött fájl mentése', test: 'Projektpróbák és dokumentációs példák futtatása', testHint: 'A .test.json próbákban add meg a futtatható belépési fájlokat és az elvárt eredményt, a dokumentációban hivatkozott példákhoz is. A futtatható Markdown-példát python omi-test (vagy javascript, typescript, lua, sql, r) jelölésű kódblokkba, az elvárt eredményt közvetlenül utána omi-output blokkba írd. A többi kódblokk nem fut. Minden próba helyben fut.',
    cancel: 'Futtatás megszakítása', report: 'Tesztbizonyíték mentése a projektbe', insert: 'Tesztbizonyíték beillesztése a kéziratba', release: 'Összehangolt kiadás előkészítése', version: 'Kiadási verzió', approval: 'Átnéztem a felsorolt kiadási fájlokat, a rejtett forrásokat is, titkok és privát adatok szempontjából.', download: 'Forrás és dokumentáció ZIP letöltése',
    noDocs: 'Először hozz létre Markdown-forrásfájlt a Projektben (pl. README.md).', local: 'A művelet szerkeszthető helyi projektet igényel, nem megosztott másolatot.', error: 'Nem elérhető, érvénytelen, elavult vagy hiányos művelet. Ellenőrizd az útvonalakat, kapcsolatokat, próbákat és jogosultságokat.', stale: 'A tesztbizonyíték elavult.', partial: 'Hiányos vagy nem elérhető deklarációs lista; csak modulszintű kapcsolat.', generated: 'A generált fájlok a Projekt forrásai. A GitHub felületén a többi forráshoz hasonlóan ellenőrizhetők; nincs automatikus közzététel.', saved: 'Mentve', releaseHint: 'Ellenőrzött kapcsolatok, aktuális sikeres próbák és (ha van) friss API-jegyzék szükséges. A ZIP helyi kiadásjelölt, nem feltöltött kiadás.', preview: 'Javasolt fájl előnézete', existing: 'Meglévő fájl', confirm: 'Ellenőriztem a javasolt fájlt és az esetleges felülírást.', results: 'Tesztbizonyíték', newDoc: 'Új Markdown-fájl', create: 'Markdown-fájl létrehozása', name: 'Fájlútvonal', content: 'Dokumentáció szövege',
  },
  de: {
    title: 'Entwicklungsdokumentation', close: 'Schließen', intro: 'Versionierte Markdown-Dokumentation, Quellverknüpfungen und lokale Testnachweise. Keine automatische Ausführung oder Veröffentlichung.',
    doc: 'Markdown-Dokument', source: 'Quellmodul', symbol: 'Deklaration', module: 'Gesamtes Modul', link: 'Verknüpfung prüfen und speichern', links: 'Dokumentationsverknüpfungen', current: 'Geprüft', changed: 'Prüfung erforderlich', missing: 'Fehlender oder doppelter Pfad', ambiguous: 'Fehlende oder mehrdeutige Deklaration',
    open: 'Öffnen', remove: 'Verknüpfung löschen', api: 'API-Deklarationsindex erstellen', apply: 'Geprüfte Datei speichern', test: 'Projekttests und Dokumentationsbeispiele ausführen', testHint: 'In .test.json ausführbare Einstiegspunkte und erwartete Ausgaben angeben, auch für dokumentierte Beispiele. Ausführbare Beispiele mit python omi-test (oder javascript, typescript, lua, sql, r) markieren, direkt gefolgt von einem omi-output-Block. Normale Codeblöcke werden nie ausgeführt. Alle Tests laufen lokal.',
    cancel: 'Ausführung abbrechen', report: 'Testnachweis im Projekt speichern', insert: 'Testnachweis ins Manuskript einfügen', release: 'Gemeinsame Veröffentlichung vorbereiten', version: 'Release-Version', approval: 'Alle aufgeführten Dateien einschließlich verborgener Quellen auf Geheimnisse und private Daten geprüft.', download: 'Quellcode und Dokumentation als ZIP herunterladen',
    noDocs: 'Zuerst eine Markdown-Quelldatei im Projekt erstellen (z. B. README.md).', local: 'Diese Aktion erfordert ein bearbeitbares lokales Projekt, keine geteilte Kopie.', error: 'Aktion nicht verfügbar, ungültig, veraltet oder unvollständig. Pfade, Verknüpfungen, Tests und Berechtigungen prüfen.', stale: 'Testnachweis veraltet.', partial: 'Deklarationsliste unvollständig oder nicht verfügbar; nur Modulverknüpfung.', generated: 'Generierte Dateien sind Projektquellen. Wie andere Quellen in GitHub prüfen; keine automatische Veröffentlichung.', saved: 'Gespeichert', releaseHint: 'Geprüfte Verknüpfungen, aktuelle erfolgreiche Tests und gegebenenfalls ein aktueller API-Index erforderlich. ZIP ist ein lokaler Release-Kandidat.', preview: 'Vorgeschlagene Datei ansehen', existing: 'Vorhandene Datei', confirm: 'Vorgeschlagene Datei und eventuelles Überschreiben geprüft.', results: 'Testnachweis', newDoc: 'Neue Markdown-Datei', create: 'Markdown-Datei erstellen', name: 'Dateipfad', content: 'Dokumentationstext',
  },
} as const;

export default function DocumentationPanel({ editor, locale, open, close, activeName }: { editor: Editor; locale: string; open: () => void; close: () => void; activeName?: string }) {
  const copy = locale.startsWith('hu') ? labels.hu : locale.startsWith('de') ? labels.de : labels.en;
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const id = useStudioStore(s => s.manuscript.id);
  const user = useAuthStore(s => s.session?.userId);
  const [owner] = useState({ id, user, editor });
  const doc = useEditorState({ editor, selector: ({ editor }) => editor.state.doc });
  const files = useMemo(() => projectFiles(doc), [doc]);
  const paragraphs = useMemo(() => nativeParagraphs(doc), [doc]);
  const [paragraphId, chooseParagraph] = useState(() => { const pos = editor.state.selection.from; return nativeParagraphs(editor.state.doc).find(row => row.pos < pos && row.pos + (editor.state.doc.nodeAt(row.pos)?.nodeSize ?? 0) > pos)?.id ?? ''; });
  const [paragraphMode, chooseMode] = useState(false);
  const paragraph = paragraphs.find(row => row.id === paragraphId) ?? paragraphs[0];
  const manifest = useMemo(() => { try { return readDocumentation(files); } catch { return undefined; } }, [files]);
  const inputs = documentationSources(files);
  const docs = inputs.filter(f => f.language === 'markdown');
  const nativeCopy = locale.startsWith('hu') ? { mode: 'Natív kéziratbekezdés', choose: 'Bekezdés kiválasztása', open: 'Bekezdés megnyitása', private: 'A kapcsolt bekezdések gazdag szemantikus tartalma is bekerül a csomagba; távolra csak privát tárba küldhető.', lexical: 'Lexikai deklarációk – nem teljes szemantikus feloldás' } : locale.startsWith('de') ? { mode: 'Nativer Manuskriptabsatz', choose: 'Absatz auswählen', open: 'Absatz öffnen', private: 'Verknüpfte Absätze mit semantischen Inhalten sind im Paket enthalten; remote nur in private Repositories.', lexical: 'Lexikalische Deklarationen – keine vollständige semantische Auflösung' } : { mode: 'Native manuscript paragraph', choose: 'Select paragraph', open: 'Open paragraph', private: 'Linked rich semantic paragraphs are included in the package; remote transfer requires a private repository.', lexical: 'Lexical declarations – not full semantic resolution' };
  const [docName, chooseDoc] = useState(activeName ?? '');
  const [sourceName, chooseSource] = useState(activeName ?? '');
  const [symbol, chooseSymbol] = useState('');
  const targetDoc = docs.find(f => f.name === docName) ?? docs[0];
  const sources = inputs.filter(f => f.name !== targetDoc?.name && f.language !== 'markdown');
  const source = sources.find(f => f.name === sourceName) ?? sources[0];
  const symbols = useMemo(() => source ? docSymbols(source) : { entries: [], partial: true }, [source]);
  const uniqueSymbols = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of symbols.entries) counts.set(row.key, (counts.get(row.key) ?? 0) + 1);
    return symbols.entries.filter(row => counts.get(row.key) === 1);
  }, [symbols]);
  const [evidence, setEvidence] = useState<Evidence>();
  const apiStatus = useMemo(() => {
    if (!files.some(f => f.name.normalize().toLowerCase() === apiFile)) return undefined;
    try { return uniqueFile(files, apiFile)?.source === apiDocumentation(files) ? 'current' : 'changed'; } catch { return 'changed'; }
  }, [files]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState('');
  const [approved, approve] = useState(false);
  const [newName, setNewName] = useState('README.md');
  const [newText, setNewText] = useState('');
  const [preview, setPreview] = useState<{ doc: typeof doc; name: string; text: string; existing?: string }>();
  const [reviewed, setReviewed] = useState(false);
  const releaseSequence = useRef(0);
  const [release, setRelease] = useState<{ reviewId: number; doc: typeof doc; version: string; entries: ReturnType<typeof releaseSnapshot> }>();
  const local = hasLocalResultsOwner(id);
  useLayoutEffect(() => { const element = dialog.current!; element.showModal(); return () => { controller.current?.abort(); element.close(); }; }, []);
  useLayoutEffect(() => { if (owner.editor !== editor || owner.id !== id || owner.user !== user) close(); }, [owner, editor, id, user, close]);
  useLayoutEffect(() => { controller.current?.abort(); setPreview(undefined); setRelease(undefined); approve(false); setReviewed(false); }, [doc]);

  function check(snapshot = doc) {
    const state = useStudioStore.getState();
    if (editor.isDestroyed || !editor.isEditable || !editor.view.dom.isConnected || !editor.state.doc.eq(snapshot) ||
        !state.hasOpenDocument || state.manuscript.id !== owner.id || useAuthStore.getState().session?.userId !== owner.user ||
        !hasLocalResultsOwner(owner.id) || isExplicitAcceptanceMutationBlocked(owner.id)) throw Error('Stale');
  }
  function action(fn: () => void) {
    setFailed(false); setMessage('');
    try { check(); fn(); } catch { setFailed(true); setMessage(copy.error); }
  }
  function save(name: string, text: string, language: 'json' | 'markdown') {
    check();
    const before = uniqueFile(files, name);
    if (!before && files.some(file => file.name.normalize().toLowerCase() === name.normalize().toLowerCase())) throw Error('Duplicate');
    if (!validProjectPath(name) || manuscriptOutput(text) !== text || !text || new TextEncoder().encode(text).length > 256 * 1024) throw Error('Invalid text');
    if (before) {
      const current = linkedSource(editor.state.doc, before.id);
      if (!current || before.language !== language) throw Error('Invalid target');
      const tr = closeHistory(editor.state.tr);
      tr.insertText(text, current.pos + 1, current.pos + 1 + current.node.content.size);
      if (language === 'json' && name === documentationFile) tr.setNodeAttribute(current.pos, 'omiHideFromPublication', true);
      editor.view.dispatch(tr);
    } else {
      const tr = codeTransaction(editor.state, { kind: 'source', appendId: crypto.randomUUID(), text, language, sourceName: name, hideFromPublication: true }, undefined, true);
      if (!tr) throw Error('Cannot append');
      editor.view.dispatch(tr);
    }
    setMessage(copy.saved);
  }
  function saveManifest(value: NonNullable<typeof manifest>) { save(documentationFile, JSON.stringify(value, null, 2) + '\n', 'json'); }
  function navigate(file: SourceUnit, declaration = '') {
    action(() => {
      const current = linkedSource(editor.state.doc, file.id), offset = sourceOffset(file, declaration);
      if (!current || offset === undefined) throw Error('Missing target');
      dialog.current?.close(); close(); editor.view.focus();
      if (useFormattingStore.getState().target?.editor === editor && editor.commands.setTextSelection(current.pos + 1 + offset)) open();
    });
  }
  function navigateParagraph(id: string) {
    action(() => {
      const target = nativeParagraphs(editor.state.doc).find(row => row.id === id);
      if (!target) throw Error('Missing paragraph');
      dialog.current?.close(); close(); editor.view.focus();
      editor.chain().setTextSelection(target.pos + 1).scrollIntoView().run();
    });
  }
  function propose(name: string, text: string) {
    setReviewed(false);
    setPreview({ doc, name, text, existing: uniqueFile(files, name)?.source });
  }
  async function run() {
    if (controller.current || busy) return;
    const active = new AbortController();
    controller.current = active; setBusy(true); setEvidence(undefined); setFailed(false); setMessage('');
    const cache: ModuleCache = { current: null };
    try {
      check();
      const result = await testDocumentation(files, active.signal, (project, signal) => {
        const entry = project[0]!;
        if (!canRun(entry.language)) return Promise.resolve({ status: 'unavailable' });
        return runLocalSource(entry.language, entry.source, signal, cache, undefined, project);
      }, paragraphs);
      check();
      if (!active.signal.aborted) setEvidence(result);
    } catch { if (!active.signal.aborted) { setFailed(true); setMessage(copy.error); } }
    finally { if (controller.current === active) { controller.current = null; setBusy(false); } }
  }
  const freshEvidence = useMemo(() => {
    try { return evidence && testSnapshot(files, paragraphs).digest === evidence.digest ? evidence : undefined; } catch { return undefined; }
  }, [files, evidence, paragraphs]);
  return createPortal(<dialog ref={dialog} className="omi-github" onCancel={event => { event.preventDefault(); close(); }} aria-label={copy.title}>
    <header><strong>{copy.title}</strong><button type="button" onClick={close}>{copy.close}</button></header>
    <fieldset disabled={busy || !local}>
      <p>{copy.intro}</p>{!local && <p className="notice">{copy.local}</p>}
      <details><summary>{copy.newDoc}</summary><label>{copy.name}<input value={newName} onChange={event => setNewName(event.target.value)} /></label>
        <label>{copy.content}<textarea value={newText} onChange={event => setNewText(event.target.value)} /></label>
        <button type="button" onClick={() => action(() => {
          if (!/^[\p{L}\p{N}_ -][\p{L}\p{N}_./ -]*\.md$/u.test(newName) || newName.split('/').some(part => !part || part.startsWith('.') || part.trim() !== part) ||
              files.some(file => file.name.normalize().toLowerCase() === newName.normalize().toLowerCase()) ||
              [apiFile, evidenceFile, observationFile].some(name => name.toLowerCase() === newName.toLowerCase())) throw Error('Invalid path');
          save(newName, newText, 'markdown');
        })}>{copy.create}</button>
      </details>
      <label><input type="checkbox" checked={paragraphMode} onChange={event => { chooseMode(event.target.checked); chooseSymbol(''); }} />{nativeCopy.mode}</label>
      {!paragraphMode && !docs.length && <p>{copy.noDocs}</p>}
      {paragraphMode && <p>{nativeCopy.private}</p>}
      {!manifest && <p role="alert">{copy.error}</p>}
      {manifest && (paragraphMode ? paragraph : targetDoc) && source && <>
        {paragraphMode ? <label>{nativeCopy.choose}<select value={paragraph?.id} onChange={event => chooseParagraph(event.target.value)}>{paragraphs.map(row => <option key={row.id} value={row.id}>{row.text.slice(0,120) || row.id}</option>)}</select></label> : targetDoc && <label>{copy.doc}<select value={targetDoc.name} onChange={event => { chooseDoc(event.target.value); chooseSymbol(''); }}>
          {docs.map(f => <option key={f.id}>{f.name}</option>)}</select></label>}
        <label>{copy.source}<select value={source.name} onChange={event => { chooseSource(event.target.value); chooseSymbol(''); }}>
          {sources.map(f => <option key={f.id}>{f.name}</option>)}</select></label>
        <label>{copy.symbol}<select value={symbol} onChange={event => chooseSymbol(event.target.value)}>
          <option value="">{copy.module}</option>{!symbols.partial && uniqueSymbols.map(row =>
            <option key={row.key} value={row.key}>{row.name} · {row.line}{row.projectedBy ? ' · '+row.projectedBy+' (?)' : ''}</option>)}</select></label>
        {symbols.partial && <p>{copy.partial}</p>}
        {'coverage' in symbols && symbols.coverage === 'lexical' && <p>{nativeCopy.lexical}</p>}
        <details><summary>{copy.preview}</summary><p>{paragraphMode ? paragraph?.id : targetDoc?.name}</p><pre>{paragraphMode ? paragraph?.content : targetDoc?.source.slice(0, 16384)}</pre><p>{source.name}</p><pre>{source.source.slice(0, 16384)}</pre></details>
        <div className="row"><button type="button" onClick={() => paragraphMode ? paragraph && navigateParagraph(paragraph.id) : targetDoc && navigate(targetDoc)}>{paragraphMode ? nativeCopy.open : copy.open + ' · ' + targetDoc?.name}</button>
          <button type="button" onClick={() => navigate(source, symbol)}>{copy.open} · {source.name}</button>
          <button type="button" onClick={() => action(() => saveManifest(reviewLink(files, manifest, { doc: paragraphMode ? paragraph!.id : targetDoc!.name, source: source.name, symbol, ...(paragraphMode ? { kind: 'paragraph' as const } : {}) }, paragraphs)))}>{copy.link}</button></div>
      </>}
      <section><strong>{copy.links}</strong>
        {manifest?.links.map(link => {
          const status = linkStatus(files, link, paragraphs), native = link.kind === 'paragraph' ? paragraphs.find(row => row.id === link.doc) : undefined, left = link.kind === 'paragraph' ? undefined : uniqueFile(files, link.doc), right = uniqueFile(files, link.source);
          return <div key={linkKey(link)} className="github-conflict"><p>{native ? native.text.slice(0,120) || native.id : link.doc} ↔ {link.source} {link.symbol} · <strong>{copy[status]}</strong></p>
            <div className="row"><button type="button" disabled={!left && !native} onClick={() => native ? navigateParagraph(native.id) : left && navigate(left)}>{native ? nativeCopy.open : copy.open + ' · ' + copy.doc}</button>
              <button type="button" disabled={!right || status === 'ambiguous'} onClick={() => right && navigate(right, link.symbol)}>{copy.open} · {copy.source}</button>
              <button type="button" aria-label={copy.link+' · '+(native?.text.slice(0,60) || link.doc)+' · '+link.source} disabled={status === 'missing' || status === 'ambiguous'} onClick={() => action(() => saveManifest(reviewLink(files, manifest, link, paragraphs)))}>{copy.link}</button>
              <button type="button" onClick={() => action(() => saveManifest({ version: 1, links: manifest.links.filter(row => linkKey(row) !== linkKey(link)) }))}>{copy.remove}</button></div>
          </div>;
        })}
      </section>
      <button type="button" onClick={() => action(() => propose(apiFile, apiDocumentation(files)))}>{copy.api}</button>
      <ApiInspectionPanel files={files} initial={source?.name} locale={locale} check={check} propose={propose} />
      {apiStatus && <p>{apiFile} · <strong>{copy[apiStatus]}</strong></p>}
      <p>{copy.generated}</p>
      <p>{copy.testHint}</p>
      <button type="button" onClick={run}>{copy.test}</button>
      {evidence && <section><strong>{copy.results}</strong>{!freshEvidence && <p className="notice">{copy.stale}</p>}
        <pre>{evidenceMarkdown(evidence)}</pre>
        <button type="button" disabled={!freshEvidence} onClick={() => action(() => propose(evidenceFile, evidenceMarkdown(evidence)))}>{copy.report}</button>
        <button type="button" disabled={!freshEvidence} onClick={() => action(() => {
          const tr = codeTransaction(editor.state, { kind: 'output', output: evidenceTable(evidence, locale.startsWith('hu') ? ['Próba', 'Belépési fájl', 'Állapot', 'Helyi tesztpillanatkép (nem hitelesített)'] : locale.startsWith('de') ? ['Test', 'Einstieg', 'Status', 'Lokale Testmomentaufnahme (nicht attestiert)'] : ['Test', 'Entry', 'Status', 'Local test snapshot (not attested)']) }, undefined, true);
          if (!tr) throw Error('Cannot insert');
          editor.view.dispatch(tr); setMessage(copy.saved);
        })}>{copy.insert}</button></section>}
      {preview && <section><strong>{copy.preview} · {preview.name}</strong>
        {preview.existing !== undefined && <><p>{copy.existing}</p><pre>{preview.existing}</pre></>}
        <pre>{preview.text}</pre><label><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />{copy.confirm}</label>
        <button type="button" disabled={!reviewed} onClick={() => action(() => { check(preview.doc); save(preview.name, preview.text, 'markdown'); })}>{copy.apply}</button></section>}
      <section><p>{copy.releaseHint}</p><label>{copy.version}<input value={version} onChange={event => { setVersion(event.target.value); setRelease(undefined); approve(false); }} /></label>
        <button type="button" disabled={!freshEvidence || !manifest} onClick={() => action(() => {
          if (!freshEvidence || !manifest) return;
          setRelease({ reviewId: ++releaseSequence.current, doc, version, entries: releaseSnapshot(files, manifest, version, freshEvidence, paragraphs) }); approve(false);
        })}>{copy.release}</button>
        {release && <>{release.entries.some(entry => entry.name === nativeDocumentationFile) && <details><summary>{nativeCopy.private}</summary><pre>{new TextDecoder().decode(release.entries.find(entry => entry.name === nativeDocumentationFile)!.bytes)}</pre></details>}<pre>{release.entries.map(entry => entry.name + ' · ' + entry.bytes.length + ' B').join('\n')}</pre>
          <label><input type="checkbox" checked={approved} onChange={event => approve(event.target.checked)} />{copy.approval}</label>
          <button type="button" disabled={!approved} onClick={async () => {
            try { check(release.doc); await saveExportBlob(new Blob([new Uint8Array(releaseZip(release.entries))], { type: 'application/zip' }),
              'project-' + release.version + '.zip', () => check(release.doc)); }
            catch { setFailed(true); setMessage(copy.error); }
          }}>{copy.download}</button>
          <RemoteDocumentationRelease key={release.reviewId} locale={locale} entries={release.entries} version={release.version} approved={approved} check={() => check(release.doc)} /></>}
      </section>
    </fieldset>
    {busy && <button type="button" onClick={() => controller.current?.abort()}>{copy.cancel}</button>}
    {message && <p role={failed ? 'alert' : 'status'}>{message}</p>}
  </dialog>, document.body);
}
