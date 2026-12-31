import { computation } from '../../../i18n/computation';
import { projectTools } from '../../../i18n/projectTools';
import type { DebugSession } from './breakpoints';

export function BreakpointRows({ lang, debug, id, candidates, limits }: {
  lang: string; debug: DebugSession; id: string;
  candidates: { id: string; name: string }[]; limits: Map<string, number>;
}) {
  const copy = projectTools(lang);
  const calc = computation(lang);
  const [markers, setMarkers] = debug;
  const { rows } = markers;
  const update = (rows: typeof markers.rows) => setMarkers(prev => ({ ...prev, rows }));
  return <>
    {rows.map((row, i) => {
      const target = candidates.find(file => file.id === row.id);
      if (!target) return null;
      const change = (patch: Partial<typeof row>) => update(rows.map((item, j) => i === j ? { ...item, ...patch } : item));
      return <div key={i}>
        <select aria-label={copy.stopFile} value={target.name} onChange={event => change({ id: candidates[event.target.selectedIndex]!.id })}>
          {candidates.map(file => <option key={file.id}>{file.name}</option>)}
        </select>
        <input aria-label={copy.stopLine} type="number" min={1} max={limits.get(target.name)} value={row.line || ''}
          onChange={event => change({ line: Number(event.target.value) })} />
        <input aria-label={calc.log} placeholder={calc.log} maxLength={192} value={row.log ?? ''}
          onChange={event => change({ log: event.target.value })} />
        <input aria-label={copy.condition} placeholder="x >= 2" maxLength={192} value={row.condition}
          onChange={event => change({ condition: event.target.value })} />
        <input aria-label={copy.every} title={copy.every} type="number" min={1} max={1000000}
          placeholder={copy.every} value={row.every ?? ''}
          onChange={event => change({ every: event.target.value ? Number(event.target.value) : undefined })} />
        <button type="button" aria-label={copy.removeStop} onClick={() => update(rows.filter(item => item !== row))}>×</button>
      </div>;
    })}
    <button type="button" disabled={rows.length >= 16}
      onClick={() => update([...rows, { id, line: 1, condition: '' }])}>{copy.addStop}</button>
  </>;
}
