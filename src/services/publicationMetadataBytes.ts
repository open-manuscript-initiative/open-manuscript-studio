import type { OmiBlock, OmiManuscript, OmiManuscriptState } from '../types/omi';
import type { OmiPublicationProfile } from '../model/publicationProfile';
import { blockVisualForDigest } from '../model/stateDigest';
import { manuscriptStateView, portableJsonScalar } from '../model/versioning';
import { utf8ByteLength, type PublicationProvenanceReservation } from './publicationProvenanceBudget';

const CHUNK_UNITS = 8192;
type Source = 'committed' | 'working' | 'profile';
type Position = 'state' | 'sections' | 'section' | 'blocks' | 'block' | 'other';
interface CanonicalText {
  chunks: string[];
  byteLength: number;
}

// Historical digests include the file envelope when the old editor saved
// it in snapshot.state. Match that shape with the current working values,
// never by substituting committed data for a pending edit.
export function publicationWorkingState(
  working: OmiManuscriptState, manuscript: OmiManuscript, committed: OmiManuscriptState,
): OmiManuscriptState & Pick<OmiManuscript, 'omi'> {
  return Object.hasOwn(committed, 'omi') ? { ...working, omi: manuscript.omi } : working;
}

/**
 * Capture both states independently, including all portable JSON conversions.
 * Only byte-identical canonical inputs can share JS storage. Both reservations
 * and both WebCrypto checks remain mandatory, even for an unchanged document.
 */
export function capturePublicationMetadataBytes(
  committed: OmiManuscriptState, manuscript: OmiManuscript, profile: OmiPublicationProfile,
  reservation: PublicationProvenanceReservation,
) {
  const head = captureCanonicalText(committed, 'committed', reservation);
  const state = publicationWorkingState(manuscriptStateView(manuscript), manuscript, committed);
  const working = captureCanonicalText(state, 'working', reservation, head);
  const settings = captureCanonicalText(profile, 'profile', reservation);
  // No contiguous UTF-8 allocations until all three sources fit.
  const committedBytes = encodeCanonicalText(head);
  return {
    committedBytes,
    workingBytes: working === head ? committedBytes : encodeCanonicalText(working),
    profileBytes: encodeCanonicalText(settings),
  };
}

function encodeCanonicalText({ chunks, byteLength }: CanonicalText): Uint8Array {
  const bytes = new Uint8Array(byteLength);
  const encoder = new TextEncoder();
  let offset = 0;
  for (const chunk of chunks) {
    const { read, written } = encoder.encodeInto(chunk, bytes.subarray(offset));
    if (read !== chunk.length) throw new Error('Incomplete publication metadata encoding.');
    offset += written;
  }
  if (offset !== byteLength) throw new Error('Invalid publication metadata length.');
  return bytes;
}

/**
 * Incremental counterpart to the synchronous state and publication serializers.
 * Keep fragments on JSON token boundaries and split long strings before escaping
 * them. A denied prefix stops traversal without building an entire JSON string.
 */
function captureCanonicalText(
  value: unknown, source: Source, reservation: PublicationProvenanceReservation,
  previous?: CanonicalText,
): CanonicalText {
  const chunks: string[] = [];
  let pending = '';
  let byteLength = 0;
  let identical = true;

  function flush() {
    if (!pending) return;
    const length = utf8ByteLength(pending);
    reservation.reserve(length);
    byteLength += length;
    const prior = previous?.chunks[chunks.length];
    if (prior === pending) chunks.push(prior);
    else {
      identical = false;
      chunks.push(pending);
    }
    pending = '';
  }

  function append(text: string) {
    pending += text;
    if (pending.length >= CHUNK_UNITS) flush();
  }

  function quoted(text: string) {
    if (text.length <= CHUNK_UNITS) {
      append(JSON.stringify(text));
      return;
    }
    append('"');
    for (let start = 0; start < text.length;) {
      let end = Math.min(start + CHUNK_UNITS, text.length);
      // A broken pair would become two escaped lone surrogates in JSON.
      const last = text.charCodeAt(end - 1);
      const next = text.charCodeAt(end);
      if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end--;
      append(JSON.stringify(text.slice(start, end)).slice(1, -1));
      start = end;
    }
    append('"');
  }

  function visit(item: unknown, position: Position) {
    if ((position === 'state' || position === 'section' || position === 'block') &&
        (!item || typeof item !== 'object' || Array.isArray(item))) {
      throw new TypeError('Invalid manuscript structure.');
    }
    if ((position === 'sections' || position === 'blocks') && !Array.isArray(item)) {
      throw new TypeError('Invalid manuscript section or block list.');
    }
    if (item === null || (item === undefined && source !== 'profile')) return append('null');
    if (typeof item === 'string') return quoted(item);
    if (typeof item === 'boolean') return append(item ? 'true' : 'false');
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) throw new Error(source === 'profile'
        ? 'Publication build canonical JSON cannot contain non-finite numbers.'
        : 'Canonical manuscript state cannot contain a non-finite number.');
      return append(JSON.stringify(item));
    }
    if (typeof item !== 'object') throw new Error(source === 'profile'
      ? `Publication build canonical JSON cannot encode ${typeof item} values.`
      : `Canonical manuscript state contains unsupported ${typeof item} data.`);
    if (Array.isArray(item)) {
      const child = position === 'sections' ? 'section' : position === 'blocks' ? 'block' : 'other';
      append('[');
      for (let index = 0; index < item.length; index++) {
        if (index) append(',');
        // Preserve the legacy map/join distinction between holes and undefined.
        if (index in item) visit(source === 'working' ? portableJsonScalar(item[index], true) : item[index], child);
      }
      return append(']');
    }
    const record = item as Record<string, unknown>;
    append('{');
    let first = true;
    const requiredList = position === 'state' ? 'sections' : position === 'section' ? 'blocks' : undefined;
    const keys = Object.keys(record).sort();
    if (requiredList && !keys.includes(requiredList)) throw new TypeError('Missing manuscript section or block list.');
    for (const key of keys) {
      let field = record[key];
      if (source === 'working') field = portableJsonScalar(field, false);
      if (field === undefined && key !== requiredList) continue;
      let child: Position = key === requiredList ? requiredList : 'other';
      if (position === 'block' && key === 'children' && field) child = 'blocks';
      if (position === 'block' && key === 'visual') field = blockVisualForDigest(field as OmiBlock['visual']);
      if (!first) append(',');
      first = false;
      quoted(key);
      append(':');
      visit(field, child);
    }
    append('}');
  }

  visit(value, source === 'profile' ? 'other' : 'state');
  flush();
  if (previous && identical && chunks.length === previous.chunks.length) return previous;
  return { chunks, byteLength };
}
