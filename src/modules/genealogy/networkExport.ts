import { XMLSerializer } from '@xmldom/xmldom';
import { parseGraphXml } from './parseGraphXml';
import { GraphError, type GraphWorkspace, type GraphNode, type GraphEdge } from './model';

type Format = 'graphml' | 'gexf';
const children = (parent: Element, name: string) => Array.from(parent.childNodes)
  .filter((child): child is Element => child.nodeType === 1 && (child as Element).localName === name);
const types: Record<string, string> = { int: 'integer', integer: 'int' };

/** Patch original elements when available, retaining extension XML, dynamic values and defaults. */
export function exportNetwork(graph: GraphWorkspace, format: Format): string {
  const gexf = format === 'gexf';
  const original = graph.imports.length === 1 && graph.imports[0].format === format ? graph.imports[0].originalText : '';
  const doc = parseGraphXml(original || (gexf
    ? '<gexf xmlns="http://gexf.net/1.3" xmlns:viz="http://gexf.net/1.3/viz" version="1.3"><graph defaultedgetype="undirected"><nodes/><edges/></graph></gexf>'
    : '<graphml xmlns="http://graphml.graphdrawing.org/xmlns"><graph edgedefault="undirected"/></graphml>'));
  const root = doc.documentElement, container = children(root, 'graph')[0];
  if (!container) throw new GraphError('invalid');
  function add(parent: Element, name: string) {
    const element = doc.createElementNS(root.namespaceURI, name);
    parent.appendChild(element);
    return element;
  }
  function group(parent: Element, name: string) { return children(parent, name)[0] ?? add(parent, name); }
  const keyIds = new Set(Array.from(doc.getElementsByTagName('*')).map(el => el.getAttribute('id')));
  let keyIndex = 0;
  function writeRows(kind: 'node' | 'edge', rows: (GraphNode | GraphEdge)[]) {
    const parent = gexf ? group(container, kind + 's') : container;
    const existing = children(parent, kind);
    const byId = new Map(existing.map((el, i) => [el.getAttribute('id') || format + '-edge-' + i, el]));
    const retained = new Set<Element>();
    const definitions = new Map<string,string>();
    const defs = gexf ? children(container, 'attributes').filter(el => el.getAttribute('class') === kind).flatMap(el => children(el, 'attribute'))
      : children(root, 'key').filter(el => [null, '', 'all', kind].includes(el.getAttribute('for')));
    for (const def of defs) definitions.set(def.getAttribute(gexf ? 'title' : 'attr.name') || def.getAttribute('id')!, def.getAttribute('id')!);
    function key(name: string, type: string) {
      const known = definitions.get(name);
      if (known) return known;
      let id: string;
      do { id = 'omi' + keyIndex++; } while (keyIds.has(id));
      keyIds.add(id);
      const element = doc.createElementNS(root.namespaceURI, gexf ? 'attribute' : 'key');
      if (gexf) {
        let block = children(container, 'attributes').find(el => el.getAttribute('class') === kind && el.getAttribute('mode') !== 'dynamic');
        if (!block) {
          block = doc.createElementNS(root.namespaceURI, 'attributes');
          block.setAttribute('class', kind);
          container.insertBefore(block, container.firstChild);
        }
        block.appendChild(element);
      } else {
        element.setAttribute('for', kind);
        root.insertBefore(element, container);
      }
      element.setAttribute('id', id);
      element.setAttribute(gexf ? 'title' : 'attr.name', name);
      const mapped = (gexf && type === 'int') || (!gexf && type === 'integer') ? types[type] : type;
      element.setAttribute(gexf ? 'type' : 'attr.type', !gexf && !['boolean','int','long','float','double','string'].includes(mapped) ? 'string' : mapped);
      definitions.set(name, id);
      return id;
    }
    for (const row of rows) {
      const old = row.gephi?.rawId && byId.get(row.gephi.rawId);
      const el = old && !retained.has(old) ? old : add(parent, kind);
      retained.add(el);
      el.setAttribute('id', row.id);
      if (gexf) el.setAttribute('label', row.label);
      if ('from' in row) {
        el.setAttribute('source', row.from);
        el.setAttribute('target', row.to);
        el.setAttribute(gexf ? 'type' : 'directed', gexf ? (row.directed ? 'directed' : 'undirected') : String(row.directed));
      }
      const values = { ...row.gephi?.attributes };
      if (!gexf && (Object.hasOwn(values, 'label') || row.label !== (kind === 'node' ? row.id : ''))) values.label = row.label;
      if (gexf && kind === 'edge' && values.weight !== undefined) {
        el.setAttribute('weight', values.weight);
        if (!definitions.has('weight')) delete values.weight;
      }
      for (const [name, value] of Object.entries(values)) {
        const id = key(name, row.gephi?.attributeTypes?.[name] || (name === 'weight' ? 'double' : 'string'));
        const block = gexf ? group(el, 'attvalues') : el;
        const tag = gexf ? 'attvalue' : 'data', ref = gexf ? 'for' : 'key';
        const prev = children(block, tag).filter(item => item.getAttribute(ref) === id).at(-1);
        // Keep structured GraphML data and every interval when the projected value is unchanged.
        if (prev && (gexf ? prev.getAttribute('value') : prev.textContent) === value) continue;
        const item = prev ?? add(block, tag);
        item.setAttribute(ref, id);
        if (gexf) item.setAttribute('value', value); else item.textContent = value;
      }
      if (gexf) {
        const visual = { ...row.gephi?.visual };
        if ('networkPosition' in row && row.networkPosition) {
          visual['position.x'] = String(row.networkPosition.x);
          visual['position.y'] = String(row.networkPosition.y);
        }
        for (const [path, value] of Object.entries(visual)) {
          const [name, attribute] = path.split('.');
          if (!['position','color','size','shape','thickness'].includes(name) || !/^[a-zA-Z]+$/.test(attribute ?? '')) continue;
          let child = children(el, name)[0];
          if (!child) {
            child = doc.createElementNS(root.lookupNamespaceURI('viz') || (root.namespaceURI || 'http://gexf.net/1.3') + '/viz', 'viz:' + name);
            el.appendChild(child);
          }
          child.setAttribute(attribute, value);
        }
      }
    }
    for (const el of existing) if (!retained.has(el)) parent.removeChild(el);
  }
  writeRows('node', graph.nodes);
  writeRows('edge', graph.edges);
  const serializer = new XMLSerializer();
  return serializer.serializeToString(doc as unknown as Parameters<typeof serializer.serializeToString>[0]);
}
