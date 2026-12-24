// Build the two trusted analyzers once when assembling the image.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const out = join(root, 'bin');
mkdirSync(out, { recursive: true });
execFileSync('javac', ['--release', '17', '-proc:none', '-d', out, join(root, 'Types.java')], { stdio: 'inherit' });
function versioned(path) {
  const match = readdirSync(path).find(version => /^10\.0\.\d+$/.test(version));
  if (!match) throw Error('A .NET 10 SDK and reference pack are required');
  return join(path, match);
}
const dotnet = process.env.DOTNET_ROOT;
const compiler = join(versioned(join(dotnet, 'sdk')), 'Roslyn/bincore');
const refs = join(versioned(join(dotnet, 'packs/Microsoft.NETCore.App.Ref')), 'ref/net10.0');
const libraries = ['Microsoft.CodeAnalysis.dll', 'Microsoft.CodeAnalysis.CSharp.dll'];
for (const name of libraries) copyFileSync(join(compiler, name), join(out, name));
execFileSync('dotnet', [join(compiler, 'csc.dll'), '-noconfig', '-nologo', '-nostdlib+', '-langversion:14',
  '-out:' + join(out, 'Types.dll'), ...libraries.map(name => '-r:' + join(out, name)),
  ...readdirSync(refs).filter(f => f.endsWith('.dll')).map(f => '-r:' + join(refs, f)), join(root, 'Types.cs')],
{ stdio: 'inherit' });
writeFileSync(join(out, 'Types.runtimeconfig.json'), JSON.stringify({
  runtimeOptions: { tfm: 'net10.0', framework: { name: 'Microsoft.NETCore.App', version: '10.0.0' } },
}));
