import test from 'node:test';
import assert from 'node:assert/strict';
import { createWindowsDocumentReceiver } from '../src/services/windowsDocumentReceiver.ts';

const tick = () => new Promise(resolve => { setImmediate(resolve); });
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};
const bytes = Uint8Array.of(1, 2, 3);

test('one Windows activation survives React replay and is delivered exactly once', async () => {
  const request = deferred<Uint8Array>();
  let reads = 0, parses = 0;
  const connect = createWindowsDocumentReceiver<string>({
    read: () => { reads++; return request.promise; },
    parse: async (value, admit) => { parses++; assert.deepEqual(value, bytes); admit('document'); return 'document'; },
    isCurrentOwner: id => id === 'owner',
  });
  const opened: string[] = [];
  const fail = (error: unknown) => assert.fail(String(error));
  const stop = connect('owner', () => {}, () => assert.fail('stale receiver'), fail);
  stop();
  connect('owner', () => {}, doc => opened.push(doc), fail);
  request.resolve(bytes);
  await tick();
  connect('owner', () => {}, doc => opened.push(doc), fail);
  await tick();
  assert.deepEqual(opened, ['document']);
  assert.equal(reads, 1);
  assert.equal(parses, 1);
});

test('owner change during the native read discards the original activation', async () => {
  const request = deferred<Uint8Array>();
  let owner = 'first';
  const connect = createWindowsDocumentReceiver<string>({
    read: () => request.promise,
    parse: async () => assert.fail('must not parse the previous account document'),
    isCurrentOwner: id => owner === id,
  });
  const fail = () => assert.fail('unexpected delivery');
  const stop = connect('first', fail, fail, fail);
  stop();
  owner = 'second';
  connect('second', fail, fail, fail);
  request.resolve(bytes);
  await tick();
});

test('empty startup response does not trigger an import or error', async () => {
  const connect = createWindowsDocumentReceiver<string>({
    read: async () => new Uint8Array(),
    parse: async () => assert.fail('no document'),
    isCurrentOwner: () => true,
  });
  const fail = () => assert.fail('unexpected delivery');
  connect('owner', fail, fail, fail);
  await tick();
});

test('admission rejection is reported without delivering a manuscript', async () => {
  const connect = createWindowsDocumentReceiver<string>({
    read: async () => bytes,
    parse: async (_value, admit) => { admit('duplicate'); return 'duplicate'; },
    isCurrentOwner: () => true,
  });
  const errors: string[] = [];
  connect('owner', () => { throw new Error('Already open'); }, () => assert.fail('must not open duplicate'),
    error => errors.push(String(error)));
  await tick();
  assert.deepEqual(errors, ['Error: Already open']);
});

test('account changes during parsing prevent delivery and pre-restoration admission', async () => {
  const parsing = deferred<void>();
  let owner = 'first', admitted = false;
  const connect = createWindowsDocumentReceiver<string>({
    read: async () => bytes,
    parse: async (_value, admit) => {
      await parsing.promise;
      admit('document');
      admitted = true;
      return 'document';
    },
    isCurrentOwner: id => owner === id,
  });
  const fail = () => assert.fail('unexpected delivery');
  const stop = connect('first', fail, fail, fail);
  await tick();
  stop();
  owner = 'second';
  connect('second', fail, fail, fail);
  parsing.resolve();
  await tick();
  assert.equal(admitted, false);
});
