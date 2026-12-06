#!/usr/bin/env node
import { createHash, randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { pathToFileURL } from 'node:url';

// A transport-only check. Never send a ticket or join a real document.
export function checkWebSocket(url, origin, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    if (!['http:', 'https:'].includes(target.protocol)) {
      reject(new Error('Expected HTTP(S) WebSocket upgrade endpoint.'));
      return;
    }
    const key = randomBytes(16).toString('base64');
    const expected = createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    const request = (target.protocol === 'https:' ? httpsRequest : httpRequest)(target, {
      method: 'GET',
      headers: {
        Connection: 'Upgrade', Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key, Origin: origin,
      },
    });
    const timer = setTimeout(() => {
      request.destroy(new Error('WebSocket upgrade timed out.'));
    }, timeoutMs);
    const finish = (error) => {
      clearTimeout(timer);
      if (error) reject(error); else resolve();
    };
    request.once('error', finish);
    request.once('response', response => {
      response.destroy();
      finish(new Error('Expected HTTP 101, received ' + response.statusCode));
    });
    request.once('upgrade', (response, socket) => {
      socket.destroy();
      if (response.statusCode !== 101 || response.headers['sec-websocket-accept'] !== expected
        || response.headers.upgrade?.toLowerCase() !== 'websocket'
        || !response.headers.connection?.toLowerCase().split(',').some(value => value.trim() === 'upgrade')) {
        finish(new Error('Invalid WebSocket upgrade response.'));
      } else {
        finish();
      }
    });
    request.end();
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [url, origin] = process.argv.slice(2);
  if (!url || !origin) {
    console.error('Usage: node scripts/check-collaboration-websocket.mjs <http(s) endpoint> <origin>');
    process.exitCode = 2;
  } else {
    try {
      await checkWebSocket(url, origin);
      console.log('WebSocket upgrade verified: ' + new URL(url).origin + new URL(url).pathname);
    } catch (error) {
      console.error('Collaboration transport check failed: ' + error.message);
      process.exitCode = 1;
    }
  }
}
