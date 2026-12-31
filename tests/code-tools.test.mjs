import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkTerminal } from '../scripts/code-tools/terminal-check.mjs';
import { broker, container, dockerArgs, localRunner } from '../scripts/code-tools/bridge.mjs';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runners, prepareGo } from '../scripts/code-tools/runners.mjs';
import { guest } from '../scripts/code-tools/guest.mjs';
import { completionItems, frames, renameLocations } from '../scripts/code-tools/lsp.mjs';
import { checkedRename } from '../scripts/code-tools/project-lsp/rename.mjs';

test('loopback requires the exact origin, path, key and a supported operation', async t => {
  const origin = 'https://studio.example';
  const key = 'f'.repeat(64);
  assert.throws(() => broker('*', key));
  assert.throws(() => broker('http://studio.example', key));
  const jobs = [];
  const server = broker(origin, key, async body => {
    jobs.push(JSON.parse(body));
    return { version: 1 };
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/v1';
  const headers = { origin, authorization: 'Bearer ' + key, 'content-type': 'application/json' };
  const post = (opts = {}, action = 'probe', path = '') => fetch(url + path, {
    method: 'POST', headers: { ...headers, ...opts }, body: JSON.stringify({ action }),
  });
  const cors = await fetch(url, { method: 'OPTIONS', headers: { origin } });
  assert.equal(cors.status, 204);
  assert.equal(cors.headers.get('access-control-allow-origin'), origin);
  assert.equal((await post({ origin: origin + '.example' })).status, 403);
  assert.equal((await post({ authorization: '' })).status, 403);
  assert.equal((await post({}, 'probe', '?key=x')).status, 403);
  assert.equal((await post({}, 'shell')).status, 400);
  assert.deepEqual(await (await post()).json(), { version: 1 });
  assert.equal((await post({}, 'references')).status, 200);
  assert.equal((await post({}, 'rename')).status, 200);
  assert.equal((await post({}, 'terminal')).status, 200);
  assert.deepEqual(jobs, [{ action: 'probe' }, { action: 'references' }, { action: 'rename' }, { action: 'terminal' }]);
});

test('local Docker job accepts source on stdin only and removes its own container on stop', async t => {
  const prev = process.env.DOCKER_HOST;
  t.after(() => {
    if (prev === undefined) delete process.env.DOCKER_HOST;
    else process.env.DOCKER_HOST = prev;
  });
  const calls = [];
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stdin = new PassThrough();
  let stopped = 0;
  child.kill = () => { stopped++; };
  const launch = (program, args) => {
    calls.push({ program, args });
    return child;
  };
  const controller = new AbortController();
  const body = Buffer.from('{"action":"run","source":"private"}');
  process.env.DOCKER_HOST = 'tcp://remote:1234';
  await assert.rejects(container(body, controller.signal, launch), /local Docker/);
  process.env.DOCKER_HOST = 'unix:///var/run/docker.sock';
  const imageId = 'sha256:' + 'a'.repeat(64);
  const result = container(body, controller.signal, launch, imageId);
  const { program, args } = calls[0];
  assert.equal(program, 'docker');
  assert.equal(args.at(-1), imageId);
  assert.throws(() => dockerArgs('test', 'omi-code-tools:1'), /immutable/);
  assert.ok(!args.join(' ').includes('private'));
  assert.deepEqual(child.stdin.read(), body);
  for (const flag of ['--read-only', '--network=none', '--pull=never', '--cap-drop=ALL',
    '--memory=1g', '--pids-limit=128', '--user=10001:10001']) assert.ok(args.includes(flag));
  assert.ok(!args.some(a => /^(?:--mount|--volume|-v|--privileged)/.test(a)));
  controller.abort();
  child.emit('close', 1);
  assert.deepEqual(await result, { status: 'timeout' });
  assert.equal(stopped, 1);
  assert.deepEqual(calls[1].args.slice(-3), ['rm', '-f', args[args.indexOf('--name') + 1]]);
});

test('successful container reply carries the host image ID, never the guest claim', async () => {
  const imageId = 'sha256:' + 'a'.repeat(64);
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stdin = new PassThrough();
  const result = container(Buffer.from('{}'), new AbortController().signal, (_command, args) => {
    assert.equal(args.at(-1), imageId);
    return child;
  }, imageId);
  child.stdout.write(JSON.stringify({ status: 'done', output: '42', imageId: 'sha256:' + 'b'.repeat(64) }));
  child.emit('close', 0);
  assert.deepEqual(await result, { status: 'done', output: '42', imageId });
});

test('concurrent jobs pin one image per bridge session, even after the tag changes', async () => {
  const first = 'sha256:' + 'a'.repeat(64), second = 'sha256:' + 'b'.repeat(64);
  let current = first, inspections = 0;
  const ids = [];
  const runner = localRunner(async () => { inspections++; return current; }, (_command, args) => {
    ids.push(args.at(-1));
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stdin = new PassThrough();
    queueMicrotask(() => {
      child.stdout.write('{"status":"done","output":"42"}');
      child.emit('close', 0);
    });
    return child;
  });
  const call = () => runner(Buffer.from('{}'), new AbortController().signal);
  assert.deepEqual((await Promise.all([call(), call()])).map(reply => reply.imageId), [first, first]);
  current = second;
  assert.equal((await call()).imageId, first);
  assert.equal(inspections, 1);
  assert.deepEqual(ids, [first, first, first]);
});

test('guest rejects invalid files before writing or running a tool', async () => {
  const profile = await guest({ action: 'probe' });
  assert.deepEqual(profile.compilers, ['c', 'cpp', 'rust', 'julia', 'java', 'csharp', 'go',
    'php', 'ruby', 'shell', 'powershell', 'jsx', 'tsx']);
  for (const id of ['go', 'shell', 'jsx', 'tsx']) assert.ok(profile.servers.includes(id));
  for (const name of ['../test', '/etc/test', '.config', 'sub/.hidden', 'c:\\file', 'a//b', 'x\n']) {
    await assert.rejects(guest({ action: 'run', files: [{ name, source: '' }] }), /Invalid source/);
  }
  const main = { name: 'main.cpp', source: '' };
  await assert.rejects(guest({ files: [main, main] }), /Invalid source/);
  await assert.rejects(guest({ files: [{ ...main, source: 'é'.repeat(131073) }] }), /Invalid source/);
});

test('LSP byte framing handles split UTF-8 and multiple notifications with a bounded length', () => {
  const received = [];
  const read = frames(value => received.push(value));
  const body = JSON.stringify({ result: 'tű 🧮' });
  const frame = Buffer.from('Content-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body);
  read(frame.subarray(0, 3));
  read(frame.subarray(3, -4));
  assert.deepEqual(received, []);
  read(Buffer.concat([frame.subarray(-4), frame]));
  assert.deepEqual(received, [JSON.parse(body), JSON.parse(body)]);
  assert.throws(() => read(Buffer.from('Content-Length: 4194305\r\n\r\n')), /Invalid LSP length/);
});

test('LSP completion returns bounded plain text without accepting server edits or commands', () => {
  assert.deepEqual(completionItems({ items: [
    { label: 'sum', textEdit: { newText: 'sum' }, command: { command: 'ignored' } },
    { label: 'bad', insertTextFormat: 2 },
    { label: 'extra', additionalTextEdits: [{}] },
    { label: 'long', insertText: 'a'.repeat(257) },
    { label: 'control', insertText: 'a\nb' },
  ] }), [{ label: 'sum', insert: 'sum', detail: '' }]);
});

test('interpreter flags are fixed and even unusual paths are one argument relative to the script directory', async () => {
  for (const [language, program, flags] of [
    ['php', 'php', ['-f']], ['ruby', 'ruby', ['--disable-gems', '--']],
    ['powershell', 'pwsh', ['-NoLogo', '-NoProfile', '-NonInteractive', '-File']],
    ['shell', 'bash', ['--noprofile', '--norc', '--']],
  ]) {
    const dir = join(tmpdir(), 'nested files');
    const entry = join(dir, '-test ; $HOME');
    const calls = [];
    await runners[language](tmpdir(), [entry, 'ignore'], (...args) => calls.push(args));
    assert.deepEqual(calls, [[program, [...flags, entry], dir]]);
  }
});

test('Java finds the compiled package and rejects ambiguous entry classes', async t => {
  const root = mkdtempSync(join(tmpdir(), 'omi-java-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const packages of [['one'], ['one', 'two']]) {
    const dir = join(root, packages.at(-1));
    mkdirSync(dir);
    const calls = [];
    const result = await runners.java(dir, [join(dir, 'Main.java'), join(dir, 'ignored.txt')], (cmd, args) => {
      calls.push(cmd);
      if (cmd === 'javac') {
        assert.ok(args.includes('-proc:none'));
        assert.ok(!args.includes(join(dir, 'ignored.txt')));
        for (const pkg of packages) {
          mkdirSync(join(dir, '.classes', pkg));
          writeFileSync(join(dir, '.classes', pkg, 'Main.class'), '');
        }
      } else assert.equal(args.at(-1), 'one.Main');
      return { status: 'done' };
    });
    assert.equal(result.status, packages.length === 1 ? 'done' : 'failed');
    assert.deepEqual(calls, packages.length === 1 ? ['javac', 'java'] : ['javac']);
  }
});

test('Go preserves selected module metadata and never runs a package excluding the active source', async t => {
  const root = mkdtempSync(join(tmpdir(), 'omi-go-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  prepareGo(root, []);
  const path = join(root, 'go.mod');
  assert.match(readFileSync(path, 'utf8'), /^module studio/);
  writeFileSync(path, 'module example.org/demo');
  prepareGo(root, [{ name: 'go.mod' }]);
  assert.equal(readFileSync(path, 'utf8'), 'module example.org/demo');
  const calls = [];
  const result = await runners.go(root, [join(root, 'other_test.go')], (cmd, args) => {
    calls.push([cmd, args[0]]);
    return { status: 'done', output: 'main.go\n' };
  });
  assert.equal(result.status, 'failed');
  assert.deepEqual(calls, [['go', 'list']]);
});

test('a failed transpile never starts Node and no project config is passed as a command', async () => {
  for (const language of ['jsx', 'tsx']) {
    const calls = [];
    const result = await runners[language]('/work', ['/work/main.' + language, '/work/package.json'], (cmd, args) => {
      calls.push(cmd);
      assert.ok(args.includes('--tsconfig-raw={}'));
      assert.ok(!args.includes('/work/package.json'));
      return { status: 'failed', output: 'bad syntax' };
    });
    assert.equal(result.output, 'bad syntax');
    assert.deepEqual(calls, ['esbuild']);
  }
});

test('C# compiles only selected source with the SDK compiler and stops on errors', async t => {
  const root = mkdtempSync(join(tmpdir(), 'omi-dotnet-'));
  const prev = process.env.DOTNET_ROOT;
  t.after(() => {
    if (prev === undefined) delete process.env.DOTNET_ROOT;
    else process.env.DOTNET_ROOT = prev;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.DOTNET_ROOT = root;
  mkdirSync(join(root, 'sdk/10.0.100'), { recursive: true });
  const ref = join(root, 'packs/Microsoft.NETCore.App.Ref/10.0.0/ref/net10.0');
  mkdirSync(ref, { recursive: true });
  writeFileSync(join(ref, 'System.Console.dll'), '');
  const files = ['Main.cs', 'lib/Calc.cs', 'build.csproj', 'compiler.rsp'].map(file => join(root, file));
  const calls = [];
  const result = await runners.csharp(root, files, (cmd, args) => {
    calls.push(cmd);
    assert.equal(args[0], join(root, 'sdk/10.0.100/Roslyn/bincore/csc.dll'));
    assert.ok(args.includes('-noconfig'));
    assert.ok(args.includes('-r:' + join(ref, 'System.Console.dll')));
    assert.deepEqual(args.filter(arg => files.includes(arg)), files.slice(0, 2));
    return { status: 'failed', output: 'compiler error' };
  });
  assert.equal(result.output, 'compiler error');
  assert.deepEqual(calls, ['dotnet']);
});

test('rename collision checks match literal punctuation and reject backslashes', () => {
  for (const [language, extension, old, next, distinct] of [
    ['r', 'r', 'total', 'unit.cost', 'unitXcost'],
    ['ruby', 'rb', 'ready?', 'valid?', 'valid'],
    ['php', 'php', '$total', '$value', 'value'],
  ]) {
    const range = { index: 0, from: 0, to: old.length };
    const preview = (name, other) => checkedRename(language, [
      { name: 'main.' + extension, source: old },
      { name: 'other.' + extension, source: other },
    ], 1, name, [range]);
    assert.deepEqual(preview(next, distinct), [{ ...range, after: next }]);
    assert.equal(preview(next, next), undefined);
    assert.equal(preview(next + '\\suffix', distinct), undefined);
  }
});

test('LSP rename rejects whole workspace edits with external paths, commands or stale document versions', () => {
  const uri = 'file:///work/main.rs';
  const position = { line: 1, character: 2 }, end = { line: 1, character: 5 };
  const change = { range: { start: position, end }, newText: 'newValue' };
  const changes = { [uri]: [change] };
  const accept = edit => renameLocations(edit, 'newValue', [uri, 'file:///work/notes.txt'], [uri]);
  const expected = { status: 'done', truncated: false, references: [{ index: 0, position, end }] };
  assert.deepEqual(accept({ changes }), expected);
  assert.deepEqual(accept({ documentChanges: [{ textDocument: { uri, version: 1 }, edits: [change] }] }), expected);
  for (const edit of [
    { changes, command: 'ignored' }, { changes: { ...changes, 'file:///work/notes.txt': [change] } },
    { changes: { ...changes, 'file:///elsewhere': [change] } }, { changes: { [uri]: [{ ...change, newText: 'other' }] } },
    { documentChanges: [{ textDocument: { uri, version: 2 }, edits: [change] }] },
    { documentChanges: [{ kind: 'delete', uri }] }, { changes: { [uri]: Array(129).fill(change) } },
  ]) assert.throws(() => accept(edit));
});

test('LaTeX accepts only fixed engines and rejects build scripts and non-TeX entry points', async t => {
  const probe = await guest({ action: 'probe' });
  assert.deepEqual(probe.latex, ['pdflatex', 'xelatex', 'lualatex']);
  assert.ok(probe.servers.includes('latex'));
  const entry = { name: 'main.tex', source: 'sample' };
  for (const [engine, files] of [['sh', [entry]], ['pdflatex -shell-escape', [entry]], ['pdflatex', [entry,
    { name: 'latexmkrc', source: '' }]], ['pdflatex', [{ name: 'main.bib', source: '' }]]]) {
    const dir = mkdtempSync(join(tmpdir(), 'omi-tex-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    assert.equal((await guest({ action: 'latex', engine, files }, dir)).status, 'unsupported');
  }
});

test('LaTeX attachments cannot escape the job, impersonate the output or use a different file type', async t => {
  const entry = { name: 'study.tex', source: 'sample' };
  const data = Buffer.from('%PDF-1.6\n%%EOF').toString('base64');
  for (const name of ['../asset.pdf', 'omi-output.pdf', 'fake.png', 'fake.jpeg', 'asset.tex']) {
    const dir = mkdtempSync(join(tmpdir(), 'omi-fig-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const response = await guest({ action: 'latex', engine: 'pdflatex', files: [entry], figures: [{ name, data }] }, dir);
    assert.equal(response.status, 'unsupported');
  }
});

test('LaTeX recovery wrappers cannot reach the local guest or broker as source', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'omi-private-tex-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const files = [{name:'renamed.tex',source:'% OMI-ARCHIVE/1 private'}];
  await assert.rejects(guest({action:'latex',engine:'pdflatex',files},dir),/Invalid source/);
  const origin='https://studio.example',key='f'.repeat(64);
  let calls=0;
  const server=broker(origin,key,async()=>{calls++;return {status:'done'};});
  server.listen(0,'127.0.0.1'); t.after(()=>server.close()); await once(server,'listening');
  const reply=await fetch('http://127.0.0.1:'+server.address().port+'/v1',{method:'POST',headers:{origin,authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({action:'inspect',language:'latex',files})});
  assert.equal(reply.status,400); assert.equal(calls,0);
});

test('only the LaTeX action has the expanded response budget', async () => {
  async function job(action, size) {
    const child=new EventEmitter();child.stdout=new PassThrough();child.stdin=new PassThrough();child.kill=()=>{};
    const launch=(_cmd,args)=>args[0]==='--host' && args[2]==='rm' ? new EventEmitter() : child;
    const result=container(Buffer.from(JSON.stringify({action})),new AbortController().signal,launch,'sha256:'+'a'.repeat(64));
    child.stdout.write(JSON.stringify({status:'done',output:'x'.repeat(size)}));child.emit('close',0);
    return result;
  }
  assert.equal((await job('run',512*1024)).status,'overflow');
  assert.equal((await job('latex',512*1024)).status,'done');
  assert.equal((await job('latex',9*1024*1024)).status,'overflow');
});

test('workspace tasks have bounded explicit commands and unique IDs', async () => {
  const { readTasks, validCommand } = await import('../scripts/code-tools/workspace-plan.mjs');
  const source = JSON.stringify({ version: 1, tasks: [{ id: 'build', commands: ['printf 42'], packages: true }] });
  assert.deepEqual(readTasks(source), [{ id: 'build', commands: ['printf 42'], packages: true }]);
  assert.throws(() => readTasks(JSON.stringify({ version: 1, tasks: [{ id: 'bad', commands: [''] }] })));
  assert.throws(() => readTasks(JSON.stringify({ version: 1, tasks: [{ id: 'x', commands: ['x'] }, { id: 'x', commands: ['y'] }] })));
  assert.equal(validCommand('x\x00'), false);
  assert.equal(validCommand('x'.repeat(2049)), false);
});

const vendored = [
  { name: 'main.cjs', source: "console.log(require('calc').value)" },
  { name: 'package.json', source: '{"dependencies":{"calc":"1.0.0"}}' },
  { name: 'vendor/npm/calc/1.0.0/package.json', source: '{"name":"calc","version":"1.0.0","main":"index.cjs","dependencies":{"base":"2.0.0"},"scripts":{"install":"exit 99"}}' },
  { name: 'vendor/npm/calc/1.0.0/index.cjs', source: "exports.value = require('base').value + 1;" },
  { name: 'vendor/npm/base/2.0.0/package.json', source: '{"name":"base","version":"2.0.0","main":"index.cjs"}' },
  { name: 'vendor/npm/base/2.0.0/index.cjs', source: 'exports.value = 41;' },
];

test('offline npm planner resolves exact transitive source dependencies without lifecycle scripts', async () => {
  const { packagePlan } = await import('../scripts/code-tools/workspace-plan.mjs');
  assert.deepEqual(packagePlan(vendored).pins, [{ name: 'calc', version: '1.0.0' }, { name: 'base', version: '2.0.0' }]);
  assert.equal(packagePlan(vendored).copies.length, 4);
  assert.throws(() => packagePlan(vendored.slice(0, -2)), /Missing/);
  assert.throws(() => packagePlan([...vendored.filter(f => f.name !== 'package.json'),
    { name: 'package.json', source: '{"dependencies":{"calc":"^1.0.0"}}' }]), /Exact/);
  assert.throws(() => packagePlan([...vendored, { name: 'node_modules/calc/index.cjs', source: '' }]), /vendor/);
  assert.throws(() => packagePlan([...vendored, { name: 'vendor/npm/calc/1.0.0/addon.node', source: '' }]), /Unsupported/);
});

test('workspace guest stages packages and executes task steps in one temporary project', async t => {
  const root = mkdtempSync(join(tmpdir(), 'omi-workspace-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = [...vendored, { name: 'omi.tasks.json', source: JSON.stringify({ version: 1, tasks: [
    { id: 'build', packages: true, commands: ['node main.cjs > answer.txt', 'cat answer.txt'] },
  ] }) }];
  const result = await guest({ action: 'task', task: 'build', files }, root);
  assert.equal(result.status, 'done', result.output);
  assert.match(result.output, /42/);
  assert.equal(readFileSync(join(root, 'answer.txt'), 'utf8'), '42\n');
  assert.equal(readFileSync(join(root, 'node_modules/base/index.cjs'), 'utf8'), 'exports.value = 41;');
});

test('workspace tasks stop on failed step and package inspection never executes code', async t => {
  const root = mkdtempSync(join(tmpdir(), 'omi-workspace-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { workspace } = await import('../scripts/code-tools/workspace.mjs');
  const calls = [];
  const command = async (...args) => { calls.push(args); return { status: 'failed', output: 'failure' }; };
  assert.equal((await workspace({ action: 'packages', files: vendored }, root, command)).status, 'done');
  assert.equal(calls.length, 0);
  const files = [{ name: 'omi.tasks.json', source: JSON.stringify({ version: 1, tasks: [{ id: 'x', commands: ['false', 'echo no'] }] }) }];
  assert.equal((await workspace({ action: 'task', task: 'x', files }, root, command)).status, 'failed');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), ['bash', ['--noprofile', '--norc', '-ec', 'false']]);
});

test('DAP Python fixture collects a real breakpoint and step when debugpy is available', { skip: process.env.OMI_DAP_TEST !== '1' }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'omi-dap-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = [{ name: 'main.py', source: 'x = 41\nx += 1\nprint(x)\n' }];
  const result = await guest({ action: 'debug', language: 'python', files, line: 2, steps: 1 }, root);
  assert.equal(result.status, 'done', result.output);
  const snapshots = JSON.parse(result.output);
  assert.equal(snapshots[0].frames[0].line, 2);
  assert.ok(snapshots[0].locals.some(v => v.name === 'x' && v.value === '41'));
  assert.ok(snapshots[1].locals.some(v => v.name === 'x' && v.value === '42'));
});

test('declarative SDK executes explicitly selected namespaced tasks only', async t => {
  const { readExtensions } = await import('../scripts/code-tools/workspace-plan.mjs');
  const root = mkdtempSync(join(tmpdir(), 'omi-extension-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = [{ name: 'extensions/demo/omi.extension.json', source: JSON.stringify({
    apiVersion: 1, id: 'demo', title: 'Demo tasks', version: '1.0.0', tasks: [{ id: 'answer', commands: ['printf 42'] }],
  }) }];
  assert.equal(readExtensions(files)[0].tasks[0].id, 'answer');
  assert.throws(() => readExtensions([{ ...files[0], source: files[0].source.replace('"apiVersion":1', '"apiVersion":1,"activate":"true"') }]));
  assert.throws(() => readExtensions([{ ...files[0], name: 'extensions/other/omi.extension.json' }]));
  const result = await guest({ action: 'extension', extension: 'demo', task: 'answer', files }, root);
  assert.equal(result.status, 'done', result.output);
  assert.match(result.output, /42/);
});

test('SSH tunnel broker declares preview-only transport and rejects direct publication runs', async t => {
  const origin = 'https://studio.example';
  const key = 'b'.repeat(64);
  const calls = [];
  const server = broker(origin, key, async body => {
    calls.push(JSON.parse(body));
    return { version: 1, interactiveTerminal: true, terminalWatch: true, terminalFiles: true, fileWatchAdapter: 1,
      fileAdapter: 1, interactivePython: true, pythonAdapter: 1 };
  }, 'ssh-tunnel');
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/v1';
  const post = action => fetch(url, { method: 'POST', headers: { origin, authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ action }) });
  assert.deepEqual(await (await post('probe')).json(), { version: 1, transport: 'ssh-tunnel' });
  assert.equal((await post('run')).status, 400);
  assert.equal((await post('latex')).status, 400);
  assert.equal((await post('pty')).status, 400);
  assert.equal((await post('dap')).status, 400);
  assert.equal((await post('task')).status, 200);
  assert.deepEqual(calls, [{ action: 'probe' }, { action: 'task' }]);
});

test('real Jupyter kernel preserves cell state and never executes stored markdown or output', { skip: process.env.OMI_JUPYTER_TEST !== '1' }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'omi-kernel-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = [{ name: 'main.ipynb', source: JSON.stringify({ nbformat: 4, metadata: { kernelspec: { language: 'python' } },
    cells: [{ cell_type: 'code', source: 'n=41', outputs: [{ text: 'not executed' }] },
      { cell_type: 'markdown', source: 'raise Exception("never")' },
      { cell_type: 'code', source: 'print(n+1)' }] }) }];
  const result = await guest({ action: 'notebook', files }, root);
  assert.equal(result.status, 'done', result.output);
  assert.match(result.output, /--- Cell 3 ---\s+42/);
  assert.doesNotMatch(result.output, /never|not executed/);
});

