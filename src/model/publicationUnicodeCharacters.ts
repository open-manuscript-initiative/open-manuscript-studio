/** Unicode text insertion, independent of font-specific glyph indices.
 * Reject controls, surrogates, unassigned values and invisible format controls
 * for custom input; explicitly curated spacing characters remain available. */
export function publicationUnicodeCharacter(input: string): string | undefined {
  const match = /^(?:U\+)?([0-9a-f]{1,6})$/i.exec(input.trim());
  if (!match) return undefined;
  const code = Number.parseInt(match[1]!, 16);
  if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return undefined;
  const value = String.fromCodePoint(code);
  if (/[\p{Cc}\p{Cf}\p{Cn}\p{Co}\p{Zl}\p{Zp}]/u.test(value)) return undefined;
  return value;
}

export const publicationCharacterGroups = [
  { id: 'punctuation', codes: [0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x201e, 0x00ab, 0x00bb, 0x2026, 0x2020, 0x2021, 0x00a7, 0x00b6] },
  { id: 'spacing', codes: [0x00a0, 0x202f, 0x2002, 0x2003, 0x2009, 0x2007] },
  { id: 'science', codes: [0x00b1, 0x00d7, 0x00f7, 0x2212, 0x2260, 0x2264, 0x2265, 0x221e, 0x2032, 0x2033, 0x00b0, 0x00b5, 0x03b1, 0x03b2, 0x03b3, 0x03c0, 0x03a3, 0x03a9] },
] as const;

export function publicationCodePointLabel(code: number): string {
  return 'U+' + code.toString(16).toUpperCase().padStart(4, '0');
}
