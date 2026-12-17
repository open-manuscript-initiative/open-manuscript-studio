/** Only explicit Word page breaks carry pagination intent. A cached
 * lastRenderedPageBreak is a layout hint, never a manual break. */
export function wordBreakNode(type?: string) {
  return type === 'page'
    ? { type: 'hardBreak', attrs: { omiBreakType: 'page' } }
    : { type: 'hardBreak' };
}

export function wordHeadingLabel(nodes: readonly { type: string; text?: string }[]): string {
  return nodes.map(node => node.type === 'hardBreak' ? ' ' : node.text ?? '').join('').replace(/\s+/g, ' ').trim();
}
