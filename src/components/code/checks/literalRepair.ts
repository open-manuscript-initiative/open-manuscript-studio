import type { Issue } from './protocol';

// Never convert identifiers, formatted strings or zero-padded data such as IDs.
export function literalRepair(source: string, issue: Issue) {
  if (!['pyAssignment', 'pyReturn', 'pyArgument'].includes(issue.rule) || issue.to - issue.from > 100) return;
  const value = source.slice(issue.from, issue.to);
  const expected = issue.detail?.split(' → ')[1];
  let fixed: string | undefined;
  if (expected === 'str' && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) fixed = JSON.stringify(value);
  if (expected === 'float' || expected === 'int') {
    const numeric = /^(['"])(-?(?:0|[1-9]\d*)(?:\.\d+)?)\1$/.exec(value)?.[2];
    if (numeric && (expected === 'float' || !numeric.includes('.'))) fixed = numeric;
  }
  if (fixed) return { before: value, after: fixed, name: value + ' → ' + fixed };
}
