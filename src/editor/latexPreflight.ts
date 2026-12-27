import type { JSONContent } from '@tiptap/core';
import type { OmiSection } from '../types/omi';
import { walkManuscriptStructure } from '../model/manuscriptTreeTraversal';
import { readLatexMap } from '../model/latexAuthoringProfile';
import { sha256HexSync } from '../model/stateDigest';
import { buildContinuousManuscriptDocument } from './continuousManuscriptDocument';
import { assembleLatex } from './latexFiles';
import { latexContext } from './latexMacros';
import { regions } from './latexStructures';
import { notePairs } from './latexNotePairs';
import { scanLabels } from './latexLabels';
import type { SourceMap, ProjectMap } from './latexSource';

export const destinations = ['pdf', 'html', 'docx', 'jats'] as const;
type Destination = typeof destinations[number];
type Reason = 'retained' | 'dependency' | 'unverified' | 'missingBlock' | 'wordEquation' | 'hiddenBlock';
export type TexFinding = { file: string; line: number; reason: Reason; only?: Destination };
const digest = (s: string) => sha256HexSync(new TextEncoder().encode(s));

/** Check the stored source, including pre-existing .omi files. Work only in
 * source coordinates. Neither the raw fragments nor this report go to a renderer. */
export function latexPreflight(sections: readonly OmiSection[]) {
  const findings: TexFinding[] = [];
  // Walk nested studies and child blocks as well as a flat authoring view.
  // Synthetic section headings must not break consecutive archive files.
  const blocks = [];
  for (const entry of walkManuscriptStructure(sections)) if (entry.kind === 'block') blocks.push(entry.block);
  if (!blocks.length) return findings;
  const nodes = buildContinuousManuscriptDocument([{ ...sections[0]!, title: '', children: [], blocks }]).content ?? [];
  const ids = new Map<string, JSONContent | null>();
  for (const node of nodes) {
    const id = node.attrs?.omiBlockId;
    if (id) ids.set(id, ids.has(id) ? null : node);
  }
  let remaining = 8 * 1024 * 1024;
  for (const [index, node] of nodes.entries()) {
    if (node.attrs?.omiLatexMap == null) continue;
    const fallback = { file: 'LaTeX #' + (index + 1), line: 1 };
    try {
      const map = readLatexMap(node.attrs.omiLatexMap) as SourceMap | ProjectMap | undefined;
      if (!map || (map.version !== 1 && map.version !== 2)) throw Error('map');
      const refs = map.version === 2 ? map.files : [{ id: node.attrs.omiBlockId, name: 'main.tex', digest: map.digest }];
      const files = refs.map((ref, i) => {
        const part = nodes[index + 1 - refs.length + i];
        if (!part || ids.get(ref.id) !== part || part.type !== 'codeBlock' || part.attrs?.language !== 'latex' ||
          (map.version === 2 && part.attrs.omiSourceName !== ref.name)) throw Error('source');
        const source = (part.content ?? []).map(child => child.text ?? '').join('');
        if ((remaining -= source.length) < 0 || digest(source) !== ref.digest) throw Error('source');
        return { name: ref.name, source };
      });
      const project = map.version === 2 ? assembleLatex(files, map.main) : undefined;
      const source = project?.source ?? files[0]!.source;
      if ((remaining -= source.length) < 0 || digest(source) !== map.digest) throw Error('digest');
      for (const issue of project?.issues ?? []) {
        if (issue.reason !== 'excluded' && issue.reason !== 'external') {
          findings.push({ file: issue.name, line: issue.line, reason: 'dependency' });
        }
      }
      const ctx = latexContext(source);
      const spans = regions(ctx);
      const pairs = notePairs(source, spans, ctx.visible, ctx.opaque);
      const labels = scanLabels(ctx, spans);
      const byStart = new Map(map.links.map(link => [link.from, link]));
      if (byStart.size !== map.links.length || new Set(map.links.map(link => link.id)).size !== map.links.length) throw Error('bindings');
      for (const { from, to, line } of spans) {
        const origin = project?.origin(from, to);
        const location = { file: origin?.name ?? projectName(map), line: origin?.line ?? line };
        const link = byStart.get(from);
        const raw = pairs.get(from)?.raw ?? ctx.visible.slice(from, to);
        ctx.advance(from);
        if (!link && (!raw.trim() || labels.separate.has(from) ||
          (project && /^\\(?:bibliography(?:style)?|printbibliography|addbibresource)\b/.test(raw)))) continue;
        // Replay non-printing state changes so a counter or a switch on its
        // own line is not reported as omitted prose.
        let empty = false;
        if (raw.includes('\\') && !/^\\begin\{(?:verbatim\*?|lstlisting|minted)\}/.test(raw)) {
          try {
            ctx.run(raw, text => {
              if (!link && text) throw Error('retained');
              empty = !text;
            });
          } catch { /* An unknown unbound fragment needs review. */ }
        }
        if (!link) {
          if (!empty) findings.push({ ...location, reason: 'retained' });
          continue;
        }
        if (to !== link.to) throw Error('range');
        byStart.delete(from);
        const target = ids.get(link.id);
        if (!target) findings.push({ ...location, reason: 'missingBlock' });
        else if (target.attrs?.omiHideFromPublication) findings.push({ ...location, reason: 'hiddenBlock' });
        else if (target.attrs?.omiVisual?.kind === 'equation' && target.attrs.omiVisual.notation === 'latex') {
          findings.push({ ...location, reason: 'wordEquation', only: 'docx' });
        }
      }
      if (byStart.size) throw Error('bindings');
    } catch { findings.push({ ...fallback, reason: 'unverified' }); }
  }
  return findings;
}

function projectName(map: SourceMap | ProjectMap) {
  return map.version === 2 ? map.main : 'main.tex';
}

export function forDestination(findings: TexFinding[], format?: string) {
  return findings.filter(item => !format || !item.only || item.only === format);
}
