import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { PdfSubprocessTimeoutError, runPdfSubprocess } from './pdfSubprocess.js';
import { withWorkstationCancellation, workstationCancelled, workstationCancellationCheckpoint, verifyWorkstationCleanup, WorkstationCleanupUnverifiedError, markWorkstationCleanupUnverified } from './workstationCancellation.js';
import { withWorkstationWorkspace, createPublicationStageDirectory, removePublicationStageDirectory, workstationSubprocessEnvironment, isWorkstationWorkspacePath } from './workstationWorkspace.js';

const options = (cwd: string, timeoutMs = 2_000) => ({
  cwd,
  timeoutMs,
  maxOutputChars: 64 * 1024,
  env: process.env,
});

// Linux /proc state Z indicates a terminated zombie waiting for reaping:
// it cannot run or keep a CPU/memory-consuming Chrome child alive.
async function isExecuting(pid: number): Promise<boolean> {
  const stat = await readFile(`/proc/${pid}/stat`, 'utf8').catch((error: NodeJS.ErrnoException) => {
    // The process can disappear after /proc/stat is opened but before it is read.
    // Linux then returns ESRCH instead of ENOENT; both mean the PID is gone.
    if (error.code === 'ENOENT' || error.code === 'ESRCH') return null;
    throw error;
  });
  if (stat === null) return false;
  const state = stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3);
  return state !== 'Z' && state !== 'X';
}

async function waitForStopped(pid: number): Promise<void> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (!(await isExecuting(pid))) return;
    await pause(100);
  }
  assert.fail(`PDF subprocess descendant ${pid} remained alive after SIGKILL`);
}

test('PDF subprocess preserves bounded output and direct-process exit codes', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'omi-pdf-process-'));
  t.after(() => rm(directory, { recursive: true, force: true }));

  const result = await runPdfSubprocess(process.execPath, ['-e', 'process.stdout.write("abcdefgh");process.exit(17)'], {
    ...options(directory),
    maxOutputChars: 4,
  });
  assert.equal(result.exitCode, 17);
  assert.equal(result.stdout, 'efgh');

  await assert.rejects(
    runPdfSubprocess('omi-pdf-nonexistent-command-for-test', [], options(directory)),
    (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT',
  );
});

