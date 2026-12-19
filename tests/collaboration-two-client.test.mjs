import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { HocuspocusProvider } from '@hocuspocus/provider';
import * as Y from 'yjs';

// Real production server and protocol, isolated in-memory persistence and
// authorization fixtures. Port 0 lets the operating system allocate a port.
const room = 'synthetic-uws-22';
const origin = 'https://studio.example';
const members = new Map([
  ['owner-ticket', { userId: 'owner', role: 'OWNER' }],
  ['editor-ticket', { userId: 'editor', role: 'EDITOR' }],
]);
const snapshots = new Map();
mock.module(new URL('../server/dist/config/env.js', import.meta.url).href, {
  namedExports: { env: {
    MANUSCRIPT_COLLABORATION_ENABLED: true,
    FRONTEND_ORIGIN: origin,
    COLLABORATION_WS_HOST: '127.0.0.1',
    COLLABORATION_WS_PORT: 0,
  } },
});
mock.module(new URL('../server/dist/services/collaborationTicketService.js', import.meta.url).href, {
  namedExports: {
    authorizeCollaborationConnectionTicket: async (token, documentId) => {
      const member = members.get(token);
      return member && documentId === room
        ? { ...member, documentId, readOnly: member.role === 'VIEWER', expiresAt: Date.now() + 60_000 }
        : null;
    },
    reauthorizeCollaborationSession: async (context, documentId) =>
      documentId === room && context.documentId === room && context.expiresAt > Date.now()
        && [...members.values()].some(member => member.userId === context.userId)
        ? { readOnly: [...members.values()].find(member => member.userId === context.userId).role === 'VIEWER' } : null,
  },
});
mock.module(new URL('../server/dist/collaboration/collaborationStateStore.js', import.meta.url).href, {
  namedExports: { postgresCollaborationStateStore: {
    load: async documentId => snapshots.get(documentId) ?? null,
    save: async (documentId, state) => { snapshots.set(documentId, Uint8Array.from(state)); },
  } },
});
const service = await import('../server/dist/collaboration/collaborationServer.js');

// Node's WebSocket supports an options object with headers in Node 24.
class OriginWebSocket extends WebSocket {
  constructor(url, protocols) {
    super(url, { protocols, headers: { Origin: origin } });
  }
}

async function until(predicate, description, timeout = 8000) {
  const end = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() >= end) throw new Error('Timed out: ' + description);
    await delay(20);
  }
}

function openClient(url, token) {
  const document = new Y.Doc();
  let authenticated = false;
  const provider = new HocuspocusProvider({
    url, name: room, document, token,
    WebSocketPolyfill: OriginWebSocket,
    onAuthenticated: () => { authenticated = true; },
    onDisconnect: () => { authenticated = false; },
  });
  return {
    document, provider,
    disconnect() { provider.disconnect(); },
    reconnect() { return provider.connect(); },
    ready: () => authenticated && provider.synced,
    close() { provider.destroy(); document.destroy(); },
  };
}

