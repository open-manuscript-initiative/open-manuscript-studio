import type { Plugin } from 'prettier';
import type { FormatJob } from './format';
import { fits } from './project';

// Fixed bundled parsers only. Never load a project's configuration, plugins
// or source as executable modules. Skip formatting embedded languages.
async function formatOne({ source, language, indent }: FormatJob) {
  const tabs = indent === '\t';
  const width = tabs ? 4 : indent.length;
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
  const plugins = parser === 'css' ? [await import('prettier/plugins/postcss')] :
    parser === 'html' ? [await import('prettier/plugins/html')] :
    parser === 'markdown' ? [await import('prettier/plugins/markdown')] :
    parser === 'yaml' ? [await import('prettier/plugins/yaml')] :
    [await import('prettier/plugins/estree') as Plugin, parser === 'typescript' ?
      await import('prettier/plugins/typescript') : await import('prettier/plugins/babel')];
  const text = await format(source, { parser, plugins, filepath: 'source.' + (language === 'typescript' ? 'ts' : language),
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
