// Guest only. Never invoke a compiler or a project build script on the host.
import { execFile } from 'node:child_process';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

export const engines = ['pdflatex', 'xelatex', 'lualatex'];
const output = 'omi-output';
function read(root, ext, limit) {
  try {
    const path = join(root, output + '.' + ext);
    const stat = lstatSync(path);
    if (stat.isFile() && stat.size <= limit) return readFileSync(path);
  } catch { /* Missing intermediate file. */ }
}

// Only emit page/line pairs for submitted files. Ignore TeX Live internals,
// absolute paths outside the snapshot and unknown SyncTeX records.
function locations(root, files) {
  const sync = read(root, 'synctex', 8 * 1024 * 1024);
  if (!sync) return [];
  const paths = new Map(files.map((file, i) => [resolve(root, file.name), i]));
  const tags = new Map(), points = new Map();
  let page = 0;
  for (const row of sync.toString().split('\n')) {
    const input = /^Input:(\d+):(.+)$/.exec(row);
    if (input) tags.set(input[1], paths.get(resolve(root, input[2])));
    else if (row.startsWith('{')) page = Number(row.slice(1));
    else if (row.startsWith('}')) page = 0;
    else if (page > 0 && page <= 10000) {
      const match = /^[xhgvk(](\d+),(\d+):/.exec(row);
      const index = match && tags.get(match[1]);
      if (index == null) continue;
      const line = Number(match[2]);
      points.set([index, line, page].join(), [index, line, page]);
      if (points.size >= 10000) break;
    }
  }
  return [...points.values()];
}

function addFigures(root, figures) {
  if (!Array.isArray(figures) || figures.length > 32) return false;
  let total = 0;
  for (const { name, data } of figures) {
    if (typeof name !== 'string' || name.length > 200 || !/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*\.(?:png|jpe?g|pdf)$/iu.test(name) ||
        name.toLowerCase() === output + '.pdf' || typeof data !== 'string' || data.length > 4194304) return false;
    const bytes = Buffer.from(data, 'base64');
    total += bytes.length;
    if (total > 3 * 1024 * 1024 || bytes.toString('base64') !== data) return false;
    if (/\.pdf$/i.test(name) ? bytes.subarray(0, 5).toString() !== '%PDF-' : /\.png$/i.test(name)
      ? bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' : bytes.subarray(0, 3).toString('hex') !== 'ffd8ff') return false;
    writeFileSync(join(root, name), bytes, { flag: 'wx' });
  }
  return true;
}

export async function compileLatex({ files, engine, figures = [] }, root) {
  const entry = files[0].name;
  if (!engines.includes(engine) || !/\.tex$/i.test(entry) ||
      !files.every(({ name }) => /^[\p{L}\p{N}_. /-]+\.(?:tex|bib|cls|sty|bst|tikz|csv|dat)$/iu.test(name))) {
    return { status: 'unsupported' };
  }
  if (!addFigures(root, figures)) return { status: 'unsupported' };
  const search = './' + dirname(entry) + ':.:';
  const run = (binary, args) => promisify(execFile)(binary, args, {
    cwd: root, timeout: 18000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024,
    env: { ...process.env, TEXINPUTS: search, BIBINPUTS: search, BSTINPUTS: search,
      openin_any: engine === 'lualatex' ? 'r' : 'p', openout_any: 'p', shell_escape: 'f', max_print_line: '1024' },
  });
  const pass = () => run(engine, ['-no-shell-escape', '-interaction=nonstopmode', '-halt-on-error',
    '-file-line-error', '-synctex=-1', '-jobname=' + output, './' + entry]);
  try {
    await pass();
    const aux = read(root, 'aux', 1024 * 1024)?.toString() ?? '';
    if (read(root, 'bcf', 4194304)) await run('biber', [output]);
    else if (/\\bibdata\{/.test(aux)) await run('bibtex', [output]);
    let result = await pass();
    if (/Rerun to get|Label\(s\) may have changed|undefined (references|citations)/i.test(result.stdout)) result = await pass();
    const pdf = read(root, 'pdf', 6 * 1024 * 1024);
    if (!pdf) return { status: 'overflow' };
    if (pdf.subarray(0, 5).toString() !== '%PDF-' || !pdf.subarray(-1024).includes('%%EOF')) return { status: 'failed' };
    const log = result.stdout.split('\n').filter(line => /Warning:|Missing character:|Overfull|Underfull/.test(line)).join('\n');
    return { status: 'done', pdf: pdf.toString('base64'), locations: locations(root, files), output: log.slice(0, 8192) };
  } catch (error) {
    return { status: error.killed ? 'timeout' : error.code === 'ENOENT' ? 'unavailable' : 'failed',
      output: [error.stdout, error.stderr].join('\n').trim().slice(-8192) };
  }
}