test('interactive terminal runs a real controlling PTY with fixed test inputs', { skip: process.platform !== 'linux' }, async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'omi-pty-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const imageId = 'sha256:' + 'b'.repeat(64);
  const run = localRunner(async () => imageId, (program, args, options) => {
    assert.equal(program, 'docker');
    if (args.includes('rm')) return new EventEmitter();
    if (args.includes('exec')) {
      assert.deepEqual(args.slice(-4), ['python3', '-I', '-B', '/opt/omi/terminal-files.py']);
      assert.match(args.at(-5), /^omi-pty-[a-f0-9]{32}$/);
      assert.ok(args.includes('--workdir=/work'));
      return spawn('python3', ['-I', '-B', fileURLToPath(new URL('../scripts/code-tools/terminal-files.py', import.meta.url))],
        { ...options, cwd });
    }
    assert.deepEqual(args.slice(-6), ['--entrypoint', 'python3', imageId, '-I', '-u', '/opt/omi/terminal.py']);
    for (const flag of ['--network=none', '--user=10001:10001', '--read-only', '--cap-drop=ALL', '--pull=never'])
      assert.ok(args.includes(flag));
    return spawn('python3', ['-I', '-u', fileURLToPath(new URL('../scripts/code-tools/terminal.py', import.meta.url))],
      { ...options, cwd, env: { PATH: '/usr/bin:/bin', HOME: cwd } });
  });
  t.after(run.close);
  await checkTerminal(run, imageId);
});

