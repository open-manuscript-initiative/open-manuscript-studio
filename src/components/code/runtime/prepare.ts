import lua from '@antonz/lua-wasi/dist/lua.wasm?url';
import python from '@antonz/python-wasi/dist/python.wasm?url';
import sql from '@antonz/sqlite-wasi/dist/sqlite.wasm?url';
import javascript from 'quickjs-wasi/quickjs.wasm?url';
import { boundedModule, type Runnable } from './protocol';

const assets = { r: python, lua, python, sql, javascript, typescript: javascript };

export async function prepare(language: Runnable, signal: AbortSignal) {
  const response = await fetch(assets[language], { signal, credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw new Error('Runtime unavailable');
  const bytes = new Uint8Array(await response.arrayBuffer());
  signal.throwIfAborted();
  return boundedModule(bytes);
}
