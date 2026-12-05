import test from 'node:test';
import assert from 'node:assert/strict';
import { PRINT_PAGE_FORMATS, cmykScreenPreview, rgbToCmykApproximation, defaultPrintProductionSettings, validatePrintProductionSettings, canonicalPrintSettings, defaultPrintControlMarks, printScreeningForMethod } from '../src/model/printProduction.ts';
import { clonePublicationStyleTemplate } from '../src/services/publicationStyleExport.ts';
import { validatePublisherProfile } from '../src/model/publisherProfileImport.ts';
import { BUILTIN_PUBLICATION_PROFILES } from '../src/model/publicationProfile.ts';

test('print page formats distinguish ISO series from inch formats', () => {
  assert.deepEqual(PRINT_PAGE_FORMATS.find(f => f.id === 'a4'), {id:'a4', name:'ISO A4',width:210,height:297});
  assert.equal(PRINT_PAGE_FORMATS.find(f => f.id === 'b5')?.width,176);
  assert.equal(PRINT_PAGE_FORMATS.find(f => f.id === 'trade')?.width,152.4);
  assert.equal(new Set(PRINT_PAGE_FORMATS.map(f => f.id)).size,PRINT_PAGE_FORMATS.length);
});
test('print settings travel with publisher styles and reject unsafe/ambiguous ink definitions', () => {
  const s=defaultPrintProductionSettings(); validatePrintProductionSettings(s);
  const style={...clonePublicationStyleTemplate(), printProduction:s};
  const profile={...BUILTIN_PUBLICATION_PROFILES[0],publicationStyle:style};
  const roundTrip=validatePublisherProfile(JSON.parse(JSON.stringify(profile)));
  assert.deepEqual(roundTrip.publicationStyle?.printProduction,s);
  for (const patch of [{bleedMm:NaN},{profilePath:'/etc/passwd'},{standard:'pdfx-6'},{maxInkPercent:500}, {inks:[{name:'White',kind:'process',sourceRgb:'#ffffff',cmyk:[0,0,0,0],overprint:true}]}])
    assert.throws(() => validatePrintProductionSettings({...s,...patch}));
  assert.throws(() => validatePublisherProfile({...profile,publicationStyle:{...style,printProduction:{...s,bleedMm:99}}}));
  // A real white/varnish SPOT plate is distinct from process paper-white.
  validatePrintProductionSettings({...s,inks:[{name:'Varnish',kind:'spot',sourceRgb:'#ffffff',cmyk:[0,0,0,0],overprint:true}]});
});
test('screen approximation is explicit and settings digests ignore object key ordering', () => {
  assert.equal(cmykScreenPreview([0,0,0,100]),'#000000');
  assert.equal(cmykScreenPreview([0,100,100,0]),'#ff0000');
  const s=defaultPrintProductionSettings();
  assert.equal(canonicalPrintSettings(s),canonicalPrintSettings(Object.fromEntries(Object.entries(s).reverse()) as typeof s));
});


test('press preview prepares an immutable revision without applying draft settings or losing pending author edits', async () => {
  const { createBlankManuscript } = await import('../src/document/createBlankManuscript.ts');
  const { preparePressPreviewManuscript } = await import('../src/services/printProductionPreview.ts');
  const { stagePendingChanges } = await import('../src/model/workingState.ts');
  const { getAppliedPublicationTemplate } = await import('../src/model/publicationTemplates.ts');
  const { createPublicationBuildManifest } = await import('../src/services/publicationBuildManifest.ts');
  const manuscript = createBlankManuscript({ title: 'Original' });
  const source = { ...manuscript, title: 'Pending author title' };
  const pending = stagePendingChanges(null, { baseRevisionId: source.headRevisionId, summary: 'Changed title',
    events: [{ operation: 'manuscript.title.set', targetId: source.id, path: '/title', previousValue: 'Original', nextValue: source.title }] });
  const original = JSON.stringify({ source, pending });
  const draft = { ...clonePublicationStyleTemplate(), printProduction: defaultPrintProductionSettings() };
  draft.page.width = 148; draft.page.height = 210;
  const candidate = preparePressPreviewManuscript(source, pending, draft);
  assert.equal(JSON.stringify({ source, pending }), original);
  assert.equal(getAppliedPublicationTemplate(source), undefined);
  assert.equal(candidate.title, source.title);
  assert.equal(candidate.revisionHistory.revisions.at(-1)?.parentRevisionIds[0], source.headRevisionId);
  assert.equal(candidate.revisionHistory.revisions.at(-1)?.changeSet.events.some(e => e.operation === 'manuscript.title.set'), true);
  assert.equal(getAppliedPublicationTemplate(candidate)?.style.page.width, 148);
  draft.page.width = 999;
  assert.equal(getAppliedPublicationTemplate(candidate)?.style.page.width, 148);
  // Provenance is already bound to the revision that final acceptance will adopt.
  const build = createPublicationBuildManifest({ manuscript: candidate, profile: BUILTIN_PUBLICATION_PROFILES[0]!,
    artifact: new Uint8Array([1,2,3]), output: { format: 'custom', mediaType: 'application/zip', fileName: 'press.zip' },
    generator: { applicationVersion: 'test', renderer: 'test', rendererVersion: 'test' } });
  assert.equal(build.manuscript.revisionId, candidate.headRevisionId);
});


