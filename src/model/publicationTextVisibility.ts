import { privateLatexSource } from '../../scripts/code-tools/privateArchive.mjs';
import { normalizeDirectValue, type FormattingMark } from './directFormatting';

/** Shared by the publication projection and computed body text statistics. */
export function hasHiddenTextMark(marks?: readonly FormattingMark[]): boolean {
  return Array.isArray(marks) && marks.some(mark => mark?.type === 'omiHiddenText'
    && normalizeDirectValue('omiHiddenText', mark.attrs?.value) === true);
}

export function isExcludedPublicationCode(node: {
  type?: string;
  attrs?: { omiHideFromPublication?: unknown; omiSourceName?: unknown };
  content?: { text?: string }[];
}): boolean {
  if (node.type !== 'codeBlock') return false;
  if (node.attrs?.omiHideFromPublication === true) return true;
  const source = Array.isArray(node.content) ? node.content.map(child => child?.text ?? '').join('') : '';
  return privateLatexSource(String(node.attrs?.omiSourceName ?? ''), source);
}
