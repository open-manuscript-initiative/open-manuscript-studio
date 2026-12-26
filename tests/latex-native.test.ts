// Optional trusted fixture. Invokes local TeX engines without Docker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guest } from '../scripts/code-tools/guest.mjs';
import { instrumentLatex, latexSites, readMeasurements, suggestedMacros } from '../src/editor/latexObservation.ts';
import { renderedSamples } from '../src/services/latexRenderedText.ts';
import { vectorSheet } from '../src/services/latexPdfFigures.ts';

for (const engine of ['pdflatex', 'xelatex', 'lualatex']) {
  test('LaTeX ' + engine + ' observes a single state change per call and includes the exported PDF',
    { skip: process.env.OMI_NATIVE_LATEX_TESTS !== '1' }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'omi-latex-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const files = [{ name: 'main.tex', source: String.raw`\documentclass{article}
\usepackage{graphicx}
\newcounter{xx}
\newcommand{\nextitem}[1]{\refstepcounter{xx}\label{item:#1}\ifnum\value{xx}>1 Later\else First\fi: \textbf{#1} \arabic{xx}}
\newcommand{\wrapper}[1]{\nextitem{#1}}
\begin{document}
\input{part}
\includegraphics[width=1cm]{figures/edited.pdf}
\end{document}` },
    { name: 'part.tex', source: String.raw`Intro \textit{\wrapper{John}}, \textbf{\nextitem{Joe}} end. Count \arabic{xx}.` }];
    const sites = latexSites(files, suggestedMacros(files));
    const measure = 'abc12345'.repeat(4);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120">
      <defs>
        <clipPath id="crop"><rect width="100" height="100"/></clipPath>
        <linearGradient id="ink" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="90" y2="0">
          <stop offset="0" stop-color="#0000ff"/><stop offset="1" stop-color="#00ff00"/>
        </linearGradient>
      </defs>
      <g clip-path="url(#crop)"><circle cx="60" cy="50" r="48" fill="url(#ink)" fill-opacity=".7"
        stroke="#f00" stroke-width="2" stroke-dasharray="4 2"/></g>
    </svg>`;
    const page = vectorSheet(new TextEncoder().encode(svg), { width: 120, height: 90, count: 1, page: 1 });
    const result = await guest({ action: 'latex', engine, measure, files: instrumentLatex(files, sites, measure, engine),
      figures: [{ name: 'figures/edited.pdf', data: Buffer.from(page).toString('base64') }] }, dir);
    assert.equal(result.status, 'done', result.output);
    const blob = new Blob([Buffer.from(result.pdf, 'base64')]);
    const samples = await renderedSamples(blob, measure, sites.length, new AbortController().signal);
    assert.deepEqual(readMeasurements(sites, samples).map(s => s.value), ['First: John 1', 'Later: Joe 2', '2']);
    const aux = readFileSync(join(dir, 'omi-output.aux'), 'utf8');
    assert.equal(aux.match(/\\newlabel\{item:/g)?.length, 2);
    assert.match(aux, /\\newlabel\{item:Joe\}\{\{2\}/);
  });
}
