export const SECTION_ID = 'lcc-live-study';
export const BLOCK_ID = 'lcc-live-paragraph';
// Fixed sentinels stay below the production hyphenator's six-character minimum.
// The ordinary prose still uses the normal publication style and hyphenation.
export const KEPT_MARKER = 'OMIKP';
export const ACCEPTED_MARKER = 'OMIAC';
export const REMOVED_MARKER = 'OMIRM';
export const BASE_TEXT = REMOVED_MARKER + ' Synthetic collaborative publication proof ' + KEPT_MARKER;
export const INITIAL_TEXT = BASE_TEXT + ' ' + ACCEPTED_MARKER;
export const FINAL_TEXT = 'Synthetic collaborative publication proof ' + KEPT_MARKER + ' ' + ACCEPTED_MARKER;
export const REQUIRED_MARKERS = Object.freeze([KEPT_MARKER, ACCEPTED_MARKER]);
