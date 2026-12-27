// Optional trusted fixture. Docker mode never falls back to a host compiler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { container, resolveImage } from '../scripts/code-tools/bridge.mjs';
import { guest } from '../scripts/code-tools/guest.mjs';
import { latexContext } from '../src/editor/latexMacros.ts';
import { instrumentLatex, latexSites, readMeasurements, suggestedMacros } from '../src/editor/latexObservation.ts';
import { renderedSamples } from '../src/services/latexRenderedText.ts';
import { vectorSheet } from '../src/services/latexPdfFigures.ts';

const docker = process.env.OMI_DOCKER_LATEX_TESTS === '1';
const imageId = docker ? await resolveImage(AbortSignal.timeout(5000)) : undefined;

for (const engine of ['pdflatex', 'xelatex', 'lualatex']) {
  test('LaTeX ' + engine + ' observes a single state change per call and includes the exported PDF',
    { skip: !docker && process.env.OMI_NATIVE_LATEX_TESTS !== '1' }, async t => {
    const dir = docker ? undefined : mkdtempSync(join(tmpdir(), 'omi-latex-'));
    if (dir) t.after(() => rmSync(dir, { recursive: true, force: true }));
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
    const job = { action: 'latex', engine, measure, files: instrumentLatex(files, sites, measure, engine),
      figures: [{ name: 'figures/edited.pdf', data: Buffer.from(page).toString('base64') }] };
    const result = dir ? await guest(job, dir)
      : await container(Buffer.from(JSON.stringify(job)), AbortSignal.timeout(45000), undefined, imageId);
    assert.equal(result.status, 'done', result.output);
    if (docker) {
      assert.equal(result.imageId, imageId);
      assert.ok(result.locations.some(([index]: number[]) => index === 1), engine + ' missing part.tex in SyncTeX');
    }
    const blob = new Blob([Buffer.from(result.pdf, 'base64')]);
    const samples = await renderedSamples(blob, measure, sites.length, new AbortController().signal);
    const observed = readMeasurements(sites, samples).map(s => s.value);
    assert.deepEqual(observed, ['First: John 1', 'Later: Joe 2', '2']);
    const ctx = latexContext(files[0]!.source);
    ctx.advance(ctx.from);
    const predicted = sites.map(site => ctx.run(site.call, text =>
      text.replace(/\\label\{[^{}]*\}/g, '').replace(/\\textbf\{([^{}]*)\}/g, '$1')));
    assert.deepEqual(predicted, observed);
    // Docker deletes the private auxiliary files when each request ends.
    if (!dir) return;
    const aux = readFileSync(join(dir, 'omi-output.aux'), 'utf8');
    assert.equal(aux.match(/\\newlabel\{item:/g)?.length, 2);
    assert.match(aux, /\\newlabel\{item:Joe\}\{\{2\}/);
  });
}
