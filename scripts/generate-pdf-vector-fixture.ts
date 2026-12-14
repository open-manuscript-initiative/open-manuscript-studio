import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import opentype from 'opentype.js';

import { createAssetMetadata } from '../src/model/assets.ts';
import { createDocumentStructureProfile } from '../src/model/documentProfile.ts';
import { DEFAULT_IMAGE_EDITS } from '../src/model/imageEditing.ts';
import { defaultPrintProductionSettings, type PrintProductionSettings } from '../src/model/printProduction.ts';
import { BUILTIN_PUBLICATION_PROFILES } from '../src/model/publicationProfile.ts';
import { PUBLICATION_TEMPLATE_EXTENSION } from '../src/model/publicationTemplates.ts';
import { createPublisherExportStylesheet } from '../src/model/publisherExportStyle.ts';
import { ensureManuscriptRevisionStateDigests } from '../src/model/revisionIntegrity.ts';
import { putAssetPayload } from '../src/services/assetRepository.ts';
import { buildPdfArtifactDocument, buildSelectedPdfSource } from '../src/services/exportPdf.ts';
import { OdtZip } from '../src/services/odtZip.ts';
import { buildOmiContainer } from '../src/services/omiContainer.ts';
import { inspectOmiContainer } from '../src/services/omiContainerImport.ts';
import { parseOmiJson, toPortableOmiManuscript } from '../src/services/omiPortableFormat.ts';
import { buildPressHtml } from '../src/services/printProductionExport.ts';
import { clonePublicationStyleTemplate } from '../src/services/publicationStyleExport.ts';
import { createStoreZip } from '../src/services/simpleZip.ts';
import { inspectSvgImage } from '../src/services/svgImageEditing.ts';
import { applyVectorDocumentEdit, readVectorPath } from '../src/services/vectorDocumentEditing.ts';
import { buildVectorFontOutlines } from '../src/services/vectorFontOutlineKernel.ts';
import { validateVectorFontBytes } from '../src/services/vectorFontOutlineProtocol.ts';
import type { OmiAsset } from '../src/types/assets.ts';
import type { OmiImageBlockData, OmiManuscript, OmiManuscriptState } from '../src/types/omi.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TIMESTAMP = '2026-12-14T12:00:00.000Z';
const ENCODER = new TextEncoder();
const digest = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');
const dataUrl = (svg: string): string => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const svg = (body: string): string => `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="720" viewBox="0 0 600 720">${body}</svg>\n`;

export interface PdfVectorProbe {
  id: string;
  /** Coordinates are in the SVG viewBox, not page pixels or PDF points. */
  x: number;
  y: number;
  rgb: [number, number, number];
  tolerance: number;
  meaning: string;
}
type Bounds = { min?: number; max?: number };
export type PdfVectorRequirements = Partial<Record<
  'images' | 'inline_images' | 'text_shows' | 'painted_paths' | 'curves' | 'clips' |
  'evenodd' | 'opacity' | 'soft_masks' | 'transparency_groups', Bounds
>> & {
  shading_types?: number[];
  /** Exact set of fractional paint alpha values, with an absolute tolerance of 1e-6. */
  opacity_values?: number[];
};
export interface PdfVectorCase {
  id: string;
  title: string;
  page: number;
  block_id: string;
  svg: string;
  source_svg: string;
  sha256: string;
  source_sha256: string;
  svg_view_box: [number, number, number, number];
  art_box_mm: [number, number, number, number];
  requirements: PdfVectorRequirements;
  visual_probes: PdfVectorProbe[];
  edit: string;
}
export interface PdfVectorManifest {
  format: 'omi-pdf-vector-fidelity/1';
  version: 1;
  title: string;
  source_pr: string;
  source_guide: string;
  generated_by: string;
  manuscript: string;
  container: string;
  reference_html: string;
  sources: Record<'browser' | 'local' | 'press', { file: string; builder: string; sha256: string }>;
  press_settings: PrintProductionSettings;
  page_count: number;
  page_size_mm: [number, number];
  coordinate_system: string;
  font: { path: string; sha256: string; family: string; license: string; source: string; scope: string };
  visual_scope: string;
  cases: PdfVectorCase[];
}
interface Artwork {
  id: string;
  title: string;
  source: string;
  current: string;
  edit: string;
  requirements: PdfVectorCase['requirements'];
  probes: PdfVectorProbe[];
}

/**
 * This is the real, wholly synthetic OpenType/CFF font used by the #1504
 * browser fixture. No commercial or installed font is copied. Both the font
 * program and the glyph artwork are covered by the repository's MIT licence.
 */