test('optional press marks and screening remain backward compatible, portable and strictly validated', () => {
  const old = defaultPrintProductionSettings();
  const marks = defaultPrintControlMarks();
  assert.equal(canonicalPrintSettings(old), canonicalPrintSettings({ ...old, marks, screening: { method: 'printer-default' } }));
  const settings = { ...old, marks: { ...marks, registrationMarks: true, colorBars: true, foldMarks: [{ axis: 'vertical' as const, positionMm: 74 }] },
    screening: printScreeningForMethod('hybrid') };
  validatePrintProductionSettings(settings);
  const profile = { ...BUILTIN_PUBLICATION_PROFILES[0], publicationStyle: { ...clonePublicationStyleTemplate(), printProduction: settings } };
  assert.deepEqual(validatePublisherProfile(JSON.parse(JSON.stringify(profile))).publicationStyle?.printProduction,settings);
  assert.notEqual(canonicalPrintSettings(settings),canonicalPrintSettings(old));
  const reversed = JSON.parse(JSON.stringify(settings));
  reversed.screening = Object.fromEntries(Object.entries(reversed.screening).reverse());
  reversed.screening.angles = Object.fromEntries(Object.entries(reversed.screening.angles).reverse());
  reversed.marks = Object.fromEntries(Object.entries(reversed.marks).reverse());
  assert.equal(canonicalPrintSettings(settings),canonicalPrintSettings(reversed));
  for (const patch of [{ registrationMarks: 'true' }, { offsetMm: 0 }, { lengthMm: 100 }, { lineWidthPt: NaN },
    { cropPath: '/tmp/test' }, { foldMarks: [{ axis: 'diagonal', positionMm: 1 }] },
    { foldMarks: [{ axis: 'vertical', positionMm: 74 }, { axis: 'vertical', positionMm: 74 }] }])
    assert.throws(() => validatePrintProductionSettings({ ...old, marks: { ...marks, ...patch } }));
  for (const screening of [{method:'am'}, {method:'fm',dotSizeUm:0}, {method:'printer-default',frequencyLpi:150},
    {...printScreeningForMethod('am'),frequencyLpi:NaN}, {...printScreeningForMethod('fm'),angles:{cyan:15}}])
    assert.throws(() => validatePrintProductionSettings({ ...old, screening }));
});

test('the PDF-bound screening work sheet is explicit about RIP execution and preserves mode-specific parameters', async () => {
  const { buildPrintJobTicket, printJobTicketText } = await import('../src/services/printProductionJobTicket.ts');
  for (const method of ['printer-default','am','fm','hybrid'] as const) {
    const screening = printScreeningForMethod(method);
    const ticket = buildPrintJobTicket({...defaultPrintProductionSettings(),screening}, 'a'.repeat(64));
    assert.deepEqual(ticket.screening.requested,screening);
    assert.equal(ticket.screening.appliedToPdf,false);
    assert.equal(ticket.screening.execution,'printer-rip');
    assert.equal(ticket.screening.requiresPrinterConfirmation,method !== 'printer-default');
    assert.match(printJobTicketText(ticket), /NOT been applied to this PDF/);
    if(method === 'am' || method === 'hybrid') assert.match(printJobTicketText(ticket), /150 lpi/);
    if(method === 'fm' || method === 'hybrid') assert.match(printJobTicketText(ticket), /20 micrometres/);
  }
});


