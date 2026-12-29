import { cells } from './cells';

export type NotebookCell = { cell_type: 'code' | 'markdown' | 'raw'; source: string };
const limit = 256 * 1024;
export function readNotebook(raw: string): NotebookCell[] {
  if (new TextEncoder().encode(raw).length > limit) throw Error('Notebook too large');
  const doc = JSON.parse(raw.replace(/^\uFEFF/, ''));
  if (!doc || doc.nbformat !== 4 || !Array.isArray(doc.cells) || doc.cells.length > 50) throw Error('Unsupported notebook');
  const language = doc.metadata?.kernelspec?.language ?? doc.metadata?.language_info?.name ?? 'python';
  if (typeof language !== 'string' || language.toLowerCase() !== 'python') throw Error('Python required');
  return doc.cells.map((cell: { cell_type?: string; source?: unknown }) => {
    if (!cell || !['code', 'markdown', 'raw'].includes(cell.cell_type ?? '')) throw Error('Invalid cell type');
    const value = Array.isArray(cell.source) && cell.source.every(part => typeof part === 'string') ? cell.source.join('') : cell.source;
    if (typeof value !== 'string' || value.includes('\0')) throw Error('Invalid cell source');
    return { cell_type: cell.cell_type as NotebookCell['cell_type'], source: value.replace(/\r\n?/g, '\n') };
  });
}
export function notebookToPython(list: NotebookCell[]) {
  // Reject ambiguous percent markers in executable code instead of silently
  // changing cell boundaries. Markdown/raw cells are always comments.
  const text = list.map(cell => {
    if (cell.cell_type === 'code') {
      if (/^# %%(?:[ \t].*)?$/m.test(cell.source)) throw Error('Ambiguous cell marker');
      return '# %%\n' + cell.source;
    }
    return '# %% [' + cell.cell_type + ']\n' + cell.source.split('\n').map(line => '# ' + line).join('\n');
  }).join('\n');
  if (new TextEncoder().encode(text).length > limit) throw Error('Converted notebook too large');
  return text;
}
export function pythonToNotebook(source: string) {
  const list = cells(source, 'python');
  if (!list) throw Error('Notebook too large');
  const payload = {
    nbformat: 4, nbformat_minor: 4,
    metadata: { kernelspec: { name: 'python3', display_name: 'Python 3', language: 'python' }, language_info: { name: 'python' } },
    cells: list.map((cell, index) => {
      const type = cell.label === '[markdown]' ? 'markdown' : cell.label === '[raw]' ? 'raw' : 'code';
      let text = source.slice(cell.start, cell.to);
      // The separator newline added between cells is structural.
      if (index < list.length - 1 && text.endsWith('\n')) text = text.slice(0, -1);
      if (type !== 'code') {
        const lines = text.split('\n');
        if (lines.some(line => line && !line.startsWith('# ') && line !== '#')) throw Error('Non-comment content in a text cell');
        text = lines.map(line => line.startsWith('# ') ? line.slice(2) : '').join('\n');
      }
      return { cell_type: type, metadata: {}, source: text, ...(type === 'code' && { execution_count: null, outputs: [] }) };
    }),
  };
  const raw = JSON.stringify(payload, null, 2);
  if (new TextEncoder().encode(raw).length > limit) throw Error('Exported notebook too large');
  return raw;
}
export const notebookCopy = (lang: string) => lang === 'hu' ? {
  import: 'Jupyter-notebook beolvasása', export: 'Jupyter-notebook exportálása', apply: 'Beolvasott cellák alkalmazása piszkozatként',
  help: 'Python .ipynb (4-es formátum). A kód- és szövegcellák megmaradnak; a tárolt kimenet és egyéb metaadat nem kerül át.',
  error: 'Nem támogatott vagy túl nagy notebook.', run: 'Notebook futtatása Jupyter-kernellel',
  kernel: 'A kiválasztott notebook kódcellái egy friss Python-kernelben futnak egymás után. A szövegcellák és a tárolt kimenetek nem futnak.',
  cells: 'Cellák',
} : lang === 'de' ? {
  import: 'Jupyter-Notebook importieren', export: 'Jupyter-Notebook exportieren', apply: 'Importierte Zellen als Entwurf anwenden',
  help: 'Python-.ipynb (Format 4). Code- und Textzellen bleiben erhalten; gespeicherte Ausgaben und andere Metadaten werden nicht übernommen.',
  error: 'Nicht unterstütztes oder zu großes Notebook.', run: 'Notebook mit Jupyter-Kernel ausführen',
  kernel: 'Die Codezellen laufen nacheinander in einem neuen Python-Kernel. Textzellen und gespeicherte Ausgaben werden nicht ausgeführt.',
  cells: 'Zellen',
} : {
  import: 'Import Jupyter notebook', export: 'Export Jupyter notebook', apply: 'Apply imported cells to draft',
  help: 'Python .ipynb (format 4). Code and text cells are retained; stored outputs and other metadata are not imported.',
  error: 'Unsupported or oversized notebook.', run: 'Run notebook with Jupyter kernel',
  kernel: 'Code cells execute in order in a fresh Python kernel. Text cells and stored outputs are not executed.',
  cells: 'Cells',
};
