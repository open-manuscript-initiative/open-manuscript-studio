import { fixtureFont } from '../../e2e/support/vectorFixtureFont.ts';

// Generated in memory, including the xref table. No external PDFs or fonts.
export function pdfArtwork() {
  const stream = (body: string, attrs = '') => `<< ${attrs} /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const page = (content: number, extra = '') =>
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 120] /Contents ${content} 0 R ${extra} >>`;
  const raster = 'q 70 0 0 40 130 40 cm /Picture Do Q';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count 6 /Kids [3 0 R 5 0 R 7 0 R 9 0 R 11 0 R 20 0 R]
      /Resources << /ExtGState << /Ink << /ca 0.6 /CA 0.8 >> >>
      /XObject << /Picture 13 0 R /Shape 14 0 R >> /Font << /Test 15 0 R >>
      /Pattern << /Shade 18 0 R >> >> >>`,
    page(4, '/Annots [19 0 R]'),
    stream(`q 10 5 220 110 re W* n 1 0 0 1 10 5 cm /Ink gs
      0 0 1 rg 1 0 0 RG 2 w 1 J 2 j [6 2] 1 d 10 10 m 30 80 50 90 90 10 c b*
      Q 0 0.5 0 rg 140 30 70 60 re f`),
    page(6), stream(`1 0 0 rg 10 10 80 80 re f ${raster}`),
    page(8), stream(raster),
    page(10, '/Rotate 90 /CropBox [10 10 220 100]'), stream('/Shape Do'),
    page(12), stream(`BT /Test 32 Tf 1 0 0 1 10 70 Tm [(A) 50 (O)] TJ 0 -45 Td (A) Tj ET
      /Pattern cs /Shade scn 90 30 130 60 re f`),
    stream('RGB', '/Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width 1 /Height 1'),
    stream('0 0 1 rg -5 -5 80 50 re f', '/Type /XObject /Subtype /Form /BBox [0 0 60 40] /Matrix [2 0 0 1 20 30] /Resources << >>'),
    `<< /Type /Font /Subtype /Type1 /BaseFont /OMIBrowserFixture /Encoding /WinAnsiEncoding
      /FirstChar 65 /LastChar 79 /Widths [600 0 0 0 0 0 0 0 0 0 0 0 0 0 650] /FontDescriptor 16 0 R >>`,
    `<< /Type /FontDescriptor /FontName /OMIBrowserFixture /Flags 32 /FontBBox [0 -200 650 800]
      /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 /FontFile3 17 0 R >>`,
    stream(fixtureFont().toString('latin1'), '/Subtype /OpenType'),
    `<< /Type /Pattern /PatternType 2 /Shading << /ShadingType 2 /ColorSpace /DeviceRGB
      /Coords [90 0 220 0] /Extend [true true] /Function << /FunctionType 2 /Domain [0 1]
      /C0 [0 0 1] /C1 [1 0 0] /N 1 >> >> >>`,
    '<< /Type /Annot /Subtype /Link /Rect [0 0 80 80] /A << /S /URI /URI (https://example.invalid/secret) >> >>',
    page(21), stream(`1 1 1 rg 0 0 240 120 re f ${raster}`),
  ];
  return assemble(objects);
}

export function singleArtworkSheet(width = 300, height = 180) {
  const commands = '0 0 1 rg 30 30 80 40 re f';
  return assemble(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << >> /Contents 4 0 R >>`,
    `<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`]);
}

function assemble(objects: string[]) {
  let pdf = '%PDF-1.7\n';
  const offsets = ['0000000000 65535 f '];
  objects.forEach((value, i) => {
    offsets.push(`${String(pdf.length).padStart(10, '0')} 00000 n `);
    pdf += `${i + 1} 0 obj\n${value}\nendobj\n`;
  });
  const count = offsets.length;
  return Buffer.from(`${pdf}xref\n0 ${count}\n${offsets.join('\n')}\ntrailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`, 'latin1');
}
