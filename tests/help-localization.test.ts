import { CATALOG_LOCALES as locales } from '../src/i18n/catalogLocales.ts';
import assert from 'node:assert/strict';
import { before, test } from 'node:test';

import { loadPrimaryLocaleDictionariesForTest } from './test-primary-locale-dictionaries.ts';
import { getDetailedHelpTopic } from '../src/i18n/helpDetailedAll.ts';
import { getWorkflowHelp } from '../src/i18n/helpWorkflows.ts';
import { filterHelpTopics, normalizeHelpSearch } from '../src/i18n/helpSearch.ts';
import { syncCopy } from '../src/i18n/terminalSync.ts';
import { getLocalizedHelpCopy } from '../src/i18n/helpResolver.ts';
import { collaborationInvitationHelpTitle } from '../src/i18n/helpCollaboration.ts';

before(async () => {
  await loadPrimaryLocaleDictionariesForTest();
});



const protectedTechnicalTerms = [
  'OMI','OJS','ORCID','ROR','CSL','JATS','DOCX','WebAuthn','PDF','CSS',
];

const flatten = (locale: string) => {
  const copy = getLocalizedHelpCopy(locale);
  return [
    copy.navigation,
    copy.title,
    copy.description,
    copy.gettingStarted,
    ...copy.topics.flatMap((topic) => [topic.title, topic.body, ...(topic.tips ?? [])]),
  ];
};

test('help exists and is substantial for all maintained interface locales', () => {
  for (const locale of locales) {
    const copy = getLocalizedHelpCopy(locale);
    assert.ok(copy.navigation.trim(), `${locale}: missing help navigation label`);
    assert.ok(copy.title.trim(), `${locale}: missing help title`);
    assert.ok(copy.description.length >= 60, `${locale}: help description is too short`);
    assert.ok(copy.gettingStarted.length >= 120, `${locale}: getting-started copy is too short`);
    assert.ok(copy.topics.length >= 20, `${locale}: expected at least 20 help topics`);

    for (const [index, topic] of copy.topics.entries()) {
      assert.ok(topic.title.trim(), `${locale}: topic ${index + 1} has no title`);
      assert.ok(topic.body.length >= 80, `${locale}: topic ${index + 1} body is too short`);
      assert.ok((topic.tips?.length ?? 0) >= 1, `${locale}: topic ${index + 1} has no practical guidance`);
    }
  }
});

test('non-English help does not silently fall back to the English copy', () => {
  const english = flatten('en');
  const technical = new Set(protectedTechnicalTerms);

  for (const locale of locales.filter((value) => value !== 'en')) {
    const localized = flatten(locale);
    const englishLongStrings = new Set(english.filter((value) => value.length >= 40));
    const accidentalFallbacks = localized.filter((value) =>
      value.length >= 40 && englishLongStrings.has(value) && !technical.has(value),
    );
    assert.deepEqual(accidentalFallbacks, [], `${locale}: contains English fallback help text`);
  }
});

test('every locale documents current signature and publisher-profile workflows', () => {
  for (const locale of locales) {
    const copy = getLocalizedHelpCopy(locale);
    const corpus = flatten(locale).join('\n').toLocaleLowerCase(locale);

    assert.match(corpus, /orcid/i, `${locale}: ORCID guidance missing`);
    assert.match(corpus, /webauthn|passkey/i, `${locale}: cryptographic signature guidance missing`);
    assert.match(corpus, /css/i, `${locale}: publisher export CSS guidance missing`);
    assert.match(corpus, /ojs/i, `${locale}: OJS integration guidance missing`);
    assert.match(corpus, /docx/i, `${locale}: DOCX import guidance missing`);

    const signatureTopic = copy.topics.find((topic) => {
      const topicCorpus = [topic.title, topic.body, ...(topic.tips ?? [])].join('\n');
      return /orcid/i.test(topicCorpus) && /webauthn|passkey/i.test(topicCorpus);
    });

    assert.ok(signatureTopic, `${locale}: author-signature topic missing`);
  }
});

