import { runningRomanVolume, normalizeRunningShortcodes, RUNNING_STUDY_FIELDS, runningStudyStringName, type RunningStudyField, type createRunningStudyFields } from '../model/publicationRunningShortcodes';
import { publicationFirstPageNumber } from '../model/publicationSpreads';
import type { OmiSection } from '../types/omi';
import type { PublicationStyle, PublicationPublisherIdentity } from './publicationStyleExport';
import { createPublicationPageStyleResolver, resolvePublicationPageStyle, type PublicationPageStyle } from '../model/publicationPageStyles';
import { cssStringLiteral } from './embeddedCss';
import { openingFooterLines, runningPositions } from '../model/runningPageFields';

export function runningMarginBoxes(header: PublicationStyle['runningHeaders'], side: 'even' | 'odd', family: string,
  render: (template: string) => string): string {
  return (['top', 'bottom'] as const).flatMap(edge => {
    const band = edge === 'top' ? header : header.footer;
    const inset = edge === 'top' ? 'bottom' : 'top';
    return runningPositions.map(position => {
      const text = band?.enabled ? band[side][position] ?? '' : '';
      const rule = edge === 'top' && header.rule.enabled ? `${header.rule.width}pt solid currentColor` : '0';
      return `@${edge}-${position} { content: ${text ? text.split(/\r?\n/).map(render).map(part => part === 'none' ? '""' : part).join(' "\\a " ') : 'none'}; white-space:pre-line;font-family:${family};font-size:${header.fontSize}pt;text-align:${position};vertical-align:${inset};padding-${inset}:1.5mm;border-${inset}:${rule}; }`;
    });
  }).join('\n');
}

export function hiddenRunningBoxes(showHeader: boolean, showFooter: boolean): string {
  return [showHeader ? '' : 'top', showFooter ? '' : 'bottom'].filter(Boolean)
    .flatMap(edge => runningPositions.map(position => `@${edge}-${position} { content: none; }`)).join(' ');
}

