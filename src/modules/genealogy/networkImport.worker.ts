import { parseGexf } from './gexf';
import { parseGraphml } from './graphml';
import { parseGephiCsvPair } from './gephiCsv';
import { GraphError, isGraphWorkspace, MAX_IMPORT_BYTES } from './model';

self.onmessage = ({ data: files }: MessageEvent<{ name: string; bytes: ArrayBuffer }[]>) => {
  try {
    if (!files.length || files.length > 2 || files.some(file => file.bytes.byteLength > MAX_IMPORT_BYTES)) throw new GraphError('limit');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const inputs = files.map(file => ({ name: file.name, text: decoder.decode(file.bytes) }));
    self.postMessage({ progress: 'parsing' });
    const [file] = inputs;
    const graph = inputs.every(input => /\.csv$/i.test(input.name)) ? parseGephiCsvPair(inputs)
      : inputs.length === 1 && /\.gexf$/i.test(file.name) ? parseGexf(file.text, file.name)
      : inputs.length === 1 && /\.graphml$/i.test(file.name) ? parseGraphml(file.text, file.name) : null;
    if (!isGraphWorkspace(graph)) throw new GraphError('invalid');
    const attributes = new Set<string>();
    let incompatible = 0;
    for (const row of [...graph.nodes, ...graph.edges]) {
      for (const [key, value] of Object.entries(row.gephi?.attributes ?? {})) {
        attributes.add(key);
        const type = row.gephi?.attributeTypes?.[key];
        if (type && ((/^(byte|short|int|integer|long)$/.test(type) && !/^[+-]?\d+$/.test(value)) ||
          (['float','double'].includes(type) && (!value.trim() || !Number.isFinite(Number(value)))) ||
          (type === 'boolean' && !['true','false','0','1'].includes(value)))) incompatible++;
      }
    }
    self.postMessage({ graph, summary: { directed: graph.edges.filter(edge => edge.directed).length, attributes: [...attributes], incompatible } });
  } catch (error) {
    self.postMessage({ error: error instanceof GraphError ? error.code : 'invalid', reference: error instanceof GraphError ? error.reference : undefined });
  }
};
