import { CATALOG_LOCALES as locales } from '../src/i18n/catalogLocales.ts';
import assert from 'node:assert/strict';
import { before, test } from 'node:test';

import { loadPrimaryLocaleDictionariesForTest } from './test-primary-locale-dictionaries.ts';
import { getDetailedHelpTopic } from '../src/i18n/helpDetailedAll.ts';
import { getWorkflowHelp } from '../src/i18n/helpWorkflows.ts';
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
