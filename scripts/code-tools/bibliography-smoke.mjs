// Run with node --test after building the image and installing root dependencies.
import assert from 'node:assert/strict';
import test from 'node:test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { container, resolveImage } from './bridge.mjs';

const imageId = await resolveImage(AbortSignal.timeout(5000));

async function pdfText(data) {
  const task = getDocument({ data: Uint8Array.from(Buffer.from(data, 'base64')),
    stopAtErrors: true, useWorkerFetch: false, useWasm: false, disableFontFace: true });
  try {
    const doc = await task.promise;
    assert.equal(doc.numPages, 1);
    const page = await doc.getPage(1);
    const { items } = await page.getTextContent();
    return items.map(item => item.str).join('').replace(/\s/g, '');
  } finally { await task.destroy(); }
}

for (const engine of ['pdflatex', 'xelatex', 'lualatex']) {
  for (const backend of ['BibTeX', 'Biber']) {
    test(engine + ' resolves a citation and renders the ' + backend + ' entry with shell escape disabled', async () => {
      const modern = backend === 'Biber';
      const source = [
        '\\documentclass{article}',
        '\\usepackage{shellesc}',
        '\\ifnum\\ShellEscapeStatus=0\\relax\\else\\errmessage{Shell escape enabled}\\fi',
        modern ? '\\usepackage[backend=biber,style=numeric]{biblatex}\\addbibresource{refs.bib}' : '',
        '\\begin{document}',
        '\\input{part}',
        modern ? '\\printbibliography' : '\\bibliographystyle{plain}\\bibliography{refs}',
        '\\end{document}',
      ].join('\n');
      const job = { action: 'latex', engine, files: [
        { name: 'main.tex', source },
        { name: 'part.tex', source: 'Check~\\cite{sample}.' },
        { name: 'refs.bib', source: '@book{sample,author={Tester, Alex},title={{OrbitSeven}},publisher={Press},year={2025}}' },
      ] };
      const result = await container(Buffer.from(JSON.stringify(job)), AbortSignal.timeout(45000), undefined, imageId);
      assert.equal(result.status, 'done', result.output);
      assert.equal(result.imageId, imageId);
      assert.doesNotMatch(result.output, /undefined|empty bibliography|please \(re\)run (?:bibtex|biber)/i);
      const text = await pdfText(result.pdf);
      assert.match(text, /Check\[1\]\./);
      assert.match(text, /OrbitSeven/);
    });
  }
}
