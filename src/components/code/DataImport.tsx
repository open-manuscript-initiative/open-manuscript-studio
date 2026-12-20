import { useLayoutEffect, useRef, useState } from 'react';
import { computation } from '../../i18n/computation';
import { dataFile, projectData, type DataSheet } from './projectData';

export function DataImport({ lang, busy, names, load }: {
  lang: string; busy: boolean; names: string[]; load: (name: string, source: string) => void;
}) {
  const copy = computation(lang);
  const [file, choose] = useState<File>();
  const [sheets, list] = useState<DataSheet[]>();
  const [index, select] = useState(0);
  const [delimiter, separate] = useState('');
  const [reading, wait] = useState(false);
  const [error, fail] = useState('');
  const latest = useRef<{ names: string[]; load: typeof load } | null>(null);
  useLayoutEffect(() => {
    latest.current = busy ? null : { names, load };
    return () => { latest.current = null; };
  }, [busy, names, load]);
  async function read() {
    if (!file || busy || reading) return;
    wait(true); fail('');
    try {
      const result = sheets ? projectData(file.name, await sheets[index]!.read()) : await dataFile(file, delimiter || undefined);
      if (Array.isArray(result)) return list(result);
      if (!latest.current) return;
      if (latest.current.names.some(name => name.normalize() === result.name.normalize())) return fail(copy.duplicate);
      latest.current.load(result.name, result.source);
    } catch { fail(copy.invalid); }
    finally { wait(false); }
  }
  return <section className="code-local" aria-label={copy.data}>
    <p>{copy.hint} {copy.paramsHint}</p>
    <fieldset disabled={busy || reading}>
      <input type="file" aria-label={copy.file} accept=".csv,.json,.xlsx" onChange={event => {
        choose(event.target.files?.[0]); list(undefined); select(0); fail('');
      }} />
      {file?.name.match(/\.csv$/i) && <label>{copy.delimiter}<select value={delimiter} onChange={event => separate(event.target.value)}>
        <option value="">{copy.auto}</option><option>,</option><option>;</option>
      </select></label>}
      {sheets && <label>{copy.sheet}<select value={index} onChange={event => select(Number(event.target.value))}>
        {sheets.map((sheet, i) => <option key={i} value={i}>{sheet.label}</option>)}
      </select></label>}
      <button type="button" disabled={!file} onClick={read}>{!sheets && file?.name.match(/\.xlsx$/i) ? copy.sheet : copy.use}</button>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </section>;
}