test('production collaboration transports edits between two authenticated clients', { timeout: 120000 }, async () => {
  let server = await service.startCollaborationServer();
  const clients = [];
  try {
    const address = server.httpServer.address();
    assert.ok(address && typeof address !== 'string');
    const url = 'ws://127.0.0.1:' + address.port + '/collaboration/ws';
    const owner = openClient(url, 'owner-ticket');
    clients.push(owner);
    const editor = openClient(url, 'editor-ticket');
    clients.push(editor);
    await until(() => owner.ready() && editor.ready(), 'both clients authenticated and synchronized');
    const left = owner.document.getText('synthetic-content');
    const right = editor.document.getText('synthetic-content');
    left.insert(0, 'Owner contribution. ');
    await until(() => right.toString() === left.toString(), 'owner update reaches editor');
    right.insert(right.length, 'Editor contribution.');
    await until(() => left.toString() === right.toString(), 'editor update reaches owner');
    assert.equal(left.toString(), 'Owner contribution. Editor contribution.');
    // Both operations are issued in the same JavaScript turn, before either
    // remote update can be processed. Both clients start at the same offset.
    const common = left.toString();
    const offset = 6;
    left.insert(offset, '[owner]');
    right.insert(offset, '[editor]');
    assert.equal(left.toString(), common.slice(0, offset) + '[owner]' + common.slice(offset));
    assert.equal(right.toString(), common.slice(0, offset) + '[editor]' + common.slice(offset));
    const valid = [
      common.slice(0, offset) + '[owner][editor]' + common.slice(offset),
      common.slice(0, offset) + '[editor][owner]' + common.slice(offset),
    ];
    await until(() => left.toString() === right.toString() && valid.includes(left.toString()),
      'same-position concurrent inserts converge without losing either contribution');
    // Concurrent deletion of the same original range is idempotent.
    const beforeDelete = left.toString();
    left.delete(0, 5);
    right.delete(0, 5);
    await until(() => left.toString() === beforeDelete.slice(5) && right.toString() === left.toString(),
      'overlapping deletions remove the original range exactly once');
    await until(() => {
      const leftVector = Y.encodeStateVector(left.doc);
      const rightVector = Y.encodeStateVector(right.doc);
      return Buffer.from(leftVector).equals(Buffer.from(rightVector));
    }, 'client state vectors converge');
    // Deliberately suspend one transport while retaining its Y.Doc.
    // Wait for observed disconnect rather than assuming a synchronous close.
    editor.disconnect();
    await until(() => !editor.ready(), 'editor transport disconnects');
    assert.ok(owner.ready(), 'owner remains connected');
    const beforeOffline = left.toString();
    right.insert(right.length, ' [offline-editor]');
    left.insert(0, '[online-owner] ');
    assert.equal(right.toString(), beforeOffline + ' [offline-editor]');
    assert.equal(left.toString(), '[online-owner] ' + beforeOffline);
    await until(() => {
      const state = snapshots.get(room);
      if (!state) return false;
      const restored = new Y.Doc();
      try {
        Y.applyUpdate(restored, state);
        return restored.getText('synthetic-content').toString() === left.toString();
      } finally { restored.destroy(); }
    }, 'online edit reaches the server while peer is disconnected');
    assert.equal(right.toString(), beforeOffline + ' [offline-editor]',
      'disconnected peer has not received the online contribution');
    await editor.reconnect();
    await until(() => editor.ready(), 'editor reauthenticates and resynchronizes');
    const recovered = '[online-owner] ' + beforeOffline + ' [offline-editor]';
    await until(() => left.toString() === recovered && right.toString() === recovered,
      'both offline and online contributions survive reconnect');
    await until(() => Buffer.from(Y.encodeStateVector(owner.document))
      .equals(Buffer.from(Y.encodeStateVector(editor.document))), 'reconnected state vectors converge');
    // Prove the reconnected transport is usable, not just initially synchronized.
    right.insert(right.length, ' [after-reconnect]');
    await until(() => left.toString() === recovered + ' [after-reconnect]'
      && right.toString() === left.toString(), 'reconnected editor can send new updates');
    await until(() => snapshots.has(room), 'server stores document snapshot');
    await until(() => {
      const state = snapshots.get(room);
      const restored = new Y.Doc();
      try {
        Y.applyUpdate(restored, state);
        return restored.getText('synthetic-content').toString() === left.toString();
      } finally { restored.destroy(); }
    }, 'snapshot contains both contributions');
    const expected = left.toString();
    const expectedVector = Y.encodeStateVector(owner.document);
    // Destroy both original clients so neither can reseed the restarted server.
    for (const client of clients.splice(0)) client.close();
    await service.stopCollaborationServer(server);
    server = null;
    server = await service.startCollaborationServer();
    const restartedAddress = server.httpServer.address();
    assert.ok(restartedAddress && typeof restartedAddress !== 'string');
    const restartedUrl = 'ws://127.0.0.1:' + restartedAddress.port + '/collaboration/ws';
    const freshOwner = openClient(restartedUrl, 'owner-ticket');
    clients.push(freshOwner);
    const freshEditor = openClient(restartedUrl, 'editor-ticket');
    clients.push(freshEditor);
    await until(() => freshOwner.ready() && freshEditor.ready(), 'fresh clients synchronize after server restart');
    const freshLeft = freshOwner.document.getText('synthetic-content');
    const freshRight = freshEditor.document.getText('synthetic-content');
    await until(() => freshLeft.toString() === expected && freshRight.toString() === expected,
      'restarted server restores the previously saved snapshot');
    assert.deepEqual(Y.encodeStateVector(freshOwner.document), expectedVector);
    assert.deepEqual(Y.encodeStateVector(freshEditor.document), expectedVector);
    freshRight.insert(freshRight.length, ' [after-server-restart]');
    await until(() => freshLeft.toString() === expected + ' [after-server-restart]'
      && freshRight.toString() === freshLeft.toString(), 'restored room accepts new edits');
    await until(() => {
      const restored = new Y.Doc();
      try {
        Y.applyUpdate(restored, snapshots.get(room));
        return restored.getText('synthetic-content').toString() === freshLeft.toString();
      } finally { restored.destroy(); }
    }, 'restored room persists subsequent edits');
    // Downgrade the existing editor while its transport remains active.
    const editorMember = members.get('editor-ticket');
    const beforeDowngrade = freshLeft.toString();
    members.set('editor-ticket', { ...editorMember, role: 'VIEWER' });
    freshRight.insert(freshRight.length, ' [denied-viewer]');
    // A trusted owner update is a positive control for the running room.
    freshLeft.insert(0, '[owner-control] ');
    const authorized = '[owner-control] ' + beforeDowngrade;
    await until(() => {
      const restored = new Y.Doc();
      try {
        Y.applyUpdate(restored, snapshots.get(room));
        return restored.getText('synthetic-content').toString() === authorized;
      } finally { restored.destroy(); }
    }, 'only the authorized owner edit reaches the snapshot');
    assert.equal(freshLeft.toString(), authorized);
    // A fresh viewer can still read, without retaining its rejected local edit.
    freshEditor.close();
    clients.splice(clients.indexOf(freshEditor), 1);
    const viewer = openClient(restartedUrl, 'editor-ticket');
    clients.push(viewer);
    await until(() => viewer.ready() && viewer.document.getText('synthetic-content').toString() === authorized,
      'downgraded member can still read authoritative content');
    // Revoke membership and exercise the existing connection's message check.
    members.delete('editor-ticket');
    const revokedText = viewer.document.getText('synthetic-content');
    revokedText.insert(revokedText.length, ' [denied-revoked]');
    await until(() => !viewer.ready(), 'revoked active session loses authenticated readiness');
    viewer.close();
    clients.splice(clients.indexOf(viewer), 1);
    freshLeft.insert(freshLeft.length, ' [owner-after-revocation]');
    const finalAuthorized = authorized + ' [owner-after-revocation]';
    await until(() => {
      const restored = new Y.Doc();
      try {
        Y.applyUpdate(restored, snapshots.get(room));
        return restored.getText('synthetic-content').toString() === finalAuthorized;
      } finally { restored.destroy(); }
    }, 'owner remains writable and neither denied contribution is persisted');
    assert.equal(freshLeft.toString(), finalAuthorized);
  } finally {
    for (const client of clients) client.close();
    await service.stopCollaborationServer(server);
  }
});


