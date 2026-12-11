import type { OjsIssueHandoff } from '../../src/integrations/ojs/importOjsIssue.ts';

export function createOjsIssueHandoffFixture(): OjsIssueHandoff {
  const article = (id: string, title: string, sequence: number) => ({
    submissionExternalId: id, publicationExternalId: id, sequence,
    submission: { externalId: id, title: { hu: title }, primaryLocale: 'hu', abstract: { hu: 'Összefoglaló' }, keywords: { hu: ['történelem'] } },
    contributors: [{ name: { given: 'Ada', family: 'Author' } }],
    sourceDocument: { kind: 'docx' as const, fileExternalId: id, paragraphs: [{ text: 'Imported body ' + id }] },
  });
  return {
    protocol: 'omi-integration/1', profile: 'omi-integration/1/ojs', kind: 'issue',
    installation: { installationId: 'journal-1' },
    context: { externalId: '1', name: { hu: 'Folyóirat' } },
    issue: { externalId: '41', published: false, volume: 26, number: 4, year: 2026, printIssn: '1234-5679', onlineIssn: '2049-3630' },
    sections: [
      { externalId: '2', title: { hu: 'Tanulmányok' }, sequence: 1, articles: [article('7', 'Első tanulmány', 1)] },
      { externalId: '3', title: { hu: 'Recenziók' }, sequence: 2, articles: [article('8', 'Recenzió', 1)] },
    ],
  };
}

/** Many footnotes and nested sections exercise named page-group boundaries across a whole issue. */
export function createLongRunningIssueFixture() {
  const issue = createOjsIssueHandoffFixture();
  issue.sections.forEach((section, group) => {
    const original = section.articles[0]!;
    section.articles = Array.from({ length: 4 }, (_, index) => {
      const id = String(group * 4 + index + 1);
      const paragraphs = Array.from({ length: 55 }, (_, n) => {
        const text = 'Egyháztörténeti tanulmány szövegének ellenőrzése. '.repeat(8);
        return { text, inline: [{ kind: 'text' as const, text },
          ...(n % 3 === 0 ? [{ kind: 'footnoteReference' as const, footnoteId: String(n + 1) }] : [])] };
      });
      return { ...original, sequence: index + 1, submissionExternalId: id, publicationExternalId: id,
        submission: { ...original.submission, externalId: id, publicationExternalId: id,
          title: { hu: 'Tesztcikk ' + id }, citationMetadata: { doi: '10.1234/test' + id } },
        sourceDocument: { ...original.sourceDocument, fileExternalId: id, paragraphs,
          footnotes: paragraphs.flatMap((_, n) => n % 3 === 0 ? [{ id: String(n + 1), text: 'Jegyzet. Forrásmegjelölés.' }] : []) } };
    });
  });
  return issue;
}
