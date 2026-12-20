import { parser } from '@lezer/json';
import type { SyntaxNode } from '@lezer/common';
import { fileIndex } from '../../../model/codeFiles';
import { lockName } from '../../../model/projectPackages';
import { projectTools } from '../../../i18n/projectTools';
import type { ProjectFile } from './project';

// Only replace an unambiguous JSON string. Preserve whitespace and unrelated pins.
function versionField(source: string, name: string) {
  function property(object: SyntaxNode | null, key: string) {
    const found = object?.getChildren('Property').filter(p => {
      const field = p.getChild('PropertyName');
      return field && JSON.parse(source.slice(field.from, field.to)) === key;
    });
    return found?.length === 1 ? found[0]!.lastChild : null;
  }
  const py = property(parser.parse(source).topNode.firstChild, 'python');
  const field = property(py, name);
  if (field?.name === 'String') return { from: field.from, to: field.to, before: source.slice(field.from, field.to) };
}

export function PackageList({ files, lang, busy, open, change }: {
  files: ProjectFile[]; lang: string; busy: boolean; open: (i: number) => void;
  change: (field: { from: number; to: number; before: string }, version: string) => void;
}) {
  const copy = projectTools(lang);
  const index = fileIndex(files);
  const locks = index.lookup(lockName);
  const lock = locks.length === 1 ? locks[0] : undefined;
  return <><details className="code-trial code-packages">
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
  </details>
  {files.some(f => f.language === 'python') && <details className="code-trial code-python-packages">
    <summary>{copy.packages} · Python ({index.pythonPins?.size ?? '!'})</summary>
    <p>{copy.pythonLocal}</p>
    <pre>{lockName} · {'{"python":{"stats":"1.0.0"}}'}{'\n'}vendor/python/stats/1.0.0/stats.py</pre>
    {lock !== undefined && lock !== 0 && <button type="button" disabled={busy} onClick={() => open(lock)}>
      {copy.editLock}
    </button>}
    {!index.pythonPins && <p role="alert">{copy.lockError} · {lockName}</p>}
    {index.pythonPins && [...index.pythonPins.values()].map(({ name, version, path }) => {
      const targets = files.filter(f => f.name.startsWith(path) && index.pythonPath(f.name));
      const valid = targets.length && targets.every(f => f.language === 'python' && index.python(index.pythonPath(f.name)!).length === 1);
      const versions = new Set<string>();
      if (lock === 0) for (const file of files) {
        const [vendor, python, module, release, root] = file.name.split('/');
        if (file.language === 'python' && vendor === 'vendor' && python === 'python' && module === name &&
            release && /^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(release) && (root === name + '.py' || root === name) &&
            file.name.endsWith('.py') && release !== version) versions.add(release);
      }
      return <div key={name}>{name} · {version} · {versions.size > 0 && <select disabled={busy} value={version}
        aria-label={copy.packageVersion + ' · ' + name} onChange={event => {
          const field = versionField(files[0]!.source, name);
          if (field && versions.has(event.target.value)) change(field, event.target.value);
        }}>
        <option>{version}</option>
        {[...versions].map(v => <option key={v}>{v}</option>)}
      </select>}{valid ? targets.map(f => <code key={f.name}>{f.name} </code>) :
        <strong role="alert">{copy.lockError} · {path}</strong>}</div>;
    })}
  </details>}</>;
}
