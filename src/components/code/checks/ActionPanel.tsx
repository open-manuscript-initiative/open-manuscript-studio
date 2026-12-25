import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { previewResultStatus, type SourceUnit } from '../../../editor/codeDocument';
import { development } from '../../../i18n/development';
import { searchCopy } from '../../../i18n/sourceSearch';
import type { CodeTarget } from '../useCodeEditor';
import { editedSource, type ActionRequest, type Plan } from './actionProtocol';
import { canRefactor } from './editingModes';
import { CheckSession } from './workerSession';
import { withinBudget } from './project';

const en = {
  title: 'Quick fixes and refactoring', quick: 'Quick fixes', variable: 'Extract variable', function: 'Extract function',
  move: 'Move function', target: 'Destination file', name: 'New name', apply: 'Apply refactoring',
  choose: 'Several sources provide this name. Choose the import to apply.', library: 'Standard library',
  none: 'No matching fix or unique local import at this position.',
  hint: 'Select a complete assignment value or return expression. Use a new name.',
  moveHint: 'Place the cursor in a self-contained top-level function. Choose a file without imports. Review side effects before moving.',
  saved: 'Apply all drafts before moving a function.', failed: 'No verified change. Check the selection, dependencies and name.',
};
const hu = {
  title: 'Gyorsjavítás és refaktorálás', quick: 'Gyorsjavítások', variable: 'Változó kiemelése', function: 'Függvény kiemelése',
  move: 'Függvény áthelyezése', target: 'Célfájl', name: 'Új név', apply: 'Refaktorálás alkalmazása',
  choose: 'Több forrásban is szerepel ez a név. Válaszd ki a megfelelő importot.', library: 'Szabványkönyvtár',
  none: 'Itt nincs javasolt javítás vagy egyértelmű helyi import.',
  hint: 'Jelöld ki az értékadás teljes jobb oldalát vagy a visszaadott kifejezést. Adj meg új nevet.',
  moveHint: 'Állj egy önálló, modulszintű függvénybe. Válassz import nélküli célfájlt. Ellenőrizd az áthelyezés mellékhatásait.',
  saved: 'Áthelyezés előtt alkalmazd a piszkozatokat.', failed: 'A módosítás nem ellenőrizhető. Nézd át a kijelölést, a függőségeket és a nevet.',
};
const de = {
  title: 'Schnellkorrekturen und Refactoring', quick: 'Schnellkorrekturen', variable: 'Variable extrahieren', function: 'Funktion extrahieren',
  move: 'Funktion verschieben', target: 'Zieldatei', name: 'Neuer Name', apply: 'Refactoring anwenden',
  choose: 'Mehrere Quellen bieten diesen Namen an. Wählen Sie den passenden Import.', library: 'Standardbibliothek',
  none: 'Keine passende Korrektur oder eindeutige lokale Quelle.',
  hint: 'Den vollständigen Wert einer Zuweisung oder einen Rückgabeausdruck auswählen. Einen neuen Namen verwenden.',
  moveHint: 'Eine unabhängige Funktion auf Modulebene und eine Datei ohne Importe wählen. Nebenwirkungen prüfen.',
  saved: 'Vor dem Verschieben alle Entwürfe übernehmen.', failed: 'Auswahl, Abhängigkeiten und Namen prüfen.',
};
export const actionCopy = (lang: string) => lang === 'hu' ? hu : lang === 'de' ? de : en;