test('RGB ink estimates seed matching previews for primaries, neutrals and arbitrary colors', () => {
  for (const [rgb, expected] of [
    ['#ff0000', [0,100,100,0]], ['#00ffff', [100,0,0,0]],
    ['#0000ff', [100,100,0,0]], ['#00ff00', [100,0,100,0]],
    ['#ff00ff', [0,100,0,0]], ['#ffff00', [0,0,100,0]],
    ['#ffffff', [0,0,0,0]], ['#000000', [0,0,0,100]],
  ] as const) {
    const cmyk = rgbToCmykApproximation(rgb);
    assert.deepEqual(cmyk, expected);
    assert.equal(cmykScreenPreview(cmyk), rgb);
  }
  for (const rgb of ['#123456', '#808080', '#010101', '#FE0001', '#fea670']) {
    const cmyk = rgbToCmykApproximation(rgb);
    assert.ok(cmyk.every(x => Number.isFinite(x) && x >= 0 && x <= 100));
    const preview = cmykScreenPreview(cmyk);
    for (const offset of [1,3,5])
      assert.ok(Math.abs(parseInt(preview.slice(offset, offset+2),16) - parseInt(rgb.slice(offset, offset+2),16)) <= 1);
  }
  for (const rgb of ['red', '#fff', '#zzzzzz', '#12345678'])
    assert.throws(() => rgbToCmykApproximation(rgb));
});


test('press preview identity survives rehydration but rejects changes of content, layout and history head', async () => {
  const { createBlankManuscript } = await import('../src/document/createBlankManuscript.ts');
  const { pressPreviewSourceKey } = await import('../src/services/printProductionPreview.ts');
  const source = createBlankManuscript({ title: 'Preview identity' });
  const key = pressPreviewSourceKey(source);
  assert.equal(pressPreviewSourceKey(structuredClone(source)),key);
  assert.notEqual(pressPreviewSourceKey({...source,title:'Changed'}),key);
  assert.notEqual(pressPreviewSourceKey({...source,headRevisionId:'another-head'}),key);
  assert.notEqual(pressPreviewSourceKey({...source,extensions:{...source.extensions,'test:changed-layout':{width:100}}}),key);
});

test('press source invalidation avoids full-state hashing outside active review', async () => {
  const { createBlankManuscript } = await import('../src/document/createBlankManuscript.ts');
  const { pressPreviewSourceKey, hasActivePressSourceChanged } = await import('../src/services/printProductionPreview.ts');
  const source = createBlankManuscript({title:'Original'});
  const invalid = {...source, extensions:{...source.extensions, 'test:invalid':{number:1n}}};
  assert.equal(hasActivePressSourceChanged(null, invalid, source), false);
  assert.throws(() => pressPreviewSourceKey(invalid), /BigInt/);
  const key = pressPreviewSourceKey(source);
  assert.equal(hasActivePressSourceChanged(key, structuredClone(source), source), false);
  assert.equal(hasActivePressSourceChanged(key, {...source,title:'Changed'}, source), true);
});

test('blob-backed STORE archive is byte-equivalent to byte archive and handles abort', async () => {
  const { createStoreZip, createStoreZipBlob, crc32, textZipEntry } = await import('../src/services/simpleZip.ts');
  const entries = [{name:'publication.pdf',bytes:Uint8Array.from({length:2*1024*1024+17},(_,i)=>i&255)},textZipEntry('Árvíztűrő.txt','Exact report'),textZipEntry('empty','')];
  const timestamp = new Date(2026,11,2,12,0,0);
  assert.equal(crc32(new TextEncoder().encode('123456789')),0xcbf43926);
  const blobs = entries.map(e=>({name:e.name,blob:new Blob([new Uint8Array(e.bytes)])}));
  const archive = await createStoreZipBlob(blobs,undefined,timestamp);
  assert.deepEqual(new Uint8Array(await archive.arrayBuffer()),createStoreZip(entries,timestamp));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(createStoreZipBlob(blobs,controller.signal),{name:'AbortError'});
});

