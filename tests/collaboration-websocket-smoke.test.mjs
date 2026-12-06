import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { checkWebSocket } from '../scripts/check-collaboration-websocket.mjs';

const origin = 'https://studio.example';
async function withServer(configure, run) {
  const server = createServer((request, response) => {
    response.writeHead(404);
    response.end();
  });
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  configure(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await run('http://127.0.0.1:' + server.address().port + '/collaboration/ws');
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => { server.close(resolve); });
  }
}

function accept(server, valid = true) {
  server.on('upgrade', (request, socket) => {
    assert.equal(request.url, '/collaboration/ws');
    assert.equal(request.headers.origin, origin);
    assert.equal(request.headers.authorization, undefined);
    const key = request.headers['sec-websocket-key'];
    const digest = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ' + (valid ? digest : 'invalid') + '\r\n\r\n');
  });
}

test('transport probe checks a genuine credential-free WebSocket upgrade', async () => {
  await withServer(server => accept(server), url => checkWebSocket(url, origin));
});

test('missing reverse proxy is rejected', async () => {
  await withServer(() => {}, url => assert.rejects(checkWebSocket(url, origin), /404/));
});

test('invalid upgrade acceptance key is rejected', async () => {
  await withServer(server => accept(server, false), url => assert.rejects(checkWebSocket(url, origin), /Invalid WebSocket/));
});

test('stalled upgrade times out', async () => {
  await withServer(server => server.on('upgrade', () => {}), url => assert.rejects(checkWebSocket(url, origin, 100), /timed out/));
});