function fixtureFont(): Uint8Array {
  const { Font, Glyph, Path } = opentype;
  const a = new Path();
  a.moveTo(20, 0); a.lineTo(220, 700); a.curveTo(240, 760, 300, 760, 320, 700);
  a.lineTo(520, 0); a.lineTo(400, 0); a.lineTo(350, 220); a.lineTo(190, 220); a.lineTo(140, 0); a.close();
  const o = new Path();
  o.moveTo(30, 0); o.lineTo(30, 600); o.curveTo(30, 780, 570, 780, 570, 600);
  o.lineTo(570, 100); o.curveTo(570, -30, 30, -30, 30, 0); o.close();
  o.moveTo(200, 150); o.lineTo(400, 150); o.lineTo(400, 550); o.lineTo(200, 550); o.close();
  const font = new Font({
    familyName: 'OMI Vector Fidelity Fixture', styleName: 'Regular', unitsPerEm: 1000,
    ascender: 800, descender: -200,
    glyphs: [new Glyph({ name: '.notdef', advanceWidth: 600, path: new Path() }),
      new Glyph({ name: 'A', unicode: 65, advanceWidth: 600, path: a }),
      new Glyph({ name: 'O', unicode: 79, advanceWidth: 650, path: o })],
  });
  const bytes = new Uint8Array(font.toArrayBuffer());
  // OpenType.js writes wall-clock head timestamps. Canonicalize only that
  // metadata and its checksums; never modify a glyph to obtain a stable file.
  const view = new DataView(bytes.buffer);
  let headEntry = -1;
  for (let offset = 12; offset < 12 + view.getUint16(4) * 16; offset += 16) {
    if (new TextDecoder().decode(bytes.subarray(offset, offset + 4)) === 'head') headEntry = offset;
  }
  assert.notEqual(headEntry, -1, 'The fixture font must contain an OpenType head table.');
  const head = view.getUint32(headEntry + 8);
  const seconds = BigInt(Date.parse(TIMESTAMP) / 1000 + 2_082_844_800);
  view.setBigUint64(head + 20, seconds);
  view.setBigUint64(head + 28, seconds);
  view.setUint32(head + 8, 0);
  const checksum = (start: number, length: number): number => {
    let result = 0;
    for (let offset = start; offset < start + length; offset += 4) {
      let word = 0;
      for (let byte = 0; byte < 4; byte++) word = (word * 256 + (bytes[offset + byte] ?? 0)) >>> 0;
      result = (result + word) >>> 0;
    }
    return result;
  };
  view.setUint32(headEntry + 4, checksum(head, view.getUint32(headEntry + 12)));
  view.setUint32(head + 8, (0xb1b0afba - checksum(0, bytes.length)) >>> 0);
  assert.equal(checksum(0, bytes.length), 0xb1b0afba);
  assert.ok(validateVectorFontBytes(bytes).has('CFF '));
  return bytes;
}

const probe = (id: string, x: number, y: number, rgb: PdfVectorProbe['rgb'], meaning: string, tolerance = 4): PdfVectorProbe =>
  ({ id, x, y, rgb, tolerance, meaning });
const white = (id: string, x: number, y: number, meaning: string): PdfVectorProbe => probe(id, x, y, [255, 255, 255], meaning);
const vectorOnly = { images: { max: 0 }, inline_images: { max: 0 }, text_shows: { max: 0 } };