test('interactive broker pins the image, isolates terminals, orders bytes and cleans up on cancellation', async t => {
  const imageId = 'sha256:' + 'f'.repeat(64), children = [], removed = [];
  let delayReady = false;
  const run = localRunner(async () => imageId, (_program, args) => {
    const child = new EventEmitter();
    if (args.includes('rm')) {
      removed.push(args.at(-1));
      return child;
    }
    child.name = args[args.indexOf('--name') + 1];
    child.stdout = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => { child.emit('close', 1); };
    children.push(child);
    if (!delayReady) queueMicrotask(() => {
      child.stdout.write('OMI-P');
      child.stdout.write('TY/1\nready');
    });
    return child;
  });
  t.after(run.close);
  const size = { cols: 80, rows: 24 };
  const submit = (body, signal = new AbortController().signal) =>
    run(Buffer.from(JSON.stringify({ action: 'pty', imageId, ...body })), signal);
  const start = { ...size, operation: 'open', files: [{ name: 'test.py', source: '42', id: 'private' }] };
  for (const change of [{ cols: -1 }, { rows: 1.5 }, { imageId: 'omi-code-tools:1' },
    { files: [{ name: '../host', source: 'x' }] }, { files: [{ name: 'x', source: '% OMI-ARCHIVE/1' }] }]) {
    await assert.rejects(submit({ ...start, ...change }));
  }
  assert.equal(children.length, 0);
  const first = await submit(start), second = await submit(start);
  assert.notEqual(first.session, second.session);
  await assert.rejects(submit(start), /Cannot open/);
  const sync = { ...size, operation: 'sync', session: first.session, sequence: 0, data: 'Aw==' };
  assert.deepEqual(JSON.parse(children[0].stdin.read().toString()), { files: [{ name: 'test.py', source: '42' }], ...size });
  for (const change of [{ session: 'unknown' }, { sequence: 1 }, { data: '!!' }, { data: 'a'.repeat(21848) }])
    await assert.rejects(submit({ ...sync, ...change }));
  assert.equal(children[0].stdin.read(), null);
  const reply = await submit(sync);
  assert.equal(Buffer.from(reply.data, 'base64').toString(), 'ready');
  assert.equal(JSON.parse(children[0].stdin.read().toString()).data, 'Aw==');
  await assert.rejects(submit(sync), /Invalid terminal frame/);
  children[0].stdout.write(Buffer.alloc(140000, 65));
  assert.ok(children[0].stdout.isPaused());
  assert.equal(Buffer.from((await submit({ ...sync, session: second.session })).data, 'base64').toString(), 'ready');
  for (let sequence = 1; sequence <= 5; sequence++) {
    const chunk = await submit({ ...sync, data: '', sequence });
    assert.equal(Buffer.from(chunk.data, 'base64').length, Math.min(32768, 140000 - (sequence - 1) * 32768));
  }
  assert.equal(children[0].stdout.isPaused(), false);
  await submit({ operation: 'close', session: first.session });
  await submit({ operation: 'close', session: first.session });
  assert.deepEqual(removed, [children[0].name]);
  delayReady = true;
  const abort = new AbortController();
  const waiting = submit(start, abort.signal);
  await new Promise(resolve => { setImmediate(resolve); });
  abort.abort();
  await assert.rejects(waiting, /unavailable/);
  run.close();
  assert.deepEqual(removed, [children[0].name, children[2].name, children[1].name]);
});