test('bounded press base64 decoder preserves bytes across chunk boundaries and rejects malformed data', async () => {
  const { decodePressPdfBase64 } = await import('../src/services/printProductionExport.ts');
  const bytes = Buffer.from(Uint8Array.from({length:2*1024*1024+1},(_,i)=>i&255));
  assert.deepEqual(await decodePressPdfBase64(bytes.toString('base64')),new Uint8Array(bytes));
  for (const value of ['abc','ab=c','a===','a b=','AAAA====','AAAA'.repeat(16383)+'YQ==AAAA']) {
    await assert.rejects(decodePressPdfBase64(value));
  }
  const controller = new AbortController(); controller.abort();
  await assert.rejects(decodePressPdfBase64('AAAA',controller.signal),{name:'AbortError'});
});

test('printer advisory thresholds persist and distinguish observations from absent measurements', async () => {
  const { defaultPrintPreflightProfile } = await import('../src/model/printProduction.ts');
  const { assessPrinterProfile, buildPrintValidationPdf } = await import('../src/services/printValidationReport.ts');
  const preflightProfile = { ...defaultPrintPreflightProfile(), name: 'Saját nyomda', maxVectorCmykPercent: 300, maxSampledCmykPercent: 280, minImageAxisDpi: 300 };
  const settings = { ...defaultPrintProductionSettings(), preflightProfile };
  validatePrintProductionSettings(settings);
  const publisher = { ...BUILTIN_PUBLICATION_PROFILES[0], publicationStyle: { ...clonePublicationStyleTemplate(), printProduction: settings } };
  assert.deepEqual(validatePublisherProfile(JSON.parse(JSON.stringify(publisher))).publicationStyle?.printProduction, settings);
  assert.notEqual(canonicalPrintSettings(settings), canonicalPrintSettings(defaultPrintProductionSettings()));
  assert.throws(() => validatePrintProductionSettings({ ...settings, preflightProfile: { ...preflightProfile, minImageAxisDpi: 0 } }));
  assert.throws(() => validatePrintProductionSettings({ ...settings, preflightProfile: { ...preflightProfile, maxVectorCmykPercent: 401 } }));
  assert.deepEqual(assessPrinterProfile(preflightProfile, undefined).map(c => c.status), Array(4).fill('not-measured'));
  const productionMetrics = { scope: 'observations' as const, status: 'incomplete' as const,
    vectorCmykOperatorCount: 1, maxExplicitVectorCmykPercent: 320, imagePlacementCount: 1, minImageAxisDpi: 300,
    sampledCmykImageCount: 0, maxSampledCmykPercent: null, unsampledImageCount: 1, unsupportedPlacementCount: 0,
    overprintStateCount: 1, invalidOverprintStateCount: 0 };
  assert.deepEqual(assessPrinterProfile(preflightProfile, productionMetrics).map(c => c.status),
    ['warning','not-measured','observed-within-limit','not-measured']);
  const digest = 'a'.repeat(64);
  const pdf = buildPrintValidationPdf({ protocol: 'omi-press-pdf/1', pdfSha256: digest, iccSha256: 'b'.repeat(64),
    standard: 'pdfx-4', settings, engine: { version: '10.08.0' }, structuralChecks: 'passed',
    independentPdfXValidation: 'not-run', pages: [{ trimMm: [148,210], bleedMm:3 }], embeddedFontCount: 2, spotPlates: [] });
  assert.equal(pdf.type, 'application/pdf');
  const content = await pdf.text();
  assert.ok(content.startsWith('%PDF-1.4'));
  assert.ok(content.includes(digest));
  assert.ok(content.includes('not a certificate'));
  const offset = Number(content.split('startxref\n')[1]?.split('\n')[0]);
  assert.equal(content.slice(offset,offset+4),'xref');
});


