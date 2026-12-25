import type { Node } from '@tiptap/pm/model';
import { sha256HexSync } from '../model/stateDigest';
import { decodeLatex, LatexError, projectLatex, type Plan, type Projection } from './latexManuscript';

const limit = 2 * 1024 * 1024;
const digest = (s: string) => sha256HexSync(new TextEncoder().encode(s));
type Range = { from: number; to: number };
type Binding = Range & { id: string; rendered: string };
type SourceMap = { version: number; digest: string; links: Binding[] };

// Offsets refer to the unmodified UTF-8 input decoded with its BOM retained.
// Only project complete, simple blocks. The source between them is never
// reconstructed from tokens (including blank lines, comments and macros).
function segments(source: string) {
  const ranges: Range[] = [];
  const begin = /^[ \t\uFEFF]*\\begin\{document\}[ \t]*(?:%[^\r\n]*)?$/m.exec(source);
  const from = begin ? begin.index + begin[0].length : 0;
  let paragraph = -1, last = from, env = '', environmentStart = 0;
  let opaque = 0;
  function flush() {
    if (paragraph >= 0) ranges.push({ from: paragraph, to: last });
    paragraph = -1;
  }
  for (const match of source.slice(from).matchAll(/[^\r\n]+|\r\n?|\n/g)) {
    const raw = match[0];
    const index = from + match.index;
    if (raw.startsWith('\n') || raw.startsWith('\r')) {
      if (index !== last && !env) flush();
      continue;
    }
    const line = raw.trim();
    const start = index + raw.length - raw.trimStart().length;
    if (env) {
      if (line === env) {
        ranges.push({ from: environmentStart, to: start + line.length });
        env = '';
      }
      continue;
    }
    if (!line || line.startsWith('%')) { flush(); continue; }
    if (line === '\\end{document}') { flush(); break; }
    const opening = /^\\begin\{([a-zA-Z*@]+)\}/.exec(line);
    if (opening || line === '\\[') {
      flush();
      environmentStart = start;
      env = opening ? '\\end{' + opening[1] + '}' : '\\]';
      if (line.endsWith(env)) {
        ranges.push({ from: start, to: start + line.length });
        env = '';
      }
    } else if (/^\\(?:section|subsection|subsubsection|paragraph|subparagraph)\{/.test(line) ||
        (line.startsWith('\\[') && line.endsWith('\\]'))) {
      flush();
      ranges.push({ from: start, to: start + line.length });
    } else {
      if (paragraph < 0) paragraph = start;
      last = index + raw.length;
    }
    if (ranges.length > 10000) throw new LatexError(0);
  }
  flush();
  if (env) opaque++;
  return { ranges, opaque };
}

export function importSource(base: Projection, source: string) {
  if (!source.trim() || source.length > limit || source.includes('\0') || /^% OMI(?:-ARCHIVE|:|-(?:PACKAGE|END))/m.test(source)) throw new LatexError(0);
  const schema = base.doc.type.schema;
  const { ranges, opaque } = segments(source);
  let protectedCount = opaque;
  const links: Binding[] = [];
  const nodes: Node[] = [];
  for (const { from, to } of ranges) {
    const part = source.slice(from, to).trimEnd();
    if (!part) continue;
    try {
      const node = decodeLatex(part.replace(/\r\n?/g, '\n'), schema, nodes.length + 1);
      const block = projectLatex(schema.topNodeType.create(null, [node])).blocks[0]!;
      if (block.locked || !node.attrs.omiBlockId) throw new LatexError(0);
      nodes.push(node);
      links.push({ from, to: from + part.length, id: node.attrs.omiBlockId, rendered: digest(block.body) });
    } catch { protectedCount++; }
  }
  if (nodes.length + base.blocks.length + 1 > 10000) throw new LatexError(0);
  const map: SourceMap = { version: 1, digest: digest(source), links };
  const id = crypto.randomUUID();
  if (JSON.stringify(map).length > limit) throw new LatexError(0);
  const archive = schema.nodes.codeBlock!.createChecked({ omiBlockId: id, omiBlockType: 'paragraph',
    omiAnchorId: id, language: 'latex', omiSourceName: 'source-' + id + '.tex',
    omiHideFromPublication: true, omiLatexMap: JSON.stringify(map) }, schema.text(source));
  if (!archive.attrs.omiLatexMap || archive.attrs.omiHideFromPublication !== true) throw new LatexError(0);
  nodes.push(archive);
  // Applying an import must leave the entire linked view within its
  // projection budget, including the protected source and expansion escapes.
  projectLatex(schema.topNodeType.create(null, [...base.doc.content.content, ...nodes]));
  const plan: Plan = { changes: [{ pos: base.doc.content.size, nodes }], visual: nodes.some(n => n.type.name === 'omiVisualBlock') };
  return { plan, protectedCount, nodes: nodes.slice(0, -1) };
}

// Detect deleted, reordered, split or newly inserted nodes and edits to the
// original source independently. Never guess which ranges an edit belongs to.
export function updateSource(base: Projection, index: number) {
  const archive = base.blocks[index]?.node;
  if (!archive || archive.type.name !== 'codeBlock' || archive.attrs.language !== 'latex' ||
    typeof archive.attrs.omiLatexMap !== 'string' || archive.attrs.omiLatexMap.length > limit ||
    archive.textContent.length > limit) throw new LatexError(0);
  const map: SourceMap = JSON.parse(archive.attrs.omiLatexMap);
  const source = archive.textContent;
  if (map.version !== 1 || !Array.isArray(map.links) || map.links.length > index ||
      map.digest !== digest(source)) throw new LatexError(0);
  const defaultBreak = source.match(/\r\n?|\n/)?.[0] ?? '\n';
  const result: string[] = [];
  let cursor = 0;
  for (const [i, link] of map.links.entries()) {
    const block = base.blocks[index - map.links.length + i]!;
    if (typeof link.id !== 'string' || !link.id || block.node.attrs.omiBlockId !== link.id ||
        block.locked || block.kept.size || !Number.isInteger(link.from) || !Number.isInteger(link.to) ||
        link.from < cursor || link.to <= link.from || link.to > source.length) throw new LatexError(i + 1);
    const old = source.slice(link.from, link.to);
    const linebreak = old.match(/\r\n?|\n/)?.[0] ?? defaultBreak;
    result.push(source.slice(cursor, link.from), digest(block.body) === link.rendered
      ? old : block.body.replace(/\n/g, linebreak));
    cursor = link.to;
  }
  result.push(source.slice(cursor));
  return result.join('');
}