test('interactive debugger runs the actual guest with a fixed multi-file fixture', { skip: process.env.OMI_DAP_TEST !== '1' }, async t => {
  const { checkDebugger } = await import('../scripts/code-tools/dap-check.mjs');
  const cwd = mkdtempSync(join(tmpdir(), 'omi-dap-'));
  const imageId = 'sha256:' + 'c'.repeat(64);
  const run = localRunner(async () => imageId, (cmd, args) => {
    assert.equal(cmd, 'docker');
    if (args.includes('rm')) return new EventEmitter();
    assert.deepEqual(args.slice(-4), ['--entrypoint', 'node', imageId, '/opt/omi/dap-guest.mjs']);
    return spawn(process.execPath, [fileURLToPath(new URL('../scripts/code-tools/dap-guest.mjs', import.meta.url))],
      { cwd, stdio: ['pipe', 'pipe', 'inherit'] });
  });
  t.after(() => { run.close(); rmSync(cwd, { recursive: true, force: true }); });
  await checkDebugger(run, imageId);
});

test('DAP bounds Wasm compilation for Julia and PowerShell without accepting client flags', async t => {
  const { fixtures } = await import('../scripts/code-tools/debug-fixtures.mjs');
  const { debugModes } = await import('../scripts/code-tools/debug-modes.mjs');
  const imageId = 'sha256:' + 'e'.repeat(64);
  let command;
  const run = localRunner(async () => imageId, (program, args) => {
    assert.equal(program, 'docker');
    const child = new EventEmitter();
    if (args.includes('rm')) return child;
    command = args.slice(args.indexOf('--entrypoint'));
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => {};
    child.stdin.once('data', () => child.stdout.write('{"status":"closed"}\n'));
    return child;
  });
  t.after(run.close);
  for (const language of debugModes) {
    const [name, source] = language === 'python' ? ['main.py', 'pass'] : fixtures[language];
    const job = { action: 'dap', operation: 'open', imageId, language, files: [{ name, source }],
      points: [], nodeArgs: ['--inspect'], args: ['--trace-warnings'] };
    await run(Buffer.from(JSON.stringify(job)), new AbortController().signal);
    const flags = ['julia', 'powershell'].includes(language) ? ['--liftoff-only'] : [];
    assert.deepEqual(command, ['--entrypoint', 'node', imageId, ...flags, '/opt/omi/dap-guest.mjs'], language);
  }
});

