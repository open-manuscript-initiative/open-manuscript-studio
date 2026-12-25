// The bridge returns only bounded module names, never a program log. Check
// again in Studio before using a sample as a virtual project lookup key.
export const importLanguages = [
  'javascript', 'typescript', 'jsx', 'tsx', 'python', 'c', 'cpp', 'rust', 'go',
  'java', 'csharp', 'ruby', 'php', 'lua', 'r', 'julia', 'shell', 'powershell', 'sql',
];

export function importName(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 255 &&
    value.trim() === value && !value.startsWith('/') && !value.includes('//') &&
    /^[\p{L}\p{M}\p{N}_.@+ /$-]+$/u.test(value);
}
