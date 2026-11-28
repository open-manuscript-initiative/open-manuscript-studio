import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { convertPressPdf, executePressPdf, printSettingsSchema, validatePressIcc, pressPdfPrefix, type PrintSettings } from './pressPdf.js';

const settings: PrintSettings = { version: 1, standard: 'pdfx-4', condition: 'printer-cmyk', intent: 'relative',
  blackPointCompensation: true, preserveBlack: true, overprint: 'preserve', bleedMm: 3, cropMarks: true, maxInkPercent: 300,
  inks: [{ name: 'OMI Red', kind: 'spot', sourceRgb: '#ff0000', cmyk: [0,100,100,0], overprint: true }] };

test('press request rejects paths, invalid inks, duplicates, white overprint and process ink excess', () => {
  assert.equal(printSettingsSchema.safeParse(settings).success, true);
  for (const patch of [{ condition: '/etc/passwd' }, { profilePath: '/tmp/a.icc' }, { bleedMm: 21 }, { standard: 'pdfx-6' },
    { inks: [settings.inks[0], settings.inks[0]] }, { inks: [{ ...settings.inks[0], kind: 'process', cmyk: [0,0,0,0] }] },
    { inks: [{ ...settings.inks[0], kind: 'process', cmyk: [100,100,100,100] }] },
    { inks: [{ ...settings.inks[0], name: 'All' }] }]) {
    assert.equal(printSettingsSchema.safeParse({ ...settings, ...patch }).success, false);
  }
  assert.match(pressPdfPrefix(settings), /\/N 4/);
  assert.match(pressPdfPrefix(settings), /FOGRA|Printer CMYK/);
  assert.doesNotMatch(pressPdfPrefix(settings), /OMI Red/);
});

test('ICC output conditions require a complete pinned CMYK printer profile', () => {
  const icc = Buffer.alloc(132); icc.writeUInt32BE(132); icc.write('prtr',12); icc.write('CMYK',16); icc.write('acsp',36);
  const hash = createHash('sha256').update(icc).digest('hex');
  assert.equal(validatePressIcc(icc, hash), hash);
  assert.throws(() => validatePressIcc(icc, '0'.repeat(64)));
  const rgb = Buffer.from(icc); rgb.write('RGB ',16);
  assert.throws(() => validatePressIcc(rgb, createHash('sha256').update(rgb).digest('hex')));
  const truncated = icc.subarray(0,130);
  assert.throws(() => validatePressIcc(truncated, hash));
});

