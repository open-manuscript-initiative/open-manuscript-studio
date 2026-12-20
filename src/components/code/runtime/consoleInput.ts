export type RunInput = { args: string[]; stdin: string; interactive: boolean };
export type Ask = (output: string, prompt: string) => Promise<string | null>;
export type Question = { output: string; prompt: string; answer: (text: string | null) => void };

export const maxLine = 4096;
export const maxInput = 16384;
export function validInput(value: unknown): value is RunInput {
  if (!value || typeof value !== 'object') return false;
  const { args, stdin, interactive } = value as RunInput;
  return Array.isArray(args) && args.length <= 64 && args.every(a => typeof a === 'string' && !a.includes('\0')) &&
    typeof stdin === 'string' && !stdin.includes('\0') && stdin.length <= maxInput &&
    JSON.stringify(args).length <= maxInput && typeof interactive === 'boolean';
}

export function canAsk(language: string) {
  return language === 'javascript' || language === 'typescript' ||
    (['python', 'lua'].includes(language) && 'Suspending' in WebAssembly && 'promising' in WebAssembly);
}