test('every locale explains how to invite, accept, and join manuscript collaboration', () => {
  for (const locale of locales) {
    const copy = getLocalizedHelpCopy(locale);
    const topicTitle = collaborationInvitationHelpTitle(locale);
    const topic = copy.topics.find((entry) => entry.title === topicTitle);
    assert.ok(topic, `${locale}: collaboration invitation topic missing`);
    const guidance = [topic.title, topic.body, ...(topic.tips ?? [])].join('\n');
    assert.ok(topic.body.length >= 150, `${locale}: collaboration guidance is too short`);
    assert.ok((topic.tips?.length ?? 0) >= 3, `${locale}: collaboration steps are incomplete`);
    assert.match(guidance, /studi/i, `${locale}: Studio account guidance missing`);
    assert.match(guidance, /OMI/i, `${locale}: manuscript re-open guidance missing`);
    assert.match(guidance, /\/collaboration\/ws/, `${locale}: WebSocket proxy guidance missing`);
    assert.match(guidance, /3022/u, `${locale}: WebSocket listener port missing`);
    assert.ok(guidance.length > 250, `${locale}: collaboration process is too short`);
  }
  const english = getLocalizedHelpCopy('en').topics.find(
    (entry) => entry.title === collaborationInvitationHelpTitle('en'),
  );
  assert.match(english?.tips?.join('\n') ?? '', /enables live collaboration by default/u);
});

test('current workflows are localized, searchable and included once even after reopening help', () => {
  const english = new Set(getWorkflowHelp('en').flatMap(topic => [
    topic.body, ...(topic.tips ?? []), ...(topic.sections ?? []).flatMap(section => [section.body, ...(section.tips ?? [])]),
  ]));
  for (const locale of locales) {
    const workflows = getWorkflowHelp(locale);
    const copy = getLocalizedHelpCopy(locale);
    assert.deepEqual(getLocalizedHelpCopy(locale), copy);
    const text: string[] = [];
    for (const topic of workflows) {
      assert.equal(copy.topics.filter(entry => entry.title === topic.title).length, 1, locale + ' ' + topic.title);
      assert.equal(getDetailedHelpTopic(locale, topic.title), null);
      for (const part of [topic, ...(topic.sections ?? [])]) {
        assert.ok(part.title.trim() && part.body.trim());
        text.push(part.title, part.body, ...(part.tips ?? []));
      }
    }
    const corpus = text.join('\n');
    for (const term of ['.omi', 'GitHub', 'LaTeX', 'HTR', 'SVG', 'DTP', 'PDF/X', 'OJS', 'OMP', 'JATS']) {
      assert.ok(corpus.includes(term), locale + ' missing ' + term);
    }
    if (locale !== 'en') assert.deepEqual(text.filter(line => english.has(line)), [], locale);
    if (['hu', 'en', 'de'].includes(locale)) {
      for (const term of ['GitLab', 'ODT', 'F12', 'SyncTeX', 'ReadCube', 'GEDCOM', 'DeepL', 'ICC', 'EPUB']) {
        assert.ok(corpus.includes(term), locale + ' missing ' + term);
      }
    }
  }
});

test('collaboration invitations do not inherit the numbered module instructions', () => {
  for (const locale of locales) {
    const title = collaborationInvitationHelpTitle(locale);
    assert.ok(title);
    assert.equal(getDetailedHelpTopic(locale, title), null);
  }
  assert.match(getDetailedHelpTopic('hu', '21. Modulok')?.location ?? '', /Modulok/);
});