test('timed-out PDF renderer kills its entire Linux process group and recovers', async (t) => {
  if (process.platform !== 'linux') return t.skip('POSIX group and /proc verification is Linux-specific');
  const directory = await mkdtemp(join(tmpdir(), 'omi-pdf-timeout-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const marker = join(directory, 'pids.json');
  const script = [
    "const {spawn}=require('node:child_process');",
    "const {writeFileSync}=require('node:fs');",
    "const grandchild=spawn(process.execPath,['-e','setInterval(()=>{},10000)'],{stdio:'ignore'});",
    "writeFileSync(process.argv[1],JSON.stringify({parent:process.pid,grandchild:grandchild.pid}));",
    "setInterval(()=>{},10000);",
  ].join('');

  await assert.rejects(
    runPdfSubprocess(process.execPath, ['-e', script, marker], options(directory, 1_500)),
    PdfSubprocessTimeoutError,
  );

  const pids = JSON.parse(await readFile(marker, 'utf8')) as { parent: number; grandchild: number };
  assert.ok(pids.parent > 1 && pids.grandchild > 1);
  await waitForStopped(pids.parent);
  await waitForStopped(pids.grandchild);

  const recovered = await runPdfSubprocess(
    process.execPath,
    ['-e', 'process.stdout.write("recovered")'],
    options(directory),
  );
  assert.equal(recovered.exitCode, 0);
  assert.equal(recovered.stdout, 'recovered');
});

test('normal CLI exit also cleans up a background Linux grandchild', async (t) => {
  if (process.platform !== 'linux') return t.skip('POSIX group and /proc verification is Linux-specific');
  const directory = await mkdtemp(join(tmpdir(), 'omi-pdf-exit-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const marker = join(directory, 'pid');
  const script = [
    "const {spawn}=require('node:child_process');",
    "const {writeFileSync}=require('node:fs');",
    "const grandchild=spawn(process.execPath,['-e','setInterval(()=>{},10000)'],{stdio:'inherit'});",
    "grandchild.unref();writeFileSync(process.argv[1],String(grandchild.pid));",
  ].join('');

  const result = await runPdfSubprocess(process.execPath, ['-e', script, marker], options(directory));
  assert.equal(result.exitCode, 0);
  const grandchildPid = Number(await readFile(marker, 'utf8'));
  assert.ok(grandchildPid > 1);
  await waitForStopped(grandchildPid);
});


test('workstation cancellation drains the current subprocess and prevents the next stage', {timeout: 15_000}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'omi-pdf-cancel-'));
  const started = join(directory, 'started');
  const release = join(directory, 'release');
  const completed = join(directory, 'completed');
  const skipped = join(directory, 'skipped');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const controller = new AbortController();
  const script = [
    "const fs=require('node:fs');",
    "const [started,release,completed]=process.argv.slice(1);",
    "fs.writeFileSync(started,'yes');",
    "const timer=setInterval(()=>{if(fs.existsSync(release)){",
    "clearInterval(timer);fs.writeFileSync(completed,'yes');}},10);",
  ].join('');
  let settled = false;
  const job = withWorkstationCancellation(controller.signal, async () => {
    await runPdfSubprocess(process.execPath, ['-e', script, started, release, completed], options(directory, 10_000));
    await runPdfSubprocess(process.execPath,
      ['-e', "require('node:fs').writeFileSync(process.argv[1],'unexpected')", skipped], options(directory));
  });
  const result = assert.rejects(job, {name:'AbortError'}).finally(() => { settled = true; });
  try {
    let entered = false;
    for (let i = 0; i < 400; i++) {
      if (await readFile(started, 'utf8').catch(() => null) === 'yes') { entered = true; break; }
      await pause(10);
    }
    assert.equal(entered, true);
    controller.abort(workstationCancelled());
    await pause(30);
    assert.equal(settled, false, 'a running tool must not be abandoned on cancellation');
  } finally { await writeFile(release, 'yes'); }
  await result;
  assert.equal(await readFile(completed, 'utf8'), 'yes');
  await assert.rejects(readFile(skipped), {code:'ENOENT'});
  // The cancelled scope must not poison the next independent operation.
  const recovered = await runPdfSubprocess(process.execPath, ['-e','process.stdout.write("recovered")'], options(directory));
  assert.equal(recovered.stdout, 'recovered');
});


test('local timeout marks cleanup unverified even if a publication stage catches the error', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'omi-pdf-uncertain-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let recovery = 0;
  let continued = false;
  await assert.rejects(withWorkstationCancellation(new AbortController().signal, async () => {
    try {
      await runPdfSubprocess(process.execPath, ['-e', 'setInterval(()=>{},10000)'], options(directory, 300));
    } catch (error) {
      assert.ok(error instanceof PdfSubprocessTimeoutError);
    }
    workstationCancellationCheckpoint();
    continued = true;
  }, () => { recovery++; }), WorkstationCleanupUnverifiedError);
  assert.equal(continued, false);
  assert.equal(recovery, 1);
  // A shared/server-side call outside this local scope retains its own behavior.
  workstationCancellationCheckpoint();
  const next = await runPdfSubprocess(process.execPath, ['-e', 'process.stdout.write("ok")'], options(directory));
  assert.equal(next.stdout, 'ok');
});

test('failed local temporary-file cleanup cannot be translated into a successful result', async () => {
  let recovery = 0;
  const controller = new AbortController();
  await assert.rejects(withWorkstationCancellation(controller.signal, async () => {
    try { await verifyWorkstationCleanup(async () => { throw new Error('test removal failure'); }); }
    catch { /* Simulate an optional evidence stage swallowing its failure. */ }
    return 'must not escape as success';
  }, () => { recovery++; }), WorkstationCleanupUnverifiedError);
  assert.equal(recovery, 1);
  // The cleanup wrapper never blocks unrelated work outside a local scope.
  await assert.rejects(verifyWorkstationCleanup(async () => { throw new Error('ordinary failure'); }), /ordinary failure/);
  assert.equal(await verifyWorkstationCleanup(async () => 42), 42);
});


