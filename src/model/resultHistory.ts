import { validPlotCells } from './functionPlot';
import { validRun } from './runRecord';
import { validInputs } from './codeFiles';
import type { OmiResultChange, OmiResultHistory, OmiResultVersion } from '../types/omi';
import type { DataVisual } from './refreshVisualData';
import { MAX_TABLE_CELLS } from './visualBlocks';

const maxVersions = 10;
const maxBytes = 512 * 1024;

function validChange(change: OmiResultChange) {
  return change && typeof change.actor === 'string' && change.actor.length <= 256 && !!change.actor.trim()
    && typeof change.at === 'string' && change.at.length === 24 && Number.isFinite(Date.parse(change.at))
    && new Date(change.at).toISOString() === change.at
    && (change.action === 'created' || change.action === 'updated' || change.action === 'restored');
}

function validVersion(version: OmiResultVersion) {
  if (!version || !Array.isArray(version.cells) || !Array.isArray(version.cells[0])) return false;
  const width = version.cells[0].length;
  return width > 0 && width * version.cells.length <= MAX_TABLE_CELLS &&
    version.cells.every(row => Array.isArray(row) && row.length === width &&
      row.every(cell => typeof cell === 'string' && cell.length <= maxBytes)) &&
    (version.functionPlot === undefined || validPlotCells(version.functionPlot, version.cells)) &&
    (version.change === undefined || validChange(version.change)) &&
    (version.sourceCodeRun === undefined || validRun(version.sourceCodeRun)) &&
    (version.sourceCodeInputs === undefined || validInputs(version.sourceCodeInputs)) &&
    (version.sourceCodeDigest === undefined || (typeof version.sourceCodeDigest === 'string' &&
      /^(linked:)?[a-f0-9]{64}$/.test(version.sourceCodeDigest)));
}

// Shared replicas and imported packages are not trusted inputs.
export function readResultHistory(data: DataVisual): OmiResultHistory | undefined {
  const history = data.resultHistory;
  if (!data.sourceCodeBlockId || !history || !Array.isArray(history.previous) ||
      history.previous.length > maxVersions || (history.current !== undefined && !validChange(history.current)) ||
      !history.previous.every(validVersion) ||
      history.previous.reduce((bytes, version) => bytes + new TextEncoder().encode(JSON.stringify(version)).byteLength, 0) > maxBytes) return;
  return history;
}

// Store only data and the applied source fingerprint, never code, presentation
// or a recursive copy of the visual. Local edits cannot inherit a peer's name.
export function recordResult(previous: DataVisual | undefined, next: DataVisual, actor?: string,
  action: OmiResultChange['action'] = 'updated', at = new Date().toISOString()): DataVisual {
  const result = { ...next };
  delete result.resultHistory;
  if (!next.sourceCodeBlockId) return result;
  const same = previous?.sourceCodeBlockId === next.sourceCodeBlockId && previous.kind === next.kind;
  const old = same ? readResultHistory(previous) : undefined;
  if (!actor && !old) return result;
  const history: OmiResultHistory = { previous: [] };
  if (actor) history.current = { actor: actor.slice(0, 256), action, at };
  if (same) {
    const snapshot: OmiResultVersion = { cells: previous.cells };
    if (previous.kind === 'chart' && previous.functionPlot) snapshot.functionPlot = previous.functionPlot;
    if (previous.sourceCodeDigest) snapshot.sourceCodeDigest = previous.sourceCodeDigest;
    if (validRun(previous.sourceCodeRun)) snapshot.sourceCodeRun = previous.sourceCodeRun;
    if (previous.sourceCodeInputs) snapshot.sourceCodeInputs = previous.sourceCodeInputs;
    if (old?.current) snapshot.change = old.current;
    let remaining = maxBytes;
    const encoder = new TextEncoder();
    for (const version of [snapshot, ...(old?.previous ?? [])]) {
      if (history.previous.length >= maxVersions || !validVersion(version)) break;
      remaining -= encoder.encode(JSON.stringify(version)).byteLength;
      if (remaining < 0) break;
      history.previous.push(version);
    }
  }
  result.resultHistory = history;
  return result;
}
