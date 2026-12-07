import { parseDelimited } from '../statistical-analysis/model';
import { missingEndpoint, createGraphWorkspace, GraphError, isGraphWorkspace, MAX_GRAPH_NODES, MAX_GRAPH_EDGES, MAX_IMPORT_BYTES, newGraphNode, newGraphEdge } from './model';

export interface NetworkFile { name: string; text: string }

/** Gephi names the structural columns in English. Preserve research column spelling. */
export function parseGephiCsvPair(files: NetworkFile[]) {
  if (files.length !== 2) throw new GraphError('invalid');
  const tables = files.map(file => {
    if (new TextEncoder().encode(file.text).length > MAX_IMPORT_BYTES) throw new GraphError('limit');
    const header = file.text.split(/[\r\n]/, 1)[0];
    const table = parseDelimited(file.text, header.includes(';') ? ';' : undefined, true);
    if (!table) throw new GraphError('invalid');
    const keys = table.columns.map(key => key.toLowerCase());
    if (new Set(keys).size !== keys.length) throw new GraphError('duplicate');
    return { ...table, keys, file };
  });
  const edges = tables.find(table => table.keys.includes('source') && table.keys.includes('target'));
  const nodes = tables.find(table => table !== edges && table.keys.includes('id'));
  if (!nodes || !edges) throw new GraphError('invalid');
  if (nodes.rows.length > MAX_GRAPH_NODES || edges.rows.length > MAX_GRAPH_EDGES) throw new GraphError('limit');
  const graph = createGraphWorkspace();
  graph.title = nodes.file.name.replace(/\.csv$/i, '');
  const metadata = (columns: string[], row: string[], skip: string[], rawId: string) => ({
    rawId, attributes: Object.fromEntries(columns.flatMap((name, i) => skip.includes(name.toLowerCase()) ? [] : [[name.toLowerCase() === 'weight' ? 'weight' : name, row[i]]])),
  });
  graph.nodes = nodes.rows.map(row => {
    const id = row[nodes.keys.indexOf('id')];
    const node = newGraphNode(id, 'organization');
    node.externalId = id;
    node.label = row[nodes.keys.indexOf('label')] || id;
    node.gephi = metadata(nodes.columns, row, ['id','label'], id);
    return node;
  });
  const ids = new Set(graph.nodes.map(node => node.id));
  graph.edges = edges.rows.map((row, i) => {
    const id = row[edges.keys.indexOf('id')] || 'csv-edge-' + i;
    const edge = newGraphEdge(id, row[edges.keys.indexOf('source')], row[edges.keys.indexOf('target')], 'other');
    if (!ids.has(edge.from) || !ids.has(edge.to)) throw missingEndpoint(edge.from, edge.to);
    const direction = row[edges.keys.indexOf('type')]?.toLowerCase();
    if (direction && !['directed','undirected'].includes(direction)) throw new GraphError('invalid');
    edge.directed = direction !== 'undirected';
    edge.label = row[edges.keys.indexOf('label')] || '';
    edge.gephi = metadata(edges.columns, row, ['id','source','target','type','label'], id);
    return edge;
  });
  const importedAt = new Date().toISOString();
  graph.imports = [nodes,edges].map(({file}, i) => ({ id: 'csv-' + i, format: 'csv', fileName: file.name, originalText: file.text, importedAt }));
  if (ids.size !== graph.nodes.length || new Set(graph.edges.map(edge => edge.id)).size !== graph.edges.length) throw new GraphError('duplicate');
  if (!isGraphWorkspace(graph)) throw new GraphError('invalid');
  return graph;
}