test('admitted local attempts get distinct stage roots and child temp/cache directories', async t => {
  const parentEnv = { ...process.env };
  const roots: string[] = [];
  t.after(async () => { for (const root of roots) await rm(root, { recursive:true, force:true }); });
  const result = await withWorkstationCancellation(new AbortController().signal, () =>
    withWorkstationWorkspace(async () => {
      const first = await createPublicationStageDirectory('omi-test-render-');
      const second = await createPublicationStageDirectory('omi-test-press-');
      const root = dirname(first);
      roots.push(root);
      assert.equal(dirname(second), root);
      assert.notEqual(first, second);
      assert.ok(isWorkstationWorkspacePath(first));
      assert.ok(!isWorkstationWorkspacePath(dirname(root)));
      if (process.platform !== 'win32') assert.equal((await stat(root)).mode & 0o077, 0);
      const input = join(first, 'input');
      await writeFile(input, 'private fixture');
      const expectedTemp = join(root, 'tmp');
      const expectedCache = join(root, 'cache');
      const source = { ...process.env, TMPDIR: dirname(root), TEMP: dirname(root), XDG_CACHE_HOME: dirname(root) };
      const child = await runPdfSubprocess(process.execPath, ['-e',
        "process.stdout.write(JSON.stringify([process.env.TMPDIR,process.env.TMP,process.env.TEMP,process.env.XDG_CACHE_HOME,process.cwd()]))"],
        { ...options(first), env:source });
      assert.equal(child.exitCode, 0);
      const paths = JSON.parse(child.stdout) as string[];
      assert.deepEqual(paths.slice(0,4), [expectedTemp,expectedTemp,expectedTemp,expectedCache]);
      assert.equal(relative(first,paths[4]!), '');
      const explicit = workstationSubprocessEnvironment({ TMPDIR:second, PATH:'installed-tools', HOME:'existing-fonts' });
      assert.equal(explicit.TMPDIR, second);
      assert.equal(explicit.TEMP, second);
      assert.equal(explicit.PATH, 'installed-tools');
      assert.equal(explicit.HOME, 'existing-fonts');
      await removePublicationStageDirectory(first);
      await assert.rejects(stat(input), {code:'ENOENT'});
      return root;
    }));
  await assert.rejects(stat(result), {code:'ENOENT'});
  const next = await withWorkstationCancellation(new AbortController().signal, () =>
    withWorkstationWorkspace(async () => {
      const stage = await createPublicationStageDirectory('omi-test-render-');
      roots.push(dirname(stage));
      assert.notEqual(dirname(stage), result);
      assert.equal(isWorkstationWorkspacePath(result), false);
      return dirname(stage);
    }));
  await assert.rejects(stat(next), {code:'ENOENT'});
  assert.deepEqual({...process.env},parentEnv);
  assert.deepEqual(workstationSubprocessEnvironment({TMPDIR:'hosted',PATH:'hosted-tools'}),{TMPDIR:'hosted',PATH:'hosted-tools'});
});

test('uncertain cleanup retains only the current workspace and normal cancellation removes it', async t => {
  const roots: string[]=[];
  t.after(async()=>{for(const root of roots) await rm(root,{recursive:true,force:true});});
  let retainedFile: string | undefined;
  let notified=0;
  await assert.rejects(withWorkstationCancellation(new AbortController().signal, () =>
    withWorkstationWorkspace(async()=>{
      const stage=await createPublicationStageDirectory('omi-test-uncertain-');
      roots.push(dirname(stage));
      retainedFile=join(stage,'pending');
      await writeFile(retainedFile,'may still be in use');
      markWorkstationCleanupUnverified();
      await removePublicationStageDirectory(stage);
    }),()=>{notified++;}),WorkstationCleanupUnverifiedError);
  assert.equal(notified,1);
  assert.equal(await readFile(retainedFile!,'utf8'),'may still be in use');
  const controller=new AbortController();
  let cancelledRoot: string | undefined;
  await assert.rejects(withWorkstationCancellation(controller.signal, () =>
    withWorkstationWorkspace(async()=>{
      const stage=await createPublicationStageDirectory('omi-test-cancelled-');
      cancelledRoot=dirname(stage);
      roots.push(cancelledRoot);
      await writeFile(join(stage,'partial'),'cancelled');
      controller.abort(workstationCancelled());
      workstationCancellationCheckpoint();
    })),{name:'AbortError'});
  await assert.rejects(stat(cancelledRoot!),{code:'ENOENT'});
  assert.equal(await readFile(retainedFile!,'utf8'),'may still be in use');
});

test('hosted stage cleanup and local ownership checks never remove unrelated files', async t => {
  const outside=await createPublicationStageDirectory('omi-test-hosted-');
  const marker=join(outside,'marker');
  await writeFile(marker,'untouched');
  const roots: string[]=[];
  t.after(async()=>{await rm(outside,{recursive:true,force:true});for(const root of roots) await rm(root,{recursive:true,force:true});});
  await assert.rejects(withWorkstationCancellation(new AbortController().signal, () =>
    withWorkstationWorkspace(async()=>{
      const stage=await createPublicationStageDirectory('omi-test-owned-');
      roots.push(dirname(stage));
      await removePublicationStageDirectory(outside);
    })),WorkstationCleanupUnverifiedError);
  assert.equal(await readFile(marker,'utf8'),'untouched');
  await removePublicationStageDirectory(outside);
  await assert.rejects(stat(outside),{code:'ENOENT'});
});
