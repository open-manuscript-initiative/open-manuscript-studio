import { development } from '../../../i18n/development';
import type { Outline } from '../navigation';
import { dependencyImpact, importers } from './dependencyImpact';
import type { ProjectFile, ProjectReport } from './project';

// A neighbouring edge participates in a cycle exactly when it can lead
// back to the focus. Two traversals also cover self-links and diamonds.
export function neighbourhood(reports: ProjectReport, focus: number) {
  const inbound = importers(reports);
  const links = reports.map(row => row.links);
  function reachable(edges: number[][]) {
    const seen = new Set([focus]);
    for (const i of seen) for (const j of edges[i]!) seen.add(j);
    return seen;
  }
  const forward = reachable(links), back = reachable(inbound);
  function edge(source: number, target: number, index: number, cycle: boolean) {
    const row = reports[source]!;
    return { index, source, cycle, location: row.locations[row.links.indexOf(target)]! };
  }
  return {
    incoming: inbound[focus]!.map(i => edge(i, focus, i, forward.has(i))),
    outgoing: links[focus]!.map(i => edge(focus, i, i, back.has(i))),
  };
}

// Treat identifiers and user comments as text, even when the file is opened
// in a Markdown renderer that accepts raw HTML or remote image links.
const plain = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/[\\`*_[\]<>|&~]/gu, '\\$&');

function description(source: string, from: number, python: boolean) {
  const start = source.lastIndexOf('\n', from) + 1;
  const before = source.slice(Math.max(0, start - 2048), start).trimEnd();
  if (python) {
    const block = source.slice(start, start + 2048);
    const doc = /^[^\n]*:\s*\n[ \t]+("""|''')([\s\S]*?)\1/.exec(block);
    if (doc) return doc[2]!.trim();
  } else if (before.endsWith('*/')) {
    const at = before.lastIndexOf('/**');
    if (at >= 0 && before.indexOf('*/', at) === before.length - 2)
      return before.slice(at + 3, -2).replace(/^\s*\* ?/gm, '').trim();
  }
  const lines = before.split('\n').reverse();
  const marker = python ? '#' : '//';
  const comments: string[] = [];
  for (const line of lines) {
    if (!line.trimStart().startsWith(marker)) break;
    comments.unshift(line.trimStart().slice(marker.length).trim());
  }
  return comments.join(' ');
}

export function projectGuide(files: ProjectFile[], reports: ProjectReport, outline: Outline, lang: string) {
  const copy = development(lang);
  const lines = ['# ' + copy.docs, '', copy.docHint, ''];
  if (outline.partial || dependencyImpact(reports).incomplete) lines.push('> ' + copy.partialDocs, '');
  const grouped = files.map(() => [] as Outline['items']);
  for (const item of outline.items) grouped[item.index]!.push(item);
  for (const [i, file] of files.entries()) {
    lines.push('## ' + plain(file.name), '');
    const deps = reports[i]!.links.map(j => plain(files[j]!.name));
    if (deps.length) lines.push('**' + copy.outgoing + '** · ' + deps.join(', '), '');
    for (const { from, to, line, owner, kind } of grouped[i]!) {
      const name = (owner ? owner + '.' : '') + file.source.slice(from, to);
      const note = description(file.source, from, file.language === 'python');
      lines.push('- **' + plain(name) + '** · ' + kind + ' · ' + line + (note ? ' — ' + plain(note.slice(0, 512)) : ''));
    }
    lines.push('');
  }
  return lines.join('\n');
}