function artwork(fontBytes: Uint8Array): { cases: Artwork[]; family: string } {
  const outlines = buildVectorFontOutlines({
    kind: 'vector-font-outline/1', fontBytes, text: 'OAO', x: 70, y: 420,
    fontSize: 220, letterSpacing: 0, wordSpacing: 0, anchor: 'start',
  });
  assert.equal(outlines.glyphs.length, 3);
  assert.equal(readVectorPath(outlines.glyphs[0]!.d).filter(part => part.command === 'M').length, 2);
  const letters = svg(`<g id="outlined-letters" data-omi-source-text="OAO" data-omi-font-family="${outlines.fontFamily}" data-omi-font-file="omi-vector-fixture.otf">${
    outlines.glyphs.map((glyph, index) => `<path id="glyph-${index}" data-omi-glyph-index="${glyph.glyphIndex}" fill="${['#243c5a', '#2469ab', '#d95f2a'][index]}" fill-rule="nonzero" d="${glyph.d}"/>`).join('')
  }</g>`);
  // Changing the right outer stem is deliberately visible outside the old
  // contour. The counter subpath stays untouched and remains independently
  // inspectable; the generated PDF must contain paths, with no text fallback.
  const editedLetters = applyVectorDocumentEdit(letters, {
    type: 'path-node', id: 'glyph-0', index: 3, point: 'end', x: 225.4, y: 398,
  });
  const curves = svg('<path id="cubic" d="M70 180C160 80 430 340 530 180" fill="none" stroke="#8a2be2" stroke-width="18" stroke-linecap="round"/>' +
    '<path id="quadratic" d="M70 410Q300 190 530 410" fill="none" stroke="#198754" stroke-width="18" stroke-linecap="round"/>' +
    '<path id="arc" d="M90 550A210 100 0 0 1 510 550" fill="none" stroke="#d95f2a" stroke-width="18" stroke-linecap="round"/>');
  const clipped = svg('<defs><clipPath id="window" clipPathUnits="userSpaceOnUse"><path clip-rule="evenodd" d="M70 100H530V620H70Z M220 250H380V470H220Z"/></clipPath></defs>' +
    '<g clip-path="url(#window)"><path id="clipped-base" d="M20 50H580V670H20Z" fill="#d03020"/><path id="clipped-stripe" d="M400 50H580V670H400Z" fill="#d95f2a"/></g>');
  const alphaMask = svg('<defs><mask id="alpha" mask-type="alpha" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x="0" y="0" width="600" height="720">' +
    '<path d="M60 100H300V500H60Z" fill="#000000"/><path d="M300 100H540V500H300Z" fill="#000000" fill-opacity="0.5"/></mask></defs>' +
    '<path id="alpha-paint" d="M60 100H540V600H60Z" fill="#8a2be2" mask="url(#alpha)"/>');
  const luminanceMask = svg('<defs><mask id="luminance" mask-type="luminance" color-interpolation="sRGB" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x="0" y="0" width="600" height="720">' +
    '<path d="M60 100H220V600H60Z" fill="#ffffff"/><path d="M220 100H380V600H220Z" fill="#808080"/><path d="M380 100H540V600H380Z" fill="#000000"/></mask></defs>' +
    '<path id="luminance-paint" d="M60 100H540V600H60Z" fill="#8a2be2" mask="url(#luminance)"/>');
  const opacity = svg('<g id="opacity-group" opacity="0.8"><path d="M80 180H360V540H80Z" fill="#ff0000"/><path d="M260 180H540V540H260Z" fill="#0000ff"/></g>');
  const linear = svg('<defs><linearGradient id="linear" gradientUnits="userSpaceOnUse" x1="60" y1="160" x2="540" y2="160" color-interpolation="sRGB">' +
    '<stop offset="0" stop-color="#ff0000"/><stop offset="0.5" stop-color="#00ff00"/><stop offset="1" stop-color="#0000ff"/></linearGradient></defs>' +
    '<path id="linear-paint" d="M60 160H540V560H60Z" fill="#ff0000"/>');
  const radial = svg('<defs><radialGradient id="radial" gradientUnits="userSpaceOnUse" cx="300" cy="350" r="220" fx="300" fy="350" color-interpolation="sRGB">' +
    '<stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#0044cc"/></radialGradient></defs>' +
    '<path id="radial-paint" d="M60 100H540V600H60Z" fill="#0044cc"/>');
  const combined = svg('<defs><linearGradient id="mask-ramp" gradientUnits="userSpaceOnUse" x1="60" y1="100" x2="540" y2="100" color-interpolation="sRGB">' +
    '<stop offset="0" stop-color="#000000"/><stop offset="1" stop-color="#ffffff"/></linearGradient>' +
    '<linearGradient id="paint-ramp" gradientUnits="userSpaceOnUse" x1="60" y1="100" x2="540" y2="100" color-interpolation="sRGB">' +
    '<stop offset="0" stop-color="#00ff00"/><stop offset="1" stop-color="#0000ff"/></linearGradient>' +
    '<mask id="combined-mask" mask-type="luminance" color-interpolation="sRGB" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x="0" y="0" width="600" height="720">' +
    '<path d="M60 100H540V600H60Z" fill="url(#mask-ramp)"/><path d="M370 350A70 70 0 1 0 230 350A70 70 0 1 0 370 350Z" fill="#000000"/></mask></defs>' +
    '<path id="combined-paint" d="M60 100H540V600H60Z" fill="#00ff00" mask="url(#combined-mask)"/>');
  const paint = (source: string, id: string, fill: string) => applyVectorDocumentEdit(source, { type: 'attributes', id, attributes: { fill } });
  return { family: outlines.fontFamily, cases: [
    { id: 'font-outlines', title: 'Szerkesztett OTF-betűkontúrok és belső nyílások', source: letters, current: editedLetters,
      edit: 'A Studio buildVectorFontOutlines kernel OAO kontúrjai; az első O 3. csomópontjának x koordinátája 195.4-ről 225.4-re módosítva az applyVectorDocumentEdit függvénnyel.',
      requirements: { ...vectorOnly, painted_paths: { min: 3 }, curves: { min: 5 } },
      probes: [probe('o-stem', 88, 350, [36, 60, 90], 'Az első O valóban látható.'), white('o-counter', 140, 350, 'Az első O belső nyílása nem tömődhet be.'),
        probe('edited-contour', 205, 380, [36, 60, 90], 'Ez a pont csak a szerkesztett kontúr belsejében van, az eredetiben fehér.'),
        white('last-o-counter', 415, 350, 'A második O belső nyílása is megmarad.')] },
    { id: 'bezier-curves', title: 'Harmadfokú és másodfokú Bézier-görbe, ellipszisív', source: curves,
      current: applyVectorDocumentEdit(curves, { type: 'path-node', id: 'cubic', index: 1, point: 'control1', x: 160, y: 20 }),
      edit: 'A köbös görbe első fogantyújának y koordinátája 80-ról 20-ra módosítva; a kvadratikus görbe és az ív változatlan.',
      requirements: { ...vectorOnly, painted_paths: { min: 3 }, curves: { min: 4 } },
      probes: [probe('edited-cubic-midpoint', 296.25, 180, [138, 43, 226], 'A módosított C-görbe középpontja; az eredeti görbe itt nem halad át.'),
        probe('quadratic-midpoint', 300, 300, [25, 135, 84], 'A Q-görbe köbös PDF-görbévé alakítva is ugyanitt halad.'),
        probe('arc-midpoint', 300, 450, [217, 95, 42], 'Az ellipszisív felső pontja.'), white('curve-background', 300, 650, 'A nyitott görbék nem kaphatnak kitöltést.')] },
    { id: 'evenodd-clip', title: 'Páros-páratlan vágógörbe és kivágott belső ablak', source: clipped,
      current: paint(clipped, 'clipped-base', '#2469ab'), edit: 'A vágott alapalakzat kitöltése pirosról kékre módosítva; a két azonos irányú alútvonal evenodd vágási szabályt igényel.',
      requirements: { ...vectorOnly, painted_paths: { min: 2 }, clips: { min: 1 }, evenodd: { min: 1 } },
      probes: [probe('clip-blue', 150, 350, [36, 105, 171], 'Látható szerkesztett kék terület.'), probe('clip-orange', 460, 350, [217, 95, 42], 'A második kitöltés is a vágógörbén belül marad.'),
        white('clip-hole', 300, 350, 'Az evenodd ablaknak teljesen üresnek kell maradnia.'), white('clip-exterior', 40, 350, 'A vágógörbén kívüli festés nem jelenhet meg.')] },
    { id: 'alpha-mask', title: 'Alfamaszk fekete, teljes és félig fedő alakkal', source: alphaMask,
      current: paint(alphaMask, 'alpha-paint', '#198754'), edit: 'A maszkolt alakzat lila kitöltését zöldre módosítja a Studio; a fekete maszk színe alfa módban nem rejtheti el az ábrát.',
      requirements: { ...vectorOnly, painted_paths: { min: 1 }, soft_masks: { min: 1 }, opacity_values: [0.5] },
      probes: [probe('alpha-opaque-black', 180, 300, [25, 135, 84], 'Fekete, teljesen fedő alfamaszk: a teljes zöld szín látszik.'),
        probe('alpha-half-black', 420, 300, [140, 195, 170], 'Fekete maszk 0.5 alfával: félfedő zöld fehéren.'), white('alpha-unpainted', 180, 550, 'A maszk nem festett része teljesen átlátszó.')] },
    { id: 'luminance-mask', title: 'Luminanciamaszk fehér, szürke és fekete sávval', source: luminanceMask,
      current: paint(luminanceMask, 'luminance-paint', '#d95f2a'), edit: 'A maszkolt alakzat kitöltése narancssárgára változik; a fehér/szürke/fekete maszk különböző láthatóságot követel.',
      requirements: { ...vectorOnly, painted_paths: { min: 1 }, soft_masks: { min: 1 } },
      probes: [probe('luminance-white', 140, 350, [217, 95, 42], 'Fehér luminanciamaszk alatt teljes fedés.'),
        probe('luminance-gray', 300, 350, [236, 175, 148], 'sRGB szürke luminanciamaszk alatt megközelítőleg fél fedés.', 6),
        white('luminance-black', 460, 350, 'Fekete luminanciamaszk alatt az alakzat eltűnik.')] },
    { id: 'group-opacity', title: 'Csoportos átlátszóság átfedő alakzatokon', source: opacity,
      current: applyVectorDocumentEdit(opacity, { type: 'attributes', id: 'opacity-group', attributes: { opacity: '0.5' } }),
      edit: 'A csoport fedettsége 0.8-ról 0.5-re módosítva. A teljes csoport egyszer kap alfát, nem a gyermekek külön-külön.',
      requirements: { ...vectorOnly, painted_paths: { min: 2 }, opacity: { min: 1 }, opacity_values: [0.5], transparency_groups: { min: 1 } },
      probes: [probe('opacity-red', 150, 350, [255, 128, 128], 'A bal, kizárólag piros terület félfedő.'),
        probe('opacity-overlap', 300, 350, [128, 128, 255], 'Az átfedés ugyanolyan kék, mint a jobb oldal; per-objektum alfa itt hibás lilát adna.'),
        probe('opacity-blue', 460, 350, [128, 128, 255], 'A jobb, kizárólag kék terület félfedő.')] },
    { id: 'linear-gradient', title: 'Lineáris, három megállós SVG-színátmenet', source: linear,
      current: paint(linear, 'linear-paint', 'url(#linear)'), edit: 'A piros szilárd kitöltés helyi lineáris színátmenetre változik a Studio elemszerkesztőjével.',
      requirements: { ...vectorOnly, shading_types: [2] },
      probes: [probe('linear-left', 72, 350, [242, 13, 0], 'A vörösből zöldbe tartó bal szélső szakasz.'), probe('linear-middle', 300, 350, [0, 255, 0], 'A középső megálló zöld.'),
        probe('linear-right', 528, 350, [0, 13, 242], 'A zöldből kékbe tartó jobb szélső szakasz.')] },
    { id: 'radial-gradient', title: 'Sugárirányú SVG-színátmenet', source: radial,
      current: paint(radial, 'radial-paint', 'url(#radial)'), edit: 'A szilárd kék kitöltés helyi sugárirányú színátmenetre változik.',
      requirements: { ...vectorOnly, shading_types: [3] },
      probes: [probe('radial-center', 300, 350, [255, 255, 255], 'A sugárirányú átmenet fehér középpontja.', 6),
        probe('radial-half', 410, 350, [128, 162, 230], 'Fél sugárnál a fehér és a kék keveréke.', 6),
        probe('radial-outside', 530, 350, [0, 68, 204], 'A sugáron kívül az utolsó színmegálló marad.')] },
    { id: 'mask-gradient', title: 'Színátmenet és luminanciamaszk együtt', source: combined,
      current: paint(combined, 'combined-paint', 'url(#paint-ramp)'), edit: 'A szilárd zöld kitöltés zöld-kék színátmenetre változik egy fekete-fehér színátmenetes, középen kivágott luminanciamaszk alatt.',
      requirements: { ...vectorOnly, soft_masks: { min: 1 }, shading_types: [2] },
      probes: [probe('combined-quarter', 180, 180, [191, 239, 207], 'A maszk egynegyed fedése és a színátmenet együtt.', 7),
        probe('combined-three-quarters', 420, 180, [64, 112, 207], 'A maszk háromnegyed fedése és a színátmenet együtt.', 7),
        white('combined-hole', 300, 350, 'A fekete kör a színátmenetet is teljesen eltünteti.')] },
  ] };
}

