import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

// Fixed fixtures only. Exercised against the adapter and the real Docker image.
export async function checkTerminal(run, imageId) {
  const request = job => run(Buffer.from(JSON.stringify({ action: 'pty', imageId, ...job })), AbortSignal.timeout(20000));
  const size = { cols: 86, rows: 24 };
  const { session } = await request({ operation: 'open', ...size, files: [{ name: 'lib/value', source: 'árvíz' }] });
  assert.match(session, /^[a-f0-9]{64}$/);
  let sequence = 0;
  async function send(input, pattern) {
    let output = '';
    const decoder = new TextDecoder();
    for (let i = 0; i < 250; i++) {
      const frame = await request({ operation: 'sync', session, sequence, ...size, data: Buffer.from(i ? '' : input).toString('base64') });
      assert.equal(frame.sequence, sequence++);
      assert.equal(frame.imageId, imageId);
      assert.equal(frame.session, session);
      output += decoder.decode(Buffer.from(frame.data, 'base64'), { stream: true });
      if (frame.status === 'closed') {
        assert.equal(pattern, null, output);
        return;
      }
      if (pattern?.test(output)) return;
      await delay(20);
    }
    assert.fail('Timed out waiting for ' + pattern + ' in ' + JSON.stringify(output));
  }
  try {
    await send('', /omi:.*[$#] /);
    await send('stty size; cd lib; export ANSWER=42; echo $$ > shell.pid; cp value copy\r', /24 86\r\n.*omi:.*lib[$#] /s);
    const transfer = async (op, fields = {}) => {
      const data = await request({ session, operation: 'files', op, ...fields });
      assert.equal(data.session, session);
      return data.reply;
    };
    const name = 'lib/copy';
    const first = await transfer('read', { name });
    assert.equal(Buffer.from(first.data, 'base64').toString(), 'árvíz');
    assert.ok((await transfer('list')).names.includes(name));
    const update = { name, expected: first.digest, source: 'editor' };
    assert.equal((await transfer('write', update)).status, 'ok');
    assert.equal((await transfer('write', update)).status, 'conflict');
    await send('echo "live-$ANSWER-$(cat copy)"; cp value copy; ln -s value sym; mkfifo fifo; printf "\\0" > bin; echo "% OMI-ARCHIVE/1" > hidden; echo done-$(cat copy)\r', /live-42-editor.*done-árvíz/s);
    for (const file of ['sym', 'fifo', 'bin', 'hidden']) {
      assert.equal((await transfer('read', { name: 'lib/' + file })).status, 'blocked');
      assert.equal((await transfer('write', { name: 'lib/' + file, source: 'x', expected: null })).status, 'blocked');
    }
    const add = { name: 'other/empty', source: '', expected: null };
    assert.equal((await transfer('read', add)).digest, null);
    assert.equal((await transfer('write', add)).status, 'ok');
    assert.equal((await transfer('write', add)).status, 'conflict');
    assert.match((await transfer('read', add)).digest, /^[0-9a-f]{64}$/);
    const lines = { name: 'other/lines', source: 'árvíz\r\nnext\r', expected: null };
    const raw = await transfer('write', lines);
    const names = ['lib/value', name, 'lib/sym', 'lib/fifo', 'lib/bin', 'lib/hidden', 'absent/a', add.name, lines.name];
    const observed = await transfer('versions', { names });
    assert.deepEqual(Object.keys(observed).sort(), ['names', 'status', 'truncated', 'versions']);
    assert.ok(observed.names.includes('lib/shell.pid'));
    assert.deepEqual(observed.versions, [first.digest, first.digest, 'blocked', 'blocked', 'blocked', 'blocked',
      null, (await transfer('read', add)).digest, createHash('sha256').update('árvíz\nnext\n').digest('hex')]);
    assert.equal((await transfer('read', lines)).digest, raw.digest);
    for (const invalid of [[], ['../outside'], ['a.omi.tex'], ['.env'], ['é', 'e\u0301'], Array.from({ length: 257 }, (_, i) => String(i))])
      await assert.rejects(transfer('versions', { names: invalid }));
    for (const name of ['../outside', '/etc/passwd', '.env', 'a.omi.tex'])
      await assert.rejects(transfer('read', { name }));
    await assert.rejects(transfer('write', { ...update, source: '% OMI-ARCHIVE/1' }));
    await assert.rejects(transfer('write', { ...update, expected: undefined }));
    await assert.rejects(transfer('delete', { name }));
    size.cols = 101;
    size.rows = 31;
    await send('test "$$" = "$(cat shell.pid)" && echo "$ANSWER-$(cat copy)"; stty size\r', /42-árvíz\r\n31 101/);
    await send('read -p "Name? " who; echo "Hello $who"\r', /Name\? $/);
    await send('Ada\r', /Hello Ada/);
    // Wait for the foreground job itself, not just the PTY echo of the command.
    await send("bash -c 'echo ready-$$; exec sleep 30'\r", /ready-\d+\r\n/);
    await send('\x03', /omi:.*lib[$#] /);
    await send('echo "after-$ANSWER"\r', /after-42/);
    await send('\x04', null);
    await assert.rejects(request({ operation: 'sync', session, ...size, data: '', sequence }), /Unknown terminal/);
  } finally {
    await request({ operation: 'close', session });
  }
}
