import { useLayoutEffect, useMemo, type RefObject } from 'react';
import { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { projectTools } from '../../../i18n/projectTools';
import { markCoverage } from './debugGutter';
import { combineLines } from './lineCoverage';
import type { LinkRange, ProjectFile } from './project';
import type { LocalOutcome } from '../runtime/localRun';

type Props = {
  files: ProjectFile[]; lang: string; results: { outcome: LocalOutcome }[]; incomplete: boolean;
  view: RefObject<EditorView | null>; go: (file: number, pos: LinkRange) => void; locked: boolean;
};
export function CoveragePanel({ files, results, lang, view, go, incomplete, locked }: Props) {
  const copy = projectTools(lang);
  const summary = useMemo(() => combineLines(files, results.map(({ outcome }) =>
    'coverage' in outcome ? outcome.coverage : undefined)), [files, results]);
  const { count, reached, partial, modules } = summary;
  useLayoutEffect(() => {
    const editor = view.current;
    const active = modules.find(m => m.index === 0);
    if (!editor || !active || editor.state.doc.toString() !== files[0]!.source) return;
    editor.dispatch({ effects: markCoverage.of(active.lines) });
    return () => { if (editor.dom.isConnected) editor.dispatch({ effects: markCoverage.of([]) }); };
  }, [files, view, modules]);
  return <section className="code-coverage" aria-label={copy.coverage}>
    <strong>{copy.coverage}{count > 0 && ' · ' + reached + ' / ' + count + ' (' + Math.floor(100 * reached / count) + '%)'}</strong>
    {(partial || incomplete || !count) && <p>{copy.partialCoverage}</p>}
    {modules.map(({ name, index, lines }) => {
      const covered = lines.filter(([, hit]) => hit).length;
      return <details key={name}>
        <summary>{name} · {copy.hit} {covered} · {copy.missed} {lines.length - covered}</summary>
        {[false, true].map(want => <div key={String(want)}>
          <span>{want ? copy.hit : copy.missed}</span>
          {lines.filter(([, hit]) => hit === want).map(([n]) =>
            <button type="button" disabled={locked} key={n} data-hit={want} onClick={() => {
              const text = Text.of(files[index]!.source.split('\n'));
              if (n <= text.lines) go(index, text.line(n));
            }}>{n}</button>)}
        </div>)}
      </details>;
    })}
  </section>;
}