/** One actual publisher-profile page per SVG; no visible labels can satisfy
 * the path or text assertions on behalf of the artwork. Semantic labels stay
 * in the working manuscript and manifest for human review and accessibility. */
export const PDF_VECTOR_FIXTURE_CSS = `
@page { size: 210mm 297mm; margin: 0; }
html, body { margin: 0 !important; padding: 0 !important; background: white !important; }
.omi-scholarly-article, .article-body { margin: 0 !important; padding: 0 !important; width: auto !important; max-width: none !important; box-shadow: none !important; }
.article-front, .article-back, .article-notes, .article-bibliography,
.omi-publisher-branding, .omi-publisher-legal, .omi-print-running-header,
.omi-print-page-number, .omi-print-running-footer, [data-omi-running-header],
.manuscript-section > h2, .manuscript-section > h3, figure > figcaption { display: none !important; }
.manuscript-section { box-sizing: border-box !important; width: 210mm !important; height: 297mm !important; margin: 0 !important; padding: 52.5mm 25mm !important; break-before: page; break-inside: avoid-page; }
.manuscript-section:first-child { break-before: auto; }
.manuscript-section-body { column-count: auto !important; margin: 0 !important; padding: 0 !important; line-height: 0 !important; }
.scholarly-figure { margin: 0 !important; padding: 0 !important; width: 160mm !important; height: 192mm !important; line-height: 0 !important; }
.scholarly-figure > img { display: block !important; width: 160mm !important; height: 192mm !important; max-width: none !important; margin: 0 !important; }
`.trim();

