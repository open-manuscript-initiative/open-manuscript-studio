import type { Plugin } from 'prettier';
import type { FormatJob } from './format';
import { fits } from './project';

// Fixed bundled parsers only. Never load a project's configuration, plugins
// or source as executable modules. Skip formatting embedded languages.
async function formatOne({ source, language, indent }: FormatJob) {
  const tabs = indent === '\t';
  const width = tabs ? 4 : indent.length;
  if (language === 'c' || language === 'cpp' || language === 'java' || language === 'csharp') {
    const clang = await import('@wasm-fmt/clang-format/web');
    const { default: wasm } = await import('@wasm-fmt/clang-format/wasm?url');
    await clang.default(wasm);
    const filename = { c: 'main.c', cpp: 'main.cpp', java: 'Main.java', csharp: 'Main.cs' }[language];
    // Include order, literal contents and documentation are not style choices.
    const style = '{BasedOnStyle: LLVM, SortIncludes: Never, SortUsingDeclarations: Never, ReflowComments: Never, ' +
      'BreakStringLiterals: false, IndentWidth: ' + width + ', UseTab: ' + (tabs ? 'ForIndentation' : 'Never') + '}';
    return clang.format(source, filename, style);
  }
  if (language === 'go') {
    const go = await import('@wasm-fmt/gofmt/web');
    const { default: wasm } = await import('@wasm-fmt/gofmt/wasm?url');
    await go.default(wasm);
    return go.format(source);
  }
  if (language === 'shell') {
    const bash = await import('@wasm-fmt/shfmt/web');
    const { default: wasm } = await import('@wasm-fmt/shfmt/wasm?url');
    await bash.default(wasm);
    return bash.format(source, 'main.bash', { indent: tabs ? 0 : width });
  }
  if (language === 'lua') {
    const lua = await import('@johnnymorganz/stylua/web');
    const { default: wasm } = await import('@johnnymorganz/stylua/stylua_lib_bg.wasm?url');
    await lua.default({ module_or_path: wasm });
    const config = lua.Config.new();
    config.indent_type = tabs ? lua.IndentType.Tabs : lua.IndentType.Spaces;
    config.indent_width = width;
    config.syntax = lua.LuaVersion.Lua53;
    return lua.formatCode(source, config, null, lua.OutputVerification.Full);
  }
  if (language === 'sql') {
    const { format } = await import('sql-formatter');
    const { parse } = await import('sqlite3-parser');
    const syntax = (text: string) => {
      const result = parse(text);
      if (result.status !== 'ok') throw new SyntaxError();
      return JSON.stringify(result.root, (key, value) => key === 'span' ? undefined : value);
    };
    const before = syntax(source);
    const text = format(source, { language: 'sqlite', useTabs: tabs, tabWidth: width });
    if (syntax(text) !== before) throw new SyntaxError();
    return text;
  }
  if (['rust', 'r', 'ruby', 'julia', 'powershell'].includes(language)) {
    const { formatBlocks } = await import('./formatBlocks');
    return formatBlocks(source, language, indent);
  }
  if (language === 'python') {
    const { default: init, Workspace, PositionEncoding } = await import('@astral-sh/ruff-wasm-web');
    const { default: wasm } = await import('@astral-sh/ruff-wasm-web/ruff_wasm_bg.wasm?url');
    await init({ module_or_path: wasm });
    const workspace = new Workspace({ 'indent-width': width, format: { 'indent-style': tabs ? 'tab' : 'space' } },
      PositionEncoding.Utf16);
    try { return workspace.format(source); }
    finally { workspace.free(); }
  }
  const { format } = await import('prettier/standalone');
  const parser = language === 'tsx' || language === 'typescript' ? 'typescript' :
    language === 'jsx' || language === 'javascript' ? 'babel' : language;
  if (language === 'json') JSON.parse(source);
  const plugins = parser === 'php' ? [(await import('@prettier/plugin-php/standalone')).default] :
    parser === 'css' ? [await import('prettier/plugins/postcss')] :
    parser === 'html' ? [await import('prettier/plugins/html')] :
    parser === 'markdown' ? [await import('prettier/plugins/markdown')] :
    parser === 'yaml' ? [await import('prettier/plugins/yaml')] :
    [await import('prettier/plugins/estree') as Plugin, parser === 'typescript' ?
      await import('prettier/plugins/typescript') : await import('prettier/plugins/babel')];
  const text = await format(source, { parser, plugins, ...(parser === 'php' && { phpVersion: '8.2' }), filepath: 'source.' + (language === 'typescript' ? 'ts' : language),
    useTabs: tabs && language !== 'yaml', tabWidth: width, endOfLine: 'lf', embeddedLanguageFormatting: 'off' });
  if (language === 'json' && JSON.stringify(JSON.parse(source)) !== JSON.stringify(JSON.parse(text))) throw new Error();
  return text;
}

self.onmessage = async ({ data }: MessageEvent<FormatJob[]>) => {
  const texts = [];
  try {
    for (const job of data) {
      const result = await formatOne(job);
      if (!fits(result)) throw new RangeError();
      texts.push(result);
    }
    self.postMessage(texts);
  } catch { self.postMessage(null); }
};
