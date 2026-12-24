// Fixed commands for the disposable guest only. Never invoke a project build
// script, pass project flags to a compiler, or import user code into the broker.
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';

const failed = output => ({ status: 'failed', output });

async function java(root, paths, command) {
  if (!paths[0].endsWith('.java')) return failed('Choose a .java entry file.');
  const classes = join(root, '.classes');
  mkdirSync(classes);
  const compiled = await command('javac', ['-J-Xmx384m', '--release', '17', '-encoding', 'UTF-8',
    '-proc:none', '-d', classes, ...paths.filter(p => p.endsWith('.java'))], root);
  if (compiled.status !== 'done') return compiled;
  // Resolve the package from javac's output, not a regex over comments or strings.
  const name = basename(paths[0], '.java') + '.class';
  const matches = readdirSync(classes, { recursive: true }).filter(path => basename(path) === name);
  if (matches.length !== 1) return failed('Use a unique entry class matching the active Java file name.');
  return command('java', ['-Xmx512m', '-cp', classes, matches[0].slice(0, -6).split(sep).join('.')], root);
}

async function csharp(root, paths, command) {
  // Call Roslyn directly. No project, response file, NuGet restore or MSBuild targets.
  if (!paths[0].endsWith('.cs')) return failed('Choose a .cs entry file.');
  const dotnet = process.env.DOTNET_ROOT;
  if (!dotnet) return { status: 'unavailable' };
  const sdk = join(dotnet, 'sdk');
  const packs = join(dotnet, 'packs', 'Microsoft.NETCore.App.Ref');
  const version = dir => readdirSync(dir).find(v => /^10\.0\.\d+$/.test(v));
  const compiler = join(sdk, version(sdk), 'Roslyn/bincore/csc.dll');
  const ref = join(packs, version(packs), 'ref/net10.0');
  const output = join(root, '.program.dll');
  const compiled = await command('dotnet', [compiler, '-noconfig', '-nologo', '-nostdlib+', '-langversion:14',
    '-target:exe', '-out:' + output, ...readdirSync(ref).filter(f => f.endsWith('.dll')).map(f => '-r:' + join(ref, f)),
    ...paths.filter(p => p.endsWith('.cs'))], root);
  if (compiled.status !== 'done') return compiled;
  writeFileSync(join(root, '.program.runtimeconfig.json'), JSON.stringify({
    runtimeOptions: { tfm: 'net10.0', framework: { name: 'Microsoft.NETCore.App', version: '10.0.0' } },
  }), { flag: 'wx' });
  return command('dotnet', [output], root);
}

export function prepareGo(root, files) {
  if (!files.some(f => f.name === 'go.mod')) {
    writeFileSync(join(root, 'go.mod'), 'module studio\n\ngo 1.24\n', { flag: 'wx' });
  }
}

async function go(root, paths, command) {
  const dir = dirname(paths[0]);
  const list = await command('go', ['list', '-mod=readonly', '-f', '{{range .GoFiles}}{{println .}}{{end}}', '.'], dir);
  if (list.status !== 'done') return list;
  if (!list.output.split('\n').includes(basename(paths[0]))) return failed('The active file is excluded from the Go package.');
  const binary = join(root, '.program');
  const compiled = await command('go', ['build', '-mod=readonly', '-buildvcs=false', '-o', binary, '.'], dir);
  if (compiled.status !== 'done') return compiled;
  return command(binary, [], root);
}

async function react(root, paths, command) {
  const bundle = join(root, '.program.cjs');
  const compiled = await command('esbuild', [paths[0], '--bundle', '--platform=node', '--format=cjs',
    '--jsx=automatic', '--tsconfig-raw={}', '--log-level=warning', '--outfile=' + bundle], root);
  if (compiled.status !== 'done') return compiled;
  return command('node', [bundle], root);
}

const script = (program, ...args) => (_root, [entry], command) => command(program, [...args, entry], dirname(entry));
export const runners = {
  java, csharp, go,
  php: script('php', '-f'),
  ruby: script('ruby', '--disable-gems', '--'),
  shell: script('bash', '--noprofile', '--norc', '--'),
  powershell: script('pwsh', '-NoLogo', '-NoProfile', '-NonInteractive', '-File'),
  jsx: react, tsx: react,
};