function profile() {
  const style = clonePublicationStyleTemplate();
  style.id = 'omi-pdf-vector-fidelity';
  style.name = 'OMI PDF-vektorhűségi referencia';
  style.description = 'A4, szakaszonként egy izolált SVG; fejléc, lábléc és képaláírás nélkül.';
  style.page = { ...style.page, width: 210, height: 297, margins: { top: 0, bottom: 0, inner: 0, outer: 0 },
    mirroredMargins: false, facingPages: false, gutter: 0, bleed: 0, cropMarks: false, pageNumberStart: 1 };
  style.runningHeaders.enabled = false;
  style.firstPage.showRunningHeader = false;
  style.styles.body.hyphenation = false;
  style.paragraphStyles.items = style.paragraphStyles.items.map(item => ({ ...item, properties: { ...item.properties, hyphenation: false } }));
  const result = structuredClone(BUILTIN_PUBLICATION_PROFILES[0]!);
  result.id = 'omi-pdf-vector-fidelity';
  result.version = '1.0.0';
  result.name = style.name;
  result.description = style.description;
  result.publicationStyle = style;
  result.rules.layout = { ...result.rules.layout, pageSize: 'A4', marginMm: { top: 0, right: 0, bottom: 0, left: 0 } };
  result.rules.sections = { numberingStyle: 'none', maxNumberedDepth: 0 };
  result.rules.metadata.requireContributor = false;
  result.exportStylesheet = createPublisherExportStylesheet('pdf-vector-fixture.css', PDF_VECTOR_FIXTURE_CSS, TIMESTAMP);
  return result;
}

