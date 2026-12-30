import { useState } from 'react';
import { useTranslation } from '../i18n';
import { workspaceRecoveryCopy } from '../i18n/workspaceRecovery';
import { downloadWorkspaceFile, type WorkspaceRecoveryState } from './disciplineWorkspace';
import { normalizeModuleLocale } from './moduleLocale';

export function WorkspaceRecovery({ locale, recovery }: { locale: string; recovery: WorkspaceRecoveryState }) {
  const { t } = useTranslation();
  const copy = workspaceRecoveryCopy(normalizeModuleLocale(locale));
  const [confirming, setConfirming] = useState(false);
  const { original, draft, issue, reset, retry } = recovery;
  return (
    <div className="discipline-workspace">
      <section className="discipline-workspace__section" role="alert">
        <strong>{copy[issue]}</strong>
        {draft !== undefined ? (
          <button type="button" onClick={() => downloadWorkspaceFile('workspace-draft.json', draft, 'application/json;charset=utf-8')}>
            {copy.draft}
          </button>
        ) : original !== null && (
          <button type="button" onClick={() => downloadWorkspaceFile('workspace-original.json', original, 'application/json;charset=utf-8')}>
            {copy.download}
          </button>
        )}
        {issue === 'unavailable' || issue === 'unsaved' ? <button type="button" onClick={retry}>{copy.retry}</button>
          : confirming ? (
            <>
              <p>{copy.warning}</p>
              <button type="button" onClick={() => setConfirming(false)}>{t('common.cancel')}</button>
              <button type="button" className="discipline-workspace__danger" onClick={() => {
                setConfirming(false);
                reset();
              }}>{copy.confirm}</button>
            </>
          ) : <button type="button" onClick={() => setConfirming(true)}>{copy.reset}</button>}
      </section>
    </div>
  );
}