test('terminal help is searchable in each catalog language and distinguishes the release from main', () => {
  const queries: Record<typeof locales[number], string> = {
    bg: 'разрешаване на конфликти', cs: 'řešení konfliktů', da: 'konfliktløsning',
    de: 'Konfliktlösung', el: 'επίλυση συγκρούσεων', en: 'batch conflict resolution',
    es: 'resolución de conflictos', et: 'konfliktide lahendamine', fi: 'ristiriitojen ratkaisu',
    fr: 'résolution des conflits', ga: 'réiteach coinbhleachtaí', hr: 'rješavanje sukoba',
    hu: 'KOTEGELT   KONFLIKTUSFELOLDAS', it: 'risoluzione dei conflitti', lt: 'konfliktų sprendimas',
    lv: 'konfliktu risināšana', mt: 'riżoluzzjoni tal-kunflitti', nl: 'conflicten oplossen',
    pl: 'rozwiązywanie konfliktów', pt: 'resolução de conflitos', ro: 'rezolvarea conflictelor',
    sk: 'riešenie konfliktov', sl: 'odpravljanje sporov', sv: 'konfliktlösning', uk: 'конфліктів',
  };
  for (const locale of locales) {
    const { topics } = getLocalizedHelpCopy(locale);
    const matches = filterHelpTopics(topics, normalizeHelpSearch(queries[locale]));
    const terminal = matches.filter(topic => topic.body.includes('Bash'));
    assert.equal(terminal.length, 1, locale);
    const [topic] = terminal;
    assert.match(topic.body, /1\.0\.1.*\bmain\b/u, locale);
    for (const query of ['Bash', '1.0.1', 'main', locale === 'de' ? 'Strg+Z' : 'Ctrl+Z']) {
      assert.ok(filterHelpTopics(topics, normalizeHelpSearch(query)).includes(topic), locale + ' ' + query);
    }
  }
});

test('terminal actions find their own section without losing release and undo guidance', () => {
  for (const locale of ['hu', 'en', 'de']) {
    const { topics } = getLocalizedHelpCopy(locale);
    const t = syncCopy(locale);
    const groups = [
      [t.title, t.refresh, t.compare, t.push, t.pull, t.watch, t.merge, t.accept],
      [t.scan, t.previousChange, t.nextChange, t.pullMany, t.pushMany],
      [t.diverged, t.selectMerge, t.projectLines, t.terminalLines, t.edit, t.reset, t.preview, t.acceptMany],
    ];
    for (const actions of groups) {
      for (const action of actions) {
        const results = filterHelpTopics(topics, normalizeHelpSearch(action));
        const match = results.find(topic => topic.body.includes('Bash'));
        const label = locale + ' ' + action;
        assert.ok(match, label);
        assert.match(match.body, /1\.0\.1.*\bmain\b/u, label);
        assert.match(match.tips?.join(' ') ?? '', /(?:Ctrl|Strg)\+Z/u, label);
        // A shorter label can also occur in a batch action (e.g. "An Terminal senden").
        assert.ok(match.sections?.some(section =>
          section.title.includes(actions[0]) || section.body.includes(actions[0])), label);
      }
    }
    const original = topics.find(topic => topic.body.includes('Bash'));
    assert.equal(original?.sections?.length, groups.length, locale);
    assert.deepEqual(filterHelpTopics(topics, normalizeHelpSearch('   ')), topics);
    assert.deepEqual(filterHelpTopics(topics, 'no-such-terminal-action-1704'), []);
  }
});

test('local tools no longer tell users to restart the shell after every edit', () => {
  const obsolete = [
    'Szerkesztés után indítsa újra a munkamenetet.',
    'Restart the session after edits.',
    'Starten Sie die Sitzung nach Änderungen neu.',
  ];
  for (const locale of ['hu', 'en', 'de']) {
    const { topics } = getLocalizedHelpCopy(locale);
    for (const sentence of obsolete) {
      assert.deepEqual(filterHelpTopics(topics, normalizeHelpSearch(sentence)), [], locale);
    }
  }
});

test('help search preserves detailed instructions and matches only relevant sections', () => {
  const topic = {
    title: 'Test', body: 'Introduction', detailed: { location: 'Dock', steps: ['Open tool'], checks: ['Check status'] },
    sections: [{ title: 'One', body: 'First' }, { title: 'Two', body: 'Second', tips: ['Következő változás'] }],
  };
  for (const query of ['dock', 'open tool', 'check status']) {
    assert.deepEqual(filterHelpTopics([topic], query), [topic]);
  }
  assert.deepEqual(filterHelpTopics([topic], normalizeHelpSearch('  KOVETKEZO   valtozas ')), [
    { ...topic, sections: [topic.sections[1]] },
  ]);
});
