import type { OmiManuscriptState } from '../types/omi';

export const OJS_ISSUE_ORIGIN = 'urn:omi:studio:ojs-issue-origin:1';
const legacyKey = 'org.openmanuscript.ojs.issue';
type IssueDocument = Pick<OmiManuscriptState, 'extensions'>;

export function readOjsIssueOrigin(state: IssueDocument): unknown {
  const values = state.extensions;
  if (values?.[legacyKey] !== undefined && values[OJS_ISSUE_ORIGIN] !== undefined) return undefined;
  return values?.[OJS_ISSUE_ORIGIN] ?? values?.[legacyKey];
}

export function canonicalIssueExtensions(values: IssueDocument['extensions']): IssueDocument['extensions'] {
  if (!values || values[legacyKey] === undefined || values[OJS_ISSUE_ORIGIN] !== undefined) return values;
  const { [legacyKey]: origin, ...extensions } = values;
  return { ...extensions, [OJS_ISSUE_ORIGIN]: origin };
}