test('client source gamut evidence distinguishes unavailable from scanned and rejects forged or malformed entries',async()=>{
  const {validateSourceGamutEvidence}=await import('../src/services/printProductionExport.ts');
  const sourcePdfSha256='a'.repeat(64),iccSha256='b'.repeat(64);
  const color={rgb16:[65535,0,0] as [number,number,number],declarations:2,alarm:true};
  const sourceGamut={protocol:'omi-source-gamut/1' as const,scope:'unmapped-device-rgb-declarations-assumed-srgb' as const,
    status:'scanned' as const,sourcePdfSha256,iccSha256,engineVersion:2160,intent:'relative' as const,skippedRgbDeclarations:1,colors:[color]};
  const binding={sourcePdfSha256,iccSha256};
  validateSourceGamutEvidence(binding);
  validateSourceGamutEvidence({...binding,sourceGamut:{status:'unavailable'}});
  validateSourceGamutEvidence({...binding,sourceGamut});
  assert.throws(()=>validateSourceGamutEvidence({...binding,sourcePdfSha256:'c'.repeat(64),sourceGamut}));
  assert.throws(()=>validateSourceGamutEvidence({...binding,sourceGamut:{...sourceGamut,colors:[color,color]}}));
  assert.throws(()=>validateSourceGamutEvidence({...binding,sourceGamut:{...sourceGamut,colors:[{...color,rgb16:[-1,0,0]}]}}));
  assert.throws(()=>validateSourceGamutEvidence({...binding,sourceGamut:{...sourceGamut,skippedRgbDeclarations:2_000_000}}));
});


test('image gamut evidence preserves sampling scope and validates source profile and counts',async()=>{
  const {validateSourceImageGamutEvidence}=await import('../src/services/printProductionExport.ts');
  const image={page:1,reference:2,width:4,height:1,sourceProfile:'embedded-rgb' as const,sourceIccSha256:'d'.repeat(64),samples:4,alarms:3};
  const result={status:'sampled' as const,examinedReferences:2,skippedReferences:1,truncated:true,records:[image]};
  validateSourceImageGamutEvidence(undefined);
  validateSourceImageGamutEvidence({status:'unavailable'});
  validateSourceImageGamutEvidence(result);
  for(const patch of [{samples:3},{alarms:5},{reference:3},{width:8192,height:8192}]){
    assert.throws(()=>validateSourceImageGamutEvidence({...result,records:[{...image,...patch}]}));
  }
  assert.throws(()=>validateSourceImageGamutEvidence({...result,records:[{...image,sourceIccSha256:undefined}]}));
  assert.throws(()=>validateSourceImageGamutEvidence({...result,records:[{...image,sourceProfile:'assumed-srgb'}]}));
  assert.throws(()=>validateSourceImageGamutEvidence({...result,skippedReferences:0}));
});


test('source page gamut map browser decoder verifies bytes, digests and every mask bit',async()=>{
  const {decodeSourceGamutMap}=await import('../src/services/printProductionExport.ts');
  const {createHash}=await import('node:crypto');
  const rgb=Buffer.from([255,0,0,127,127,127,255,255,255]),mask=Buffer.from([128]);
  const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
  const binding={sourcePdfSha256:'a'.repeat(64),iccSha256:'b'.repeat(64)};
  const sourceGamutMap={...binding,protocol:'omi-source-gamut-map/1' as const,scope:'preconversion-composite-srgb-raster' as const,
    status:'rendered' as const,page:1 as const,dpi:36 as const,width:3,height:1,pixelCount:3,alarmPixels:1,
    engineVersion:2160,ghostscript:'10.05.1',rgbSha256:hash(rgb),maskSha256:hash(mask)};
  const report={...binding,sourceGamutMap};
  const payload={rgbBase64:rgb.toString('base64'),maskBase64:mask.toString('base64')};
  const decoded=await decodeSourceGamutMap(report,payload);
  const second={...report,sourceGamutMap:{...sourceGamutMap,page:2}};
  assert.equal((await decodeSourceGamutMap(second,payload,undefined,2))?.report.page,2);
  await assert.rejects(decodeSourceGamutMap(second,payload));
  await assert.rejects(decodeSourceGamutMap(report,payload,undefined,2));
  assert.deepEqual(decoded?.rgb,new Uint8Array(rgb));
  assert.deepEqual(decoded?.mask,new Uint8Array(mask));
  assert.equal(await decodeSourceGamutMap(binding,undefined),undefined);
  assert.equal(await decodeSourceGamutMap({...binding,sourceGamutMap:{status:'unavailable'}},undefined),undefined);
  await assert.rejects(decodeSourceGamutMap(binding,payload));
  await assert.rejects(decodeSourceGamutMap(report,undefined));
  await assert.rejects(decodeSourceGamutMap({...report,sourceGamutMap:{...sourceGamutMap,alarmPixels:2}},payload));
  await assert.rejects(decodeSourceGamutMap(report,{...payload,rgbBase64:'AA=='}));
  const bad=Buffer.from([129]);
  await assert.rejects(decodeSourceGamutMap({...report,sourceGamutMap:{...sourceGamutMap,maskSha256:hash(bad)}},
    {...payload,maskBase64:bad.toString('base64')}));
  const controller=new AbortController();controller.abort();
  await assert.rejects(decodeSourceGamutMap(report,payload,controller.signal),{name:'AbortError'});
});


