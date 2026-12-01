import { useState } from 'react';
import { useTranslation } from '../i18n';
import { exchangeCopy } from '../i18n/exchange';
import { summarizeStructuredLoss } from '../model/structuredExchangeLoss';
import type { ExchangeReport } from '../model/exchange';
import { saveExportBlob, saveExportText } from '../services/exportFileDelivery';

export function ExchangeReportView({ report, original }: { report: ExchangeReport; original?: File }) {
  const { locale } = useTranslation();
  const copy = exchangeCopy(locale);
  const loss = summarizeStructuredLoss(report);
  const [error, setError] = useState('');
  async function save(originalFile = false) {
    try {
      setError('');
      if (originalFile && original) await saveExportBlob(original, original.name);
      else await saveExportText(JSON.stringify({ ...report, structuredLoss: loss }, null, 2), `exchange-${report.id}.json`, 'application/json;charset=utf-8');
    } catch { setError(copy.unavailable); }
  }
  return <section className="studio-settings-hint omi-exchange-report" aria-label={copy.title}>
    <h4>{copy.title}</h4><p role="status">{copy[report.status]}</p>
    <p>{copy.incomplete}</p>
    {report.localPersistence ? <p role={report.localPersistence.status === 'uncertain' ? 'alert' : 'status'}>{report.localPersistence.status === 'session-committed' ? copy.persistenceCommitted : report.localPersistence.status === 'uncertain' ? copy.persistenceUncertain : copy.persistenceMemory}</p> : null}
    {report.status === 'prepared' ? <p>{copy.review}</p> : null}
    {report.artifactValidation?.map(({ role, report: evidence }) => <details key={role}>
      <summary>{copy.artifactValidation}: {role === 'source' ? copy.artifactSource : copy.artifactTarget}</summary>
      <p>{copy.artifactValidationScope}</p>
      <p>{evidence.summary.outcome === 'invalid' ? copy.liveManuscriptInvalid : copy.liveManuscriptIndeterminate}</p>
      <ul>{evidence.checks.map(check => <li key={check.id}><code>{check.id}</code> · {check.status === 'pass' ? copy.livePass : check.status === 'fail' ? copy.liveFail : copy.liveCheckSkipped}</li>)}</ul>
      <p><code>sha256:{evidence.subject.stateDigest.value}</code></p>
      <button type="button" className="studio-menu-secondary-action" onClick={async () => {
        try { setError(''); await saveExportText(JSON.stringify(evidence, null, 2), `validation-${report.id}-${role}.json`, 'application/json;charset=utf-8'); }
        catch { setError(copy.unavailable); }
      }}>{copy.artifactValidationSave}</button>
    </details>)}
    {report.workingValidation ? <details open={report.status === 'failed'}>
      <summary>{copy.workingValidation}</summary>
      <p>{copy.workingScope}</p>
      <p>{report.workingValidation.summary.outcome === 'valid' ? copy.liveManuscriptValid : report.workingValidation.summary.outcome === 'invalid' ? copy.liveManuscriptInvalid : copy.liveManuscriptIndeterminate}</p>
      <p>{copy.liveErrors}: {report.workingValidation.summary.errors} · {copy.liveWarnings}: {report.workingValidation.summary.warnings}</p>
      <p><code>sha256:{report.workingValidation.subject.stateDigest}</code></p>
      <ul>{report.workingValidation.diagnostics.map(item => <li key={item.id}><code>{item.code}</code> · <code>{item.path}</code></li>)}</ul>
    </details> : null}
    {report.workingStateReview ? <details>
      <summary>{copy.workingReviewTitle}</summary>
      <p>{copy.workingScope}</p>
      <p>{report.workingStateReview.summary.outcome === 'valid' ? copy.workingReviewValid : report.workingStateReview.summary.outcome === 'invalid' ? copy.liveManuscriptInvalid : copy.liveManuscriptIndeterminate}</p>
      <p><code>{report.workingStateReview.manifest.id}@{report.workingStateReview.manifest.version}</code></p>
      <p><code>sha256:{report.workingStateReview.subject.evidenceDigest.value}</code></p>
      <ul>{report.workingStateReview.checks.map(check => <li key={check.id}><code>{check.id}</code> · {check.status === 'pass' ? copy.livePass : check.status === 'fail' ? copy.liveFail : copy.liveCheckSkipped}</li>)}</ul>
      <button type="button" className="studio-menu-secondary-action" onClick={async () => {
        try { setError(''); await saveExportText(JSON.stringify(report.workingStateReview, null, 2), `validation-${report.id}-working-state.json`, 'application/json;charset=utf-8'); }
        catch { setError(copy.unavailable); }
      }}>{copy.artifactValidationSave}</button>
    </details> : null}
    <details><summary>{copy.lossSummary} ({loss.findings.length})</summary>
      <p>{copy.lossScope}</p>
      <p>{copy.lossReported}: {loss.counts.loss} · {copy.lossNormalized}: {loss.counts.normalized} · {copy.lossUnverified}: {loss.counts.unverified} · {copy.lossPreserved}: {loss.counts.preserved}</p>
      <ul>{loss.findings.map((finding, index) => <li key={index}><code>{finding.code}</code> · {finding.disposition} · <code>{finding.locator}</code></li>)}</ul>
      <p>{copy.lossOtherEvents}: {loss.unclassifiedEvents}</p>
    </details>
    <details><summary>{copy.events} ({report.events.length})</summary>
      <ul>{report.events.map((event, index) => <li key={index}><code>{event.code}</code> · {event.disposition}<p>{event.consequence}</p><code>{event.sourceLocator}</code></li>)}</ul>
      <p><code>{report.mapping.id}@{report.mapping.version}</code></p>
      <ul>{report.mapping.limitations.map((limit) => <li key={limit}>{limit}</li>)}</ul>
      {report.canonicalContract ? <>
        <p>{copy.canonicalNotRun}</p>
        <p><code>{report.canonicalContract.contract.specification}@{report.canonicalContract.contract.specVersion}</code></p>
        <ul>{report.canonicalContract.blockers.map(code => <li key={code}><code>{code}</code></li>)}</ul>
      </> : null}
    </details>
    <div className="studio-tool-actions">
      <button type="button" className="studio-menu-secondary-action" onClick={() => void save()}>{copy.export}</button>
      {original ? <button type="button" className="studio-menu-secondary-action" onClick={() => void save(true)}>{copy.original}</button> : null}
    </div>
    {error ? <p role="alert">{error}</p> : null}
  </section>;
}
