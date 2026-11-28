import test from 'node:test';
import assert from 'node:assert/strict';
import { PRINT_PAGE_FORMATS, cmykScreenPreview, defaultPrintProductionSettings, validatePrintProductionSettings, canonicalPrintSettings } from '../src/model/printProduction.ts';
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
