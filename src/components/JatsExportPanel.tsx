import { beforePublication } from './code/beforePublication';
import { publicationProvenanceBudget } from '../services/publicationProvenanceBudget';
import { publicationErrorMessage } from '../i18n/publicationVerification';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Download,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { getJatsExportCopy } from '../i18n/jatsExport';
import {
  profileSupportsOutput,
  resolvePublicationProfile,
} from '../model/publicationProfile';
import {
  OMI_JATS_RENDERER_VERSION,
  OMI_JATS_TAGSET,
  OMI_JATS_VERSION,
  renderJatsArticle,
} from '../services/exportJats';
import { validateJats4rProfile } from '../services/jats4rProfileValidator';
import {
  evaluateJatsPublicationRelease,
  jatsPublicationReleaseFailureMessage,
} from '../services/jatsReleaseGate';
import { savePublicationArtifactWithBuildSidecar } from '../services/publicationBuildSidecar';
import { buildJatsPackage } from '../services/exportJatsPackage';
import {
  validateJatsSchema,
  type JatsSchemaValidationResult,
} from '../services/jatsValidationApi';

interface SchemaValidationState {
  xml: string;
  result: JatsSchemaValidationResult;
}

interface SchemaValidationErrorState {
  xml: string;
  message: string;
}

