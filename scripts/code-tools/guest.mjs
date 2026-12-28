import { privateLatexSource } from './privateArchive.mjs';
// Runs inside the disposable tool image. The broker never imports this module.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runners, prepareGo } from './runners.mjs';
import { packageLanguages } from './project-lsp/packages.mjs';
import { analyze, combine, installed } from './project-lsp/compiler.mjs';
import { planRename } from './rename.mjs';
import { renameLanguages } from './project-lsp/rename.mjs';
import { importLanguages } from './importNames.mjs';
import { compileLatex, engines } from './latex.mjs';
import { inspect } from './lsp.mjs';
import { workspace } from './workspace.mjs';
import { debugPython } from './dap.mjs';

const servers = JSON.parse(readFileSync(new URL('servers.json', import.meta.url), 'utf8'));
const compilers = ['c', 'cpp', 'rust', 'julia', ...Object.keys(runners)];
const limit = 65536;

function validate(job) {
  if (!Array.isArray(job.files) || !job.files.length || job.files.length > 256) throw Error('Invalid project');
  let size = 0;
  const seen = new Set();
  for (const { name, source } of job.files) {
    if (typeof name !== 'string' || name.length > 255 || name.split('/').length > 9 ||
        name.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.') || part.trim() !== part ||
          /[\\:*?"<>|\p{Cc}\p{Cf}]/u.test(part)) || seen.has(name) ||
        typeof source !== 'string' || source.includes('\0') || privateLatexSource(name, source) || Buffer.byteLength(source) > 262144) throw Error('Invalid source');
    seen.add(name);
    size += Buffer.byteLength(source);
  }
  if (size > 4194304) throw Error('Project too large');
}

function command(program, args, cwd, stderrOnly = false) {
  return new Promise(resolve => {
    const child = spawn(program, args, { cwd, stdio: ['ignore', stderrOnly ? 'ignore' : 'pipe', 'pipe'] });
    const chunks = [];
    let bytes = 0;
    function write(chunk) {
      if (bytes > limit) return;
      chunks.push(chunk.subarray(0, limit - bytes));
      bytes += chunk.length;
      if (bytes > limit) child.kill('SIGKILL');
    }
    child.stdout?.on('data', write);
    child.stderr.on('data', write);
    child.on('error', () => resolve({ status: 'unavailable' }));
    child.on('close', code => resolve({
      status: bytes > limit ? 'overflow' : code === 0 ? 'done' : 'failed', output: Buffer.concat(chunks).toString(),
    }));
  });
}

export async function guest(job, root) {
  if (job.action === 'probe') return {
    version: 1, latex: engines, latexMeasurements: true, servers: Object.keys(servers), compilers,
    projectServers: Object.keys(servers).filter(id => servers[id] === 'project'),
    typePackages: true, references: true, importLanguages, workspaceTools: true, extensionTools: true, notebookTools: true,
    renameServers: renameLanguages.filter(id => Object.hasOwn(servers, id) &&
      (!['java', 'csharp'].includes(id) || installed().includes(id))),
    observationServers: packageLanguages.filter(id => servers[id] === 'project'),
    typeServers: [...installed(), ...packageLanguages].filter(id => servers[id] === 'project'),
  };
  if (job.action === 'rename') {
    if (!renameLanguages.includes(job.language) || !Object.hasOwn(servers, job.language)) return { status: 'unsupported' };
    return planRename(job, root, processJob).catch(() => ({ status: 'conflict' }));
  }
  return processJob(job, root);
}

async function processJob(job, root) {
  validate(job);
  const { files, language } = job;
  const isLookup = ['inspect', 'complete', 'references', 'rename', 'diagnose'].includes(job.action) && Object.hasOwn(servers, language);
  const semantic = isLookup && servers[language] === 'project' && installed().includes(language) &&
    (language !== 'python' || /\.pyw?$/i.test(files[0].name));
  const paths = files.map(file => join(root, file.name));
  for (const [i, path] of paths.entries()) {
    if (semantic && job.action !== 'diagnose' && language === 'python' && i && !/\.pyw?$/i.test(files[i].name)) continue;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, files[i].source, { flag: 'wx' });
  }
  if (['packages', 'terminal', 'task', 'extension'].includes(job.action)) return workspace(job, root, command);
  if (job.action === 'notebook') {
    if (!files[0].name.endsWith('.ipynb')) throw Error('Select a notebook');
    return command('python3', [fileURLToPath(new URL('./notebook.py', import.meta.url)), paths[0]], root);
  }
  if (job.action === 'debug') return debugPython(job, root);
  if (job.action === 'diagnose' && isLookup) return inspect(servers[language], root, job);
  if (job.action === 'latex') return compileLatex(job, root);
  const entry = paths[0];
  if (language === 'go') prepareGo(root, files);
  if (job.action === 'imports' && importLanguages.includes(language)) {
    const { observeImports } = await import('./observeImports.mjs');
    return observeImports(job, root, paths, command, runProgram);
  }
  if (job.action === 'observe' && packageLanguages.includes(language) && servers[language] === 'project') {
    const { observe } = await import('./project-lsp/observe.mjs');
    return observe(job, root, entry, command);
  }
  if (isLookup) {
    if (job.action === 'rename' && ['java', 'csharp'].includes(language) && !semantic) return { status: 'unsupported' };
    if ((job.action === 'references' || job.action === 'rename') && semantic) {
      if (!Number.isSafeInteger(job.position) || job.position < 0 || job.position > files[0].source.length)
        throw Error('Invalid cursor');
      return analyze(job, root, inspect);
    }
    const result = await inspect(servers[language], root, job);
    if (!semantic) return result;
    const types = await analyze(job, root, inspect).catch(() => undefined);
    return combine(result, types, job);
  }
  if (job.action !== 'run' || !compilers.includes(language)) throw Error('Unsupported request');
  return runProgram(language, root, paths, command);
}

async function runProgram(language, root, paths, command) {
  const entry = paths[0];
  if (Object.hasOwn(runners, language)) return runners[language](root, paths, command);
  if (language === 'julia') return command('julia', ['--startup-file=no', '--history-file=no', entry], root);
  const binary = join(root, '.program');
  const cpp = language === 'cpp';
  const units = [entry, ...paths.slice(1).filter(p => (cpp ? /\.(?:cpp|cc|c)$/i : /\.c$/i).test(p))];
  const compiled = language === 'rust'
    ? await command('rustc', ['--edition=2021', '--crate-name', 'studio', entry, '-o', binary], root)
    : await command(cpp ? 'g++' : 'gcc', [cpp ? '-std=c++20' : '-std=c17', '-x', cpp ? 'c++' : 'c',
      ...units, '-o', binary, '-lm'], root);
  if (compiled.status !== 'done') return compiled;
  return command(binary, [], root);
}

if (process.argv[1] === '/opt/omi/guest.mjs' && process.cwd() === '/work') {
  const timer = setTimeout(() => process.exit(1), 48000);
  try {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const result = await guest(JSON.parse(Buffer.concat(chunks).toString()), '/work');
    process.stdout.write(JSON.stringify(result));
  } catch {
    process.stdout.write(JSON.stringify({ status: 'failed', output: 'Invalid project or unavailable tool' }));
  } finally { clearTimeout(timer); }
}