type Mode = Exclude<ActionRequest['action'], 'suggest'>;
export type Selection = { from: number; to: number; files: SourceUnit[] };
export function ActionPanel({ lang, selection, files, workspace, draft, busy, close, apply, locate }: {
  lang: string; selection: Selection; files: SourceUnit[]; workspace?: NonNullable<CodeTarget>['workspace'];
  locate: (from: number, to: number) => void;
  draft: boolean; busy: boolean; close: () => void; apply: (plan: Plan) => void;
}) {
  const dev = development(lang);
  const refactor = canRefactor(files[0]!.language);
  const copy = actionCopy(lang), search = searchCopy(lang);
  const [action, choose] = useState<Mode>('quick');
  const [name, rename] = useState('');
  const [target, move] = useState(0);
  const stale = selection.files !== files || (workspace && !workspace.current());
  const blocked = stale || !withinBudget(files) || (action === 'move' ? draft || !target : !['quick', 'imports', 'unused'].includes(action) && !name);
  const request = useMemo(() => ({ ...selection, action, name, target, includeAlternatives: action === 'quick' }), [selection, action, name, target]);
  const [response, publish] = useState<{ request: ActionRequest; plans: Plan[] }>();
  const plans = !blocked && response?.request === request ? response.plans : undefined;
  const preview = useMemo(() => {
    const plan = plans?.[0];
    if (!plan || action === 'quick' || action === 'unused') return;
    const updated = files.map((unit, index) => {
      const edits = plan.edits.filter(edit => edit.index === index);
      return edits.length ? { ...unit, source: editedSource(unit.source, edits) } : unit;
    });
    const outdated = workspace ? previewResultStatus(files, updated, workspace.results ?? []).filter(r =>
      r.before !== 'outdated' && r.after === 'outdated').length : 0;
    return { plan, outdated };
  }, [plans, files, workspace, action]);
  useEffect(() => {
    if (blocked) return;
    const session = new CheckSession(action === 'parameters' && files[0]!.language !== 'python');
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const plans = await session.actions(request, controller.signal);
      if (!controller.signal.aborted) publish({ request, plans: plans ?? [] });
      session.dispose();
    }, action === 'quick' ? 0 : 200);
    return () => { clearTimeout(timer); controller.abort(); session.dispose(); };
  }, [action, blocked, request, files]);

  return <section className="code-search" aria-label={copy.title}>
    <div>{(['quick', 'variable', 'function', 'move'] as const).map(key =>
      (key === 'quick' || refactor) && (key !== 'move' || (workspace && files.length > 1)) && <button type="button" key={key}
        aria-pressed={key === action} onClick={() => choose(key)}>{copy[key]}</button>)}
      {refactor && (['parameters', 'imports', 'unused'] as const).map(key =>
        <button type="button" key={key} aria-pressed={key === action} onClick={() => choose(key)}>{dev[key]}</button>)}
      <button type="button" aria-label={search.close} onClick={close}><X /></button>
    </div>
    {action === 'move' ? <div>
      {draft ? copy.saved : copy.moveHint}
      <select value={target} disabled={draft} aria-label={copy.target} onChange={event => move(Number(event.target.value))}>
        <option value={0}>{copy.target}</option>
        {files.map((file, i) => !!i && file.language === files[0]!.language &&
          <option value={i} key={file.id}>{file.name}</option>)}
      </select>
    </div> : action === 'parameters' ? <label>{dev.order}
      <input maxLength={512} value={name} placeholder="b, a" onChange={event => rename(event.target.value)} />
      <small>{dev.signature}</small>
    </label> : action === 'unused' ? plans?.map(({ title, edits }) =>
      <button type="button" disabled={busy} key={edits[0]!.from} onClick={() => locate(edits[0]!.from, edits[0]!.to)}><code>{title}</code> · {files[0]!.name}:{files[0]!.source.slice(0, edits[0]!.from).split('\n').length}</button>)
      : action !== 'quick' && action !== 'imports' && <div>{copy.hint}
      <input aria-label={copy.name} maxLength={128} placeholder={copy.name} value={name} onChange={event => rename(event.target.value)} />
    </div>}
    <div role="status">{stale ? search.stale : !withinBudget(files) ? search.size : blocked ? null :
      !plans ? search.loading : !plans.length ? action === 'quick' ? copy.none : action === 'unused' || action === 'imports' ? dev.none : copy.failed : null}</div>
    {action === 'quick' && plans?.some(plan => plan.provider !== undefined) && <p>{copy.choose}</p>}
    {action === 'quick' && plans?.map(plan => <button key={JSON.stringify([plan.provider, plan.title])} type="button" disabled={busy || stale}
      onClick={() => apply(plan)}>
      {plan.provider !== undefined && <><bdi>{plan.provider ? files[plan.provider]?.name : copy.library}</bdi> · </>}
      <code>{plan.title}</code>
    </button>)}
    {preview && <>
      {(action === 'parameters' || action === 'imports') && <p>{dev.review}</p>}
      {draft && preview.plan.edits.some(edit => edit.index !== 0) && <p>{copy.saved}</p>}
      {preview.plan.edits.map((edit, i) => {
        const file = files[edit.index]!;
        return <div key={i}><b>{file.name} · {file.source.slice(0, edit.from).split('\n').length}</b>
          <code><del>{file.source.slice(edit.from, edit.to)}</del> <ins>{edit.insert}</ins></code></div>;
      })}
      <div>{search.results} · {preview.outdated}
        <button type="button" className="code-replace" disabled={busy || (draft && preview.plan.edits.some(edit => edit.index !== 0))} onClick={() => apply(preview.plan)}>{copy.apply}</button>
      </div>
    </>}
  </section>;
}