function versioned(current: OmiManuscriptState, original: OmiManuscriptState): OmiManuscript {
  const revisions = [{ id: 'revision-vector-source', state: original, parents: [] as string[], summary: 'A referencia eredeti SVG-forrásai' },
    { id: 'revision-vector-edited', state: current, parents: ['revision-vector-source'], summary: 'Kontúr-, görbe-, szín- és átlátszóság-szerkesztési referencia' }];
  return ensureManuscriptRevisionStateDigests({
    ...current, versioningModelVersion: 'OMI-SPEC-160@0.1.0', headRevisionId: 'revision-vector-edited',
    revisionHistory: { profile: 'core-revision-history', completeness: 'complete',
      rootRevisionId: 'revision-vector-source', headRevisionId: 'revision-vector-edited',
      revisions: revisions.map((revision, index) => ({
        id: revision.id, parentRevisionIds: revision.parents, createdAt: TIMESTAMP, summary: revision.summary,
        changeSet: { id: `changeset-vector-${index}`, summary: revision.summary, createdAt: TIMESTAMP,
          events: index === 0 ? [{ id: 'event-vector-create', operation: 'manuscript.snapshot.create', targetId: current.id,
            path: '/', nextValue: { manuscriptId: current.id, title: current.title }, createdAt: TIMESTAMP }]
            : current.sections.map((section, i) => ({ id: `event-vector-edit-${i}`, operation: 'block.update', targetId: section.blocks[0]!.id,
              previousValue: original.sections[i]!.blocks[0], nextValue: section.blocks[0], createdAt: TIMESTAMP })),
        }, snapshot: { manuscriptId: current.id, state: revision.state },
      })),
    },
  } as OmiManuscript);
}

/** The production container writes creation time. Normalize container-only
 * metadata and ZIP dates for a reviewable fixture, then verify its own import
 * gate. Manuscript snapshots and SVG bytes remain production-generated. */
async function reproducibleContainer(manuscript: OmiManuscript, payloads: Map<string, Uint8Array>): Promise<Uint8Array> {
  const built = await buildOmiContainer(manuscript, async (_owner, id) => payloads.get(id));
  assert.equal(built.validForExport, true, json(built.diagnostics));
  const archive = new OdtZip(Uint8Array.from(built.bytes).buffer);
  const entries = await Promise.all(archive.names().map(async name => ({ name, bytes: await archive.data(name) })));
  const manifest = entries.find(entry => entry.name === 'META-INF/manifest.json')!;
  manifest.bytes = ENCODER.encode(json({ ...JSON.parse(new TextDecoder().decode(manifest.bytes)), createdAt: TIMESTAMP }));
  const checksums = entries.find(entry => entry.name === 'META-INF/checksums.json')!;
  checksums.bytes = ENCODER.encode(json({ algorithm: 'sha256', canonicalization: 'raw-bytes', entries:
    entries.filter(entry => entry !== checksums).map(entry => ({ path: entry.name, algorithm: 'sha256', value: digest(entry.bytes), scope: 'raw-bytes' })),
  }));
  // ZIP uses local calendar fields: an explicit local date is stable across TZs.
  const bytes = createStoreZip(entries, new Date(2026, 11, 14, 12, 0, 0));
  const reopened = await inspectOmiContainer(bytes);
  assert.equal(reopened.validForImport, true, json(reopened.diagnostics));
  assert.equal(reopened.manuscript?.id, manuscript.id);
  assert.equal(reopened.assets.length, payloads.size);
  return bytes;
}

