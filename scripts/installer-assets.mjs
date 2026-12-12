import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { setupLabels, setupNotes } from '../src/i18n/uiSetupCopy.ts';
import { STUDIO_UI_LOCALES, localeLabels } from '../src/i18n/platformLocales.ts';

const installer = new URL('../src-tauri/installer/', import.meta.url);
const output = new URL('generated/', installer);
mkdirSync(output, { recursive: true });
const logo = PNG.sync.read(readFileSync(new URL('../public/android-chrome-512x512.png', import.meta.url)));

function paper(x, y, height) {
  if (height > 100 && y >= height - 12) return y < height - 9 ? [166, 120, 62] : [109, 33, 48];
  return (x + y) % 46 < 2 || Math.abs(x - y) % 46 < 2 ? [239, 230, 219] : [247, 240, 230];
}

// Keep both Finder drop targets clear. The Studio app icon is supplied by the bundle.
const dmg = new PNG({ width: 660, height: 400 });
for (let y = 0; y < dmg.height; y++) {
  for (let x = 0; x < dmg.width; x++) {
    const dy = Math.abs(y - 170);
    const arrow = (x >= 296 && x < 361 && dy <= 3)
      || (dy <= 22 && Math.abs(362 - x - dy) <= 4);
    const rgb = arrow ? [109, 33, 48] : paper(x, y, dmg.height);
    dmg.data.set([...rgb, 255], (y * dmg.width + x) * 4);
  }
}
writeFileSync(new URL('studio-dmg.png', output), PNG.sync.write(dmg));

// Windows installer controls need bottom-up 24-bit BMPs with 4-byte row alignment.
// Keep the WiX text area white. Only the left strip is free on its full dialog.
function artwork(file, width, height, left, panel, size, top) {
  const stride = (width * 3 + 3) & ~3;
  const bytes = Buffer.alloc(54 + height * stride);
  bytes.write('BM');
  for (const [offset, value] of [[2, bytes.length], [10, 54], [14, 40], [18, width], [22, height], [34, stride * height]]) {
    bytes.writeUInt32LE(value, offset);
  }
  bytes.writeUInt16LE(1, 26);
  bytes.writeUInt16LE(24, 28);
  const x0 = left + Math.floor((panel - size) / 2);
  const white = [255, 255, 255];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let rgb = white;
      if (x >= left && x < left + panel) {
        rgb = paper(x, y, height);
        if (x >= x0 && x < x0 + size && y >= top && y < top + size) {
          const pixel = 4 * (Math.floor((x - x0) * logo.width / size)
            + logo.width * Math.floor((y - top) * logo.height / size));
          const alpha = logo.data[pixel + 3] / 255;
          rgb = rgb.map((value, i) => Math.round(value * (1 - alpha) + logo.data[pixel + i] * alpha));
        }
      }
      const offset = 54 + (height - 1 - y) * stride + x * 3;
      bytes[offset] = rgb[2];
      bytes[offset + 1] = rgb[1];
      bytes[offset + 2] = rgb[0];
    }
  }
  writeFileSync(new URL(file + '.bmp', output), bytes);
}
artwork('nsis-sidebar', 164, 314, 0, 164, 108, 48);
artwork('nsis-header', 150, 57, 0, 150, 48, 4);
artwork('wix-dialog', 493, 312, 0, 158, 108, 48);
artwork('wix-banner', 493, 58, 419, 74, 48, 5);

const languages = [...STUDIO_UI_LOCALES].sort((a, b) => localeLabels[a].localeCompare(localeLabels[b], 'en'));
// Literal text is shared with first launch. Reject NSIS interpolation, quotes
// and line breaks rather than compiling translation data as script commands.
function literal(text) {
  if (!text?.trim() || /["$\r\n]/.test(text)) throw Error('Invalid installer text');
  return '"' + text + '"';
}

const lines = languages.map((tag, index) => {
  if (!/^[a-z]{2,3}(-[A-Z]{2})?$/.test(tag)) throw Error('Invalid installer language');
  return '  !insertmacro ${operation} ' + index + ' ' + literal(tag) + ' ' + literal(localeLabels[tag]);
});
function pageCopy(tag) {
  const [title, search, primary] = setupLabels[tag];
  const [hint, empty, , , missing] = setupNotes[tag];
  return '  !insertmacro StudioStrings ' + [title, hint, search, empty, primary, missing].map(literal).join(' ');
}
writeFileSync(new URL('setup.nsh', output), [
  '\uFEFF!define STUDIO_ENGLISH_INDEX ' + languages.indexOf('en'),
  '!macro StudioLocales operation', ...lines, '!macroend',
  '!macro StudioPageCopy', pageCopy('en'),
  ...languages.filter(tag => tag !== 'en').flatMap(tag => [
    '  ${If} $StudioLocale == ' + literal(tag), pageCopy(tag), '  ${EndIf}',
  ]),
  '!macroend',
  readFileSync(new URL('languages.nsh', installer), 'utf8'),
].join('\n'));
