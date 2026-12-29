import assert from 'node:assert/strict';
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
    size.cols = 101;
    size.rows = 31;
    await send('test "$$" = "$(cat shell.pid)" && echo "$ANSWER-$(cat copy)"; stty size\r', /42-árvíz\r\n31 101/);
    await send('read -p "Name? " who; echo "Hello $who"\r', /Name\? $/);
    await send('Ada\r', /Hello Ada/);
    await send('sleep 30\r', /sleep 30\r\n/);
    await send('\x03', /omi:.*lib[$#] /);
    await send('echo "after-$ANSWER"\r', /after-42/);
    await send('\x04', null);
    await assert.rejects(request({ operation: 'sync', session, ...size, data: '', sequence }), /Unknown terminal/);
  } finally {
    await request({ operation: 'close', session });
  }
}
