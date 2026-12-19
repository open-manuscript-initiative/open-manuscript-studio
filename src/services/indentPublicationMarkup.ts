// The renderers emit escaped text inside pre/preformat. Adding whitespace even
// before the closing tag would alter the last line of a source listing.
export function indent(value: string, depth: number): string {
  const padding = '  '.repeat(depth);
  let inPre = false;
  return value.split('\n').map(line => {
    const output = !line || inPre ? line : padding + line;
    if (line.includes('<pre') || line.includes('</pre')) {
      for (const tag of line.matchAll(/<\/?pre(?:format)?[ >]/g)) inPre = tag[0][1] !== '/';
    }
    return output;
  }).join('\n');
}
