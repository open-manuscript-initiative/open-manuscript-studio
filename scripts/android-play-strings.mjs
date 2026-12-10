import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePo } from './po-utils.mjs';

const fixed = new Set([
  'PDF', 'HTML', 'ORCID', 'OJS', 'OMP', 'ISBN', 'ISSN', 'DOI', 'JATS', 'XML',
  'EPUB', 'DOCX', 'Open Manuscript Studio', 'Open Manuscript Initiative',
]);

function resourceName(pointer) {
  return 'omi_' + pointer.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function xml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function literal(text) {
  return xml(text.replace(/([\\'"])/g, '\\$1').replaceAll('\n', '\\n').replaceAll('\t', '\\t'));
}

function androidText(value) {
  const marker = /https?:\/\/[^\s,]+|\{\{[\w.-]+\}\}|\{[\w.-]+\}|\[omi:[\w-]+\]/g;
  const counts = new Map();
  const parts = [];
  let end = 0;
  for (const match of value.matchAll(marker)) {
    const token = match[0];
    const label = token.startsWith('http') ? 'url' : token.replace(/\W+/g, '_').replace(/^_|_$/g, '');
    const count = (counts.get(label) ?? 0) + 1;
    counts.set(label, count);
    const id = count === 1 ? label : label + '_' + count;
    parts.push(literal(value.slice(end, match.index)), '<xliff:g id="' + id + '">' + literal(token) + '</xliff:g>');
    end = match.index + token.length;
  }
  parts.push(literal(value.slice(end)));
  const result = parts.join('');
  // Android consumes leading resource sigils and collapses unquoted spaces.
  if (/^\s|\s$| {2,}/.test(value)) return '"' + result + '"';
  return result.replace(/^([@?])/, '\\$1');
}

export function writePlayStrings(resDir, poFile = 'locale/en/studio.po') {
  const entries = parsePo(readFileSync(poFile, 'utf8'));
  if (!entries.length) throw new Error('Empty English Android string catalog');
  const names = new Set();
  const strings = [];
  const keys = [];
  const refs = [];
  for (const { pointer, source } of entries) {
    const name = resourceName(pointer);
    if (names.has(name)) throw new Error('Duplicate Android resource name: ' + name);
    names.add(name);
    let attrs = fixed.has(source) || /^https?:\/\/\S+$/.test(source) ? ' translatable="false"' : '';
    if (source.includes('%')) attrs += ' formatted="false"';
    strings.push('    <string name="' + name + '"' + attrs + '>' + androidText(source) + '</string>');
    keys.push('        <item>' + literal(pointer) + '</item>');
    refs.push('        <item>@string/' + name + '</item>');
  }
  const header = '<?xml version="1.0" encoding="utf-8"?>\n';
  const values = join(resDir, 'values');
  mkdirSync(values, { recursive: true });
  writeFileSync(join(values, 'omi_play_strings.xml'), header + [
    '<resources xmlns:xliff="urn:oasis:names:tc:xliff:document:1.2">', ...strings, '</resources>', '',
  ].join('\n'));
  writeFileSync(join(values, 'omi_catalog.xml'), header + [
    '<resources>', '    <string-array name="omi_catalog_keys" translatable="false">',
    ...keys, '    </string-array>', '    <string-array name="omi_catalog_values" translatable="false">',
    ...refs, '    </string-array>', '</resources>', '',
  ].join('\n'));
  const raw = join(resDir, 'raw');
  mkdirSync(raw, { recursive: true });
  writeFileSync(join(raw, 'org_openmanuscript_catalog_keep.xml'), header +
    '<resources xmlns:tools="http://schemas.android.com/tools" tools:keep="@array/omi_catalog_*,@string/omi_*" />\n');
  console.log('Prepared ' + entries.length + ' Android Play strings');
}