test('DAP isolation and ordering reject unreviewed sources, raw commands, replay and guest overflow', async t => {
  const imageId = 'sha256:' + 'd'.repeat(64), children = [], removed = [];
  let respond = true;
  const run = localRunner(async () => imageId, (program, args) => {
    assert.equal(program, 'docker');
    const child = new EventEmitter();
    if (args.includes('rm')) { removed.push(args.at(-1)); return child; }
    const name = args[args.indexOf('--name') + 1];
    assert.match(name, /^omi-dap-[a-f0-9]{32}$/);
    assert.deepEqual(args.slice(2), [...dockerArgs(name, imageId).slice(0, -1), '--entrypoint', 'node', imageId, '/opt/omi/dap-guest.mjs']);
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => { child.emit('close'); };
    children.push(child);
    if (respond) queueMicrotask(() => {
      child.stdout.write('{"sta');
      child.stdout.write('tus":"running"}\n');
    });
    return child;
  });
  t.after(run.close);
  const submit = (body, signal = new AbortController().signal) =>
    run(Buffer.from(JSON.stringify({ action: 'dap', imageId, ...body })), signal);
  const files = [{ name: 'main.py', source: 'pass' }], points = [{ file: 'main.py', line: 1 }];
  const open = { operation: 'open', language: 'python', files, points };
  for (const change of [{ language: 'go' }, { imageId: 'other' }, { files: [{ name: '../a.py', source: '' }] },
    { files: [{ name: 'a.py', source: '% OMI-ARCHIVE/1' }] }, { points: [{ file: 'other.py', line: 1 }] },
    { points: [{ file: 'main.py', line: 2 }] }, { points: [...points, ...points] }, { points: Array(129).fill(points[0]) }])
    await assert.rejects(submit({ ...open, ...change }));
  assert.equal(children.length, 0);
  const first = await submit({ ...open, files: [{ ...files[0], id: 'secret' }], launch: 'ignored' });
  assert.deepEqual(JSON.parse(children[0].stdin.read()), { files, points });
  const second = await submit(open);
  assert.notEqual(first.session, second.session);
  await assert.rejects(submit(open));
  const sync = { operation: 'sync', session: first.session, op: 'poll', sequence: 1 };
  for (const change of [{ session: 'other' }, { sequence: 0 }, { op: 'breakpoints', points: [{ file: '/work/main.py', line: 1 }] },
    { op: 'evaluate' }, { op: 'attach' }, { op: 'runInTerminal' }, { op: 'next', stop: 0 }, { op: 'variables', ref: -1, stop: 1 }])
    await assert.rejects(submit({ ...sync, ...change }));
  assert.equal(children[0].stdin.read(), null);
  const pending = submit({ ...sync, files, sessionKey: 'secret' });
  await assert.rejects(submit(sync));
  assert.deepEqual(JSON.parse(children[0].stdin.read()), { op: 'poll' });
  children[0].stdout.write('{"status":"running","session":"spoof"}\n');
  assert.equal((await pending).session, first.session);
  await assert.rejects(submit(sync));
  const overflow = submit({ ...sync, sequence: 2 });
  await new Promise(resolve => { setImmediate(resolve); });
  children[0].stdout.write(Buffer.alloc(512 * 1024));
  await assert.rejects(overflow);
  respond = false;
  const controller = new AbortController();
  const waiting = submit(open, controller.signal);
  await new Promise(resolve => { setImmediate(resolve); });
  controller.abort();
  await assert.rejects(waiting);
  run.close();
  assert.equal(new Set(removed).size, 3);
});

