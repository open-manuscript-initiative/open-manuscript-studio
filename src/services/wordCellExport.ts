import { isWordBookmarkName } from '../model/namedAnchors';
import { currentCellFeatures, cellFieldCode, cellReference, type WordCellParagraph, type WordCellControl, type WordCellChart, type CellFeature } from '../model/wordCellContent';
import type { OmiAnnotation, OmiBibliographicRecord } from '../types/omi';
import { textZipEntry, type StoreZipEntry } from './simpleZip';
import { embeddingFormat } from './wordCellMedia';
import { nativeOmml } from './wordEquationExport';
import type { WordImageRegistry } from './wordImageExport';

export interface WordCellOptions {
  /** These payloads are private. Only request them for an editorial copy. */
  includeCellReview?: boolean;
  includeCellObjects?: boolean;
}
export interface CellBoundary {
  offset: number;
  closing: boolean;
  xml: string;
  replaceTo?: number;
  formatting?: string;
}
interface Bookmarks {
  cellBookmark(id: string, block: string, path: string): { name: string; id: number } | undefined;
  cellTarget(name: string): string;
}
const xml = (s: unknown) => typeof s === 'string' ? s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;') : '';
const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const chartNs = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const shapeNs = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape';
const typePrefix = 'application/vnd.openxmlformats-officedocument.';
function controlOpen(c: WordCellControl) {
  let properties = (c.title ? '<w:alias w:val="' + xml(c.title) + '"/>' : '')
    + (c.tag ? '<w:tag w:val="' + xml(c.tag) + '"/>' : '');
  if (c.type === 'checkbox') properties += '<w14:checkbox><w14:checked w14:val="' + (c.checked ? 1 : 0) + '"/></w14:checkbox>';
  else if (c.type === 'date' || c.type === 'text') properties += '<w:' + c.type + '/>';
  else if (c.type === 'comboBox' || c.type === 'dropDownList') {
    properties += '<w:' + c.type + '>' + (Array.isArray(c.choices) ? c.choices.slice(0, 256).map(item =>
      '<w:listItem w:displayText="' + xml(item?.label) + '" w:value="' + xml(item?.value) + '"/>').join('') : '') + '</w:' + c.type + '>';
  }
  return '<w:sdt><w:sdtPr>' + properties + '</w:sdtPr><w:sdtContent>';
}

function chartXml(chart: WordCellChart) {
  const type = chart?.type;
  if (typeof type !== 'string' || !['barChart','pieChart','lineChart','areaChart','scatterChart'].includes(type)
      || !Array.isArray(chart.series) || !chart.series.length || chart.series.length > 64) return;
  const scatter = type === 'scatterChart', pie = type === 'pieChart';
  const points = (values: (string | number)[], numeric: boolean) => {
    const tag = numeric ? 'numLit' : 'strLit';
    return '<c:' + tag + '><c:ptCount val="' + values.length + '"/>' + values.map((value, i) =>
      '<c:pt idx="' + i + '"><c:v>' + xml(String(value)) + '</c:v></c:pt>').join('') + '</c:' + tag + '>';
  };
  // Some readers render an unthemed series as transparent. Provide
  // explicit DrawingML fills and strokes even when no theme is present.
  const palette = ['4263EB', '0B806B', 'BD6B00', 'A1356A', '7950B4', '00788B'];
  const paint = (color: string) => '<a:solidFill><a:srgbClr val="' + color + '"/></a:solidFill>';
  let series = '';
  for (const [i, s] of chart.series.entries()) {
    if (!Array.isArray(s?.values) || !s.values.length || s.values.length > 4096 || !s.values.every(Number.isFinite)
        || !Array.isArray(s.labels) || s.labels.length > 4096 || !s.labels.every(label => typeof label === 'string')) return;
    const labels = s.labels.length ? s.labels : s.values.map((_, n) => String(n + 1));
    if (scatter && !labels.every(label => Number.isFinite(Number(label)))) return;
    const color = typeof s.color === 'string' && /^[a-f0-9]{6}$/i.test(s.color) ? s.color : palette[i % palette.length];
    const style = scatter || type === 'lineChart' ? '<a:ln w="25400">' + paint(color) + '</a:ln>' : paint(color);
    series += '<c:ser><c:idx val="' + i + '"/><c:order val="' + i + '"/><c:tx><c:v>' + xml(s.name) + '</c:v></c:tx>'
      + '<c:spPr>' + style + '</c:spPr>'
      + (pie ? s.values.map((_, n) => '<c:dPt><c:idx val="' + n + '"/><c:spPr>' + paint(palette[n % palette.length]) + '</c:spPr></c:dPt>').join('') : '')
      + (scatter ? '<c:xVal>' : '<c:cat>') + points(labels, scatter) + (scatter ? '</c:xVal><c:yVal>' : '</c:cat><c:val>')
      + points(s.values, true) + (scatter ? '</c:yVal>' : '</c:val>') + '</c:ser>';
  }
  const axis = (id: number, tag: string) => '<c:' + tag + '><c:axId val="' + id + '"/><c:scaling><c:orientation val="minMax"/></c:scaling>'
    + '<c:axPos val="' + (id === 1 ? 'b' : 'l') + '"/><c:crossAx val="' + (3 - id) + '"/></c:' + tag + '>';
  const settings = scatter ? '<c:scatterStyle val="lineMarker"/>' : pie ? '<c:varyColors val="1"/>'
    : type === 'barChart' ? '<c:barDir val="col"/><c:grouping val="clustered"/>' : '<c:grouping val="standard"/>';
  return '<c:chartSpace xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:c="' + chartNs + '"><c:chart><c:plotArea><c:' + type + '>' + settings + series
    + (pie ? '' : '<c:axId val="1"/><c:axId val="2"/>') + '</c:' + type + '>'
    + (pie ? '' : axis(1, scatter ? 'valAx' : 'catAx') + axis(2, 'valAx')) + '</c:plotArea></c:chart></c:chartSpace>';
}

