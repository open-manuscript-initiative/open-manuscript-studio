import assert from 'node:assert/strict';
import test from 'node:test';
import { executeWorkstationPdfImport } from './workstationPdfImport.js';
import { reconstructPdfFromBboxLayout } from './pdfImportService.js';

function layoutPage(text: string) {
  return '<page width="595" height="842">' + (text
    ? '<line xMin="70" yMin="150" xMax="320" yMax="162"><word xMin="70" yMin="150" xMax="320" yMax="162">' +
      text + '</word></line>' : '') + '</page>';
}

test('shared reconstruction keeps physical pages and reports pages without text', () => {
  const layout = layoutPage('A local scholarly paragraph.') + layoutPage('') + layoutPage('A different final paragraph.');
  const result = reconstructPdfFromBboxLayout(layout, 'local.pdf', {expectedPageCount: 3});
  assert.equal(result.source.pageCount, 3);
  assert.equal(result.source.kind, 'hybrid');
  assert.ok(result.blocks.some(block => block.page === 1 && block.text.includes('scholarly paragraph')));
  assert.ok(result.blocks.some(block => block.page === 3 && block.text.includes('final paragraph')));
  assert.ok(result.warnings.some(warning => warning.code === 'pages-without-text'));
  assert.throws(() => reconstructPdfFromBboxLayout(layout, 'local.pdf', {expectedPageCount: 2}), /physical PDF page count/);
  assert.throws(() => reconstructPdfFromBboxLayout(layoutPage(''), 'scan.pdf'), /OCR import is not enabled/);
});

function realPdf(): Buffer {
  const stream = 'BT /F1 12 Tf 72 650 Td (Local scholarly paragraph.) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    '<< /Length ' + Buffer.byteLength(stream) + ' >>\nstream\n' + stream + '\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  const xref = Buffer.byteLength(pdf);
  pdf += 'xref\n0 7\n0000000000 65535 f \n' + offsets.slice(1).map(offset =>
    String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(pdf);
}

test('local workstation uses real qpdf and Poppler to reconstruct a PDF without a hosted import job', async () => {
  const response = await executeWorkstationPdfImport(realPdf(), 'local.pdf');
  const {result} = JSON.parse(response.toString('utf8'));
  assert.equal(result.source.pageCount, 2);
  assert.equal(result.source.fileName, 'local.pdf');
  assert.ok(result.blocks.some((block: {text: string; page: number}) =>
    block.page === 1 && block.text.includes('Local scholarly paragraph.')));
  assert.ok(result.warnings.some((warning: {code: string}) => warning.code === 'pages-without-text'));
  assert.ok(result.warnings.some((warning: {code: string}) => warning.code === 'pdf-text-reconstruction-review'));
  await assert.rejects(executeWorkstationPdfImport(Buffer.from('not a PDF'), 'invalid.pdf'), /Invalid PDF import input/);
});
