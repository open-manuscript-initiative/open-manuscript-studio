import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { assertJatsImageUrlTemplate, JatsImageTransferError, verifyNativeJatsImageTransfer } from '../server/dist/services/jatsImageTransfer.js';

const base = 'https://journal.example.test/ojs/index.php/review';
const template = base + '/omiIntegration/jatsImage/12/13/OMI_IMAGE_SHA256';
const capability = { protocol: 'omi-jats-images/1', mediaTypes: ['image/png', 'image/svg+xml'],
  maxBytes: 25165824, maxImages: 100, svg: { profile: 'omi-svg-static/1', maxBytes: 4194304 } };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="90" height="50"><path d="M5 5 Q40 40 85 5" fill="none" stroke="#123456"/></svg>');
function item(bytes = svg, mediaType = 'image/svg+xml') {
  return { sha256: createHash('sha256').update(bytes).digest('hex'), fileName: mediaType === 'image/png' ? 'figure.png' : 'figure.svg', mediaType, contentBase64: bytes.toString('base64') };
}
function xml(images, destination = template) {
  return '<article xmlns:xlink="http://www.w3.org/1999/xlink"><body>' + images.map(image =>
    '<fig><graphic xlink:href="' + destination.replace('OMI_IMAGE_SHA256', image.sha256).replaceAll('&', '&amp;') + '"/></fig>').join('') + '</body></article>';
}
function verify(images, source = xml(images), destination = template, cap = capability) {
  return verifyNativeJatsImageTransfer(images, source, destination, base, cap);
}

test('proxy accepts exact SVG/PNG bytes and repeated references while leaving source payloads unchanged', () => {
  const images = [item(), item(png, 'image/png')];
  const before = structuredClone(images);
  const document = xml([...images, images[0]]);
  verify(images, document);
  assert.deepEqual(images, before);
  verifyNativeJatsImageTransfer([images[1]], xml([images[1]]), template, base, undefined);
});

test('image URL templates allow both OJS routes and reject credentials, fragments, off-origin or repeated placeholders', () => {
  const query = 'https://journal.example.test/ojs/index.php?journal=review&page=omiIntegration&op=jatsImage&path[]=12&path[]=13&path[]=OMI_IMAGE_SHA256';
  assertJatsImageUrlTemplate(query, base);
  verify([item()], xml([item()], query), query);
  for (const bad of [undefined, template.replace('https:', 'data:'), template + '#svg', template + '#', template + '?sha=OMI_IMAGE_SHA256',
    template.replace('journal.example.test', 'attacker.example.test'), template.replace('https://', 'https://user:pass@'),
    template.replace('https:', 'http:'), template.replace('OMI_IMAGE_SHA256', '%4fMI_IMAGE_SHA256'), template + '\n']) {
    assert.throws(() => assertJatsImageUrlTemplate(bad, base), error => error instanceof JatsImageTransferError && error.status === 409);
  }
});

test('proxy enforces byte integrity, canonical encoding, safe names, MIME and uniqueness', () => {
  const good = item();
  for (const altered of [
    { ...good, sha256: '0'.repeat(64) }, { ...good, contentBase64: good.contentBase64 + '\n' },
    { ...good, contentBase64: 'AAAA====' }, { ...good, fileName: '../figure.svg' },
    { ...good, fileName: 'figure\\bad.svg' }, { ...good, fileName: 'figure\0.svg' },
    { ...good, mediaType: 'image/png' }, { ...good, contentBase64: '' },
  ]) assert.throws(() => verify([altered]), JatsImageTransferError);
  assert.throws(() => verify([good, good]), /duplicate/);
});

test('proxy binds images to exact graphic, inline-graphic and media references in this publication', () => {
  const image = item();
  for (const tag of ['graphic', 'inline-graphic', 'media']) {
    verify([image], xml([image]).replaceAll('graphic', tag));
  }
  assert.throws(() => verify([image], '<article/>'), /Unreferenced/);
  assert.throws(() => verify([], xml([image])), /missing/);
  assert.throws(() => verify([image], xml([image], template.replace('/12/13/', '/99/13/'))), /not bound/);
  assert.throws(() => verify([image], xml([image], template.replace('jatsImage', 'jats%49mage'))), /not bound/);
  assert.throws(() => verify([image], xml([image], 'assets/OMI_IMAGE_SHA256.svg')), /not bound/);
  assert.throws(() => verify([image], xml([image]).replace('<graphic ', '<graphic mimetype="image" mime-subtype="png" ')), /MIME declaration/);
  assert.throws(() => verify([image], '<!DOCTYPE article [<!ENTITY x "unsafe">]>' + xml([image])), /Unsafe/);
});

test('proxy preserves external non-managed JATS references without fetching them', () => {
  const external = '<article xmlns:xlink="http://www.w3.org/1999/xlink"><body><fig><graphic xlink:href="https://images.example.test/figure.png"/></fig></body></article>';
  verify([], external);
});

test('new capability is mandatory for SVG and cannot increase local resource ceilings', () => {
  const image = item();
  for (const cap of [undefined, {}, { ...capability, svg: undefined }, { ...capability, protocol: 'omi-jats-images/2' },
    { ...capability, maxImages: 0 }, { ...capability, maxBytes: -1 }, { ...capability, mediaTypes: ['image/png'] },
    { ...capability, svg: { profile: 'omi-svg-static/2', maxBytes: 4194304 } },
    { ...capability, svg: { profile: 'omi-svg-static/1', maxBytes: svg.length - 1 } },
  ]) assert.throws(() => verifyNativeJatsImageTransfer([image], xml([image]), template, base, cap),
    error => error instanceof JatsImageTransferError && error.status === 409);
  assert.throws(() => verify([item(), item(png, 'image/png')], undefined, template, { ...capability, maxImages: 1 }), /Too many/);
  assert.throws(() => verify([image], undefined, template, { ...capability, maxBytes: 12 }), /oversized/);
});

test('proxy independently rejects active XML and unsafe references even with valid SHA-256', () => {
  for (const source of [
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" onload="alert(1)"/>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>',
    '<?xml-stylesheet href="https://attacker.example/a.css"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>',
    '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>&x;</text></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="url(https://attacker.example/a.svg)"/></svg>',
  ]) assert.throws(() => verify([item(Buffer.from(source))]), /static SVG profile/);
});