test('real press PDFs retain exact boxes, embedded ICC and a spot plate for PDF/X-4 and PDF/X-1a',
  { skip: process.env.OMI_RUN_PRESS_SMOKE !== '1' }, async t => {
    const iccPath = process.env.PRINT_TEST_ICC || '/usr/share/color/icc/ghostscript/default_cmyk.icc';
    const oldPath = process.env.PRINT_ICC_PRINTER_CMYK, oldHash = process.env.PRINT_ICC_PRINTER_CMYK_SHA256;
    process.env.PRINT_ICC_PRINTER_CMYK = iccPath;
    process.env.PRINT_ICC_PRINTER_CMYK_SHA256 = createHash('sha256').update(readFileSync(iccPath)).digest('hex');
    t.after(() => {
      if (oldPath === undefined) delete process.env.PRINT_ICC_PRINTER_CMYK; else process.env.PRINT_ICC_PRINTER_CMYK = oldPath;
      if (oldHash === undefined) delete process.env.PRINT_ICC_PRINTER_CMYK_SHA256; else process.env.PRINT_ICC_PRINTER_CMYK_SHA256 = oldHash;
    });
    const source = execFileSync(process.env.PRINT_PYTHON_BIN || 'python3', ['-I','-c', `
import sys, io
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, NameObject, DictionaryObject, NumberObject
w=PdfWriter(); p=w.add_blank_page(width=216*72/25.4,height=303*72/25.4)
s=DecodedStreamObject(); s.set_data(b'0 0 0 rg 20 20 30 30 re f 1 0 0 rg 80 80 40 40 re f 1 1 1 rg 90 90 10 10 re f')
p[NameObject('/Contents')]=s
p[NameObject('/Resources')]=DictionaryObject({NameObject('/Font'):DictionaryObject({NameObject('/F1'):DictionaryObject({NameObject('/Type'):NameObject('/Font'),NameObject('/Subtype'):NameObject('/Type1'),NameObject('/BaseFont'):NameObject('/Helvetica')})})})
image=DecodedStreamObject(); image.set_data(bytes([0,255,0,255,0,0,0,0,255,255,255,0])); image.update({NameObject('/Type'):NameObject('/XObject'),NameObject('/Subtype'):NameObject('/Image'),NameObject('/Width'):NumberObject(2),NameObject('/Height'):NumberObject(2),NameObject('/BitsPerComponent'):NumberObject(8),NameObject('/ColorSpace'):NameObject('/DeviceRGB')})
form=DecodedStreamObject(); form.set_data(b'/DeviceRGB cs 1 0 0 scn 0 0 40 40 re f'); form.update({NameObject('/Type'):NameObject('/XObject'),NameObject('/Subtype'):NameObject('/Form'),NameObject('/BBox'):__import__('pypdf').generic.ArrayObject([NumberObject(0),NumberObject(0),NumberObject(40),NumberObject(40)]),NameObject('/Resources'):DictionaryObject()})
p['/Resources'][NameObject('/XObject')]=DictionaryObject({NameObject('/Im1'):w._add_object(image),NameObject('/Fm1'):w._add_object(form)})
s.set_data(s.get_data()+b' 0 0 0 rg BT /F1 12 Tf 30 120 Td (Print specimen) Tj ET q 40 0 0 40 150 150 cm /Im1 Do Q q 1 0 0 1 220 220 cm /Fm1 Do Q')
out=io.BytesIO(); w.write(out); sys.stdout.buffer.write(out.getvalue())
`]);
    for (const standard of ['pdfx-4','pdfx-1a'] as const) {
      const artifact = JSON.parse((await convertPressPdf(source, { ...settings, standard })).toString());
      const pdf = Buffer.from(artifact.pdf, 'base64');
      assert.equal(pdf.subarray(0,5).toString(), '%PDF-');
      assert.equal(artifact.report.pdfSha256, createHash('sha256').update(pdf).digest('hex'));
      assert.equal(artifact.report.iccSha256, process.env.PRINT_ICC_PRINTER_CMYK_SHA256);
      assert.equal(artifact.report.structuralChecks, 'passed');
      assert.ok(artifact.report.embeddedFontCount >= 1);
      assert.ok(artifact.report.processImageCount >= 1);
      assert.ok(artifact.report.overprintStateCount >= 1);
      assert.equal(artifact.report.registrationColorUsed,true);
      assert.equal(artifact.report.independentPdfXValidation, 'not-run');
      assert.deepEqual(artifact.report.spotPlates, ['OMI Red']);
      assert.deepEqual(artifact.report.matchedVectorColors, [2]);
      assert.ok(Math.abs(artifact.report.pages[0].trimMm[0]-210)<.1);
      assert.ok(Math.abs(artifact.report.pages[0].trimMm[1]-297)<.1);
      assert.ok(Math.abs(artifact.report.pages[0].bleedMm-3)<.1);
    }
    await assert.rejects(convertPressPdf(source, { ...settings, condition: 'fogra52' }), /not configured/);
    const directory=mkdtempSync(join(tmpdir(),'omi-validator-test-'));
    const oldValidator=process.env.PRINT_PDFX_VALIDATOR_BIN;
    t.after(() => { rmSync(directory,{recursive:true,force:true}); if(oldValidator===undefined) delete process.env.PRINT_PDFX_VALIDATOR_BIN; else process.env.PRINT_PDFX_VALIDATOR_BIN=oldValidator; });
    const executable=join(directory,'validator.mjs');
    const adapter=(bad:boolean) => `#!/usr/bin/env node
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const [standard,pdf,report]=process.argv.slice(2);
writeFileSync(report,JSON.stringify({valid:true,standard,sha256:${bad ? "'0'.repeat(64)" : "createHash('sha256').update(readFileSync(pdf)).digest('hex')"},name:'Test adapter only',version:'1.0.0'}));
`;
    writeFileSync(executable,adapter(false),{mode:0o700}); process.env.PRINT_PDFX_VALIDATOR_BIN=executable;
    const checked=JSON.parse((await convertPressPdf(source,settings)).toString());
    assert.equal(checked.report.independentPdfXValidation,'passed');
    writeFileSync(executable,adapter(true),{mode:0o700});
    await assert.rejects(convertPressPdf(source,settings), /Invalid input/);

  });

test('full self-contained HTML → Vivliostyle → ICC PDF/X pipeline retains the requested physical format',
  { skip: process.env.OMI_RUN_PRESS_RENDER !== '1', timeout: 240_000 }, async t => {
    const path = process.env.PRINT_TEST_ICC || '/usr/share/color/icc/ghostscript/default_cmyk.icc';
    const oldPath=process.env.PRINT_ICC_PRINTER_CMYK, oldHash=process.env.PRINT_ICC_PRINTER_CMYK_SHA256;
    process.env.PRINT_ICC_PRINTER_CMYK=path;
    process.env.PRINT_ICC_PRINTER_CMYK_SHA256=createHash('sha256').update(readFileSync(path)).digest('hex');
    t.after(() => {
      if(oldPath===undefined) delete process.env.PRINT_ICC_PRINTER_CMYK; else process.env.PRINT_ICC_PRINTER_CMYK=oldPath;
      if(oldHash===undefined) delete process.env.PRINT_ICC_PRINTER_CMYK_SHA256; else process.env.PRINT_ICC_PRINTER_CMYK_SHA256=oldHash;
    });
    const html='<!doctype html><html><head><meta charset="utf-8"><style>@page{size:210mm 297mm;bleed:3mm;marks:none;margin:20mm}body{font:12pt sans-serif}p{color:#ff0000}</style></head><body><h1>Print specimen</h1><p>ICC and spot ink specimen.</p></body></html>';
    const {report}=JSON.parse((await executePressPdf(Buffer.from(JSON.stringify({html,settings})))).toString());
    assert.equal(report.pageCount,1); assert.equal(report.structuralChecks,'passed');
    assert.ok(Math.abs(report.pages[0].trimMm[0]-210)<.1);
    assert.ok(Math.abs(report.pages[0].trimMm[1]-297)<.1);
    assert.ok(Math.abs(report.pages[0].bleedMm-3)<.1);
    assert.ok(report.embeddedFontCount>=1);
    assert.deepEqual(report.spotPlates,['OMI Red']);
  });
