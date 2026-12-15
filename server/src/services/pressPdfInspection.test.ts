import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { INSPECT_PRESS_PDF, NORMALIZE_PRESS_BOXES, PREPARE_PRESS_PDF } from './pressPdfPython.js';

const python = process.env.PRINT_PYTHON_BIN || 'python3';
const available = spawnSync(python, ['-I', '-c',
  "import pypdf; assert int(pypdf.__version__.split('.')[0]) >= 5"], { timeout: 10_000 });
const skip = available.status === 0 ? false : 'Python with pypdf >= 5 is unavailable; PDF object inspection was not run.';

// These deliberately small PDFs exercise the production structural inspector.
// Their synthetic ICC/font metadata is not evidence of full ISO PDF/X conformance.
const fixtureProgram = String.raw`
import sys, pathlib, json, hashlib
from pypdf import PdfWriter
from pypdf.generic import DictionaryObject as D, ArrayObject as A, NameObject as N, NumberObject as I, FloatObject as F, BooleanObject as B, DecodedStreamObject as S
folder=pathlib.Path(sys.argv[1]); case=sys.argv[2]; standard=sys.argv[3]
w=PdfWriter(); p=w.add_blank_page(200,200); p.trimbox=p.mediabox; p.bleedbox=p.mediabox
w.pdf_header='%PDF-'+(sys.argv[4] if len(sys.argv)>4 else ('1.6' if standard=='pdfx-4' else '1.3'))
if len(sys.argv)>5: w._root_object[N('/Version')]=N('/'+sys.argv[5])
def ref(data=b'', fields=None):
    stream=S(); stream.set_data(data)
    if fields: stream.update(fields)
    return w._add_object(stream.flate_encode())
def array(numbers): return A([F(value) for value in numbers])
def group(): return D({N('/S'):N('/Transparency'),N('/CS'):N('/DeviceGray')})
def form(resources=None, transparent=False):
    fields={N('/Type'):N('/XObject'),N('/Subtype'):N('/Form'),N('/BBox'):array([0,0,100,100])}
    if resources is not None: fields[N('/Resources')]=resources
    if transparent: fields[N('/Group')]=group()
    return ref(b'0 g 0 0 m 10 40 60 40 80 0 c 80 20 l h f',fields)
def font(): return w._add_object(D({N('/Type'):N('/Font'),N('/Subtype'):N('/Type1'),N('/BaseFont'):N('/Helvetica')}))
def image(space='/DeviceCMYK', stencil=False):
    fields={N('/Type'):N('/XObject'),N('/Subtype'):N('/Image'),N('/Width'):I(1),N('/Height'):I(1),N('/BitsPerComponent'):I(1 if stencil else 8)}
    if stencil: fields[N('/ImageMask')]=B(True)
    else: fields[N('/ColorSpace')]=N(space)
    return ref(bytes([128]) if stencil or space=='/DeviceGray' else bytes([0,128,255,0]),fields)
def state_mask(resource):
    return D({N('/Type'):N('/ExtGState'),N('/SMask'):D({N('/S'):N('/Luminosity'),N('/G'):form(resource,True)})})
def tiling(resource):
    return ref(b'0 0 10 10 re f',{N('/Type'):N('/Pattern'),N('/PatternType'):I(1),N('/PaintType'):I(1),N('/TilingType'):I(1),N('/BBox'):array([0,0,10,10]),N('/XStep'):I(10),N('/YStep'):I(10),N('/Resources'):resource})
def shading(spot=False):
    tint=w._add_object(D({N('/FunctionType'):I(2),N('/Domain'):array([0,1]),N('/C0'):array([0,0,0,0]),N('/C1'):array([1,0,0,0]),N('/N'):I(1)}))
    color=A([N('/Separation'),N('/OMI Gradient'),N('/DeviceCMYK'),tint]) if spot else N('/DeviceCMYK')
    function=w._add_object(D({N('/FunctionType'):I(2),N('/Domain'):array([0,1]),N('/C0'):array([0] if spot else [0,0,0,0]),N('/C1'):array([1] if spot else [1,0,0,0]),N('/N'):I(1)}))
    return w._add_object(D({N('/ShadingType'):I(2),N('/ColorSpace'):color,N('/Coords'):array([0,0,100,0]),N('/Function'):function}))
def type3(resource, glyph_resources=None):
    glyph=ref(b'500 0 0 0 100 100 d1 0 0 100 100 re f',None if glyph_resources is None else {N('/Resources'):glyph_resources})
    return w._add_object(D({N('/Type'):N('/Font'),N('/Subtype'):N('/Type3'),N('/FontBBox'):array([0,0,100,100]),N('/FontMatrix'):array([.001,0,0,.001,0,0]),N('/FirstChar'):I(65),N('/LastChar'):I(65),N('/Widths'):array([500]),N('/CharProcs'):D({N('/A'):glyph}),N('/Resources'):resource}))
profile=ref(bytes(132),{N('/N'):I(4)})
w._root_object[N('/OutputIntents')]=A([D({N('/S'):N('/GTS_PDFX'),N('/DestOutputProfile'):profile})])
w.add_metadata({'/GTS_PDFXVersion':'PDF/X-4' if standard=='pdfx-4' else 'PDF/X-1:2001','/Trapped':'/False',**({'/GTS_PDFXConformance':'PDF/X-1a:2001'} if standard=='pdfx-1a' else {})})
if standard=='pdfx-4':
    w._root_object[N('/Metadata')]=ref(b'<x:xmpmeta xmlns:x="adobe:ns:meta/"><pdfxid:GTS_PDFXVersion xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/">PDF/X-4</pdfxid:GTS_PDFXVersion></x:xmpmeta>',{N('/Type'):N('/Metadata'),N('/Subtype'):N('/XML')})
w.generate_file_identifiers()
res=D(); p[N('/Resources')]=res; p[N('/Contents')]=ref(b'0 g 20 20 50 50 re f')
if case=='page-group': p[N('/Group')]=group()
elif case=='form-group':
    shared=form(D(),True); res[N('/XObject')]=D({N('/First'):shared,N('/Second'):shared})
elif case in ['image-softmask','image-embedded-alpha','hard-mask','color-key-mask','image-space-alias']:
    painted=image(); res[N('/XObject')]=D({N('/Im'):painted,N('/Reused'):painted}); obj=painted.get_object()
    if case=='image-softmask': obj[N('/SMask')]=image('/DeviceGray')
    elif case=='image-embedded-alpha': obj[N('/SMaskInData')]=I(1)
    elif case=='hard-mask': obj[N('/Mask')]=image(stencil=True)
    elif case=='color-key-mask': obj[N('/Mask')]=array([0,0,0,0,0,0,0,0])
    elif case=='image-space-alias':
        obj[N('/ColorSpace')]=N('/CMYK'); res[N('/ColorSpace')]=D({N('/CMYK'):N('/DeviceCMYK')})
elif case in ['soft-mask-font','soft-mask-image','invalid-soft-mask']:
    local=D({N('/Font'):D({N('/F1'):font()})}) if case=='soft-mask-font' else D({N('/XObject'):D({N('/Im'):image('/DeviceRGB')})})
    state=state_mask(local)
    if case=='invalid-soft-mask': state[N('/SMask')]=D({N('/S'):N('/Luminosity'),N('/G'):D()})
    res[N('/ExtGState')]=D({N('/GS1'):w._add_object(state)})
elif case in ['pattern-font','pattern-rgb-image']:
    local=D({N('/Font'):D({N('/F1'):font()})}) if case=='pattern-font' else D({N('/XObject'):D({N('/Im'):image('/DeviceRGB')})})
    res[N('/Pattern')]=D({N('/P1'):tiling(local)})
elif case in ['shading-pattern-alpha','shading-pattern-spot']:
    pattern=D({N('/Type'):N('/Pattern'),N('/PatternType'):I(2),N('/Shading'):shading(case=='shading-pattern-spot')})
    if case=='shading-pattern-alpha': pattern[N('/ExtGState')]=D({N('/ca'):F(.5)})
    res[N('/Pattern')]=D({N('/P1'):w._add_object(pattern)})
elif case=='rgb-gradients':
    def rgb(a,b):
        gradient=shading().get_object()
        gradient[N('/ColorSpace')]=N('/DeviceRGB')
        gradient['/Function'][N('/C0')]=array(a)
        gradient['/Function'][N('/C1')]=array(b)
        return gradient.indirect_reference
    color=rgb([1,0,0],[0,1,0])
    coverage=rgb([0,0,0],[1,1,1])
    shared=rgb([0,0,0],[1,1,1])
    res[N('/Shading')]=D({N('/Paint'):color,N('/Both'):shared})
    local=D({N('/Shading'):D({N('/Coverage'):coverage,N('/Both'):shared})})
    res[N('/ExtGState')]=D({N('/GS1'):w._add_object(state_mask(local))})
elif case=='shading-spot': res[N('/Shading')]=D({N('/S1'):shading(True)})
elif case=='type3-pattern-font':
    local=D({N('/Pattern'):D({N('/P1'):tiling(D({N('/Font'):D({N('/Hidden'):font()})}))})})
    res[N('/Font')]=D({N('/F1'):type3(local)})
elif case=='charproc-font':
    res[N('/Font')]=D({N('/F1'):type3(D(),D({N('/Font'):D({N('/Hidden'):font()})}))})
elif case=='state-font': res[N('/ExtGState')]=D({N('/GS1'):D({N('/Font'):A([font(),I(12)])})})
elif case=='type3-shared-softmask':
    shared=type3(D({N('/XObject'):D({N('/Im'):image()})}))
    local=D({N('/Font'):D({N('/F1'):shared})})
    res[N('/ExtGState')]=D({N('/GS1'):w._add_object(state_mask(local))})
    res[N('/Font')]=D({N('/F1'):shared})
elif case in ['sixteen-forms','seventeen-forms']:
    child=form(D())
    for i in range(15 if case=='sixteen-forms' else 16): child=form(D({N('/XObject'):D({N('/Next'):child})}))
    res[N('/XObject')]=D({N('/First'):child})
else: raise ValueError('Unknown inspection fixture')
w.write(folder/'input.pdf')
(folder/'settings.json').write_text(json.dumps({'standard':standard,'iccSha256':hashlib.sha256(bytes(132)).hexdigest()}))
`;

