/** Keep generated fields inside a table out of body-level TOC/index discovery. */
export function wordTableRegions(xml: string) {
  const regions: Array<{ start: number; end: number }> = [];
  let depth = 0, start = 0;
  for (const tag of xml.matchAll(/<\/?w:tbl\b[^>]*>/gi)) {
    if (tag[0].endsWith('/>')) continue;
    if (!tag[0].startsWith('</')) {
      if (depth++ === 0) start = tag.index;
    } else if (depth) {
      depth--;
      if (!depth) regions.push({ start, end: tag.index + tag[0].length });
    }
  }
  return regions;
}

export function outsideWordTables(xml: string) {
  let offset = 0, body = '';
  for (const { start, end } of wordTableRegions(xml)) {
    body += xml.slice(offset, start);
    offset = end;
  }
  return body + xml.slice(offset);
}