test('debugpy entry, pause, scope inspection, stale handles and resume', { skip: process.env.OMI_DAP_TEST !== '1' }, async t => {
  const { pythonSession } = await import('../scripts/code-tools/dap.mjs');
  const root = mkdtempSync(join(tmpdir(), 'omi-pause-'));
  const files = [{ name: 'main.py', source: 'import time\nx = [1, 2]\nfor i in range(500):\n    time.sleep(0.01)\nprint(x)\n' }];
  writeFileSync(join(root, 'main.py'), files[0].source);
  const session = pythonSession(files, root);
  t.after(() => { session.close(); rmSync(root, { recursive: true, force: true }); });
  const settle = async state => {
    for (let i = 0; i < 250 && state.status === 'running'; i++) {
      await new Promise(resolve => { setTimeout(resolve, 20); });
      state = await session.command({ op: 'poll' });
    }
    assert.equal(state.status, 'stopped');
    return state;
  };
  const entry = await settle(await session.start([]));
  assert.equal(entry.frames[0].line, 1);
  await session.command({ op: 'continue', stop: entry.stop });
  await new Promise(resolve => { setTimeout(resolve, 250); });
  const paused = await settle(await session.command({ op: 'pause' }));
  assert.ok(paused.stop > entry.stop);
  const { stop } = paused;
  await assert.rejects(session.command({ op: 'frame', stop: entry.stop, index: 0 }), /Stale/);
  await assert.rejects(session.command({ op: 'variables', stop, ref: 999999 }), /Unknown/);
  await assert.rejects(session.command({ op: 'frame', stop, index: 42 }), /Unknown/);
  const ref = paused.scopes.find(s => s.local).ref;
  assert.ok((await session.command({ op: 'variables', stop, ref })).variables.some(v => v.name === 'x'));
  await session.command({ op: 'breakpoints', points: [{ file: 'main.py', line: 5 }] });
  await session.disconnect();
});