function inspectFixture(kind: string, standard: 'pdfx-4' | 'pdfx-1a', header?: string, catalog?: string) {
  const directory = mkdtempSync(join(tmpdir(), 'omi-press-inspection-'));
  try {
    execFileSync(python, ['-I', '-c', fixtureProgram, directory, kind, standard,
      ...(header ? [header] : []), ...(catalog ? [catalog] : [])], { timeout: 20_000 });
    const result = spawnSync(python, ['-I', '-c', INSPECT_PRESS_PDF, join(directory, 'input.pdf'),
      join(directory, 'report.json'), join(directory, 'settings.json')], { timeout: 20_000, encoding: 'utf8' });
    if (result.error) throw result.error;
    return {
      status: result.status,
      stderr: result.stderr,
      report: result.status === 0 ? JSON.parse(readFileSync(join(directory, 'report.json'), 'utf8')) as {
        structuralChecks: string; independentPdfXValidation: string; processImageCount: number;
        embeddedFontCount: number; spotPlates: string[];
      } : undefined,
    };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

const rejected: [string, 'pdfx-4' | 'pdfx-1a', RegExp][] = [
  ['image-softmask', 'pdfx-1a', /Image transparency remains/],
  ['image-embedded-alpha', 'pdfx-1a', /Image transparency remains/],
  ['page-group', 'pdfx-1a', /Transparency group remains/],
  ['form-group', 'pdfx-1a', /Transparency group remains/],
  ['shading-pattern-alpha', 'pdfx-1a', /Transparency remains/],
  ['soft-mask-font', 'pdfx-4', /Unembedded font/],
  ['pattern-font', 'pdfx-4', /Unembedded font/],
  ['pattern-rgb-image', 'pdfx-4', /Unsupported output image space/],
  ['type3-pattern-font', 'pdfx-4', /Unembedded font/],
  ['charproc-font', 'pdfx-4', /Unembedded font/],
  ['state-font', 'pdfx-4', /Unembedded font/],
  ['invalid-soft-mask', 'pdfx-4', /Invalid PDF soft mask group/],
  ['seventeen-forms', 'pdfx-4', /Resource depth/],
];
for (const [kind, standard, message] of rejected) {
  test(`press structural inspection rejects ${kind} in ${standard}`, { skip }, () => {
    const result = inspectFixture(kind, standard);
    assert.notEqual(result.status, 0, 'Unsafe nested PDF resource was incorrectly accepted.');
    assert.match(result.stderr, message);
  });
}

const accepted: [string, 'pdfx-4' | 'pdfx-1a', number, number][] = [
  ['image-softmask', 'pdfx-4', 1, 0],
  ['page-group', 'pdfx-4', 0, 0],
  ['form-group', 'pdfx-4', 0, 0],
  ['shading-pattern-alpha', 'pdfx-4', 0, 0],
  ['soft-mask-image', 'pdfx-4', 0, 0],
  ['hard-mask', 'pdfx-1a', 1, 0],
  ['color-key-mask', 'pdfx-1a', 1, 0],
  ['image-space-alias', 'pdfx-4', 1, 0],
  ['type3-shared-softmask', 'pdfx-4', 1, 1],
  ['sixteen-forms', 'pdfx-4', 0, 0],
];
for (const [kind, standard, images, fonts] of accepted) {
  test(`press structural inspection preserves ${kind} in ${standard}`, { skip }, () => {
    const result = inspectFixture(kind, standard);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.report?.structuralChecks, 'passed');
    assert.equal(result.report?.independentPdfXValidation, 'not-run');
    assert.equal(result.report?.processImageCount, images);
    assert.equal(result.report?.embeddedFontCount, fonts);
  });
}

for (const kind of ['shading-spot', 'shading-pattern-spot']) {
  test(`press structural inspection sees the colour space of ${kind}`, { skip }, () => {
    const result = inspectFixture(kind, 'pdfx-4');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.report?.spotPlates, ['OMI Gradient']);
  });
}

