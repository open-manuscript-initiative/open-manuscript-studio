import { beforePublication } from './code/beforePublication';
import { matchesImportedJournalArticle } from '../model/issueStudyCitationMetadata';
import { readOmpVolumeOrigin, OMP_VOLUME_ORIGIN, LEGACY_OMP_VOLUME_ORIGIN } from '../model/ompVolumeOrigin';
import { ompVolumeMetadataTarget } from '../model/ompVolumeMetadataTarget';
import { assertOmpPublicationTarget, assertOmpPublicationReceipt } from '../model/ompPublicationTarget';
import { OmpVolumeMetadataPanel } from './OmpVolumeMetadataPanel';
import { OmpChapterPrintedPagePanel } from './OmpChapterPrintedPagePanel';
import { OmpVolumeBatchPanel } from './OmpVolumeBatchPanel';
import { IssuePdfRangeReviewPanel, type ApprovedIssuePdfSet } from './IssuePdfRangeReviewPanel';
import { OmpChapterStructuredExportPanel, type PreparedOmpChapterStructuredSet } from './OmpChapterStructuredExportPanel';
import { OmpChapterProofPanel } from './OmpChapterProofPanel';
import { prepareOmpPublicationProof } from '../app/ompChapterProofActions';
import { OjsWorkflowStatusPanel } from './OjsWorkflowStatusPanel';
import { useEffect, useMemo, useState } from 'react';

import { externalizeActiveManuscriptAssets } from '../app/assetActions';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation, tCatalog } from '../i18n';
import { getDocumentStructureProfile } from '../model/documentProfile';
import {
  getIntegrationCatalog,
  requestPublicationArtifact,
  type IntegrationConnection,
} from '../services/integrationApi';
import {
  preparePublicationArtifact,
  publicationArtifactFormatAvailableForDocument,
  type PreparedPublicationArtifact,
  type PublicationArtifactFormat,
  type PublicationArtifactProvider,
  type PublicationArtifactReceipt,
  type PublicationArtifactTarget,
} from '../services/publicationArtifact';
import type { OmiManuscript } from '../types/omi';
import './DirectSubmissionPanel.css';

const commonText = {
  hu: {
    title: 'Publikációs változat átadása OJS/OMP rendszerbe',
    choose: 'Válassz…',
    format: 'Publikációs formátum',
    locale: 'Változat nyelve',
    genre: 'Fájltípus',
    prepare: 'Validált artifact elkészítése',
    preparing: 'Artifact készítése és validálása…',
    busy: 'Feldolgozás…',
    changed:
      'A kézirat az artifact elkészítése óta megváltozott. Készíts új artifactot.',
    publication: 'Publikációváltozat',
    build: 'OMI build',
    digest: 'SHA-256',
    file: 'Fájl',
    size: 'Méret',
    preview: 'HTML-előnézet',
    xmlPreview: 'JATS XML előnézet',
    unavailable: 'Nem elérhető ezen a telepítésen',
    documentUnavailable:
      'Ez a formátum nem támogatott ennél a dokumentumtípusnál vagy kapcsolatnál.',
    formats: {
      html: 'HTML',
      jats: 'JATS XML',
      epub: 'EPUB 3 (Preview)',
      'pdf-print': 'PDF / nyomtatási',
      'pdf-interactive': 'PDF / interaktív',
    },
  },
  en: {
    title: 'Transfer publication artifact to OJS/OMP',
    choose: 'Choose…',
    format: 'Publication format',
    locale: 'Artifact language',
    genre: 'File genre',
    prepare: 'Build validated artifact',
    preparing: 'Building and validating artifact…',
    busy: 'Processing…',
    changed:
      'The manuscript changed after the artifact was prepared. Build it again.',
    publication: 'Publication version',
    build: 'OMI build',
    digest: 'SHA-256',
    file: 'File',
    size: 'Size',
    preview: 'HTML preview',
    xmlPreview: 'JATS XML preview',
    unavailable: 'Unavailable on this installation',
    documentUnavailable:
      'This format is unavailable for this document type or connection.',
    formats: {
      html: 'HTML',
      jats: 'JATS XML',
      epub: 'EPUB 3 (Preview)',
      'pdf-print': 'PDF / print',
      'pdf-interactive': 'PDF / interactive',
    },
  },
} as const;

