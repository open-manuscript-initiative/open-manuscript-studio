// Compare document-wide frequencies independently of page boundaries. Keep
// duplicates and punctuation (notably formula operators) and track order too.
export function texTokens(text: string) {
  return text.normalize('NFKC').replace(/\u00ad/g, '').match(/[\p{L}\p{M}\p{N}]+|[^\s]/gu) ?? [];
}

function excess(left: string[], right: string[]) {
  const available = new Map<string, number>();
  for (const token of right) available.set(token, (available.get(token) ?? 0) + 1);
  const sample: string[] = [];
  let count = 0;
  for (const token of left) {
    const n = available.get(token) ?? 0;
    if (n) available.set(token, n - 1);
    else {
      count++;
      if (sample.length < 20) sample.push(token.slice(0, 60));
    }
  }
  return { count, sample };
}

export function compareText(original: string[], studio: string[]) {
  const missing = excess(original, studio), extra = excess(studio, original);
  return { original: original.length, studio: studio.length, missing, extra,
    reordered: !missing.count && !extra.count && original.some((word, i) => studio[i] !== word) };
}

// Opaque white page canvases share a physical scale and top-left origin.
// Slight channel differences from antialiasing are tolerated. Return a
// red overlay on the faint original for the selected diagnostic preview.
export function comparePixels(left: Uint8ClampedArray, right: Uint8ClampedArray) {
  if (!left.length || left.length !== right.length || left.length % 4) throw Error('page buffers');
  const overlay = new Uint8ClampedArray(left.length);
  let changed = 0;
  for (let i = 0; i < left.length; i += 4) {
    const diff = Math.abs(left[i]! - right[i]!) > 16 || Math.abs(left[i + 1]! - right[i + 1]!) > 16 ||
      Math.abs(left[i + 2]! - right[i + 2]!) > 16;
    if (diff) changed++;
    const shade = 180 + left[i]! * 75 / 255;
    overlay[i] = diff ? 200 : shade;
    overlay[i + 1] = diff ? 22 : shade;
    overlay[i + 2] = diff ? 46 : shade;
    overlay[i + 3] = 255;
  }
  return { changed, total: left.length / 4, overlay };
}
