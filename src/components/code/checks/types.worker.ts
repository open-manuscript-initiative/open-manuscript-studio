import { codeActions } from './codeActions';
import type { ActionRequest } from './actionProtocol';
import type { SymbolRequest } from './symbols';
import type { ProjectInput } from './project';
import { createTypeCheck } from './typeCheck';
import type { CheckInput } from './protocol';

// Eager within this separate worker only. No user-controlled library paths.
const declarations = import.meta.glob<string>(
  '/node_modules/typescript/lib/lib.{es5,es201*,es2020*,es2021*,es2022*,decorators*}.d.ts',
  { query: '?raw', import: 'default', eager: true },
);
const check = createTypeCheck(declarations);
self.onmessage = ({ data }: MessageEvent<CheckInput | ProjectInput | SymbolRequest | ActionRequest>) => {
  try { self.postMessage('action' in data ? codeActions(data, check.symbols) : 'mode' in data ? check.symbols(data) : 'files' in data ? check.project(data) : check(data)); }
  catch { self.postMessage(null); }
};
