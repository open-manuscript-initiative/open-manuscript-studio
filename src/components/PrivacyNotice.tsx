import { useEffect, useState } from 'react';
import { useTranslation } from '../i18n';
import { loadTranslationDictionary } from '../i18n/config';
import { getStudioLocaleDirection, resolveStudioUiLocale } from '../i18n/platformLocales';
import { getPrivacyCopy } from '../i18n/privacyTranslations';
import { fetchPrivacyNotice, publicPrivacyLink, privacyContactLink, fullNoticeLink, type PublicPrivacyNotice } from '../services/privacyApi';
import '../styles/privacy.css';

const sections = ['rights', 'dataSources', 'requiredData', 'automatedDecisions', 'cookies', 'backups', 'deletion'] as const;

export function PrivacyNotice({ expanded = false }: { expanded?: boolean }) {
  const { locale } = useTranslation();
  const ui = getPrivacyCopy(locale);
  const [result, setResult] = useState<PublicPrivacyNotice | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setResult(null); setError(false);
    void fetchPrivacyNotice(controller.signal).then(data => {
      if (!controller.signal.aborted) setResult(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [retry]);

  const notice = result?.configured ? result.notice : null;
  // Use the notice language for its headings without changing the app locale.
  // EN/HU/DE have built-in copy even when a native language pack is absent.
  const language = resolveStudioUiLocale(notice?.language);
  const builtIn = language === 'en' || language === 'hu' || language === 'de';
  const [loaded, setLoaded] = useState<string>();
  useEffect(() => {
    if (!language || language === locale || builtIn) return;
    let active = true;
    void loadTranslationDictionary(language).then(() => {
      if (active) setLoaded(language);
    }).catch(() => { /* Keep the UI labels if this dictionary is unavailable. */ });
    return () => { active = false; };
  }, [language, locale, builtIn]);
  const labels = language && (language === loaded || builtIn) ? language : locale;
  const text = getPrivacyCopy(labels);
  const contact = notice ? privacyContactLink(notice.controller.email, text.subject) : undefined;
  const link = notice ? fullNoticeLink(notice.noticeUrl, expanded ? window.location.href : undefined) : undefined;
  const authority = notice ? publicPrivacyLink(notice.authority.url) : undefined;
  const body = <div className="privacy-notice__body" lang={labels} dir={getStudioLocaleDirection(labels)}>
    {error ? <p role="alert">{ui.unavailable} <button type="button" onClick={() => setRetry(retry + 1)}>{ui.retry}</button></p>
      : !result ? <p role="status">{ui.loading}</p>
        : !notice ? <p role="status">{ui.missing}</p> : <>
          <div className="privacy-notice__controller">
            <p><strong>{text.controller}: {notice.controller.name}</strong><br />{notice.controller.postalAddress}<br />{notice.controller.email}</p>
            {notice.controller.dpoEmail ? <p>{text.dpo}: {notice.controller.dpoEmail}</p> : null}
            <p>{text.version}: {notice.version} ({notice.language})</p>
            {link ? <p><a href={link} target="_blank" rel="noreferrer noopener">{text.notice}</a></p> : null}
          </div>
          {expanded && <nav aria-label={text.title}>
            <a href="#privacy-processing">{text.purpose}</a>
            {sections.map(key => <a key={key} href={'#privacy-' + key}>{text[key]}</a>)}
          </nav>}
          <div id={expanded ? 'privacy-processing' : undefined}>
            {notice.processing.map((item, index) => <section key={index} className="privacy-notice__purpose">
              <h2 lang={notice.language} dir="auto">{item.purpose}</h2>
              <dl>
                {(['categories', 'legalBasis', 'retention', 'recipients', 'internationalTransfers'] as const).map(key =>
                  <div key={key}><dt>{text[key]}</dt><dd lang={notice.language} dir="auto">{item[key]}</dd></div>)}
              </dl>
            </section>)}
          </div>
          {sections.map(key =>
            <section key={key} id={expanded ? 'privacy-' + key : undefined}>
              <h2>{text[key]}</h2><p lang={notice.language} dir="auto">{notice[key]}</p>
            </section>)}
          <section>
            <h2>{text.externalIdentityTitle}</h2>
            <p>{text.externalIdentityInfo}</p>
          </section>
          <section>
            <h2>{text.technicalAuditTitle}</h2>
            <p>{text.technicalAuditInfo}</p>
          </section>
          <p>{text.contactHint}</p>
          {contact ? <p><a href={contact}>{text.contact}</a></p> : null}
          {authority ? <p><a href={authority} target="_blank" rel="noreferrer noopener">{text.authority}: {notice.authority.name}</a></p> : null}
        </>}
  </div>;
  if (expanded) return <main className="privacy-page privacy-notice" lang={labels} dir={getStudioLocaleDirection(labels)}>
    <h1>{text.title}</h1>
    {body}
    <a href={window.location.pathname}>{text.back}</a>
  </main>;

  return <details className="privacy-notice"><summary>{ui.title}</summary>{body}</details>;
}

export function PublicPrivacyPage() {
  return <PrivacyNotice expanded />;
}