for (const [header, catalog] of [['1.3', undefined], ['1.5', undefined], ['1.3', '1.5']]) {
  test(`PDF/X-4 inspection rejects effective version below 1.6 (${header}, ${catalog ?? 'no catalog override'})`, { skip }, () => {
    const result = inspectFixture('image-softmask', 'pdfx-4', header, catalog);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /PDF\/X-4 requires PDF version 1.6/);
  });
}

test('PDF/X-4 inspection honours a higher Catalog /Version without lowering a newer header', { skip }, () => {
  for (const [header, catalog] of [['1.3', '1.6'], ['1.7', '1.4']]) {
    const result = inspectFixture('image-softmask', 'pdfx-4', header, catalog);
    assert.equal(result.status, 0, result.stderr);
  }
});

test('press preparation and box normalization preserve the source and converted PDF versions', { skip }, () => {
  const directory = mkdtempSync(join(tmpdir(), 'omi-press-version-'));
  try {
    execFileSync(python, ['-I', '-c', fixtureProgram, directory, 'image-softmask', 'pdfx-4', '1.7']);
    const config = join(directory, 'settings.json');
    writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, 'utf8')),
      inks: [], preserveBlack: true, overprint: 'preserve', bleedMm: 0, cropMarks: false }));
    execFileSync(python, ['-I', '-c', PREPARE_PRESS_PDF, join(directory, 'input.pdf'),
      join(directory, 'prepared.pdf'), config, join(directory, 'mapping.json')]);
    assert.equal(readFileSync(join(directory, 'prepared.pdf')).subarray(0, 8).toString(), '%PDF-1.7');

    // Ghostscript's converted file is a different PDF version than its input.
    // This fixture checks the normalizer without pretending to execute a RIP.
    execFileSync(python, ['-I', '-c', fixtureProgram, directory, 'image-softmask', 'pdfx-4', '1.6']);
    execFileSync(python, ['-I', '-c', NORMALIZE_PRESS_BOXES, join(directory, 'prepared.pdf'),
      join(directory, 'input.pdf'), join(directory, 'normalized.pdf'), config]);
    assert.equal(readFileSync(join(directory, 'normalized.pdf')).subarray(0, 8).toString(), '%PDF-1.6');
    execFileSync(python, ['-I', '-c', INSPECT_PRESS_PDF, join(directory, 'normalized.pdf'),
      join(directory, 'report.json'), config]);
    assert.equal(JSON.parse(readFileSync(join(directory, 'report.json'), 'utf8')).structuralChecks, 'passed');

    execFileSync(python, ['-I', '-c', fixtureProgram, directory, 'image-softmask', 'pdfx-4', '1.3', '1.6']);
    execFileSync(python, ['-I', '-c', NORMALIZE_PRESS_BOXES, join(directory, 'prepared.pdf'),
      join(directory, 'input.pdf'), join(directory, 'catalog-normalized.pdf'), config]);
    const version = execFileSync(python, ['-I', '-c',
      "import sys,json; from pypdf import PdfReader; r=PdfReader(sys.argv[1]); print(json.dumps([r.pdf_header,str(r.trailer['/Root'].get('/Version'))]))",
      join(directory, 'catalog-normalized.pdf')], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(version), ['%PDF-1.3', '/1.6']);
    execFileSync(python, ['-I', '-c', INSPECT_PRESS_PDF, join(directory, 'catalog-normalized.pdf'),
      join(directory, 'report.json'), config]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('ICC sampling separates gradient inks from neutral soft-mask coverage and shared resources', { skip }, t => {
  const profile = process.env.PRINT_ICC_PRINTER_CMYK || '/usr/share/color/icc/ghostscript/default_cmyk.icc';
  if (spawnSync(python, ['-I', '-c', 'import sys; from PIL import ImageCms; ImageCms.getOpenProfile(sys.argv[1])', profile]).status !== 0) {
    return t.skip('An installed printer profile and Pillow/LittleCMS are required');
  }
  const directory = mkdtempSync(join(tmpdir(), 'omi-gradient-'));
  try {
    execFileSync(python, ['-I', '-c', fixtureProgram, directory, 'rgb-gradients', 'pdfx-4', '1.7']);
    writeFileSync(join(directory, 'output.icc'), readFileSync(profile));
    writeFileSync(join(directory, 'settings.json'), JSON.stringify({ standard: 'pdfx-4', intent: 'relative',
      blackPointCompensation: true, inks: [], preserveBlack: true, overprint: 'preserve', bleedMm: 0, cropMarks: false }));
    execFileSync(python, ['-I', '-c', PREPARE_PRESS_PDF, 'input.pdf', 'out.pdf', 'settings.json', 'mapping.json'], { cwd: directory });
    execFileSync(python, ['-I', '-c', String.raw`
from pypdf import PdfReader
from PIL import Image,ImageCms
r=PdfReader('out.pdf',strict=True).pages[0]['/Resources']
paint=r['/Shading']['/Paint']
assert paint['/ColorSpace']=='/DeviceCMYK' and paint['/ShadingType']==2
data=paint['/Function'].get_data()
profile=ImageCms.getOpenProfile('output.icc')
for i in [0,127,255]:
    sample=Image.new('RGB',(1,1),(255-i,i,0))
    ink=ImageCms.profileToProfile(sample,ImageCms.createProfile('sRGB'),profile,renderingIntent=1,outputMode='CMYK',flags=0x2000)
    assert data[i*4:i*4+4]==ink.tobytes()
mask=r['/ExtGState']['/GS1']['/SMask']['/G']['/Resources']['/Shading']
assert mask['/Coverage']['/ColorSpace']=='/DeviceGray'
assert mask['/Coverage']['/Function']['/C0']==[0] and mask['/Coverage']['/Function']['/C1']==[1]
assert mask['/Both']['/ColorSpace']==r['/Shading']['/Both']['/ColorSpace']=='/DeviceRGB'
`], { cwd: directory });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('press inks match four-decimal browser RGB operands without capturing adjacent colours', { skip }, () => {
  const directory = mkdtempSync(join(tmpdir(), 'omi-press-swatches-'));
  try {
    execFileSync(python, ['-I', '-c', String.raw`
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, NameObject
w=PdfWriter()
p=w.add_blank_page(300,180)
stream=DecodedStreamObject()
stream.set_data(b""".0706 .2039 .3373 rg 30 40 100 100 re f
.6667 .7333 .8 RG 40 40 60 60 re S
.0706 .2039 .3412 rg 50 50 30 30 re f
.0706 .2039 .33729 rg 10 10 20 20 re f""")
p[NameObject('/Contents')]=w._add_object(stream)
w.write('input.pdf')
`], { cwd: directory });
    writeFileSync(join(directory, 'settings.json'), JSON.stringify({ standard: 'pdfx-4', inks: [
      { name: 'OMI Blue', kind: 'spot', sourceRgb: '#123456', cmyk: [90,50,20,5], overprint: true },
      { name: 'Process', kind: 'process', sourceRgb: '#aabbcc', cmyk: [25,10,5,0], overprint: false },
    ], preserveBlack: true, overprint: 'preserve', bleedMm: 0, cropMarks: false }));
    execFileSync(python, ['-I', '-c', PREPARE_PRESS_PDF, 'input.pdf', 'out.pdf', 'settings.json', 'mapping.json'], { cwd: directory });
    const report = JSON.parse(readFileSync(join(directory, 'mapping.json'), 'utf8'));
    assert.deepEqual(report.matchedVectorColors, [1, 1]);
    assert.equal(report.sourceGamutPalette.length, 2);
    execFileSync(python, ['-I', '-c', String.raw`
from pypdf import PdfReader
p=PdfReader('out.pdf',strict=True).pages[0]
ops=p.get_contents().operations
assert sum(op==b'rg' for args,op in ops)==2
assert any(op==b'scn' and args==[1] for args,op in ops)
assert any(op==b'K' and list(map(float,args))==[.25,.1,.05,0] for args,op in ops)
`], { cwd: directory });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
