import test from 'node:test';
import assert from 'node:assert/strict';
import { createPdfWorkerServer } from '../workers/pdfWorkerServer.js';

test('press tasks share the worker owner/global quotas and release their admission slots', async t => {
  let release!: () => void, firstStarted!: () => void, secondStarted!: () => void;
  const held = new Promise<void>(r => { release = r; });
  const firstReady = new Promise<void>(r => { firstStarted = r; });
  const secondReady = new Promise<void>(r => { secondStarted = r; });
  let calls=0;
  const server=createPdfWorkerServer(async (kind, input) => {
    assert.equal(kind,'press'); assert.equal(input.toString(),'press-fixture');
    calls++; if(calls===1)firstStarted(); if(calls===2)secondStarted();
    await held; return Buffer.from('{"fixture":true}');
  });
  // Unit-level TCP harness only; production startup remains Unix/systemd-only.
  await new Promise<void>(resolve => { server.listen(0,'127.0.0.1',resolve); });
  t.after(async () => { release(); server.closeAllConnections(); await new Promise<void>(r => { server.close(() => r()); }); });
  const address=server.address(); assert.ok(address && typeof address!=='string');
  const post=(owner:string) => fetch(`http://127.0.0.1:${address.port}/v1/press`,{method:'POST',headers:{'x-omi-pdf-user':owner,'Content-Type':'application/octet-stream'},body:'press-fixture'});
  const first=post('owner-1'); await firstReady;
  assert.equal((await post('owner-1')).status,503);
  const second=post('owner-2'); await secondReady;
  assert.equal((await post('owner-3')).status,503);
  release(); assert.equal((await first).status,200); assert.equal((await second).status,200);
  assert.equal((await post('owner-1')).status,200);
  assert.equal((await post('bad owner')).status,400);
  assert.equal(calls,3);
});