export class WordCellWriter {
  private readonly notes: Map<string, OmiAnnotation>;
  private readonly parts: StoreZipEntry[] = [];
  private readonly cited = new Set<string>();
  private readonly comments: string[] = [];
  private readonly images: WordImageRegistry;
  private readonly bookmarks: Bookmarks;
  private readonly warnings: string[];
  private readonly options: WordCellOptions;
  private readonly written = new Set<string>();
  private types = '';
  private rels = '';
  private drawing = 1000000;
  private revision = 0;
  private remaining = 40 * 1024 * 1024;

  constructor(images: WordImageRegistry, bookmarks: Bookmarks, annotations: OmiAnnotation[], options: WordCellOptions, warnings: string[]) {
    this.images = images;
    this.bookmarks = bookmarks;
    this.notes = new Map(annotations.filter(a => a.wordCellPath && a.visibility === 'editor_only').map(a => [a.id, a]));
    this.options = options;
    this.warnings = warnings;
  }
  private part(entry: StoreZipEntry, kind: string, type: string) {
    const id = 'rIdCell' + (this.parts.length + 1);
    this.parts.push(entry);
    this.types += '<Override PartName="/' + entry.name + '" ContentType="' + typePrefix + type + '"/>';
    this.rels += '<Relationship Id="' + id + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
      + kind + '" Target="' + entry.name.slice(5) + '"/>';
    return id;
  }
  finish(records: OmiBibliographicRecord[]) {
    // Rebuild only cited source records. Never copy arbitrary custom XML.
    const sources: string[] = [];
    for (const record of records) {
      const tag = record.identifiers?.find(item => item.scheme === 'word-source-tag')?.value;
      if (!tag || !this.cited.delete(tag)) continue;
      const field = (name: string, value?: string) => value ? '<b:' + name + '>' + xml(value) + '</b:' + name + '>' : '';
      const authors = (record.contributors ?? []).filter(author => author.role === 'author').map(author =>
        '<b:Person>' + field('Last', author.familyName || author.literalName) + field('First', author.givenName) + '</b:Person>').join('');
      const type = record.type === 'book' ? 'Book' : record.type === 'journal-article' ? 'JournalArticle'
        : record.type === 'book-chapter' ? 'BookSection' : 'Misc';
      sources.push('<b:Source>' + field('Tag', tag) + field('SourceType', type)
        + (authors ? '<b:Author><b:Author><b:NameList>' + authors + '</b:NameList></b:Author></b:Author>' : '')
        + field('Title', record.title) + field('Year', record.issued) + field('JournalName', record.containerTitle)
        + field('Publisher', record.publisher) + field('City', record.place) + field('Volume', record.volume)
        + field('Issue', record.issue) + field('Pages', record.pages)
        + field('StandardNumber', record.identifiers.find(item => item.scheme === 'isbn')?.value) + '</b:Source>');
    }
    if (sources.length) {
      const ns = 'http://schemas.openxmlformats.org/officeDocument/2006/bibliography';
      const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
      this.parts.push(textZipEntry('customXml/item1.xml', '<b:Sources xmlns:b="' + ns + '">' + sources.join('') + '</b:Sources>'),
        textZipEntry('customXml/itemProps1.xml', '<ds:datastoreItem xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"'
          + ' ds:itemID="{61580FD7-56AC-4B44-8F8A-063E76A38364}"><ds:schemaRefs><ds:schemaRef ds:uri="' + ns + '"/></ds:schemaRefs></ds:datastoreItem>'),
        textZipEntry('customXml/_rels/item1.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
          + '<Relationship Id="rId1" Type="' + rel + 'customXmlProps" Target="itemProps1.xml"/></Relationships>'));
      this.types += '<Override PartName="/customXml/itemProps1.xml" ContentType="' + typePrefix + 'customXmlProperties+xml"/>';
      this.rels += '<Relationship Id="rIdCellSources" Type="' + rel + 'customXml" Target="../customXml/item1.xml"/>';
    }
    if (this.comments.length) this.part(textZipEntry('word/comments.xml', '<w:comments xmlns:w="' + w + '">'
      + this.comments.join('') + '</w:comments>'), 'comments', 'wordprocessingml.comments+xml');
    return { entries: this.parts, types: this.types, rels: this.rels };
  }
  private graphic(uri: string, inner: string, width: number, height: number) {
    const id = ++this.drawing;
    const dim = (px: number) => Number.isFinite(px) ? Math.min(2048, Math.max(1, Math.round(px))) * 9525 : 914400;
    return '<w:r><w:drawing xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"'
      + ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><wp:inline><wp:extent cx="' + dim(width) + '" cy="' + dim(height)
      + '"/><wp:docPr id="' + id + '" name="Drawing ' + id + '"/><a:graphic><a:graphicData uri="' + uri + '">'
      + inner + '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  }
  private picture(src: string, alt: string, width: number, height: number) {
    if (typeof src !== 'string' || !/^data:image\/(?:jpeg|png|gif);base64,/.test(src)) return;
    return this.images.render({ kind: 'image', src, alt: typeof alt === 'string' ? alt : '', width, height,
      mediaType: src.substring(5, src.indexOf(';')) })?.slice(5, -6);
  }
  private embedded(item: Extract<CellFeature, {kind: 'embedding'}>, note?: OmiAnnotation) {
    const attachment = note?.wordCellAttachment;
    if (this.options.includeCellObjects === true && attachment && typeof attachment.data === 'string'
        && attachment.data.length <= Math.ceil(Math.min(this.remaining, 16 * 1024 * 1024) / 3) * 4) {
      let bytes: Uint8Array | undefined;
      try { bytes = Uint8Array.from(atob(attachment.data), ch => ch.charCodeAt(0)); } catch { /* use preview */ }
      if (bytes && bytes.length <= this.remaining && (attachment.format === 'xlsx' || attachment.format === 'bin')
          && embeddingFormat(bytes) === attachment.format) {
        this.remaining -= bytes.length;
        const workbook = attachment.format === 'xlsx';
        const id = this.part({ name: 'word/embeddings/omi-cell-' + this.parts.length + '.' + attachment.format, bytes },
          workbook ? 'package' : 'oleObject', workbook ? 'spreadsheetml.sheet' : 'oleObject');
        return '<w:r><w:object xmlns:o="urn:schemas-microsoft-com:office:office"><o:OLEObject Type="Embed" ProgID="'
          + (workbook ? 'Excel.Sheet.12' : 'Package') + '" DrawAspect="Icon" r:id="' + id + '"/></w:object></w:r>';
      }
    }
    this.warnings.push('Embedded cell object omitted from this copy. Its preview or text label was retained.');
    return item.preview ? this.picture(item.preview, 'Embedded object', 160, 90) : undefined;
  }

  events(source: WordCellParagraph, text: string, block: string, path: string,
    scheduleEnd?: (through: { paragraphs: number; offset: number; text: string }) => boolean) {
    const events: CellBoundary[] = [];
    const items = currentCellFeatures(source, text).sort((a, b) => a.start - b.start || b.end - a.end);
    if (items.length !== source.features?.length) this.warnings.push('Stale Word cell ranges were omitted after editing.');
    const ends: number[] = [];
    let consumed = 0;
    for (const item of items) {
      const { start, end } = item;
      if (start < consumed) continue;
      while (ends.length && ends[ends.length - 1]! <= start) ends.pop();
      const push = (value: string) => events.push({ offset: start, closing: false, xml: value });
      const wrap = (open: string, close: string, marker = false) => {
        if (start === end) { push(open + close); return; }
        if (!marker) {
          if (ends.length && ends[ends.length - 1]! < end) { this.warnings.push('Overlapping Word cell wrappers omitted.'); return; }
          ends.push(end);
        }
        push(open);
        events.unshift({ offset: end, closing: true, xml: close });
      };
      const replace = (value?: string) => {
        if (!value || text.slice(start, end).includes('\uFFFC')) return;
        events.push({ offset: start, closing: false, xml: value, replaceTo: end });
        consumed = end;
      };
      const annotation = (id: string) => {
        const a = this.notes.get(id);
        return a?.targetBlockId === block && a.wordCellPath === path ? a : undefined;
      };
      switch (item.kind) {
        case 'bookmark': {
          const anchor = this.bookmarks.cellBookmark(item.id, block, path);
          if (!anchor || this.written.has(item.id)) break;
          this.written.add(item.id);
          wrap('<w:bookmarkStart w:id="' + anchor.id + '" w:name="' + xml(anchor.name) + '"/>',
            '<w:bookmarkEnd w:id="' + anchor.id + '"/>', true);
          break;
        }
        case 'link':
          if (isWordBookmarkName(item.name)) wrap('<w:hyperlink w:anchor="' + xml(this.bookmarks.cellTarget(item.name)) + '">', '</w:hyperlink>');
          break;
        case 'control':
          if (item.control) wrap(controlOpen(item.control), '</w:sdtContent></w:sdt>');
          break;
        case 'field': {
          let code = cellFieldCode(item.code);
          if (!code) break;
          if (item.through) {
            if (/^(TOC|INDEX)\b/i.test(code) && scheduleEnd?.(item.through)) {
              push('<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve"> '
                + xml(code) + ' </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>');
            } else this.warnings.push('A generated list in a changed table cell retained its visible text.');
            break;
          }
          if (/^CITATION /i.test(code)) {
            for (const match of code.matchAll(/(?:^CITATION| \\m) "?([\p{L}\p{N}_.:-]+)/giu)) this.cited.add(match[1]);
          }
          const ref = cellReference(code);
          if (ref) code = ref.kind + ' ' + this.bookmarks.cellTarget(ref.name) + (ref.switches ?? '');
          wrap('<w:fldSimple w:instr=" ' + xml(code) + ' " w:dirty="true">', '</w:fldSimple>');
          break;
        }
        case 'review': {
          const note = annotation(item.id);
          if (!note || this.options.includeCellReview !== true) break;
          if (note.type === 'comment') {
            const id = this.comments.length;
            this.comments.push('<w:comment w:id="' + id + '" w:author="Reviewer"><w:p><w:r><w:t xml:space="preserve">'
              + xml(note.body) + '</w:t></w:r></w:p></w:comment>');
            wrap('<w:commentRangeStart w:id="' + id + '"/>', '<w:commentRangeEnd w:id="' + id
              + '"/><w:r><w:commentReference w:id="' + id + '"/></w:r>', true);
            break;
          }
          const change = note.wordCellChange;
          if (!change) break;
          const tag = change.kind;
          const props = ' w:id="' + (++this.revision) + '" w:author="Editor"';
          if (tag === 'del' || tag === 'moveFrom') {
            const t = tag === 'del' ? 'delText' : 't';
            push('<w:' + tag + props + '><w:r><w:' + t + ' xml:space="preserve">' + xml(note.body) + '</w:' + t + '></w:r></w:' + tag + '>');
          } else if (tag === 'ins' || tag === 'moveTo') wrap('<w:' + tag + props + '>', '</w:' + tag + '>');
          else if (tag === 'rPrChange' && end > start) {
            const previous = Array.isArray(change.previous) ? change.previous.filter(key => ['b','i','u','strike','smallCaps'].includes(key))
              .map(key => key === 'u' ? '<w:u w:val="single"/>' : '<w:' + key + '/>').join('') : '';
            events.push({ offset: start, closing: false, xml: '', formatting: '<w:rPrChange' + props + '><w:rPr>' + previous + '</w:rPr></w:rPrChange>' });
            events.unshift({ offset: end, closing: true, xml: '', formatting: '' });
          }
          break;
        }
        case 'math': replace(nativeOmml(item.omml)); break;
        case 'picture': replace(this.picture(item.src, item.alt, item.width, item.height)); break;
        case 'embedding': replace(this.embedded(item, annotation(item.id))); break;
        case 'chart': {
          const data = chartXml(item.chart);
          if (!data) break;
          const id = this.part(textZipEntry('word/charts/cell-' + this.parts.length + '.xml', data), 'chart', 'drawingml.chart+xml');
          replace(this.graphic(chartNs, '<c:chart xmlns:c="' + chartNs + '" r:id="' + id + '"/>', 240, 150));
          break;
        }
        case 'shape': {
          const preset = typeof item.shape === 'string' && /^[a-zA-Z][a-zA-Z0-9]{0,48}$/.test(item.shape) ? item.shape : 'rect';
          const color = typeof item.color === 'string' && /^[0-9a-f]{6}$/i.test(item.color) ? item.color : 'DDDDDD';
          replace(this.graphic(shapeNs, '<wps:wsp xmlns:wps="' + shapeNs + '"><wps:cNvSpPr/><wps:spPr><a:prstGeom prst="'
            + preset + '"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="' + color + '"/></a:solidFill></wps:spPr>'
            + '<wps:txbx><w:txbxContent><w:p><w:r><w:t>' + xml(item.label) + '</w:t></w:r></w:p></w:txbxContent></wps:txbx>'
            + '<wps:bodyPr/></wps:wsp>', item.width, item.height));
          break;
        }
      }
    }
    return events;
  }
}