test('production collaboration converges under bounded multi-client document load', { timeout: 90000 }, async (t) => {
  // Independent room state and synthetic membership; never use live accounts.
  snapshots.clear();
  members.clear();
  const clientCount = 6;
  const rounds = 12;
  const seed = 'Synthetic manuscript paragraph. '.repeat(8192);
  const clients = [];
  for (let i = 0; i < clientCount; i++) {
    members.set('load-ticket-' + i, { userId: 'load-user-' + i, role: 'EDITOR' });
  }
  const server = await service.startCollaborationServer();
  const memoryStart = process.memoryUsage();
  const timings = [];
  try {
    const address = server.httpServer.address();
    assert.ok(address && typeof address !== 'string');
    const url = 'ws://127.0.0.1:' + address.port + '/collaboration/ws';
    const start = performance.now();
    const owner = openClient(url, 'load-ticket-0');
    clients.push(owner);
    await until(() => owner.ready(), 'load seed client connects');
    owner.document.getText('synthetic-content').insert(0, seed);
    // Join with empty documents after seeding, exercising initial catch-up.
    for (let i = 1; i < clientCount; i++) clients.push(openClient(url, 'load-ticket-' + i));
    const texts = clients.map(client => client.document.getText('synthetic-content'));
    await until(() => clients.every(client => client.ready())
      && texts.every(value => value.toString() === seed), 'all clients receive long manuscript', 15000);
    const initialSyncMs = performance.now() - start;
    const tokens = [];
    let expectedLength = seed.length;
    for (let round = 0; round < rounds; round++) {
      const roundStart = performance.now();
      for (let i = 0; i < clientCount; i++) {
        const marker = '[load-' + round + '-' + i + ']';
        tokens.push(marker);
        expectedLength += marker.length;
        texts[i].insert(seed.length, marker);
      }
      await until(() => {
        const expected = texts[0].toString();
        return expected.length === expectedLength && texts.every(value => value.toString() === expected);
      }, 'concurrent load round ' + round, 10000);
      timings.push(performance.now() - roundStart);
    }
    const finalText = texts[0].toString();
    assert.equal(finalText.slice(0, seed.length), seed);
    assert.equal(finalText.length, expectedLength);
    for (const token of tokens) assert.equal(finalText.split(token).length - 1, 1, token);
    const vector = Y.encodeStateVector(owner.document);
    await until(() => clients.every(client => Buffer.from(Y.encodeStateVector(client.document)).equals(Buffer.from(vector))),
      'all load clients agree on state vectors');
    await until(() => {
      const state = snapshots.get(room);
      if (!state) return false;
      const restored = new Y.Doc();
      try {
        Y.applyUpdate(restored, state);
        return restored.getText('synthetic-content').toString() === finalText;
      } finally { restored.destroy(); }
    }, 'load snapshot contains every contribution', 15000);
    const sorted = [...timings].sort((a, b) => a - b);
    const memoryEnd = process.memoryUsage();
    t.diagnostic(JSON.stringify({
      clients: clientCount, rounds, operations: tokens.length, seedBytes: Buffer.byteLength(seed),
      initialSyncMs: Math.round(initialSyncMs),
      medianRoundMs: Math.round((sorted[5] + sorted[6]) / 2),
      p95RoundMs: Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1]),
      maxRoundMs: Math.round(sorted.at(-1)),
      snapshotBytes: snapshots.get(room).byteLength,
      rssDeltaBytes: memoryEnd.rss - memoryStart.rss,
      heapDeltaBytes: memoryEnd.heapUsed - memoryStart.heapUsed,
    }));
  } finally {
    for (const client of clients) client.close();
    await service.stopCollaborationServer(server);
    members.clear();
    snapshots.clear();
  }
});