test('DTP-13 press evidence separates bound validation, incomplete observations and page formats', async () => {
  const { summarizePressEvidence, formatPressPageRanges } = await import('../src/services/printValidationReport.ts');
  const { defaultPrintPreflightProfile } = await import('../src/model/printProduction.ts');
  const settings = { ...defaultPrintProductionSettings(), preflightProfile: { ...defaultPrintPreflightProfile(), maxVectorCmykPercent: 300, maxSampledCmykPercent: 280, minImageAxisDpi: 300 }, inks: [
    { name: 'Gold', kind: 'spot' as const, sourceRgb: '#bbaa00', cmyk: [0,20,90,10] as [number,number,number,number], overprint: false },
    { name: 'Blue', kind: 'spot' as const, sourceRgb: '#123abc', cmyk: [90,60,0,10] as [number,number,number,number], overprint: false },
  ] };
  const report: import('../src/services/printProductionExport').PressOutputReport = {
    protocol: 'omi-press-pdf/1', pdfSha256: 'a'.repeat(64), iccSha256: 'b'.repeat(64), standard: 'pdfx-4', settings,
    engine: { version: '10.08.0' }, structuralChecks: 'passed', independentPdfXValidation: 'not-run',
    pages: [{ trimMm: [148,210], bleedMm:3 }, { trimMm: [148,210], bleedMm:3 }, { trimMm: [296,210], bleedMm:3 }, { trimMm: [148,210], bleedMm:3 }],
    embeddedFontCount: 2, spotPlates: ['Gold','Extra'],
  };
  const before = structuredClone(report);
  const initial = summarizePressEvidence(report);
  assert.equal(initial.independent, 'not-run');
  assert.equal(initial.partialCount, null);
  assert.equal(initial.printerWithin, 0);
  assert.equal(initial.printerUnmeasured, 4);
  assert.deepEqual(initial.configuredSpotsNotObserved, ['Blue']);
  assert.deepEqual(initial.observedSpotsNotConfigured, ['Extra']);
  assert.equal(formatPressPageRanges(initial.formats[0]!.pages), '1–2, 4');
  assert.equal(formatPressPageRanges([]), '');
  assert.deepEqual(report, before);
  const validated = { ...report, independentPdfXValidation: 'passed', validator: { name: 'Validator', version: '1' } };
  assert.equal(summarizePressEvidence(validated).independent, 'legacy');
  assert.equal(summarizePressEvidence({ ...validated, validator: { ...validated.validator, sha256: report.pdfSha256, standard: report.standard } }).independent, 'bound');
  assert.equal(summarizePressEvidence({ ...validated, validator: { ...validated.validator, sha256: 'c'.repeat(64), standard: report.standard } }).independent, 'legacy');
  const partial = { ...report, partialPreflight: {
    protocol: 'omi-partial-preflight/1' as const, scope: 'partial' as const, standard: report.standard, sha256: report.pdfSha256, engine: 'pikepdf' as const, version: '1', status: 'passed' as const, checks: { syntax: 'passed' as const },
    productionMetrics: { scope: 'observations' as const, status: 'incomplete' as const,
      vectorCmykOperatorCount: 1, maxExplicitVectorCmykPercent: 320, imagePlacementCount: 1, minImageAxisDpi: 300,
      sampledCmykImageCount: 0, maxSampledCmykPercent: null, unsampledImageCount: 1, unsupportedPlacementCount: 0, overprintStateCount: 1, invalidOverprintStateCount: 0 }
  } };
  const observed = summarizePressEvidence(partial);
  assert.equal(observed.observations, 'incomplete');
  assert.equal(observed.printerWarnings, 1);
  assert.equal(observed.printerWithin, 1);
  assert.equal(observed.printerUnmeasured, 2);
  assert.equal(observed.independent, 'not-run');
});
