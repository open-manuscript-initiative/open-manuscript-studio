import { fileIndex } from '../../../model/codeFiles';
import { lockName } from '../../../model/projectPackages';
import { projectTools } from '../../../i18n/projectTools';
import type { ProjectFile } from './project';

export function PackageList({ files, lang }: { files: ProjectFile[]; lang: string }) {
  const copy = projectTools(lang);
  const index = fileIndex(files);
  return <details className="code-trial code-packages">
    <summary>{copy.packages} · JS / TS ({index.pins?.size ?? '!'})</summary>
    <p>{copy.local}</p>
    <pre>{lockName} · {'{"packages":{"stats":"1.0.0"}}'}{'\n'}vendor/stats/1.0.0/index.js</pre>
    {!index.pins && <p role="alert">{copy.lockError} · {lockName}</p>}
    {index.pins && [...index.pins.values()].map(({ name, version, path }) => {
      const matches = index.script(name);
      const file = matches.length === 1 && files[matches[0]!];
      return <div key={name}>{name} · {version} · {file && ['javascript', 'typescript'].includes(file.language)
        ? <code>{file.name}</code> : <strong role="alert">{copy.lockError} · {path}</strong>}</div>;
    })}
  </details>;
}
