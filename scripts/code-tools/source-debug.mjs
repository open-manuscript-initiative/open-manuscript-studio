// Guest-only cooperative debugger. The child stays alive while stopped.
// The project never receives the broker token or a channel to the host.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, constants, openSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundled, debugFile } from './debug-modes.mjs';
import { runners, prepareGo } from './runners.mjs';

async function launch(language, root, files, sites, command) {
  const paths = files.map(f => join(root, f.name));
  const entry = paths[0];
  if (!debugFile(language, files[0].name, true)) throw Error('Unsupported entry');
  if (language === 'sql') return command('python3', ['-I', '-u', fileURLToPath(new URL('./debug-sql.py', import.meta.url)), entry], root);
  const { checkpoints } = await import('./project-lsp/debug-probes.mjs');
  const prepared = await checkpoints(language, files, sites);
  if (!sites.length) throw Error('No supported executable statements');
  for (const file of prepared) writeFileSync(join(root, file.name), file.source);
  if (language === 'go') prepareGo(root, files);
  if (bundled.includes(language)) return runners.jsx(root, paths, command);
  if (Object.hasOwn(runners, language)) return runners[language](root, paths, command);
  if (language === 'julia') return command('julia', ['--startup-file=no', '--history-file=no', '--compile=min', '-O0', entry], dirname(entry));
  if (language === 'r') return command('Rscript', ['--vanilla', entry], dirname(entry));
  if (language === 'lua') return command('lua5.4', [entry], dirname(entry));
  const binary = join(root, '.program');
  const result = language === 'rust'
    ? await command('rustc', ['--edition=2021', '-g', '-o', binary, entry], root)
    : await command(language === 'c' ? 'gcc' : 'g++', ['-O0', '-include', 'stdio.h', '-include', 'execinfo.h',
      '-o', binary, ...paths.filter(p => debugFile(language, p, true)), '-lm'], root);
  if (result.status !== 'done') return result;
  return command(binary, [], root);
}

