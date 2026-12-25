import { renameSymbol, type RenamePlan } from './symbolRename';
import { hitLimit, type SearchReport } from '../../../model/projectSearch';
import { signatureList, maxSignatures, type SymbolRequest, type Suggestions, type Help } from './symbols';
import { fileIndex, fits, isTyped, withinBudget, type FileReport, type ProjectInput } from './project';
import ts from 'typescript';
import { issueLimit, type CheckInput, type Report, type TypeRule } from './protocol';

import { scriptKey } from '../../../model/codeFiles';
const namesByLanguage = { javascript: 'js', typescript: 'ts', jsx: 'jsx', tsx: 'tsx' };
const runtime = [
  'declare const console: { log(...args: unknown[]): void; info(...args: unknown[]): void;',
  '  warn(...args: unknown[]): void; error(...args: unknown[]): void; debug(...args: unknown[]): void;',
  '  plot(expressions: string | string[], xMin?: number, xMax?: number, options?: { yMin?: number; yMax?: number;',
  '    xLabel?: string; yLabel?: string; title?: string; caption?: string }): void;',
  '  table(cells: unknown): void; chart(kind: string, cells: unknown, title?: string): void };',
  'declare const scriptArgs: string[];',
  'declare function readline(message?: string): string | null;',
  'declare function prompt(message?: string): string | null;',
  'declare function print(...args: unknown[]): void;',
  'declare namespace JSX { interface Element {} interface IntrinsicElements { [tag: string]: any } }',
].join('\n');

