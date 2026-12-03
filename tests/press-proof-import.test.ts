import assert from 'node:assert/strict';
import test from 'node:test';
import { importPressProof, PRESS_PROOF_PLATES, PRESS_PROOF_MAPS, PRESS_PROOF_ICC } from '../src/services/pressProofImport.ts';

const binding = { pdfSha256: 'a'.repeat(64), iccSha256: 'b'.repeat(64), pageCount: 2, spotCount: 0 };
async function fixture(spots = 0) {
  // Synthetic structural PNG headers and chunk boundaries; the browser is
  // responsible for decoding pixels. Real PNGs are tested by the Python pilot.
  const files: File[] = [], artifacts: Record<string,string> = {};
  for (const name of [...PRESS_PROOF_PLATES, ...PRESS_PROOF_MAPS, ...(spots ? [] : PRESS_PROOF_ICC)]) {
    const bytes = new Uint8Array(58), view = new DataView(bytes.buffer);
    bytes.set([137,80,78,71,13,10,26,10]);
    view.setUint32(8,13); view.setUint32(12,0x49484452); view.setUint32(16,2); view.setUint32(20,1);
    bytes[24] = 8; bytes[25] = name.startsWith('icc-') ? 2 : 0;
    view.setUint32(33,1); view.setUint32(37,0x49444154); view.setUint32(46,0); view.setUint32(50,0x49454e44);
    artifacts[name] = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)), v => v.toString(16).padStart(2,'0')).join('');
    files.push(new File([bytes],name,{type:'image/png'}));
  }
  const report = { protocol:'omi-press-proof-pilot/1', scope:'advisory-rendered-process-plates',
    pdfSha256:binding.pdfSha256, iccSha256:binding.iccSha256, page:2, dpi:96, width:2, height:1, pixelCount:2,
    reportedDocumentSpotCount:spots, additionalSeparationCount:0, rgbProof:spots?'not-run-spot-inks':'rendered',
    processTacMaximumPercent:300, processTacThresholdPercent:250, pixelsAboveThreshold:1, artifacts };
  return { files, report, pack: (overrides = {}) => [...files, new File([JSON.stringify({...report,...overrides})],'proof-report.json')] };
}

test('proof import binds images and page to reviewed PDF and ICC report', async () => {
  const f = await fixture();
  const result = await importPressProof(f.pack(),binding);
  assert.equal(result.page,2);
  assert.equal(result.images.size,8);
  assert.equal(result.images.get('cyan.png')?.type,'image/png');
  assert.equal(result.processTacMaximumPercent,300);
  await assert.rejects(importPressProof(f.pack(),{...binding,pdfSha256:'c'.repeat(64)}));
  await assert.rejects(importPressProof(f.pack(),{...binding,iccSha256:'c'.repeat(64)}));
  await assert.rejects(importPressProof(f.pack({page:3}),binding));
  await assert.rejects(importPressProof(f.pack({width:4_000_000,height:2}),binding));
  await assert.rejects(importPressProof(f.pack({pixelsAboveThreshold:0}),binding));
  await assert.rejects(importPressProof(f.pack().slice(1),binding));
  const corrupt = f.pack();
  const altered = new Uint8Array(await corrupt[0]!.arrayBuffer()); altered[41] = 99;
  corrupt[0] = new File([altered],corrupt[0]!.name);
  await assert.rejects(importPressProof(corrupt,binding));
  const duplicate = f.pack(); duplicate[1] = duplicate[0]!;
  await assert.rejects(importPressProof(duplicate,binding));
});
test('spot declaration prevents CMYK-only ICC view and cancellation rejects results', async () => {
  const f = await fixture(1);
  const result = await importPressProof(f.pack(),{...binding,spotCount:1});
  assert.equal(result.images.size,6);
  assert.equal(result.images.has('icc-relative.png'),false);
  await assert.rejects(importPressProof(f.pack({rgbProof:'rendered'}),{...binding,spotCount:1}));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(importPressProof(f.pack(),{...binding,spotCount:1},controller.signal),{name:'AbortError'});
});
