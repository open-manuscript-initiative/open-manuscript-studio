import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { fixtures } from './debug-fixtures.mjs';

export async function checkSourceDebugger(run, imageId, language) {
  const request = body => run(Buffer.from(JSON.stringify({ action: 'dap', imageId, ...body })), AbortSignal.timeout(30000));
  const [file, source, line = 2] = fixtures[language];
  const files = language === 'javascript' ? [
    { name: file, source },
    { name: 'lib.js', source: 'export function add(n) {\n  const delta = 2;\n  return n + delta;\n}' },
  ] : [{ name: file, source }];
  const opened = await request({ operation: 'open', language, files, points: [{ file, line }] });
  const { session } = opened;
  let state = opened.state, sequence = 1, output = state.output;
  async function send(op, extra = {}) {
    const reply = await request({ operation: 'sync', session, sequence, op, stop: state.stop, ...extra })
      .catch(error => { throw Error(language + ' ' + op + ' at stop ' + state.stop + ', sequence ' + sequence + ': ' + output, { cause: error }); });
    assert.equal(reply.sequence, sequence++);
    assert.equal(reply.session, session);
    state = reply.state;
    output += state.output;
  }
  async function settle(status) {
    for (let i = 0; state.status === 'running' && i < 600; i++) {
      await delay(100);
      await send('poll');
    }
    assert.equal(state.status, status, language + ' ' + output);
  }
  try {
    await settle('stopped');
    assert.equal(state.reason, 'breakpoint');
    assert.equal(state.breakpoints[0].verified, true);
    assert.equal(state.frames[0].line, line);
    assert.ok(state.variables.some(v => v.value.includes('40')), JSON.stringify(state));
    if (language === 'javascript') {
      await send('breakpoints', { points: [{ file: 'lib.js', line: 1 }] });
      assert.equal(state.breakpoints[0].verified, false);
      await send('stepIn');
      await settle('stopped');
      assert.deepEqual(state.frames.map(f => f.file), ['lib.js', file]);
      assert.ok(state.variables.some(v => v.name === 'n' && v.value === '40'));
      await send('next');
      await settle('stopped');
      assert.ok(state.variables.some(v => v.name === 'delta' && v.value === '2'));
      await send('frame', { index: 1 });
      assert.ok(state.variables.some(v => v.name === 'x' && v.value === '40'));
      await send('frame', { index: 0 });
      await send('stepOut');
    } else await send('next');
    await settle('stopped');
    assert.equal(state.frames[0].line, line + 1);
    assert.ok(state.variables.some(v => v.value.includes('42')), JSON.stringify(state));
    await send('continue');
    await settle('closed');
    assert.equal(state.exitCode, 0, output);
    assert.match(output, /42/);
  } finally { await request({ operation: 'close', session }); }
}