test('DAP aborts on reverse requests, corrupt frames and mismatched responses', async () => {
  const { pythonSession } = await import('../scripts/code-tools/dap.mjs');
  for (const payload of [{ seq: 1, type: 'request', command: 'runInTerminal' },
    { seq: 2, type: 'response', command: 'evaluate', request_seq: 1, success: true }, 'bad']) {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    let kills = 0;
    child.kill = () => { kills++; };
    const session = pythonSession([{ name: 'test.py', source: 'pass' }], '/work', () => child);
    const start = session.start([]);
    const body = JSON.stringify(payload);
    child.stdout.write(payload === 'bad' ? 'Content-Length: 999999999\r\n\r\n' :
      'Content-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body);
    await assert.rejects(start, /stopped/);
    session.close();
    assert.equal(kills, 1);
  }
});

test('DAP expiry distinguishes abandoned sessions from idle clients still polling', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1000 });
  const imageId = 'sha256:' + 'b'.repeat(64);
  let removed = 0;
  const run = localRunner(async () => imageId, (_program, args) => {
    const child = new EventEmitter();
    if (args.includes('rm')) { removed++; return child; }
    child.stdout = new PassThrough();
    child.stdin = new PassThrough();
    child.stdin.on('data', () => queueMicrotask(() => child.stdout.write('{"status":"stopped"}\n')));
    child.kill = () => {};
    return child;
  });
  t.after(run.close);
  const post = job => run(Buffer.from(JSON.stringify({ action: 'dap', imageId, ...job })), new AbortController().signal);
  const open = { operation: 'open', language: 'python', files: [{ name: 'main.py', source: 'pass' }], points: [] };
  await post(open);
  const { session } = await post(open);
  for (let sequence = 1; sequence < 20; sequence++) {
    t.mock.timers.tick(60000);
    await post({ operation: 'sync', session, sequence, op: 'poll' });
  }
  assert.equal(removed, 1);
  t.mock.timers.tick(60000);
  assert.equal(removed, 2);
  await assert.rejects(post({ operation: 'sync', session, sequence: 20, op: 'poll' }));
});