test('shared result refresh reaches a second client and persistence across two study fragments', { timeout: 30000 }, async () => {
  await import('./register-ts-extension-loader.mjs');
  const { watchSharedResults } = await import('../src/components/code/sharedResults.ts');
  const { sourceDigest } = await import('../src/editor/codeDocument.ts');
  const { approvedResults, previewResults } = await import('../src/components/code/publicationResults.ts');
  members.clear();
  snapshots.clear();
  members.set('a', { userId: 'owner', role: 'OWNER' });
  members.set('b', { userId: 'editor', role: 'EDITOR' });
  const roots = ['study-one', 'study-two'];
  const clients = [];
  const server = await service.startCollaborationServer();
  try {
    const url = 'ws://127.0.0.1:' + server.httpServer.address().port + '/collaboration/ws';
    const a = openClient(url, 'a'), b = openClient(url, 'b');
    clients.push(a, b);
    await until(() => a.ready() && b.ready(), 'both providers ready');
    const items = roots.map((root, index) => {
      const fragment = a.document.getXmlFragment(root);
      const code = new Y.XmlElement('codeBlock'), result = new Y.XmlElement('omiVisualBlock');
      fragment.insert(0, [code, result]);
      const text = 'SELECT ' + (index + 2);
      const source = { id: root + '-code', language: 'sql', text, digest: sourceDigest('sql', text) };
      code.setAttribute('omiBlockId', source.id);
      code.setAttribute('language', source.language);
      code.push([new Y.XmlText(text)]);
      const data = { kind: 'table', headerRows: 1, cells: [['Count'], ['1']], sourceCodeBlockId: source.id,
        sourceCodeDigest: sourceDigest('sql', 'SELECT 1') };
      const id = root + '-result';
      result.setAttribute('omiBlockId', id);
      result.setAttribute('omiVisual', data);
      return { id, source, data, status: 'outdated', section: root };
    });
    const values = doc => roots.map(root => doc.getXmlFragment(root).get(1)?.getAttribute('omiVisual')?.cells[1][0]);
    await until(() => !a.provider.hasUnsyncedChanges && !b.provider.hasUnsyncedChanges &&
      values(b.document).join() === '1,1', 'both fragments synchronized');
    const updates = [];
    a.document.on('update', () => updates.push(values(a.document)));
    const session = { actor: 'Editor', document: b.document, provider: b.provider, roots, mayWrite: b.ready };
    const batch = watchSharedResults(session);
    const proposals = await previewResults(items, new AbortController().signal,
      async (_, sql) => ({ status: 'done', output: 'Count\n' + sql.slice(-1) }), () => {});
    assert.equal(await batch.apply(approvedResults(proposals, session.actor), () => true), 'applied');
    batch.dispose();
    await until(() => values(a.document).join() === '2,3', 'batch received by owner');
    assert.deepEqual(updates, [['2', '3']]);
    await until(() => {
      const snapshot = snapshots.get(room);
      if (!snapshot) return false;
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, snapshot);
        return values(doc).join() === '2,3';
      } finally { doc.destroy(); }
    }, 'batch persisted in shared snapshot');
    const data = doc => doc.getXmlFragment(roots[0]).get(1).getAttribute('omiVisual');
    const current = { ...items[0], data: data(a.document), status: 'current' };
    assert.equal(current.data.resultHistory.current.actor, 'Editor');
    const restore = watchSharedResults({ actor: 'Owner', document: a.document, provider: a.provider, roots, mayWrite: a.ready });
    try {
      assert.equal(await restore.restore(current, 0, () => true), 'applied');
      assert.equal(await restore.restore(current, 0, () => true), 'changed');
      await until(() => values(b.document).join() === '1,3', 'single restore received by editor');
      const history = data(b.document).resultHistory;
      assert.equal(history.current.actor, 'Owner');
      assert.equal(history.current.action, 'restored');
      assert.equal(history.previous[0].change.actor, 'Editor');
      assert.equal(data(b.document).sourceCodeDigest, items[0].data.sourceCodeDigest);
      await until(() => {
        const doc = new Y.Doc();
        try {
          Y.applyUpdate(doc, snapshots.get(room));
          return values(doc).join() === '1,3' && data(doc).resultHistory.previous[0].cells[1][0] === '2';
        } finally { doc.destroy(); }
      }, 'restored result and history persisted');
    } finally { restore.dispose(); }
  } finally {
    for (const client of clients) client.close();
    await service.stopCollaborationServer(server);
    members.clear();
    snapshots.clear();
  }
});