// Give native console runtimes a blocking, one-way POSIX input pipe. Node's
// standard 'pipe' stdio uses a duplex Unix socket on Linux. Unlink the FIFO
// before launching the program so the project never needs a control path.
function nativeProcess(program, args, cwd, root) {
  const path = join(root, '.omi-debug-input');
  execFileSync('mkfifo', ['-m', '600', path], { stdio: 'ignore' });
  const control = openSync(path, constants.O_RDWR | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  let reader;
  try {
    reader = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    unlinkSync(path);
    const child = spawn(program, args, { cwd, detached: true, stdio: [reader, 'pipe', 'pipe'] });
    child.once('close', () => closeSync(control));
    return { child, resume: () => writeSync(control, '\n') };
  } catch (error) {
    closeSync(control);
    throw error;
  } finally { if (reader !== undefined) closeSync(reader); }
}

export function sourceSession({ language, files }, root) {
  const sites = [], stack = new Map(), locations = new Set();
  let child, resume, mode = 'entry', depth = 0, stop = 0, selected = 0, reason, exitCode, points = [];
  let output = '', truncated = false, closed = false, frames = [];
  function append(text) {
    output += text;
    if (output.length > 16384) {
      truncated = true;
      output = output.slice(-16384);
    }
  }
  function update(next) {
    points = next.map(p => ({ ...p, actual: p.line, verified: locations.has(p.file + ':' + p.line) }));
  }
  function ready() {
    for (const site of sites) locations.add(site.file + ':' + site.line);
    update(points);
  }
  function state() {
    const base = { stop, output, truncated, breakpoints: points };
    output = '';
    if (closed) return { ...base, status: 'closed', exitCode };
    if (!reason) return { ...base, status: 'running' };
    const variables = frames[selected].variables;
    return { ...base, status: 'stopped', reason, selected, scopes: [{ name: 'Locals', ref: 1 }],
      reference: 1, variables, frames: frames.map(({ file, line, name }) => ({ file, line, name })) };
  }
  function event(line) {
    if (language === 'sql' && !sites.length && line.startsWith('SQL:')) {
      for (const pos of JSON.parse(line.slice(4))) sites.push({ file: files[0].name, line: pos,
        name: 'SQLite', names: ['lastRow', 'totalChanges'] });
      ready();
      return;
    }
    const match = /^OMI:(\d+):(\d+)(?:\t(.*))?$/.exec(line);
    if (!match || !sites[+match[1]] || reason) {
      if (line) append(line + '\n');
      return;
    }
    const site = sites[+match[1]], level = +match[2];
    const fields = match[3]?.split('\t') ?? [];
    const variables = site.names.map((name, i) => {
      const value = (fields[i] ?? '').slice(0, 512);
      return { name, value, type: /^-?\d+(\.\d+)?$/.test(value) ? 'number' : 'value', ref: 0 };
    });
    for (const key of stack.keys()) if (key >= level) stack.delete(key);
    stack.set(level, { ...site, variables });
    if (stack.size > 64) stack.delete(stack.keys().next().value);
    const hit = points.some(p => p.file === site.file && p.line === site.line);
    if (hit) reason = 'breakpoint';
    else if (mode === 'pause' || (mode === 'entry' && !points.some(p => p.verified))) reason = mode;
    else if (mode === 'stepIn' || (mode === 'next' && level <= depth) || (mode === 'stepOut' && level < depth)) reason = 'step';
    if (!reason) return resume();
    frames = [...stack.values()].reverse();
    depth = level;
    selected = 0;
    stop++;
  }

  function run(program, args, cwd) {
    if (closed) throw Error('Closed debugger');
    const compile = ['javac', 'go', 'gcc', 'g++', 'rustc', 'esbuild'].includes(program) ||
      (program === 'dotnet' && args.length > 1);
    if (!compile) ready();
    return new Promise(resolve => {
      if (program === 'julia' || program === 'pwsh') {
        ({ child, resume } = nativeProcess(program, args, cwd, root));
      } else {
        child = spawn(program, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
        resume = () => child.stdin.write('\n');
      }
      const process = child;
      let result = '', pending = '', discarding = false;
      process.on('error', error => { append(error.message); resolve({ status: 'failed' }); });
      // A runtime can close a pipe before Node drains the final output.
      // Keep errors in this session and let the close event report its exit.
      for (const stream of [process.stdin, process.stdout, process.stderr]) {
        stream?.on('error', error => {
          if (!['EPIPE', 'ECONNRESET'].includes(error.code)) append(error.message);
        });
      }
      process.stdout.setEncoding('utf8');
      process.stderr.setEncoding('utf8');
      if (compile) {
        function collect(data) {
          result += data;
          if (result.length > 65536) {
            result = result.slice(0, 65536);
            process.kill('SIGKILL');
          }
        }
        process.stdout.on('data', collect);
        process.stderr.on('data', collect);
      } else {
        process.stdout.on('data', append);
        process.stderr.on('data', data => {
          // Keep the start of an oversized value frame so its child can
          // still be resumed. Never accumulate an unbounded line of stderr.
          for (let at = 0; at < data.length;) {
            const end = data.indexOf('\n', at);
            const part = data.slice(at, end < 0 ? data.length : end);
            if (!discarding) {
              pending += part.slice(0, 65536 - pending.length);
              if (pending.length === 65536) discarding = truncated = true;
            }
            if (end < 0) break;
            event(pending.replace(/\r$/, ''));
            pending = '';
            discarding = false;
            at = end + 1;
          }
        });
      }
      process.on('close', code => {
        if (pending) append(pending);
        resolve({ status: code === 0 ? 'done' : 'failed', output: result, code });
      });
    });
  }
  return {
    start(initial) {
      update(initial);
      void launch(language, root, files, sites, run).then(result => {
        exitCode = result.code ?? 1;
        if (result.status !== 'done') append(result.output || 'Program unavailable or failed');
      }).catch(e => { exitCode = 1; append(e.message); }).finally(() => { closed = true; });
      return state();
    },
    command({ op, stop: token, index, ref, points }) {
      if (closed || op === 'poll') return state();
      if (op === 'breakpoints') update(points);
      else if (op === 'pause') { if (!reason) mode = 'pause'; }
      else if (!reason || token !== stop) throw Error('Expired stop');
      else if (op === 'frame' && frames[index]) selected = index;
      else if (op === 'variables' && ref === 1) return state();
      else if (['next', 'stepIn', 'stepOut', 'continue'].includes(op)) {
        reason = undefined;
        mode = op;
        resume();
      } else throw Error('Invalid command');
      return state();
    },
    close() { closed = true; child?.kill('SIGKILL'); },
  };
}
