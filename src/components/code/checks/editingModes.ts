import type { CodeLanguage } from '../../../model/codeFiles';
import { scripts } from './project';

export const projectModes: CodeLanguage[] = [
  'c', 'cpp', 'csharp', 'java', 'go', 'rust', 'php', 'shell', 'powershell', 'ruby', 'r', 'julia', 'lua', 'sql',
];
export const canRefactor = (language: CodeLanguage) => scripts.includes(language) || language === 'python';
export const canFix = (language: CodeLanguage) => canRefactor(language) || projectModes.includes(language);
