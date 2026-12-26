// Small ASCII-only PDF with actual streams and byte offsets. Tests exercise
// PDF.js rather than mocking the page decoder or the text extraction API.
export function latexPdf(...streams: string[]) {
  const kids = streams.map((_, i) => (4 + 2 * i) + ' 0 R').join(' ');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + kids + '] /Count ' + streams.length + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...streams.flatMap((body, i) => [
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 90] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + (5 + 2 * i) + ' 0 R >>',
      '<< /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream',
    ]),
  ];
  let pdf = '%PDF-1.6\n';
  const size = objects.length + 1;
  let offsets = 'xref\n0 ' + size + '\n0000000000 65535 f \n';
  objects.forEach((value, i) => {
    offsets += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += (i + 1) + ' 0 obj\n' + value + '\nendobj\n';
  });
  return pdf + offsets + 'trailer\n<< /Size ' + size + ' /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n';
}

export function tagged(nonce: string, value: string, index = 0) {
  const marker = '/OMI' + nonce;
  return marker + 'S' + index + ' BMC EMC\nBT /F1 10 Tf 10 50 Td (' + value + ') Tj ET\n' +
    marker + 'E' + index + ' BMC EMC';
}