function platformText(
  locale: string,
  provider: PublicationArtifactProvider | undefined,
) {
  const hu = locale === 'hu';
  const platform = provider === 'omp' ? 'OMP' : 'OJS';
  const isOmp = provider === 'omp';

  return {
    platform,
    connection: hu ? `${platform}-kapcsolat` : `${platform} connection`,
    key: hu
      ? `A személyes profilban mentett ${platform} szerkesztői API-kulcsot használjuk.`
      : `The saved personal ${platform} editorial API key is used.`,
    id: hu
      ? `Az ${platform}-beküldés azonosítója`
      : `${platform} submission ID`,
    inspect: hu
      ? 'Cél és támogatott kimenetek ellenőrzése'
      : 'Inspect destination and supported outputs',
    intro: hu
      ? isOmp
        ? 'Validált HTML-, JATS-, PDF- vagy EPUB-kimenet átadása egy meglévő, még nem publikált OMP-előállítási változatba. Az OMP szerkesztői jóváhagyása és közzététele külön lépés marad.'
        : 'Validált HTML-, JATS- vagy PDF-kimenet átadása egy meglévő, még nem publikált OJS-cikk előállítási szakaszába. Az OJS szerkesztője ellenőrzi és teszi közzé a változatot.'
      : isOmp
        ? 'Transfer validated HTML, JATS, PDF or EPUB output to an existing unpublished OMP Production version. Native OMP approval and publication remain separate editorial steps.'
        : 'Transfer validated HTML, JATS or PDF output to an existing unpublished OJS article in Production. The OJS editor remains responsible for review and publication.',
    confirm: hu
      ? isOmp
        ? 'Ellenőriztem a célkiadványt és az artifact provenance-adatait. Átadom az OMP-nek; ettől a formátum nem lesz jóváhagyott, elérhető vagy publikált.'
        : 'Ellenőriztem a célcikket és az artifact provenance-adatait. Átadom az OJS-nek; ettől a cikk még nem lesz publikálva.'
      : isOmp
        ? 'I checked the target publication and artifact provenance. Transfer it to OMP; this does not approve, expose, or publish the format.'
        : 'I checked the destination and artifact provenance. Transfer it to OJS; this does not publish the article.',
    transfer: hu ? 'Artifact átadása' : 'Transfer artifact',
    success: hu
      ? isOmp
        ? 'Az artifact OMP proofként bekerült, alapból nem jóváhagyott, nem elérhető és nem látható. Közzététel nem történt.'
        : 'A publikációs artifact az OJS-ben van, szerkesztői ellenőrzésre vár. Közzététel nem történt.'
      : isOmp
        ? 'The artifact is stored as an OMP proof and is unapproved, unavailable, and non-viewable by default. Nothing has been published.'
        : 'The publication artifact is in OJS and awaits editorial review. Nothing has been published.',
    unchanged: hu
      ? `Ez a pontos artifact már az ${platform} rendszerben van; nem készült új példány.`
      : `This exact artifact is already in ${platform}; no duplicate was created.`,
    noConnections: hu
      ? `Először állíts be ${platform}-kapcsolatot az Integrációk menüben.`
      : `First configure an ${platform} connection in Integrations.`,
    help: hu
      ? isOmp
        ? 'OMP 3.5 és Studio Integration 1.4.0.0 vagy újabb szükséges. Az OMP a provenance-t és az artifact SHA-256 lenyomatát újra ellenőrzi, majd natív Publication Format + proof objektumként tárolja.'
        : 'OJS 3.5 és Studio Integration 1.5.0.0 vagy újabb szükséges. Az OJS az omi-publication-build provenance-t és az artifact SHA-256 lenyomatát átvétel előtt újra ellenőrzi.'
      : isOmp
        ? 'Requires OMP 3.5 and Studio Integration 1.4.0.0 or newer. OMP independently verifies provenance and SHA-256, then stores the output as a native Publication Format + proof.'
        : 'Requires OJS 3.5 and Studio Integration 1.5.0.0 or newer. OJS independently verifies the omi-publication-build provenance and artifact SHA-256 before persistence.',
  };
}