/** Named pages and page-group selectors are consumed by the Vivliostyle PDF engine. */
export function buildPublicationPageStylesCss(style: PublicationStyle, sections: readonly OmiSection[], title: string,
  identity: PublicationPublisherIdentity, year: string, bodyPageOffset = 0, studyFields?: ReturnType<typeof createRunningStudyFields>, issueDoi = ''): string {
  if (!style.pageStyles) return '';
  const result: string[] = ['.omi-scholarly-article{page:omi_body}'];
  const seen = new Set<string>();
  const all: OmiSection[] = [];
  const visit = (items: readonly OmiSection[]) => { for (const item of items) { if (seen.has(item.id)) continue; seen.add(item.id); all.push(item); visit(item.children ?? []); } };
  visit(sections);
  const sectionNames = new Map(style.pageStyles.sections.map((rule, index) => [rule.sectionId, `omi_section_${index}`]));
  const baseValues = { ...studyFields?.fallback, 'issue-doi': issueDoi, articleTitle: title, 'short-article-title': studyFields?.fallback['short-article-title'] ?? short(title), journalTitle: identity.journalTitle || style.name,
    volume: identity.issue.volume, romanVolume: runningRomanVolume(identity.issue.volume), issue: identity.issue.number, year: identity.issue.year || year };
  const header = (master: PublicationPageStyle, values: Record<string, string>, selector: string, dynamicSection = false) => {
    const h = master.runningHeaders;
    const family = `${cssStringLiteral(style.fonts.body.family)},${cssStringLiteral(style.fonts.body.fallback)}`;
    return (['left', 'right'] as const).map(side => {
      const boxes = runningMarginBoxes(h, side === 'left' ? 'even' : 'odd', family,
        text => content(text, values, dynamicSection, !!studyFields?.bySection.size));
      return `@page ${selector}:${side}{${boxes}}`;
    }).join('\n');
  };
  const geometry = (master: PublicationPageStyle, selector: string) => {
    const p = master.page, inner = p.margins.inner + p.gutter, outer = p.margins.outer;
    const base = `size:${p.width}mm ${p.height}mm;margin:${p.margins.top}mm ${outer}mm ${p.margins.bottom}mm ${inner}mm;bleed:${p.bleed}mm;marks:${p.cropMarks ? 'crop' : 'none'};`;
    return `@page ${selector}{${base}}\n@page ${selector}:left{margin-left:${p.mirroredMargins ? outer : inner}mm;margin-right:${p.mirroredMargins ? inner : outer}mm;}`;
  };
  const baseResolver = createPublicationPageStyleResolver({ ...style, pageStyles: { ...style.pageStyles, pages: [] } }, sections);
  const defaultMaster = baseResolver.resolve(0);
  const byId = new Map(all.map(section => [section.id, section]));
  result.push(geometry(defaultMaster, 'omi_body'), header(defaultMaster, { ...baseValues, sectionTitle: '', shortSectionTitle: '' }, 'omi_body', true));
  const emitted = new Set<string>(['omi_body']);
  for (const section of all) {
    const rules = baseResolver.rules(section.id);
    const owner = [...rules].reverse().find((rule) => rule.styleId || rule.runningHeaders);
    const name = owner ? sectionNames.get(owner.sectionId)! : 'omi_body';
    const selector = `.manuscript-section[data-omi-section-id=${cssStringLiteral(section.id)}]`;
    const direct = style.pageStyles.sections.find((item) => item.sectionId === section.id);
    const studyValues = studyFields?.bySection.get(section.id);
    const studyStrings = studyValues ? RUNNING_STUDY_FIELDS.map(key => `,${runningStudyStringName(key)} ${cssStringLiteral(studyValues[key])}`).join('') : '';
    result.push(`${selector}{page:${name};string-set:omi_section_title ${cssStringLiteral(section.title)},omi_short_section_title ${cssStringLiteral(short(section.title))}${studyStrings};${direct?.startNewPage ? 'break-before:page;' : ''}${direct?.keepTogether ? 'break-inside:avoid;' : ''}}`);
    if (emitted.has(name)) continue;
    emitted.add(name);
    const master = baseResolver.resolve(0, section.id);
    const ownerSection = byId.get(owner?.sectionId ?? section.id);
    const values = { ...baseValues, sectionTitle: ownerSection?.title ?? '', shortSectionTitle: short(ownerSection?.title ?? '') };
    result.push(geometry(master, name), header(master, values, name, !owner));
    if (owner) result.push(`@page ${name}:nth(1 of ${name}){${hiddenRunningBoxes(master.showFirstPage, master.runningHeaders.footer?.showFirstPage ?? true)}}`);
  }
  // Page-number exceptions have higher specificity and are emitted last. The
  // :nth() index is physical within this body document, independent of counters.
  const names = [...emitted];
  for (const assignment of style.pageStyles.pages) {
    const master = style.pageStyles.styles.find((item) => item.id === assignment.styleId);
    if (!master) continue;
    const from = assignment.from - publicationFirstPageNumber(style.page) + 1 + bodyPageOffset;
    const to = assignment.to - publicationFirstPageNumber(style.page) + 1 + bodyPageOffset;
    if (to < 1) continue;
    const range = `:nth(n+${Math.max(bodyPageOffset + 1, from)}):nth(-n+${to})`;
    for (const name of names) {
      const ownerId = [...sectionNames].find(([, value]) => value === name)?.[0];
      const section = all.find((item) => item.id === ownerId);
      const values = { ...baseValues, sectionTitle: section?.title ?? '', shortSectionTitle: short(section?.title ?? '') };
      result.push(geometry(master, `${name}${range}`), header(master, values, `${name}${range}`, !ownerId));
      result.push(`@page ${name}${range}:${ownerId ? `nth(1 of ${name})` : `nth(${bodyPageOffset + 1})`}{${hiddenRunningBoxes(master.showFirstPage, master.runningHeaders.footer?.showFirstPage ?? true)}}`);
    }
  }
  for (const [index, insertion] of (style.pageStyles.insertions ?? []).entries()) {
    const master = style.pageStyles.styles.find((item) => item.id === insertion.styleId)
      ?? resolvePublicationPageStyle({ ...style, pageStyles: { ...style.pageStyles, pages: [], sections: [] } }, sections, 0);
    const name = `omi_inserted_${index}`;
    result.push(geometry(master, name), header(master, { ...baseValues, sectionTitle: '', shortSectionTitle: '' }, name));
    result.push(`[data-omi-inserted-page=${cssStringLiteral(insertion.id)}]{page:${name};display:block;height:1px;margin:0;padding:0;break-before:page;break-after:page;}`);
  }
  const first = resolvePublicationPageStyle(style, sections, 0);
  result.push(`@page omi_body:nth(${bodyPageOffset + 1}){${hiddenRunningBoxes(first.showFirstPage, first.runningHeaders.footer?.showFirstPage ?? true)}}`);
  const opening = style.articleOpeningFooter;
  if (opening?.enabled) {
    const family = `${cssStringLiteral(style.fonts.body.family)},${cssStringLiteral(style.fonts.body.fallback)}`;
    const addOpening = (selector: string, values: Record<string, string>) => {
      const boxes = runningPositions.map(pos => `@bottom-${pos}{content:${openingFooterLines(opening.fields[pos] ?? '', values['article-doi'], values['issue-doi'])
        .map(line => content(line, values, false, false)).map(part => part === 'none' ? '""' : part).join(' "\\a " ') || 'none'} !important;font-family:${family};font-size:${opening.fontSize ?? style.runningHeaders.fontSize}pt;white-space:pre-line;text-align:${pos};vertical-align:top;padding-top:1.5mm}`).join('');
      // Opening matter takes precedence over the recurring footer of a page assignment.
      for (const side of ['left', 'right']) result.push(`@page ${selector}:${side}{${boxes}}`);
    };
    if (studyFields?.rootBySection.size) {
      for (const id of new Set(studyFields.rootBySection.values())) {
        const name = sectionNames.get(id);
        const section = byId.get(id);
        if (name && section) addOpening(`${name}:nth(1 of ${name})`, { ...baseValues, ...studyFields.bySection.get(id), sectionTitle: section.title, shortSectionTitle: short(section.title) });
      }
    } else {
      for (const name of emitted) {
        addOpening(`${name}:nth(${bodyPageOffset + 1})`, { ...baseValues, sectionTitle: all[0]?.title ?? '', shortSectionTitle: short(all[0]?.title ?? '') });
      }
    }
  }
  return result.join('\n');
}
function short(value: string) { const text = value.replace(/\s+/g, ' ').trim(); return text.length > 72 ? `${text.slice(0, 71).trimEnd()}…` : text; }
function content(template: string, values: Record<string, string>, dynamicSection: boolean, dynamicStudy: boolean) {
  const tokens = normalizeRunningShortcodes(template).split(/(\{\{[a-zA-Z][a-zA-Z0-9-]*\}\})/g).filter(Boolean);
  const fragments = tokens.map((token) => {
    const match = /^\{\{([a-zA-Z][a-zA-Z0-9-]*)\}\}$/.exec(token);
    if (!match) return cssStringLiteral(token);
    const key = match[1]!;
    if (key === 'article-doi' || key === 'issue-doi') return runningDoiContent(key);
    if (key === 'pageNumber') return 'counter(page)';
    if (dynamicStudy && RUNNING_STUDY_FIELDS.includes(key as RunningStudyField)) return `string(${runningStudyStringName(key as RunningStudyField)}, first)`;
    if (dynamicSection && key === 'sectionTitle') return 'string(omi_section_title, first)';
    if (dynamicSection && key === 'shortSectionTitle') return 'string(omi_short_section_title, first)';
    return cssStringLiteral(Object.hasOwn(values, key) ? values[key]! : '');
  });
  return fragments.join(' ') || 'none';
}

export function runningDoiContent(key: 'article-doi' | 'issue-doi'): string {
  return 'element(omi_' + key.replace('-', '_') + ', first)';
}
