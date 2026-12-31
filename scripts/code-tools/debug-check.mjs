import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { fixtures } from './debug-fixtures.mjs';

export async function checkSourceDebugger(run, imageId, language) {
  const request = body => run(Buffer.from(JSON.stringify({ action: 'dap', imageId, ...body })), AbortSignal.timeout(30000));
  const [file, source, line = 2] = fixtures[language];
  const opened = await request({ operation: 'open', language, files: [{ name: file, source }], points: [{ file, line }] });
  const { session } = opened;
  let state = opened.state, sequence = 1, output = state.output;
  async function send(op) {
    const reply = await request({ operation: 'sync', session, sequence, op, stop: state.stop });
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
    await send('next');
    await settle('stopped');
    assert.equal(state.frames[0].line, line + 1);
    assert.ok(state.variables.some(v => v.value.includes('42')), JSON.stringify(state));
    await send('continue');
    await settle('closed');
    assert.equal(state.exitCode, 0, output);
    assert.match(output, /42/);
  } finally { await request({ operation: 'close', session }); }
}
