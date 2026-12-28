// One immutable project snapshot per stdio session. Use only didOpen buffers.
// No workspace traversal, project configuration, plugin loading or code execution.
import { createConnection, TextDocumentSyncKind } from 'vscode-languageserver/node.js';
import { createIndex } from './index.mjs';

const language = process.argv[2];
const index = await createIndex(language);
const connection = createConnection(process.stdin, process.stdout);
let failed = false;
let uri;
const opened = [];
connection.onInitialize(() => ({
  serverInfo: { name: 'OMI Project LSP' },
  capabilities: {
    positionEncoding: 'utf-16', textDocumentSync: { openClose: true, change: TextDocumentSyncKind.None },
    completionProvider: {}, hoverProvider: true, definitionProvider: true, referencesProvider: true, renameProvider: true,
  },
}));
connection.onDidOpenTextDocument(({ textDocument }) => {
  if (failed) return;
  try {
    index.open(textDocument);
    opened.push(textDocument.uri);
    uri ??= textDocument.uri;
  } catch { failed = true; }
});
const query = method => params => {
  if (failed) throw Error('Project indexing failed');
  // All selected buffers arrive before the first query. Publish a single
  // combined snapshot so diagnostics can use declarations in sibling files.
  if (uri && method !== index.complete && method !== index.references && method !== index.rename) {
    connection.sendDiagnostics({ uri, diagnostics: index.diagnostics() });
    uri = undefined;
  }
  return method(params);
};
connection.onCompletion(query(index.complete));
connection.onHover(query(index.hover));
connection.onDefinition(query(index.definitions));
connection.onReferences(query(index.references));
connection.onRenameRequest(query(index.rename));
connection.onRequest('omi/projectDiagnostics', () => {
  if (failed) throw Error('Project indexing failed');
  return opened.map(uri => {
    const rows = index.diagnostics(uri);
    return { uri, diagnostics: rows.slice(0, 16), truncated: rows.length >= 16 };
  });
});
connection.listen();
