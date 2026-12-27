/** Only explicit Word page breaks carry pagination intent. A cached
 * lastRenderedPageBreak is a layout hint, never a manual break. */
export function wordBreakNode(type?: string) {
  return type === 'page'
    ? { type: 'hardBreak', attrs: { omiBreakType: 'page' } }
    : { type: 'hardBreak' };
}

export function wordHeadingLabel(nodes: readonly { type: string; text?: string; attrs?: Record<string, unknown> }[]): string {
  return nodes.map(node => {
    if (node.type === 'hardBreak') return ' ';
    if (node.type === 'omiCrossReference' && typeof node.attrs?.label === 'string') return node.attrs.label;
    return node.text ?? '';
  }).join('').replace(/\s+/g, ' ').trim();
}
