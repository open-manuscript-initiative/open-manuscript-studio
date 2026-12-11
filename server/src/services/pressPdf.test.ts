import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { PREPARE_PRESS_PDF } from './pressPdfPython.js';
import { PressStageError } from '../security/pdfWorkerTransport.js';
import { validateSourceGamutMap, validateSourceGamutReport, convertPressPdf, executePressPdf, printSettingsSchema, validatePressIcc, pressPdfPrefix, pressGhostscriptTimeoutMs, configuredPressValidator, configuredPartialPressPreflight, configuredPressProofExecutable, encodePressPdfResponse, hashBoundedPressFile, type PrintSettings } from './pressPdf.js';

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

test('proof executable uses the existing default or an absolute operator-controlled path', () => {
  const local = join(tmpdir(), 'omi proof tools', 'omi-press-proof');
  assert.equal(configuredPressProofExecutable({}), '/opt/omi-print/preflight/bin/omi-press-proof');
  assert.equal(configuredPressProofExecutable({ PRINT_PROOF_BIN: local }), local);
  for (const bad of ['', 'omi-press-proof', './proof', local + '\0']) {
    assert.throws(() => configuredPressProofExecutable({ PRINT_PROOF_BIN: bad }), /absolute executable path/);
  }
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
    const paletteDirectory=mkdtempSync(join(tmpdir(),'omi-source-palette-test-'));
    try {
      writeFileSync(join(paletteDirectory,'source.pdf'),source);
      writeFileSync(join(paletteDirectory,'settings.json'),JSON.stringify(settings));
      execFileSync(process.env.PRINT_PYTHON_BIN || 'python3',['-I','-c',PREPARE_PRESS_PDF,
        'source.pdf','prepared.pdf','settings.json','mapping.json'],{cwd:paletteDirectory});
      const palette=JSON.parse(readFileSync(join(paletteDirectory,'mapping.json'),'utf8'));
      // Black preservation and mapped red are not default ICC-converted swatches.
      // Image RGB pixels are intentionally outside the declaration scan.
      assert.deepEqual(palette.sourceGamutPalette,[{rgb16:[65535,65535,65535],declarations:1}]);
      assert.equal(palette.sourceGamutSkipped,4);
    } finally { rmSync(paletteDirectory,{recursive:true,force:true}); }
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
      assert.equal(artifact.report.sourceGamutPalette,undefined);
      assert.equal(artifact.report.sourceGamutSkipped,undefined);
      if (process.env.OMI_PRESS_TEST_OUTPUT_DIR) writeFileSync(join(process.env.OMI_PRESS_TEST_OUTPUT_DIR, `specimen-${standard}.pdf`), pdf);
      assert.ok(Math.abs(artifact.report.pages[0].trimMm[0]-210)<.1);
      assert.ok(Math.abs(artifact.report.pages[0].trimMm[1]-297)<.1);
      assert.ok(Math.abs(artifact.report.pages[0].bleedMm-3)<.1);
    }
    await assert.rejects(convertPressPdf(source, { ...settings, condition: 'fogra52' }), error => error instanceof PressStageError && error.code === 'PRESS_ICC_FAILED' && /not configured/.test(error.message));
    const directory=mkdtempSync(join(tmpdir(),'omi-validator-test-'));
    const oldValidator=process.env.PRINT_PDFX_VALIDATOR_BIN, oldPolicy=process.env.PRINT_PDFX_VALIDATION_POLICY;
    t.after(() => {
      rmSync(directory,{recursive:true,force:true});
      if(oldValidator===undefined) delete process.env.PRINT_PDFX_VALIDATOR_BIN; else process.env.PRINT_PDFX_VALIDATOR_BIN=oldValidator;
      if(oldPolicy===undefined) delete process.env.PRINT_PDFX_VALIDATION_POLICY; else process.env.PRINT_PDFX_VALIDATION_POLICY=oldPolicy;
    });
    delete process.env.PRINT_PDFX_VALIDATOR_BIN;
    process.env.PRINT_PDFX_VALIDATION_POLICY='required';
    await assert.rejects(convertPressPdf(source,settings), error => error instanceof PressStageError && error.code === 'PRESS_VALIDATION_POLICY_FAILED' && /required but not configured/.test(error.message));
    const executable=join(directory,'validator.mjs');
    const adapter=(bad:boolean, mutate=false) => `#!/usr/bin/env node
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const [standard,pdf,report]=process.argv.slice(2);
writeFileSync(report,JSON.stringify({valid:true,standard,sha256:${bad ? "'0'.repeat(64)" : "createHash('sha256').update(readFileSync(pdf)).digest('hex')"},name:'Test adapter only',version:'1.0.0'}));
${mutate ? "writeFileSync(pdf,Buffer.concat([readFileSync(pdf),Buffer.from('changed')]));" : ''}
`;
    writeFileSync(executable,adapter(false),{mode:0o700}); process.env.PRINT_PDFX_VALIDATOR_BIN=executable;
    const checked=JSON.parse((await convertPressPdf(source,settings)).toString());
    assert.equal(checked.report.independentPdfXValidation,'passed');
    assert.equal(checked.report.independentPdfXValidationRequired,true);
    assert.deepEqual(checked.report.validator,{name:'Test adapter only',version:'1.0.0',standard:settings.standard,sha256:checked.report.pdfSha256});
    writeFileSync(executable,adapter(true),{mode:0o700});
    await assert.rejects(convertPressPdf(source,settings), error => error instanceof PressStageError && error.code === 'PRESS_PDFX_VALIDATION_FAILED' && /Invalid input/.test(error.message));
    writeFileSync(executable,adapter(false,true),{mode:0o700});
    await assert.rejects(convertPressPdf(source,settings), error => error instanceof PressStageError && error.code === 'PRESS_PDFX_VALIDATION_FAILED' && /modified the reviewed PDF/.test(error.message));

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

test('printer mark and screening contracts are optional, strict and mode-specific', () => {
  const marks = { registrationMarks:true,bleedMarks:true,colorBars:true,grayScale:true,pageInformation:true,
    offsetMm:1.1,lengthMm:4.2,lineWidthPt:.25,foldMarks:[{axis:'vertical',positionMm:105}] };
  const am = {method:'am',frequencyLpi:150,dotShape:'round',angles:{cyan:15,magenta:75,yellow:0,black:45}};
  assert.equal(printSettingsSchema.safeParse({...settings,marks,screening:am}).success,true);
  for(const extra of [ {marks:{...marks,offsetMm:0}}, {marks:{...marks,foldMarks:[marks.foldMarks[0],marks.foldMarks[0]]}},
    {marks:{...marks,command:'test'}}, {screening:{method:'fm',dotSizeUm:0}}, {screening:{method:'printer-default',frequencyLpi:150}},
    {screening:{...am,angles:{cyan:15,magenta:75,yellow:0,black:181}}} ])
    assert.equal(printSettingsSchema.safeParse({...settings,...extra}).success,false);
});

test('real optional marks remain outside bleed with unchanged trim, embedded label font and independent CMYK/spot plates',
  { skip: process.env.OMI_RUN_PRESS_SMOKE !== '1', timeout: 120_000 }, async t => {
    const path=process.env.PRINT_TEST_ICC || '/usr/share/color/icc/ghostscript/default_cmyk.icc';
    const oldPath=process.env.PRINT_ICC_PRINTER_CMYK,oldHash=process.env.PRINT_ICC_PRINTER_CMYK_SHA256;
    process.env.PRINT_ICC_PRINTER_CMYK=path;
    process.env.PRINT_ICC_PRINTER_CMYK_SHA256=createHash('sha256').update(readFileSync(path)).digest('hex');
    t.after(() => {
      if(oldPath===undefined)delete process.env.PRINT_ICC_PRINTER_CMYK;else process.env.PRINT_ICC_PRINTER_CMYK=oldPath;
      if(oldHash===undefined)delete process.env.PRINT_ICC_PRINTER_CMYK_SHA256;else process.env.PRINT_ICC_PRINTER_CMYK_SHA256=oldHash;
    });
    const python=process.env.PRINT_PYTHON_BIN || 'python3';
    const source=execFileSync(python,['-I','-c',`
import sys,io
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject,NameObject,DictionaryObject
w=PdfWriter();p=w.add_blank_page(width=216*72/25.4,height=303*72/25.4)
s=DecodedStreamObject();s.set_data(b'1 0 0 rg 40 40 50 50 re f')
p[NameObject('/Contents')]=s;p[NameObject('/Resources')]=DictionaryObject()
out=io.BytesIO();w.write(out);sys.stdout.buffer.write(out.getvalue())
`]);
    const marks={registrationMarks:true,bleedMarks:true,colorBars:true,grayScale:true,pageInformation:true,
      offsetMm:1.1,lengthMm:4.2,lineWidthPt:.25,foldMarks:[{axis:'vertical' as const,positionMm:105},{axis:'horizontal' as const,positionMm:148.5}]};
    for(const standard of ['pdfx-4','pdfx-1a'] as const) {
      const {pdf,report}=JSON.parse((await convertPressPdf(source,{...settings,standard,cropMarks:false,marks,
        screening:{method:'hybrid',frequencyLpi:175,dotSizeUm:20,dotShape:'elliptical',angles:{cyan:15,magenta:75,yellow:0,black:45}}})).toString());
      assert.equal(report.structuralChecks,'passed'); assert.equal(report.printerMarks.length,1);
      assert.equal(report.printerMarks[0].outsideBleed,true);
      assert.deepEqual(report.printerMarks[0].types,['registrationMarks','bleedMarks','colorBars','grayScale','pageInformation','foldMarks']);
      assert.equal(report.printerMarks[0].colorPatchCount,9); assert.equal(report.printerMarks[0].grayPatchCount,11);
      assert.equal(report.printerMarks[0].foldMarkCount,2);
      assert.deepEqual(report.spotControlPatches,[{label:'S1',name:'OMI Red'}]);
      assert.ok(report.embeddedFontCount>=1);assert.deepEqual(report.spotPlates,['OMI Red']);
      assert.deepEqual(report.pages[0].trimMm,[210,297]);assert.equal(report.pages[0].bleedMm,3);
      assert.ok(report.pages[0].mediaMm[0]>216);assert.ok(report.pages[0].mediaMm[1]>303);
      // Independently parse final converted bytes, not just the worker report.
      const inspected=JSON.parse(execFileSync(python,['-I','-c',`
import sys,io,json
from pypdf import PdfReader
from pypdf.generic import ContentStream
r=PdfReader(io.BytesIO(sys.stdin.buffer.read()));p=r.pages[0]
ops=ContentStream(p.get_contents(),r).operations
colors=[list(map(float,args)) for args,op in ops if op==b'k']
text=p.extract_text()
res=p['/Resources'];halftones=any('/HT' in state.get_object() for state in res.get('/ExtGState',{}).get_object().values()) if '/ExtGState' in res else False
json.dump({'text':text,'colors':colors,'halftones':halftones},sys.stdout)
`],{input:Buffer.from(pdf,'base64')}).toString());
      assert.match(inspected.text,/C100/);assert.match(inspected.text,/C50/);assert.match(inspected.text,/G100/);
      assert.match(inspected.text,/S1/);assert.match(inspected.text,/OMI/);
      assert.equal(inspected.halftones,false);
      for(const channels of [[1,0,0,0],[0,1,0,0],[0,0,1,0],[.5,0,0,0]])
        assert.ok(inspected.colors.some((c:number[]) => c.every((v,i) => Math.abs(v-channels[i]!)<.001)),`CMYK patch lost: ${channels}`);
      if(process.env.OMI_PRESS_TEST_OUTPUT_DIR)writeFileSync(join(process.env.OMI_PRESS_TEST_OUTPUT_DIR,`marks-${standard}.pdf`),Buffer.from(pdf,'base64'));
    }
    const off={...marks,registrationMarks:false,bleedMarks:false,colorBars:false,grayScale:false,pageInformation:false,foldMarks:[]};
    for(const key of ['registrationMarks','bleedMarks','colorBars','grayScale','pageInformation'] as const) {
      const {report}=JSON.parse((await convertPressPdf(source,{...settings,cropMarks:false,marks:{...off,[key]:true}})).toString());
      assert.deepEqual(report.printerMarks[0].types,[key]);assert.equal(report.printerMarks[0].outsideBleed,true);
    }
    const {report}=JSON.parse((await convertPressPdf(source,{...settings,cropMarks:false,marks:off})).toString());
    assert.equal(report.printerMarks[0].elementCount,0);
    assert.ok(Math.abs(report.pages[0].mediaMm[0]-216)<.01);assert.ok(Math.abs(report.pages[0].mediaMm[1]-303)<.01);
    await assert.rejects(convertPressPdf(source,{...settings,marks:{...off,foldMarks:[{axis:'vertical',positionMm:220}]}}),/subprocess failed/);
    // Preserve patch size on narrow media and support full-issue reports larger
    // than the old 16 KiB mapping limit.
    for(const [width,height,pages] of [[20,30,1],[210,297,70]]) {
      const fixture=execFileSync(python,['-I','-c',`
import sys,io
from pypdf import PdfWriter
w=PdfWriter()
for i in range(int(sys.argv[3])): w.add_blank_page(width=(float(sys.argv[1])+6)*72/25.4,height=(float(sys.argv[2])+6)*72/25.4)
out=io.BytesIO();w.write(out);sys.stdout.buffer.write(out.getvalue())
`,String(width),String(height),String(pages)]);
      const output=JSON.parse((await convertPressPdf(fixture,{...settings,cropMarks:true,marks:{...marks,foldMarks:[]}})).toString());
      assert.equal(output.report.printerMarks.length,pages);
      assert.ok(Math.abs(output.report.pages[0].trimMm[0]-width!)<.01);
      assert.ok(Math.abs(output.report.pages[0].trimMm[1]-height!)<.01);
      assert.equal(output.report.printerMarks[0].colorPatchCount,9);
      if(width===20)assert.ok(output.report.printerMarks[0].slugMm[3]>40);
    }

  });


test('press Ghostscript timeout is bounded and operator controlled', () => {
  assert.equal(pressGhostscriptTimeoutMs({}), 240_000);
  assert.equal(pressGhostscriptTimeoutMs({ PRINT_GHOSTSCRIPT_TIMEOUT_SECONDS: '120' }), 120_000);
  assert.equal(pressGhostscriptTimeoutMs({ PRINT_GHOSTSCRIPT_TIMEOUT_SECONDS: '300' }), 300_000);
  for (const value of ['0', '119', '301', '240.5', 'NaN', 'Infinity', '']) {
    assert.throws(() => pressGhostscriptTimeoutMs({ PRINT_GHOSTSCRIPT_TIMEOUT_SECONDS: value }), /Invalid press Ghostscript timeout/);
  }
});

test('independent PDF/X validator configuration fails closed for required or invalid policies', () => {
  assert.deepEqual(configuredPressValidator({}), {required:false, executable:undefined});
  assert.deepEqual(configuredPressValidator({PRINT_PDFX_VALIDATION_POLICY:'required',PRINT_PDFX_VALIDATOR_BIN:join(tmpdir(),'validator')}), {required:true,executable:join(tmpdir(),'validator')});
  for (const env of [
    {PRINT_PDFX_VALIDATION_POLICY:'required'},
    {PRINT_PDFX_VALIDATION_POLICY:'typo'},
    {PRINT_PDFX_VALIDATION_POLICY:''},
    {PRINT_PDFX_VALIDATOR_BIN:'relative-validator'},
    {PRINT_PDFX_VALIDATOR_BIN:''},
  ]) assert.throws(() => configuredPressValidator(env));
});

test('bounded press response encoding preserves the exact existing JSON wire bytes', () => {
  const report={protocol:'omi-press-pdf/1',title:'Árvíztűrő — "quote"',pages:[{trimMm:[150,240]}]};
  for(const length of [1,2,3,3*256*1024-1,3*256*1024,3*256*1024+1,3*256*1024+2,2*1024*1024+17]){
    const pdf=Buffer.alloc(length);
    for(let i=0;i<length;i++)pdf[i]=i%251;
    const encoded=encodePressPdfResponse(pdf,report);
    assert.deepEqual(encoded,Buffer.from(JSON.stringify({pdf:pdf.toString('base64'),report})));
    const parsed=JSON.parse(encoded.toString());
    assert.deepEqual(Buffer.from(parsed.pdf,'base64'),pdf);
  }
  assert.throws(()=>encodePressPdfResponse(Buffer.alloc(0),report),/artifact size/);
});

test('streamed independent validator hash matches full buffer and enforces the file size bound', async ()=>{
  const dir=mkdtempSync(join(tmpdir(),'omi-hash-'));
  try{
    const path=join(dir,'press.pdf'), pdf=Buffer.alloc(1024*1024+7,93);
    writeFileSync(path,pdf);
    assert.equal(await hashBoundedPressFile(path,pdf.length),createHash('sha256').update(pdf).digest('hex'));
    await assert.rejects(hashBoundedPressFile(path,pdf.length-1),/artifact size/);
    writeFileSync(path,Buffer.alloc(0));
    await assert.rejects(hashBoundedPressFile(path,pdf.length),/artifact size/);
    await assert.rejects(hashBoundedPressFile(dir,pdf.length),/artifact size/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('partial preflight configuration cannot satisfy the full ISO validation policy', () => {
  const partial = join(tmpdir(), 'partial-preflight');
  assert.equal(configuredPartialPressPreflight({}), undefined);
  assert.equal(configuredPartialPressPreflight({PRINT_PARTIAL_PREFLIGHT_BIN: partial}), partial);
  assert.throws(() => configuredPartialPressPreflight({PRINT_PARTIAL_PREFLIGHT_BIN: 'relative'}));
  assert.throws(() => configuredPartialPressPreflight({PRINT_PARTIAL_PREFLIGHT_BIN: partial, PRINT_PDFX_VALIDATOR_BIN: partial}));
  assert.throws(() => configuredPressValidator({PRINT_PARTIAL_PREFLIGHT_BIN: partial, PRINT_PDFX_VALIDATION_POLICY: 'required'}), /required but not configured/);
});


test('source gamut evidence binds the original source and approved ICC, with unique bounded colors',()=>{
  const source='a'.repeat(64),icc='b'.repeat(64);
  const entry={rgb16:[65535,0,0],declarations:2,alarm:true};
  const report={protocol:'omi-source-gamut/1',scope:'unmapped-device-rgb-declarations-assumed-srgb',status:'scanned',
    sourcePdfSha256:source,iccSha256:icc,engineVersion:2160,intent:'relative',skippedRgbDeclarations:1,colors:[entry]};
  assert.deepEqual(validateSourceGamutReport(report,source,icc),report);
  const image={page:1,reference:2,width:4,height:1,sourceProfile:'embedded-rgb',sourceIccSha256:'d'.repeat(64),samples:4,alarms:3};
  const imageGamut={status:'sampled',examinedReferences:2,skippedReferences:1,truncated:false,records:[image]};
  assert.deepEqual(validateSourceGamutReport({...report,imageGamut},source,icc).imageGamut,imageGamut);
  for(const patch of [{alarms:5},{samples:3},{sourceIccSha256:undefined},{reference:3},{width:8192,height:8192}]){
    assert.throws(()=>validateSourceGamutReport({...report,imageGamut:{...imageGamut,records:[{...image,...patch}]}},source,icc));
  }
  assert.throws(()=>validateSourceGamutReport({...report,imageGamut:{...imageGamut,skippedReferences:0}},source,icc));
  for(const change of [{sourcePdfSha256:'c'.repeat(64)},{iccSha256:'c'.repeat(64)},{colors:[entry,entry]},
    {colors:[{...entry,rgb16:[65536,0,0]}]},{colors:[{...entry,alarm:'true'}]},
    {skippedRgbDeclarations:2_000_000},{intent:'perceptual'}]){
    assert.throws(()=>validateSourceGamutReport({...report,...change},source,icc));
  }
});


test('source page gamut map validates exact payload lengths, hashes, padding and alarm count',()=>{
  const source='a'.repeat(64),icc='b'.repeat(64);
  const rgb=Buffer.from([255,0,0,127,127,127,255,255,255]),mask=Buffer.from([128]);
  const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
  const report={protocol:'omi-source-gamut-map/1',scope:'preconversion-composite-srgb-raster',status:'rendered',
    sourcePdfSha256:source,iccSha256:icc,page:1,dpi:36,width:3,height:1,pixelCount:3,alarmPixels:1,
    engineVersion:2160,ghostscript:'10.05.1',rgbSha256:hash(rgb),maskSha256:hash(mask)};
  const preview={rgbBase64:rgb.toString('base64'),maskBase64:mask.toString('base64')};
  assert.deepEqual(validateSourceGamutMap({report,preview},source,icc),{report,preview});
  const second={...report,page:2};
  assert.deepEqual(validateSourceGamutMap({report:second,preview},source,icc,2),{report:second,preview});
  assert.throws(()=>validateSourceGamutMap({report,preview},source,icc,2));
  assert.throws(()=>validateSourceGamutMap({report:{...report,page:2001},preview},source,icc,2001));
  for(const patch of [{page:2},{alarmPixels:2},{pixelCount:4},{sourcePdfSha256:icc},{rgbSha256:icc}]){
    assert.throws(()=>validateSourceGamutMap({report:{...report,...patch},preview},source,icc));
  }
  assert.throws(()=>validateSourceGamutMap({report,preview:{...preview,rgbBase64:'AA=='}},source,icc));
  const badMask=Buffer.from([129]);
  assert.throws(()=>validateSourceGamutMap({report:{...report,maskSha256:hash(badMask)},
    preview:{...preview,maskBase64:badMask.toString('base64')}},source,icc));
});


test('press response optionally carries a separate bounded transient source PDF',()=>{
  const pdf=Buffer.from('%PDF-1.7 reviewed'),source=Buffer.from('%PDF-1.7 source');
  const report={pdfSha256:createHash('sha256').update(pdf).digest('hex'),
    sourcePdfSha256:createHash('sha256').update(source).digest('hex')};
  assert.deepEqual(JSON.parse(encodePressPdfResponse(pdf,report).toString('utf8')),{pdf:pdf.toString('base64'),report});
  assert.deepEqual(JSON.parse(encodePressPdfResponse(pdf,report,source).toString('utf8')),
    {pdf:pdf.toString('base64'),gamutSourcePdf:source.toString('base64'),report});
  const oversized=Buffer.alloc(16*1024*1024+1);
  assert.deepEqual(JSON.parse(encodePressPdfResponse(pdf,report,oversized).toString('utf8')),{pdf:pdf.toString('base64'),report});
});