function ruleFor(code: number, token: string): TypeRule {
  switch (code) {
    case 2322: case 2345: case 2352: case 2362: case 2363: case 2365: case 2741: return 'typeMismatch';
    case 2339: case 2551: case 2353: return 'property';
    case 2591: return /^['"]node:/.test(token) ? 'external' : 'unknownName';
    case 2304: case 2552: case 2580: case 2584: return 'unknownName';
    case 2554: case 2555: case 2575: case 2769: return 'arguments';
    case 2531: case 2532: case 2533: case 18047: case 18048: case 18049: return 'nullish';
    case 2307: case 2792: case 2688: case 6053: case 2882: return 'external';
    default: return 'typeOther';
  }
}

// Every compiler read is a lookup in this worker's fixed memory map.
// Only explicitly indexed project imports may resolve. Never emit or execute code.
export function createTypeCheck(declarations: Record<string, string>) {
  const libs = new Map<string, ts.SourceFile>();
  for (const [path, text] of Object.entries(declarations)) {
    const name = path.split('/').pop()!;
    if (!name.endsWith('.full.d.ts')) libs.set(name, ts.createSourceFile(name, text, ts.ScriptTarget.ES2022, true));
  }
  if (!libs.has('lib.es5.d.ts') || !libs.has('lib.es2022.d.ts')) throw new Error('Missing standard declarations');
  libs.set('studio.d.ts', ts.createSourceFile('studio.d.ts', runtime, ts.ScriptTarget.ES2022, true));

  function prepare(files: ProjectInput['files'], standalone = false) {
    if (!withinBudget(files)) throw new RangeError();
    const index = fileIndex(files);
    const entries = new Map<string, string>();
    const paths = files.map(({ language, source }, i) => {
      if ((!Object.hasOwn(namesByLanguage, language) && language !== 'json') || !fits(source)) return;
      const suffix = language === 'json' ? 'json' : namesByLanguage[language as keyof typeof namesByLanguage];
      const path = 'unit' + i + '.' + suffix;
      entries.set(path, source);
      return path;
    });
    const parsed = new Map<string, ts.SourceFile>();
    const host: ts.CompilerHost = {
      getSourceFile: (path, options) => {
        const source = entries.get(path);
        if (source === undefined) return libs.get(path);
        if (!parsed.has(path)) parsed.set(path, ts.createSourceFile(path, source, options, true));
        return parsed.get(path);
      },
      fileExists: path => entries.has(path) || libs.has(path),
      readFile: path => entries.get(path) ?? libs.get(path)?.text,
      getDefaultLibFileName: () => 'lib.es2022.d.ts', getCurrentDirectory: () => '/',
      getCanonicalFileName: path => path, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n',
      resolveModuleNames: (modules, from) => modules.map(specifier => {
        const importer = files[paths.indexOf(from.replace(/^\//, ''))];
        const key = importer && scriptKey(importer.name, specifier);
        const matches = standalone || !key ? [] : index.script(key);
        const resolvedFileName = matches.length === 1 && paths[matches[0]!];
        return resolvedFileName ? { resolvedFileName, isExternalLibraryImport: false } : undefined;
      }),
      resolveTypeReferenceDirectives: refs => refs.map(() => undefined),
      writeFile: () => { throw new Error('Unexpected compiler output'); },
    };
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      noEmit: true, noResolve: true, noLib: true, types: [], skipLibCheck: true, strict: true,
      allowJs: true, checkJs: true, allowImportingTsExtensions: true, resolveJsonModule: true,
      jsx: ts.JsxEmit.Preserve, moduleDetection: ts.ModuleDetectionKind.Force,
    };
    return { names: [...entries.keys(), ...libs.keys()], paths, options, host };
  }

  function languageService(files: ProjectInput['files']) {
    const { names, paths, options, host } = prepare(files);
    const path = paths[0];
    if (!path ||
        files.some((file, i) => Object.hasOwn(namesByLanguage, file.language) && !paths[i])) throw new RangeError();
    // Same closed, in-memory compiler host as the type checker. No automatic
    // package discovery or edits from completion entries.
    const service = ts.createLanguageService({
      getCurrentDirectory: host.getCurrentDirectory, getDefaultLibFileName: host.getDefaultLibFileName,
      readFile: host.readFile, fileExists: host.fileExists, resolveModuleNames: host.resolveModuleNames,
      resolveTypeReferenceDirectives: host.resolveTypeReferenceDirectives, getCompilationSettings: () => options, getScriptFileNames: () => names,
      getScriptVersion: () => '1', getScriptSnapshot: name => {
        const source = host.readFile(name);
        return source === undefined ? undefined : ts.ScriptSnapshot.fromString(source);
      },
    });
    return { paths, service };
  }

  function symbols(request: SymbolRequest): SearchReport | Suggestions | RenamePlan | Help | undefined {
    const { files, position, mode } = request;
    if (position < 0 || position > files[0]!.source.length) throw new RangeError();
    const { paths, service } = languageService(files);
    const path = paths[0]!;
    try {
      if (mode === 'rename') return renameSymbol(files, { paths, service }, position, request.next, languageService);
      if (mode === 'info' || mode === 'signature') {
        const info = mode === 'info' ? service.getQuickInfoAtPosition(path, position) : undefined;
        if (mode === 'info' && !info) return;
        // Only ask for overloads at this exact call. Asking at the pointer
        // inside another argument list would return the enclosing function.
        let at = position;
        if (info) {
          const end = info.textSpan.start + info.textSpan.length;
          const open = /^\s*\(/.exec(files[0]!.source.slice(end, end + 128));
          at = open ? end + open[0].length : -1;
        }
        const result = at < 0 ? undefined : service.getSignatureHelpItems(path, at, undefined);
        if (info && (!result || result.items.length < 2)) {
          const definitions = service.getDefinitionAtPosition(path, position);
          const def = definitions?.length === 1 ? definitions[0] : undefined;
          const index = def ? paths.indexOf(def.fileName.replace(/^\//, '')) : -1;
          return { hint: { prefix: ts.displayPartsToString(info.displayParts).slice(0, 2048), parameters: [], suffix: '',
            ...(def && index >= 0 && { origin: { index, from: def.textSpan.start } }),
            active: -1, documentation: ts.displayPartsToString(info.documentation).slice(0, 2048) } };
        }
        const item = result?.items[result.selectedItemIndex];
        if (!result || !item) return;
        const ordered = [item, ...result.items.filter(candidate => candidate !== item)];
        return signatureList(ordered.slice(0, maxSignatures).map(signature => {
          const index = info ? -1 : result.argumentIndex;
          const active = index < signature.parameters.length ? index : signature.isVariadic ? signature.parameters.length - 1 : -1;
          const docs = [signature.documentation, signature.parameters[active]?.documentation].map(d => ts.displayPartsToString(d));
          return { prefix: ts.displayPartsToString(signature.prefixDisplayParts), suffix: ts.displayPartsToString(signature.suffixDisplayParts),
            parameters: signature.parameters.map(p => ts.displayPartsToString(p.displayParts)), active,
            documentation: docs.filter(Boolean).join('\n').slice(0, 2048) };
        }));
      }
      if (mode === 'complete') {
        const result = service.getCompletionsAtPosition(path, position, { includeCompletionsForModuleExports: false });
        const prefix = files[0]!.source.slice(Math.max(0, position - 128), position).match(/[\p{ID_Continue}$]*$/u)![0].toLowerCase();
        const names = (result?.entries ?? []).filter(entry => !entry.hasAction && !entry.source &&
          entry.name.length <= 128 && /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(entry.name) &&
          entry.name.toLowerCase().startsWith(prefix)).slice(0, hitLimit).map(entry => entry.name);
        return { names };
      }
      const spans = mode === 'definition' ? service.getDefinitionAtPosition(path, position)
        : service.getReferencesAtPosition(path, position);
      const report: SearchReport = { hits: [], truncated: false };
      for (const { fileName, textSpan } of spans ?? []) {
        const index = paths.indexOf(fileName.replace(/^\//, ''));
        if (index < 0) continue;
        if (report.hits.length === hitLimit) { report.truncated = true; break; }
        report.hits.push({ index, from: textSpan.start, to: textSpan.start + textSpan.length });
      }
      return report;
    } finally { service.dispose(); }
  }

  function project(input: ProjectInput, standalone = false): FileReport[] {
    const { files } = input;
    const { names, paths, options, host } = prepare(files, standalone);
    const program = ts.createProgram(names, options, host);
    return files.map((item, i) => {
      const report: FileReport = { issues: [], truncated: false, links: [], locations: [] };
      const path = paths[i];
      if (!path || item.language === 'json') return report;
      const file = program.getSourceFile(path);
      if (!file) throw new Error('Missing source file');
      const js = item.language === 'javascript' || item.language === 'jsx';
      const typed = isTyped(item, input);
      for (const diagnostic of program.getSemanticDiagnostics(file)) {
        if (diagnostic.file !== file || diagnostic.start == null || diagnostic.category !== ts.DiagnosticCategory.Error) continue;
        const { code, start, length, messageText } = diagnostic;
        // Keep module contract errors even with optional expression checking off.
        if (!typed && ![1192, 2305, 2459, 2460, 2613, 2614, 2724].includes(code)) continue;
        if (js && [7005, 7006, 7019, 7031, 7034].includes(code)) continue;
        const to = start + (length ?? 0);
        const rule = ruleFor(code, item.source.slice(start, to));
        if (!standalone && rule === 'external' && code !== 2688 && code !== 6053) continue;
        if (report.issues.length === issueLimit) { report.truncated = true; break; }
        // Installing typings on the device cannot affect this in-memory host.
        const text = ts.flattenDiagnosticMessageText(messageText, ' ').split(' Do you need to install type definitions')[0]!;
        const detail = text.slice(0, 640).replace(/\.\/unit(\d+)\.[a-z]+/g,
          (match, id) => files[Number(id)] ? './' + files[Number(id)]!.name.slice(0, 160) : match).replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 320);
        report.issues.push({ rule, code, from: start, to, detail });
      }
      return report;
    });
  }

  function check(input: CheckInput): Report {
    if (!Object.hasOwn(namesByLanguage, input.language) || !fits(input.source)) throw new RangeError();
    const { issues, truncated } = project({ files: [{ ...input, name: 'source' }], typed: true, js: true }, true)[0]!;
    return { issues, truncated };
  }
  return Object.assign(check, { project, symbols });
}
