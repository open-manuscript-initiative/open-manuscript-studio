import { parseDelimitedTable } from '../../model/visualBlocks';
import { validProjectPath } from '../../model/codeFiles';
import { readCodeFile } from '../../editor/codeDocument';
import { fits } from './checks/project';

export type DataSheet = { label: string; read: () => Promise<string[][]> };

export function projectData(file: string, text: string | string[][], delimiter?: string) {
  const json = /\.json$/i.test(file);
  let source: string;
  if (typeof text !== 'string') source = JSON.stringify(text);
  else if (json) {
    JSON.parse(text);
    source = text;
  } else {
    if (!text.trim() || !fits(text)) throw new Error('Invalid table size');
    source = JSON.stringify(parseDelimitedTable(text, delimiter, true));
  }
  // Keep the original extension in converted filenames to avoid silent collisions.
  const name = file.toLowerCase() === 'omi.params.json' ? 'omi.params.json' :
    'data/' + (json ? file.slice(0, -5) : file) + '.json';
  if (!validProjectPath(name) || /['"]/u.test(name) || !fits(source)) throw new Error('Invalid data');
  return { name, source };
}

export async function dataFile(file: File, delimiter?: string) {
  if (file.size > 4 * 1024 * 1024 || !/\.(csv|json|xlsx)$/i.test(file.name)) throw new Error('Invalid file');
  const buffer = await file.arrayBuffer();
  if (/\.xlsx$/i.test(file.name)) return (await import('../../services/officeImport')).projectSheets(buffer);
  return projectData(file.name, readCodeFile(buffer).text, delimiter);
}
