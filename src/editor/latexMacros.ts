import { declaration, definitionLimit, group, MacroLimit, readArguments, readDefinition, skip, type Definition } from './latexMacroSyntax';
import { macroRuntime, setupEnd } from './latexMacroRuntime';

export { group, MacroLimit } from './latexMacroSyntax';

// Use a same-length scan buffer. Definitions inside comments, verbatim
// regions and other definitions are not visible at the document level.
function maskComments(source: string, hideCode = false) {
  const lex = /\\begin\{(verbatim\*?|lstlisting|minted)\}[\s\S]*?(?:\\end\{\1\}|$)|\\verb\*?([^\sA-Za-z])[^\n]*?(?:\2|(?=\n|$))|\\[\\%{}]|%[^\r\n]*/g;
  const mask = (part: string) => part.replace(/[^\r\n]/g, ' ');
  return source.replace(lex, part => part[0] === '%' || (hideCode && part.length > 2) ? mask(part) : part);
}

export type SourceDirective = { from: number; to: number; command: string; value: string };

// Collect dependencies with the declaration scanner so comments, inactive
// branches, macro bodies, verbatim text and local scopes all stay opaque.
export function scanLatex(source: string, directives?: SourceDirective[]) {
  const visible = maskComments(source);
  const view = maskComments(source, true);
  const opaque = new Map<number, number>();
  let branch = 0;
  const definitions: Definition[] = [];
  const tokens = /\\([\p{L}@]+|.)|[{}]/gu;
  let token, depth = 0, from = 0, to = view.length, found = false;
  let attempts = 0, conditional = 0, local = 0;
  const setup: Definition[] = [];
  const builders = new Map<string, Definition>();
  function record(start: number, end: number) {
    if (setup.length >= 4096) throw new MacroLimit();
    setup.push({ kind: 'setup', name: '', from: start, to: end, macro: { args: [], body: visible.slice(start, end) } });
  }
  while ((token = tokens.exec(view))) {
    if (token[0] === '{') depth++;
    else if (token[0] === '}') depth = Math.max(0, depth - 1);
    if (depth || !token[1]) continue;
    if (token[1] === 'newif' || (!local && !conditional && !found)) {
      try {
        const end = setupEnd(view, token[1], tokens.lastIndex);
        if (end !== undefined) {
          if (!local && !conditional) record(token.index, end);
          tokens.lastIndex = end;
          continue;
        }
      } catch (e) { if (e instanceof MacroLimit) throw e; }
    }
    if (/^if[A-Za-z@]*$/.test(token[1]) && !['iff', 'ifthenelse'].includes(token[1])) {
      if (!conditional) branch = token.index;
      conditional++;
      continue;
    }
    if (token[1] === 'fi') {
      if (conditional) {
        conditional--;
        if (!conditional) {
          opaque.set(branch, tokens.lastIndex);
          if (!found && !local) record(branch, tokens.lastIndex);
        }
      }
      continue;
    }
    if (conditional) continue;
    if (token[1] === 'begin' && view.startsWith('{document}', tokens.lastIndex)) {
      if (!found) { from = tokens.lastIndex + 10; found = true; }
    } else if (token[1] === 'end' && view.startsWith('{document}', tokens.lastIndex)) {
      to = token.index; break;
    } else if (token[1] === 'begin' || token[1] === 'begingroup') local++;
    else if (token[1] === 'end' || token[1] === 'endgroup') local = Math.max(0, local - 1);
    else if (!local && directives && /^(?:input|include|includeonly|usepackage|RequirePackage|documentclass|LoadClass|endinput|bibliography|addbibresource)$/.test(token[1])) {
      if (directives.length >= 2048) throw new MacroLimit();
      const name = token[1];
      if (name === 'endinput') {
        directives.push({ from: token.index, to: tokens.lastIndex, value: '', command: name });
        break;
      }
      let pos = skip(view, tokens.lastIndex);
      try {
        if (view[pos] === '[') pos = group(view, pos, '[').to;
        const bare = name === 'input' && view[pos] !== '{' ? /^[\p{L}\p{N}_./-]+(?=\s|$)/u.exec(view.slice(pos, pos + 257)) : null;
        const arg = bare ? { value: bare[0], to: pos + bare[0].length } : group(view, pos);
        directives.push({ from: token.index, to: arg.to, command: name, value: arg.value.trim() });
        tokens.lastIndex = arg.to;
      } catch (e) {
        if (e instanceof MacroLimit) throw e;
        directives.push({ from: token.index, to: tokens.lastIndex, value: '', command: name });
      }
    } else if (!local && declaration.test(token[1])) {
      if (++attempts > definitionLimit) throw new MacroLimit();
      try {
        const def = readDefinition(visible, token.index, token[1], source);
        definitions.push(def); tokens.lastIndex = def.to;
        if (!found && /\\(?:[egx]?def|let|(?:re)?newcommand|expandafter|newif|(?:set|step|addto|new)counter)\b/.test(def.macro.body)) {
          builders.set(def.name, def);
        } else builders.delete(def.name);
      } catch (e) {
        if (e instanceof MacroLimit) throw e;
        // An incomplete declaration must not consume the next paragraph.
      }
    } else if (!found && !local && builders.has(token[1])) {
      const builder = builders.get(token[1])!;
      try {
        const { to } = readArguments(visible, tokens.lastIndex, builder.macro, token[1]);
        record(token.index, to);
        tokens.lastIndex = to;
      } catch (e) { if (e instanceof MacroLimit) throw e; }
    }
  }
  if (conditional) opaque.set(branch, to);
  return { visible, masked: view, definitions, setup, from, to, opaque };
}

export function latexContext(source: string) {
  const { visible, definitions, setup, from, to, opaque } = scanLatex(source);
  // Only process preamble actions here. Body actions belong to their exact
  // occurrence, including repeated uses of the same input file.
  const entries = definitions.concat(setup.filter(d => d.to <= from)).sort((a, b) => a.from - b.from);
  const runtime = macroRuntime(definitions.length);
  const blockNames = new Set(definitions.filter(def =>
    /^\\(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph|begin)\b/.test(def.macro.body.trimStart())).map(def => def.name));
  let next = 0;
  function advance(position: number) {
    while (next < entries.length && entries[next]!.to <= position) runtime.install(entries[next++]!);
  }
  return {
    ...runtime, visible, definitions, from, to, opaque, advance, maskComments,
    isBlock: (name: string) => blockNames.has(name),
  };
}
