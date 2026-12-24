// One immutable project snapshot per stdio session. Use only didOpen buffers.
// No workspace traversal, project configuration, plugin loading or code execution.
import { createConnection, TextDocumentSyncKind } from 'vscode-languageserver/node.js';
import { createIndex } from './index.mjs';

const language = process.argv[2];
const index = await createIndex(language);
const connection = createConnection(process.stdin, process.stdout);
let failed = false;
let documents = 0;
connection.onInitialize(() => ({
  serverInfo: { name: 'OMI Project LSP' },
  capabilities: {
    positionEncoding: 'utf-16', textDocumentSync: { openClose: true, change: TextDocumentSyncKind.None },
    completionProvider: {}, hoverProvider: true, definitionProvider: true,
  },
}));
connection.onDidOpenTextDocument(({ textDocument }) => {
  if (failed) return;
  try {
    const diagnostics = index.open(textDocument);
    if (++documents === 1) connection.sendDiagnostics({ uri: textDocument.uri, diagnostics });
  } catch { failed = true; }
});
const query = method => params => {
  if (failed) throw Error('Project indexing failed');
  return method(params);
};
connection.onCompletion(query(index.complete));
connection.onHover(query(index.hover));
connection.onDefinition(query(index.definitions));
connection.listen();
