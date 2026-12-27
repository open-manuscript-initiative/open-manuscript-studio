import validateCodeAuthoring from '../schemas/generated/codeAuthoring.js';
import type { OmiManuscriptState } from '../types/omi';
import type { DataVisual } from './refreshVisualData';
import { walkManuscriptStructure } from './manuscriptTreeTraversal';
import { validInputs } from './codeFiles';
import { validPlotCells } from './functionPlot';
import { readResultHistory } from './resultHistory';
import { validRun } from './runRecord';
import validateLatexV2 from '../schemas/generated/latexAuthoringV2.js';
import { invalidLatexNodeFields } from './latexAuthoringProfile';

const hash = (value: unknown) => typeof value === 'string' && /^(linked:)?[a-f0-9]{64}$/.test(value);
const boundedName = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 512 && !value.includes('\0');
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Experimental code-authoring v1 compatibility profile: checks shape and bounds only.
 * A stale or missing linked source may be repaired by the author; a run record
 * and its actor label are descriptive, never proof of execution or identity. */
export function invalidCodeAuthoringFields(state: Pick<OmiManuscriptState, 'sections' | 'documentStructure'> & Partial<Pick<OmiManuscriptState, 'annotations'>>): string[] {
  const issues: string[] = [];
  if (state.documentStructure?.kind === 'project' &&
      !validateCodeAuthoring({ kind: 'document', value: state.documentStructure })) issues.push('documentStructure');
  for (const entry of walkManuscriptStructure(state.sections)) {
    if (entry.kind !== 'block') continue;
    const block = entry.block;
    const visual = block.visual;
    if (visual?.kind === 'table' || visual?.kind === 'chart') {
      const data: DataVisual = visual;
      if (!validateCodeAuthoring({ kind: 'result', value: data })) issues.push('resultFields');
      if (data.sourceCodeBlockId !== undefined && !boundedName(data.sourceCodeBlockId)) issues.push('sourceCodeBlockId');
      if (data.sourceCodeDigest !== undefined && !hash(data.sourceCodeDigest)) issues.push('sourceCodeDigest');
      if (data.sourceCodeInputs !== undefined && !validInputs(data.sourceCodeInputs)) issues.push('sourceCodeInputs');
      if (data.sourceCodeRun !== undefined && !validRun(data.sourceCodeRun)) issues.push('sourceCodeRun');
      if (data.resultHistory !== undefined && !readResultHistory(data)) issues.push('resultHistory');
      if (data.kind === 'chart' && data.functionPlot !== undefined && !validPlotCells(data.functionPlot, data.cells)) issues.push('functionPlot');
    }
    inspectContent(block.content);
    if (visual?.kind === 'table' && visual.cellContent && record(visual.cellContent)) {
      for (const content of Object.values(visual.cellContent)) inspectContent(content);
    }
  }
  if (Array.isArray(state.annotations)) for (const note of state.annotations) {
    if (!record(note)) continue;
    if (note.noteExplicitNumber !== undefined &&
        (note.noteCustomMark !== undefined || !validateLatexV2({ kind: 'explicitNumber', value: note.noteExplicitNumber }))) issues.push('noteExplicitNumber');
    inspectContent(note.bodyContent);
  }

  function inspectContent(content: unknown) {
    // Existing serialized Tiptap JSON is an interim adapter, not an AST.
    if (typeof content !== 'string' || !/omiSourceName|omiHideFromPublication|omiLatexMap|omiLatexRecords|omiLatexAssets|omiInlineMath|omiLatexCommand|omiLatexMembers|omiNestedFootnote|omiLatexCitation|omiLatexTargets|omiNoteDisplayMath/.test(content)) return;
    let root: unknown;
    try { root = JSON.parse(content); } catch { return; } // legacy plain text
    const queue = [root];
    while (queue.length) {
      const node = queue.pop();
      if (!record(node)) continue;
      issues.push(...invalidLatexNodeFields(node));
      if (node.type === 'codeBlock' && record(node.attrs)) {
        if (!validateCodeAuthoring({ kind: 'source', value: node.attrs })) issues.push('sourceAttributes');
        const { omiSourceName, omiHideFromPublication } = node.attrs;
        if (omiSourceName != null && !boundedName(omiSourceName)) issues.push('omiSourceName');
        if (omiHideFromPublication != null && typeof omiHideFromPublication !== 'boolean') issues.push('omiHideFromPublication');
      }
      if (Array.isArray(node.content)) for (const child of node.content) queue.push(child);
    }
  }
  return [...new Set(issues)];
}