interface PreparedState {
  artifact: PreparedPublicationArtifact;
  source: OmiManuscript;
  ompProof?: Awaited<ReturnType<typeof prepareOmpPublicationProof>>;
}

export function PublicationArtifactPanel() {
  const manuscript = useStudioStore((state) => state.manuscript);
  return (
    <PublicationArtifactForm key={manuscript.id} manuscript={manuscript} />
  );
}

function PublicationArtifactForm({
  manuscript,
}: {
  manuscript: OmiManuscript;
}) {
  const { locale: uiLocale } = useTranslation();
  const copy = uiLocale === 'hu' ? commonText.hu : commonText.en;
  const checkpoint = useStudioStore((state) => state.checkpoint);
  const documentKind = getDocumentStructureProfile(manuscript).kind;
  const importedVolume = manuscript.extensions?.[OMP_VOLUME_ORIGIN] !== undefined ||
    manuscript.extensions?.[LEGACY_OMP_VOLUME_ORIGIN] !== undefined;
  const volumeTarget = ompVolumeMetadataTarget(manuscript);
  const volumeBinding = volumeTarget ? {
    expectedInstallationId: volumeTarget.installationId,
    expectedContextId: volumeTarget.contextId,
  } : {};
  const [batchBusy, setBatchBusy] = useState(false);
  const [chapterPdfBusy, setChapterPdfBusy] = useState(false);
  const [chapterStructuredBusy, setChapterStructuredBusy] = useState(false);
  const [chapterProofBusy, setChapterProofBusy] = useState(false);
  const [chapterPdfSet, setChapterPdfSet] = useState<ApprovedIssuePdfSet | null>(null);
  const [chapterStructuredSet, setChapterStructuredSet] = useState<PreparedOmpChapterStructuredSet>();
  const [connections, setConnections] = useState<IntegrationConnection[]>([]);
  const [connectionId, setConnectionId] = useState('');
  const [submissionId, setSubmissionId] = useState(volumeTarget ? String(volumeTarget.submissionId) : '');
  const [target, setTarget] = useState<PublicationArtifactTarget>();
  const [format, setFormat] = useState<PublicationArtifactFormat>('html');
  const [locale, setLocale] = useState('');
  const [genreId, setGenreId] = useState('');
  const [prepared, setPrepared] = useState<PreparedState>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<
    'inspect' | 'prepare' | 'transfer' | null
  >(null);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<PublicationArtifactReceipt>();

  useEffect(() => {
    let active = true;
    void getIntegrationCatalog()
      .then((catalog) => {
        if (!active) return;
        setConnections(
          catalog
            .filter(
              (provider) =>
                provider.id === 'ojs' || provider.id === 'omp',
            )
            .flatMap((provider) => provider.connections)
            .filter(
              (connection) =>
                connection.enabled &&
                (documentKind === 'study' || connection.providerId === 'omp'),
            ),
        );
      })
      .catch((cause: unknown) => {
        if (active) setError(String(cause));
      });
    return () => {
      active = false;
    };
  }, [documentKind]);

  const selectedConnection = useMemo(
    () => connections.find((item) => item.id === connectionId),
    [connections, connectionId],
  );
  const provider =
    selectedConnection?.providerId === 'omp'
      ? 'omp'
      : selectedConnection?.providerId === 'ojs'
        ? 'ojs'
        : undefined;
  const platform = platformText(uiLocale, provider);
  const selectedCapability = target?.formats.find(
    (item) => item.id === format,
  );
  function supportsEpub(destination?: PublicationArtifactTarget | null) {
    return provider === 'omp' || (documentKind === 'study' && !!destination?.installationId &&
      !!destination.contextId && matchesImportedJournalArticle(manuscript, destination) && /^[a-f0-9]{64}$/.test(destination.workflowToken ?? ''));
  }
  const formatAllowed =
    selectedCapability?.available === true &&
    (format !== 'epub' || supportsEpub(target)) &&
    publicationArtifactFormatAvailableForDocument(manuscript, format);

  function invalidatePrepared(): void {
    setPrepared(undefined);
    setConfirmed(false);
    setReceipt(undefined);
    setError('');
  }

  function invalidateTarget(): void {
    setTarget(undefined);
    invalidatePrepared();
  }

  async function inspect(): Promise<void> {
    if (!provider) return;
    if (importedVolume && (!volumeTarget || provider !== 'omp' || Number(submissionId) !== volumeTarget.submissionId)) {
      setError('The imported OMP volume does not identify a valid exact publication target.');
      return;
    }
    invalidateTarget();
    setBusy('inspect');
    try {
      const result = await requestPublicationArtifact(connectionId, {
        action: 'inspect',
        manuscriptId: manuscript.id,
        submissionId: Number(submissionId),
        ...(volumeTarget ? { publicationId: volumeTarget.publicationId, ...volumeBinding } : {}),
      });
      if (!result.target) {
        throw new Error(
          `${platform.platform} returned no publication artifact destination.`,
        );
      }
      if (
        result.target.provenance.model !== 'omi-publication-build' ||
        result.target.provenance.version !== '0.1.0' ||
        result.target.provenance.digest !== 'sha256'
      ) {
        throw new Error(
          `The ${platform.platform} plugin advertises an incompatible publication provenance model.`,
        );
      }
      if (
        provider === 'omp' &&
        (
          result.target.authority?.representation !== 'publicationFormat' ||
          result.target.authority?.formatApprovedByDefault !== false ||
          result.target.authority?.formatAvailableByDefault !== false ||
          result.target.authority?.proofViewableByDefault !== false
        )
      ) {
        throw new Error(
          'The OMP plugin does not advertise the required native publication-authority boundary.',
        );
      }
      if (volumeTarget) assertOmpPublicationTarget(volumeTarget, result.target);
      setTarget(result.target);
      setLocale(
        result.target.locales.includes(manuscript.locale)
          ? manuscript.locale
          : result.target.locales[0] ?? '',
      );
      setGenreId(String(result.target.genres[0]?.id ?? ''));

      const available = result.target.formats.filter(
        (item) =>
          item.available &&
          (item.id !== 'epub' || supportsEpub(result.target)) &&
          publicationArtifactFormatAvailableForDocument(
            manuscript,
            item.id,
          ),
      );
      const preferred =
        available.find((item) =>
          documentKind === 'study'
            ? item.id === 'html'
            : item.id === 'pdf-print',
        ) ?? available[0];
      if (preferred) setFormat(preferred.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  }

  async function prepare(): Promise<void> {
    if (!target || !formatAllowed || busy) return;
    if (!await beforePublication(uiLocale)) return;
    invalidatePrepared();
    setBusy('prepare');

    try {
      await externalizeActiveManuscriptAssets();
      checkpoint('export');
      const committed = useStudioStore.getState().manuscript;
      let ompProof: PreparedState['ompProof'];
      if (provider === 'omp' && format === 'jats') {
        if (!target.installationId || !target.contextId) throw new Error('Inspect an exact OMP publication before preparing JATS.');
        const identity = { installationId: target.installationId, contextId: target.contextId,
          submissionId: target.submissionId, publicationId: target.publicationId };
        assertOmpPublicationTarget(identity, target);
        ompProof = await prepareOmpPublicationProof({ identity, manuscriptId: committed.id, format: 'jats', locale,
          genreId: Number(genreId), assertCurrent: () => {
            if (useStudioStore.getState().manuscript !== committed) throw new Error(copy.changed);
          }, send: request => requestPublicationArtifact(connectionId, request),
          prepare: remote => {
            if (remote.workflowToken !== target.workflowToken) throw new Error('OMP publication changed. Inspect again.');
            return preparePublicationArtifact(committed, 'jats', { jatsImageUrlTemplate: remote.jatsImages?.imageUrlTemplate,
              jatsImageTransfer: remote.jatsImages?.imageTransfer });
          },
        });
      }
      const artifact = ompProof?.artifact ?? await preparePublicationArtifact(committed, format);
      if (
        selectedCapability &&
        artifact.bytes.byteLength > selectedCapability.maxBytes
      ) {
        throw new Error(
          `${copy.formats[format]} exceeds the ${platform.platform} transfer limit (${formatBytes(
            selectedCapability.maxBytes,
          )}).`,
        );
      }
      setPrepared({ artifact, source: committed, ompProof });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  }

  async function transfer(): Promise<void> {
    if (
      !target ||
      !prepared ||
      prepared.source !== manuscript ||
      !confirmed ||
      !provider ||
      busy
    ) {
      return;
    }
    setBusy('transfer');
    setError('');
    setReceipt(undefined);

    try {
      if (prepared.ompProof) {
        // Consume this exact prepared request even if the transfer result is uncertain.
        setPrepared(undefined);
        setConfirmed(false);
        setReceipt(await prepared.ompProof.execute(true));
        return;
      }
      const artifact = prepared.artifact;
      if (importedVolume) {
        if (!volumeTarget || provider !== 'omp') throw new Error('Invalid imported OMP volume destination.');
        assertOmpPublicationTarget(volumeTarget, target);
        const fresh = await requestPublicationArtifact(connectionId, {
          action: 'inspect', manuscriptId: manuscript.id, submissionId: volumeTarget.submissionId,
          publicationId: volumeTarget.publicationId, ...volumeBinding,
        });
        if (!fresh.target) throw new Error('OMP did not return a fresh publication target.');
        assertOmpPublicationTarget(volumeTarget, fresh.target);
        if (fresh.target.workflowToken !== target.workflowToken ||
            useStudioStore.getState().manuscript !== prepared.source ||
            !fresh.target.locales.includes(locale) || !fresh.target.genres.some(g => g.id === Number(genreId)) ||
            !fresh.target.formats.some(f => f.id === artifact.format && f.available && f.maxBytes >= artifact.bytes.byteLength)) {
          throw new Error('The OMP publication, manuscript or transfer options changed. Inspect again.');
        }
      }
      const result = await requestPublicationArtifact(connectionId, {
        action: 'transfer',
        manuscriptId: manuscript.id,
        submissionId: target.submissionId,
        publicationId: target.publicationId,
        ...volumeBinding,
        ...(artifact.format === 'epub' && provider === 'ojs' ? { expectedInstallationId: target.installationId, expectedJournalId: target.contextId } : {}),
        locale,
        genreId: Number(genreId),
        format: artifact.format,
        mediaType: artifact.mediaType,
        fileName: artifact.fileName,
        artifactBase64: artifact.artifactBase64,
        build: artifact.build,
        confirmed: true,
        ...(target.workflowToken ? { expectedWorkflowToken: target.workflowToken } : {}),
      });
      if (!result.receipt) {
        throw new Error(
          `${platform.platform} returned no transfer receipt.`,
        );
      }
      if (
        provider === 'omp' &&
        !result.receipt.unchanged &&
        (
          result.receipt.formatApproved !== false ||
          result.receipt.formatAvailable !== false ||
          result.receipt.proofViewable !== false
        )
      ) {
        throw new Error(
          'OMP returned a receipt that violates the expected unapproved/non-viewable authority boundary.',
        );
      }
      if (volumeTarget) assertOmpPublicationReceipt(volumeTarget, artifact, result.receipt);
      setReceipt(result.receipt);
      setConfirmed(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  }

  const validSubmissionId =
    Number.isSafeInteger(Number(submissionId)) && Number(submissionId) > 0;
  const preparedIsCurrent = prepared?.source === manuscript;

  return (
    <section className="omi-direct-submission" aria-label={copy.title}>
      <h3>{copy.title}</h3>
      <p>{platform.intro}</p>
      {importedVolume && !volumeTarget ? <p role="alert">{uiLocale === 'hu' ? 'A kötet OMP-eredetazonosítása hiányos vagy nem egyértelmű. Importáld újra a kötetet.' : 'The OMP volume origin is incomplete or ambiguous. Import the volume again.'}</p> : null}
      {volumeTarget ? <p>{uiLocale === 'hu' ? 'Rögzített OMP-cél' : 'Bound OMP destination'}: {volumeTarget.installationId} · {volumeTarget.contextId} / {volumeTarget.submissionId} / {volumeTarget.publicationId}</p> : null}
      {provider ? <p>{platform.help}</p> : null}

      {!connections.length ? (
        <p>
          {tCatalog("/uncataloguedUi/components-publicationartifactpanel/first-configure-an-ojs-or-omp-connection-in-integratio-3b77850")}
        </p>
      ) : null}

      {importedVolume ? (volumeTarget ? <OmpVolumeBatchPanel key={manuscript.id} connections={connections} disabled={busy !== null || chapterPdfBusy || chapterStructuredBusy || chapterProofBusy} onBusy={setBatchBusy} /> : null) : <>
      <fieldset disabled={busy !== null}>
        <label>
          {provider ? platform.connection : tCatalog("/uncataloguedUi/components-publicationartifactpanel/publishing-connection-3c9fa55")}
          <select
            value={connectionId}
            onChange={(event) => {
              invalidateTarget();
              setConnectionId(event.target.value);
            }}
          >
            <option value="">{copy.choose}</option>
            {connections.map((connection) => (
              <option key={connection.id} value={connection.id}>
                {connection.providerId.toUpperCase()} ·{' '}
                {connection.displayName ?? connection.connectionKey}
              </option>
            ))}
          </select>
        </label>

        {provider ? (
          <>
            <label>
              {platform.id}
              <input
                type="number"
                min="1"
                step="1"
                value={submissionId}
                readOnly={importedVolume}
                onChange={(event) => {
                  invalidateTarget();
                  setSubmissionId(event.target.value);
                }}
              />
            </label>

            <p>{platform.key}</p>
            <button
              type="button"
              disabled={!validSubmissionId || (importedVolume && (!volumeTarget || provider !== 'omp'))}
              onClick={() => void inspect()}
            >
              {platform.inspect}
            </button>
          </>
        ) : null}

        {provider === 'ojs' && validSubmissionId && connectionId ? <OjsWorkflowStatusPanel key={`${connectionId}:${submissionId}`} connectionId={connectionId} submissionId={Number(submissionId)} /> : null}
        {target && provider ? (
          <>
            <p>
              <strong>{target.title}</strong> · {platform.platform} #
              {target.submissionId}
              {' · '}
              {copy.publication}: {target.publicationId}
            </p>

            <label>
              {copy.format}
              <select
                value={format}
                onChange={(event) => {
                  invalidatePrepared();
                  setFormat(
                    event.target.value as PublicationArtifactFormat,
                  );
                }}
              >
                {target.formats.map((item) => {
                  const allowed =
                    item.available &&
                    (item.id !== 'epub' || supportsEpub(target)) &&
                    publicationArtifactFormatAvailableForDocument(
                      manuscript,
                      item.id,
                    );
                  return (
                    <option
                      key={item.id}
                      value={item.id}
                      disabled={!allowed}
                    >
                      {copy.formats[item.id]}
                      {!item.available
                        ? ` — ${copy.unavailable}`
                        : !allowed
                          ? ` — ${copy.documentUnavailable}`
                          : ''}
                    </option>
                  );
                })}
              </select>
            </label>

            <label>
              {copy.locale}
              <select
                value={locale}
                onChange={(event) => {
                  invalidatePrepared();
                  setLocale(event.target.value);
                }}
              >
                {target.locales.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>

            <label>
              {copy.genre}
              <select
                value={genreId}
                onChange={(event) => {
                  invalidatePrepared();
                  setGenreId(event.target.value);
                }}
              >
                {target.genres.map((genre) => (
                  <option key={genre.id} value={genre.id}>
                    {genre.label}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              disabled={!formatAllowed || !locale || !genreId}
              onClick={() => void prepare()}
            >
              {busy === 'prepare' ? copy.preparing : copy.prepare}
            </button>

            {prepared ? (
              <>
                <dl className="jats-export-facts">
                  <div>
                    <dt>{copy.file}</dt>
                    <dd>{prepared.artifact.fileName}</dd>
                  </div>
                  <div>
                    <dt>{copy.size}</dt>
                    <dd>
                      {formatBytes(prepared.artifact.bytes.byteLength)}
                    </dd>
                  </div>
                  <div>
                    <dt>{copy.build}</dt>
                    <dd>
                      <code>{shortHash(prepared.artifact.build.id)}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>{copy.digest}</dt>
                    <dd>
                      <code>
                        {shortHash(
                          prepared.artifact.build.output.digest.value,
                        )}
                      </code>
                    </dd>
                  </div>
                </dl>

                {prepared.artifact.format === 'html' &&
                prepared.artifact.previewText ? (
                  <iframe
                    title={copy.preview}
                    sandbox=""
                    srcDoc={prepared.artifact.previewText}
                    style={{
                      width: '100%',
                      height: '24rem',
                      background: 'white',
                      border: '1px solid #ccc',
                    }}
                  />
                ) : null}

                {prepared.artifact.warnings?.length ? <ul role="status">{prepared.artifact.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul> : null}
                {prepared.artifact.format === 'jats' &&
                prepared.artifact.previewText ? (
                  <details>
                    <summary>{copy.xmlPreview}</summary>
                    <pre className="jats-export-preview">
                      <code>{prepared.artifact.previewText}</code>
                    </pre>
                  </details>
                ) : null}

                {!preparedIsCurrent ? (
                  <p role="status">{copy.changed}</p>
                ) : null}

                <label className="omi-direct-submission-confirm">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(event) =>
                      setConfirmed(event.target.checked)
                    }
                  />
                  {platform.confirm}
                </label>

                <button
                  type="button"
                  disabled={
                    !confirmed ||
                    !locale ||
                    !genreId ||
                    !preparedIsCurrent
                  }
                  onClick={() => void transfer()}
                >
                  {platform.transfer}
                </button>
              </>
            ) : null}
          </>
        ) : null}
      </fieldset>

      {busy && busy !== 'prepare' ? (
        <p role="status">{copy.busy}</p>
      ) : null}
      {receipt && provider ? (
        <div role="status">
          <p>{receipt.unchanged ? platform.unchanged : platform.success}</p>
          {provider === 'ojs' && receipt.galleyId ? (
            <p>{tCatalog("/interface/uiLabels/publicationArtifactPanel.ojs-galley-ffee6e3")} {receipt.galleyId}</p>
          ) : null}
          {provider === 'omp' && receipt.publicationFormatId ? (
            <p>{tCatalog("/interface/uiLabels/publicationArtifactPanel.omp-publication-format-a4bd230")} {receipt.publicationFormatId} {tCatalog("/interface/uiLabels/publicationArtifactPanel.proof-d1572d6")}{' '}
              {receipt.submissionFileId}
            </p>
          ) : null}
        </div>
      ) : null}

      {error ? <p role="alert">{error}</p> : null}
      </>}
      {volumeTarget && (readOmpVolumeOrigin(manuscript) as { mode?: string })?.mode === 'chapters' ?
        <fieldset disabled={busy !== null || batchBusy || chapterStructuredBusy || chapterProofBusy}><IssuePdfRangeReviewPanel key={`chapter-pdf:${manuscript.id}`} scope="omp-chapters" active={busy === null && !batchBusy && !chapterStructuredBusy && !chapterProofBusy} onBusyChange={setChapterPdfBusy} onApproved={setChapterPdfSet} /></fieldset> : null}
      {volumeTarget && (readOmpVolumeOrigin(manuscript) as { mode?: string })?.mode === 'chapters' ?
        <OmpChapterStructuredExportPanel key={`chapter-structured:${manuscript.id}`} disabled={busy !== null || batchBusy || chapterPdfBusy || chapterProofBusy} onBusy={setChapterStructuredBusy} onPrepared={setChapterStructuredSet} /> : null}
      {volumeTarget && (readOmpVolumeOrigin(manuscript) as { mode?: string })?.mode === 'chapters' ?
        <OmpChapterProofPanel key={`chapter-proof:${manuscript.id}`} pdfSet={chapterPdfSet} structuredSet={chapterStructuredSet}
          connections={connections} disabled={busy !== null || batchBusy || chapterPdfBusy || chapterStructuredBusy} onBusy={setChapterProofBusy} /> : null}
      {readOmpVolumeOrigin(manuscript) ? <OmpVolumeMetadataPanel key={`metadata:${manuscript.id}`} connections={connections} disabled={busy !== null || batchBusy || chapterPdfBusy || chapterStructuredBusy || chapterProofBusy} /> : null}
      {readOmpVolumeOrigin(manuscript) ? <OmpChapterPrintedPagePanel
        key={`pages:${manuscript.id}`} connections={connections.filter(item => item.providerId === 'omp')}
        disabled={busy !== null || batchBusy || chapterPdfBusy || chapterStructuredBusy || chapterProofBusy} /> : null}
    </section>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function shortHash(value: string): string {
  if (value.length <= 28) return value;
  return `${value.slice(0, 18)}…${value.slice(-10)}`;
}