export async function generatePdfVectorFixture(outputDir = resolve(ROOT, 'tests/fixtures/pdf-vector-fidelity')) {
  const fontBytes = fixtureFont();
  const generated = artwork(fontBytes);
  const assets: { path: string; metadata: OmiAsset; bytes: Uint8Array }[] = [];
  const cases: PdfVectorCase[] = [];
  const publicationProfile = profile();
  const state: OmiManuscriptState = {
    schema: 'https://openmanuscript.org/schemas/omi-manuscript-0.3.schema.json', id: 'omi-pdf-vector-fidelity-reference',
    version: '0.1.0-alpha.1', identityModelVersion: 'OMI-SPEC-150@0.1.0', locale: 'hu',
    title: 'PDF-vektorhűségi referencia-kézirat',
    abstract: 'Kilenc elkülönített ábra a betűkontúrok, Bézier-görbék, vágógörbék, alfa- és luminanciamaszkok, csoportos átlátszóság és színátmenetek ellenőrzésére.',
    keywords: ['SVG', 'PDF', 'vektorhűség'], sectionNumberingStyle: 'none', citationStyle: 'apa-7', crossReferenceNumbering: 'document',
    documentStructure: createDocumentStructureProfile('study'), agents: [], contributions: [], tombstones: [], sections: [],
    annotations: [], bibliographicRecords: [], citations: [], citationClusters: [], crossReferences: [], sourceAttributions: [], assets: [],
    publicationProfile: { id: publicationProfile.id, version: publicationProfile.version }, embeddedPublicationProfile: publicationProfile,
    extensions: { [PUBLICATION_TEMPLATE_EXTENSION]: { version: 1, source: 'publication-template', id: publicationProfile.id,
      name: publicationProfile.name, association: 'OMI PDF vector fidelity reference', style: publicationProfile.publicationStyle } },
    createdAt: TIMESTAMP, updatedAt: TIMESTAMP,
  };
  for (const [index, item] of generated.cases.entries()) {
    const pair = [];
    for (const [kind, xml] of [['source', item.source], ['current', item.current]] as const) {
      const bytes = ENCODER.encode(xml);
      inspectSvgImage(bytes);
      const path = `svg/${item.id}${kind === 'source' ? '.source' : ''}.svg`;
      const metadata = await createAssetMetadata(bytes, { id: `asset-${item.id}-${kind}`, mediaType: 'image/svg+xml',
        fileName: path.slice(4), role: 'figure', createdAt: TIMESTAMP });
      const entry = { path, metadata, bytes };
      pair.push(entry);
      assets.push(entry);
      state.assets!.push(metadata);
    }
    const [source, current] = pair;
    assert.notEqual(source!.metadata.checksum.value, current!.metadata.checksum.value, `${item.id} must exercise an actual edit.`);
    const blockId = `vector-${item.id}`;
    const visual: OmiImageBlockData = { kind: 'image', assetId: current!.metadata.id, src: dataUrl(item.current),
      mediaType: 'image/svg+xml', fileName: current!.metadata.fileName, alt: item.title, width: 600, height: 720,
      imageEditing: { version: 1, source: { assetId: source!.metadata.id, mediaType: 'image/svg+xml', fileName: source!.metadata.fileName,
        width: 600, height: 720, dataUrl: dataUrl(item.source) }, recipe: structuredClone(DEFAULT_IMAGE_EDITS),
        renderedAssetId: current!.metadata.id, vector: { version: 1, svg: item.current } },
    };
    state.sections.push({ id: `section-${item.id}`, title: item.title, blocks: [{ id: blockId, type: 'image', content: '', visual }] });
    cases.push({ id: item.id, title: item.title, page: index + 1, block_id: blockId, svg: current!.path, source_svg: source!.path,
      sha256: current!.metadata.checksum.value, source_sha256: source!.metadata.checksum.value,
      svg_view_box: [0, 0, 600, 720], art_box_mm: [25, 52.5, 160, 192], requirements: item.requirements, visual_probes: item.probes, edit: item.edit });
  }
  const original = structuredClone(state);
  original.assets = original.assets!.filter(asset => asset.id.endsWith('-source'));
  for (const section of original.sections) {
    const visual = section.blocks[0]!.visual as OmiImageBlockData;
    const source = visual.imageEditing!.source;
    visual.assetId = source.assetId; visual.src = source.dataUrl!; visual.fileName = source.fileName;
    delete visual.imageEditing;
  }
  const manuscript = versioned(state, original);
  const portable = toPortableOmiManuscript(manuscript);
  const portableJson = json(portable);
  const reopened = parseOmiJson(portableJson);
  assert.equal(reopened.sections.length, 9);
  const payloads = new Map(assets.map(asset => [asset.metadata.id, asset.bytes]));
  const container = await reproducibleContainer(manuscript, payloads);
  for (const asset of assets) await putAssetPayload(manuscript.id, asset.metadata.id, asset.bytes);
  const html = await buildPdfArtifactDocument(manuscript, publicationProfile, 'print', 'publication');
  assert.ok(html.includes('data-omi-print-style'));
  assert.ok(!html.includes('src="media/'), 'Reference HTML must be self-contained.');
  const pressSettings: PrintProductionSettings = { ...defaultPrintProductionSettings(), bleedMm: 0, cropMarks: false };
  const sources = { browser: html,
    local: await buildSelectedPdfSource(manuscript, publicationProfile, 'print', 'publication'),
    press: await buildPressHtml(manuscript, publicationProfile, pressSettings),
  };
  const manifest: PdfVectorManifest = {
    format: 'omi-pdf-vector-fidelity/1', version: 1, title: state.title,
    source_pr: 'https://github.com/open-manuscript-initiative/open-manuscript-studio/pull/1504',
    source_guide: 'docs/image-editing.hu.md', generated_by: 'scripts/generate-pdf-vector-fixture.ts',
    manuscript: 'manuscript.omi.json', container: 'manuscript.omi', reference_html: 'reference.html',
    sources: {
      browser: { file: 'reference.html', builder: 'buildPdfArtifactDocument(manuscript, profile, "print", "publication")', sha256: digest(sources.browser) },
      local: { file: 'local-source.html', builder: 'buildSelectedPdfSource(manuscript, profile, "print", "publication")', sha256: digest(sources.local) },
      press: { file: 'press-source.html', builder: 'buildPressHtml(manuscript, profile, manifest.press_settings)', sha256: digest(sources.press) },
    },
    press_settings: pressSettings,
    page_count: cases.length, page_size_mm: [210, 297],
    coordinate_system: 'SVG coordinates use a top-left origin. art_box_mm is [left, top, width, height] relative to the A4 trim page. PDF points = mm * 72 / 25.4; PDF content streams may use a bottom-left origin.',
    font: { path: 'fonts/omi-vector-fixture.otf', sha256: digest(fontBytes), family: generated.family, license: 'MIT; fonts/LICENSE.txt',
      source: 'Synthetic A/O paths from e2e/svg-image-editing.spec.ts (#1504); encoded with OpenType.js and outlined with src/services/vectorFontOutlineKernel.ts.',
      scope: 'Real static OpenType/CFF contours from a synthetic font. No claim about all fonts, TrueType hinting, variable fonts, ligatures or complex scripts.' },
    visual_scope: 'sRGB compositing and geometry probes over a white page; these are not an ICC/CMYK colour proof or independent PDF/X certification. Object checks and rendered probes are both required. A missing renderer or artifact is unverified, never passed.',
    cases,
  };
  const write = (path: string, bytes: string | Uint8Array) => { const destination = resolve(outputDir, path); mkdirSync(dirname(destination), { recursive: true }); writeFileSync(destination, bytes); };
  for (const asset of assets) write(asset.path, asset.bytes);
  write('fonts/omi-vector-fixture.otf', fontBytes);
  write('fonts/LICENSE.txt', 'Synthetic font and glyph artwork derived from the Open Manuscript Studio browser test fixture. No third-party font data is included.\n\n' + readFileSync(resolve(ROOT, 'LICENSE'), 'utf8'));
  write('manifest.json', json(manifest));
  write('manuscript.omi.json', portableJson);
  write('manuscript.omi', container);
  write('reference.html', html);
  write('local-source.html', sources.local);
  write('press-source.html', sources.press);
  write('reference.css', PDF_VECTOR_FIXTURE_CSS + '\n');
  return { manuscript, manifest, assets, html, sources, pressSettings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const output = resolve(process.argv[2] ?? resolve(ROOT, 'tests/fixtures/pdf-vector-fidelity'));
  const result = await generatePdfVectorFixture(output);
  process.stdout.write(`${result.manifest.page_count} PDF-vector reference pages written to ${output}\n`);
}
