// Guest only. Never invoke a compiler or a project build script on the host.
import { execFile } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

function addFigures(root, figures, project) {
  if (!Array.isArray(figures) || figures.length > 32) return false;
  let total = 0;
  for (const { name, data } of figures) {
    if (typeof name !== 'string' || name.length > 200 || name.split('/').length > 9 ||
        name.split('/').some(s => !/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(s) || /[. ]$/.test(s)) ||
        !(project ? /\.(?:png|jpe?g|pdf|ttf|otf|csv|tsv|dat|txt)$/i.test(name) : !name.includes('/') && /\.(?:png|jpe?g|pdf)$/i.test(name)) ||
        name.toLowerCase() === output + '.pdf' || typeof data !== 'string' || data.length > 4194304) return false;
    const bytes = Buffer.from(data, 'base64');
    total += bytes.length;
    if (total > 3 * 1024 * 1024 || bytes.toString('base64') !== data) return false;
    const signature = bytes.subarray(0, 8).toString('hex');
    if (/\.pdf$/i.test(name) && !signature.startsWith('255044462d') ||
        /\.png$/i.test(name) && signature !== '89504e470d0a1a0a' ||
        /\.jpe?g$/i.test(name) && !signature.startsWith('ffd8ff') ||
        /\.otf$/i.test(name) && !signature.startsWith('4f54544f') ||
        /\.ttf$/i.test(name) && !signature.startsWith('00010000')) return false;
    const target = join(root, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: 'wx' });
  }
  return true;
}

function observations(root, nonce) {
  const log = read(root, 'log', 2 * 1024 * 1024);
  if (!log) return [];
  const samples = [];
  const prefix = 'OMI' + nonce + '-';
  for (const row of log.toString().split(/\r?\n/)) {
    if (!row.startsWith(prefix)) continue;
    const match = /^(\d{1,2})\[([^\p{Cc}\p{Cf}\\{}]{0,512})\]OMI$/u.exec(row.slice(prefix.length));
    if (match && Number(match[1]) < 64) samples.push([Number(match[1]), match[2]]);
    if (samples.length > 256) return [];
  }
  return samples;
}

export async function compileLatex({ files, engine, figures = [], measure }, root) {
  if (measure !== undefined && (typeof measure !== 'string' || !/^[a-f0-9]{32}$/.test(measure))) return { status: 'unsupported' };
  const entry = files[0].name;
  if (!engines.includes(engine) || !/\.tex$/i.test(entry) ||
      !files.every(({ name }) => /^[\p{L}\p{N}_. /-]+\.(?:tex|bib|cls|sty|bst|tikz|csv|dat|ltx|def)$/iu.test(name))) {
    return { status: 'unsupported' };
  }
  if (!addFigures(root, figures, !!measure)) return { status: 'unsupported' };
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
    return { status: 'done', ...(measure && { samples: observations(root, measure) }), pdf: pdf.toString('base64'), locations: locations(root, files), output: log.slice(0, 8192) };
  } catch (error) {
    return { status: error.killed ? 'timeout' : error.code === 'ENOENT' ? 'unavailable' : 'failed',
      output: [error.stdout, error.stderr].join('\n').trim().slice(-8192) };
  }
}
