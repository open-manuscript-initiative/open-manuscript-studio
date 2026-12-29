import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

// Same fixed inputs for the optional local adapter test and the Docker CI job.
export async function checkDebugger(run, imageId) {
  const request = job => run(Buffer.from(JSON.stringify({ action: 'dap', imageId, ...job })), AbortSignal.timeout(30000));
  const files = [
    { name: 'main.py', source: 'from lib.work import add\nseed = 40\nx = add(seed)\ny = add(x)\nprint(y, flush=True)\n' },
    { name: 'lib/work.py', source: 'def add(n):\n    data = [n, 2]\n    x = n\n' + '    x += 1\n'.repeat(8) + '    return x\n' },
  ];
  const points = [{ file: 'main.py', line: 3 }, { file: 'lib/work.py', line: 3 }];
  const opened = await request({ operation: 'open', language: 'python', files, points });
  const { session } = opened;
  assert.match(session, /^[a-f0-9]{64}$/);
  let state = opened.state, sequence = 1, output = state.output;
  async function send(op, extra = {}) {
    const reply = await request({ operation: 'sync', session, sequence, op, stop: state.stop, ...extra });
    assert.equal(reply.sequence, sequence++);
    assert.equal(reply.session, session);
    assert.equal(reply.imageId, imageId);
    state = reply.state;
    output += state.output;
  }
  async function settle(status = 'stopped') {
    for (let i = 0; state.status === 'running' && i < 400; i++) {
      await delay(25);
      await send('poll');
    }
    assert.equal(state.status, status, output);
  }
  try {
    await settle();
    assert.deepEqual(state.breakpoints.map(p => p.verified), [true, true]);
    assert.equal(state.frames[0].line, 3);
    await send('continue');
    await settle();
    assert.deepEqual(state.frames.map(f => f.file), ['lib/work.py', 'main.py']);
    const ref = state.variables.find(v => v.name === 'data').ref;
    await send('variables', { ref });
    assert.ok(state.variables.some(v => v.value === '40'));
    await send('frame', { index: 1 });
    assert.ok(state.variables.some(v => v.name === 'seed' && v.value === '40'));
    await send('frame', { index: 0 });
    for (let i = 0; i < 8; i++) {
      await send('next');
      await settle();
      assert.equal(state.frames[0].line, 4 + i);
    }
    assert.ok(state.variables.some(v => v.name === 'x' && v.value === '47'));
    await send('breakpoints', { points: [] });
    assert.deepEqual(state.breakpoints, []);
    await send('stepOut');
    await settle();
    if (state.frames[0].line === 3) { await send('next'); await settle(); }
    assert.equal(state.frames[0].line, 4);
    await send('stepIn');
    await settle();
    assert.equal(state.frames[0].file, 'lib/work.py');
    await send('continue');
    await settle('closed');
    assert.match(output, /56/);
    await assert.rejects(request({ operation: 'sync', session, sequence, op: 'poll' }), /Unknown debugger/);
  } finally { await request({ operation: 'close', session }); }
}