export function JatsExportPanel() {
  const { locale } = useTranslation();
  const copy = getJatsExportCopy(locale);
  const manuscript = useStudioStore((state) => state.manuscript);
  const checkpoint = useStudioStore((state) => state.checkpoint);
  const profile = resolvePublicationProfile(manuscript);
  const supported = profileSupportsOutput(profile, 'jats');
  const result = useMemo(
    () => renderJatsArticle(manuscript, profile),
    [manuscript, profile],
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [schemaState, setSchemaState] = useState<SchemaValidationState | null>(null);
  const [schemaError, setSchemaError] = useState<SchemaValidationErrorState | null>(null);
  const [schemaBusy, setSchemaBusy] = useState(false);
  const [downloadError, setDownloadError] = useState<{ manuscriptId: string; message: string } | null>(null);
  const errors = result.diagnostics.filter(
    (diagnostic) => diagnostic.severity === 'error',
  );
  const warnings = result.diagnostics.filter(
    (diagnostic) => diagnostic.severity === 'warning',
  );
  const jats4r = useMemo(
    () => validateJats4rProfile(result.xml),
    [result.xml],
  );
  const jats4rErrors = jats4r.diagnostics.filter(
    (diagnostic) => diagnostic.severity === 'error',
  );
  const jats4rWarnings = jats4r.diagnostics.filter(
    (diagnostic) => diagnostic.severity === 'warning',
  );
  const hasBlockingDiagnostics = errors.length > 0 || jats4rErrors.length > 0;
  const currentSchemaValidation =
    schemaState?.xml === result.xml ? schemaState.result : null;
  const currentSchemaError =
    schemaError?.xml === result.xml ? schemaError.message : '';

  async function validateXml(
    xml: string,
  ): Promise<JatsSchemaValidationResult | null> {
    setSchemaBusy(true);
    setSchemaError(null);
    try {
      const validation = await validateJatsSchema(xml);
      setSchemaState({ xml, result: validation });
      return validation;
    } catch (error) {
      setSchemaState(null);
      setSchemaError({
        xml,
        message: error instanceof Error ? error.message : copy.schemaUnavailable,
      });
      return null;
    } finally {
      setSchemaBusy(false);
    }
  }

  async function validateWorkingJats(): Promise<void> {
    if (!supported || hasBlockingDiagnostics) return;
    await validateXml(result.xml);
  }

  async function downloadJats(): Promise<void> {
    if (!supported || hasBlockingDiagnostics || schemaBusy) return;

    if (!await beforePublication(locale, false, 'jats')) return;
    setDownloadError(null);
    publicationProvenanceBudget.assertAvailable();
    checkpoint('export');
    const committedManuscript = useStudioStore.getState().manuscript;
    const committedProfile = resolvePublicationProfile(committedManuscript);
    const packageResult = await buildJatsPackage(
      committedManuscript,
      committedProfile,
    );
    if (!packageResult.validForExport) {
      setDownloadError({
        manuscriptId: committedManuscript.id,
        message: packageResult.diagnostics
          .filter((diagnostic) => diagnostic.severity === 'error')
          .map((diagnostic) => diagnostic.message)
          .join(' '),
      });
      return;
    }

    const validation = await validateXml(packageResult.xml);
    if (!validation) return;

    const committedJats4r = validateJats4rProfile(packageResult.xml);
    const release = evaluateJatsPublicationRelease(
      packageResult.render,
      validation,
      committedJats4r,
    );
    if (!release.releasable) {
      setSchemaError({
        xml: packageResult.xml,
        message: jatsPublicationReleaseFailureMessage(release),
      });
      return;
    }

    await savePublicationArtifactWithBuildSidecar({
      manuscript: committedManuscript,
      profile: committedProfile,
      artifact: packageResult.blob,
      fileName: packageResult.fileName,
      format: 'jats',
      mediaType: packageResult.mediaType,
      renderer: 'open-manuscript-studio-jats',
      rendererVersion: OMI_JATS_RENDERER_VERSION,
    });
  }

  const schemaStatus = schemaBusy
    ? copy.validatingSchema
    : currentSchemaError
      ? currentSchemaError
      : currentSchemaValidation?.valid
        ? copy.schemaValid
        : currentSchemaValidation
          ? copy.schemaInvalid
          : copy.schemaNotChecked;

  return (
    <section className="jats-export-panel" aria-labelledby="jats-export-title">
      <div className="jats-export-header">
        <div>
          <span className="jats-export-eyebrow">
            <Code2 size={15} aria-hidden="true" />
            {copy.standard}
          </span>
          <h4 id="jats-export-title">{copy.title}</h4>
          <p>{copy.description}</p>
        </div>
        <code>
          JATS {OMI_JATS_VERSION} · {OMI_JATS_TAGSET}
        </code>
      </div>

      {!supported ? (
        <div className="jats-export-status jats-export-status--error">
          <AlertTriangle size={16} aria-hidden="true" />
          {copy.unsupportedProfile}
        </div>
      ) : (
        <div
          className={`jats-export-status ${
            hasBlockingDiagnostics
              ? 'jats-export-status--error'
              : 'jats-export-status--ready'
          }`}
        >
          {hasBlockingDiagnostics ? (
            <AlertTriangle size={16} aria-hidden="true" />
          ) : (
            <CheckCircle2 size={16} aria-hidden="true" />
          )}
          <span>
            {hasBlockingDiagnostics ? copy.exportHasErrors : copy.exportReady}
          </span>
        </div>
      )}

      <dl className="jats-export-facts">
        <div>
          <dt>{copy.renderingContext}</dt>
          <dd>{result.context.model}</dd>
        </div>
        <div>
          <dt>{copy.currentRevision}</dt>
          <dd><code>{result.context.headRevisionId}</code></dd>
        </div>
        <div>
          <dt>{copy.diagnostics}</dt>
          <dd>
            {errors.length} {copy.errors} · {warnings.length} {copy.warnings}
          </dd>
        </div>
        <div>
          <dt>{copy.jats4rValidation}</dt>
          <dd>
            {jats4r.valid ? (
              <CheckCircle2 size={14} aria-hidden="true" />
            ) : (
              <AlertTriangle size={14} aria-hidden="true" />
            )}
            {' '}
            {jats4r.valid
              ? jats4rWarnings.length
                ? `${copy.jats4rValidWithWarnings}: ${jats4rWarnings.length}`
                : copy.jats4rValid
              : `${copy.jats4rInvalid}: ${jats4rErrors.length}`}
          </dd>
        </div>
        <div>
          <dt>{copy.schemaValidation}</dt>
          <dd>
            {currentSchemaValidation?.valid ? (
              <CheckCircle2 size={14} aria-hidden="true" />
            ) : currentSchemaValidation || currentSchemaError ? (
              <AlertTriangle size={14} aria-hidden="true" />
            ) : null}
            {' '}
            {schemaStatus}
          </dd>
        </div>
      </dl>

      <p className="jats-export-hint">{copy.workingPreview}</p>

      {result.diagnostics.length ? (
        <ul className="jats-export-diagnostics">
          {result.diagnostics.slice(0, 30).map((diagnostic, index) => (
            <li
              className={`jats-export-diagnostic jats-export-diagnostic--${diagnostic.severity}`}
              key={`${diagnostic.code}:${diagnostic.targetId ?? ''}:${index}`}
            >
              <AlertTriangle size={14} aria-hidden="true" />
              <span>
                <strong>{diagnostic.code}</strong>
                {' — '}
                {diagnostic.message}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="jats-export-no-diagnostics">
          <CheckCircle2 size={15} aria-hidden="true" />
          {copy.noDiagnostics}
        </p>
      )}

      {jats4r.diagnostics.length ? (
        <div>
          <p className="jats-export-schema-note">
            <strong>{copy.jats4rDiagnostics}</strong>
          </p>
          <ul className="jats-export-diagnostics">
            {jats4r.diagnostics.slice(0, 30).map((diagnostic, index) => (
              <li
                className={`jats-export-diagnostic jats-export-diagnostic--${
                  diagnostic.severity === 'error' ? 'error' : 'warning'
                }`}
                key={`jats4r:${diagnostic.code}:${diagnostic.path ?? ''}:${index}`}
              >
                <AlertTriangle size={14} aria-hidden="true" />
                <span>
                  <strong>{diagnostic.code}</strong>
                  {' — '}
                  {diagnostic.message}
                  {diagnostic.path ? ` (${diagnostic.path})` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {currentSchemaValidation && !currentSchemaValidation.valid ? (
        <div>
          <p className="jats-export-schema-note">
            <strong>{copy.schemaDiagnostics}</strong>
          </p>
          <ul className="jats-export-diagnostics">
            {currentSchemaValidation.diagnostics.slice(0, 30).map((diagnostic, index) => (
              <li
                className="jats-export-diagnostic jats-export-diagnostic--error"
                key={`${diagnostic.code}:${diagnostic.line ?? ''}:${index}`}
              >
                <AlertTriangle size={14} aria-hidden="true" />
                <span>
                  {diagnostic.line ? `${copy.line} ${diagnostic.line}: ` : ''}
                  {diagnostic.message}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="jats-export-actions">
        <button
          type="button"
          className="studio-menu-secondary-action"
          onClick={() => setPreviewOpen((value) => !value)}
        >
          {previewOpen ? (
            <EyeOff size={16} aria-hidden="true" />
          ) : (
            <Eye size={16} aria-hidden="true" />
          )}
          {previewOpen ? copy.hidePreview : copy.preview}
        </button>

        <button
          type="button"
          className="studio-menu-secondary-action"
          disabled={!supported || hasBlockingDiagnostics || schemaBusy}
          onClick={() => void validateWorkingJats()}
        >
          <CheckCircle2 size={16} aria-hidden="true" />
          {schemaBusy ? copy.validatingSchema : copy.validateSchema}
        </button>

        <button
          type="button"
          className="studio-menu-primary-action"
          disabled={!supported || hasBlockingDiagnostics || schemaBusy}
          onClick={() => void downloadJats().catch(error => setDownloadError({
            manuscriptId: manuscript.id, message: publicationErrorMessage(locale, error, copy.exportHasErrors),
          }))}
        >
          <Download size={16} aria-hidden="true" />
          {schemaBusy ? copy.validatingSchema : copy.download}
        </button>
      </div>

      {downloadError?.manuscriptId === manuscript.id && <p role="alert">{downloadError.message}</p>}
      {previewOpen ? (
        <pre className="jats-export-preview" aria-label={copy.preview}>
          <code>{result.xml}</code>
        </pre>
      ) : null}

      <p className="jats-export-schema-note">{copy.jats4rNote}</p>
      <p className="jats-export-schema-note">{copy.schemaNote}</p>
    </section>
  );
}
