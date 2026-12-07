import { getCatalogSurface } from '../i18n/catalogSurface';
import { useEffect, useRef, useState } from 'react';
import { discardCorruptStartupOfficeRecovery, resolveStartupOfficeRecovery } from '../app/lastSessionPersistence';
import type { StartupOfficeRecoveryState } from '../services/startupOfficeRecovery';

function recoveryCopy(locale: string) {
  const catalogCopy = getCatalogSurface(locale, 'interface', 'recovery');
  if (catalogCopy) return catalogCopy;

  if (locale.toLowerCase().startsWith('hu')) return {
    title: 'Megszakadt dokumentumimport',
    pending: 'Egy korábban ellenőrzött importálás félbeszakadt. Folytathatja az importálást, vagy elvetheti az előkészített másolatot.',
    stale: 'A munkamenet időközben megváltozott. A korábbi import nem írhatja felül az újabb munkát. Az importnapló elvethető.',
    corrupt: 'A helyreállítási napló sérült vagy nem ellenőrizhető. Automatikus helyreállítás nem lehetséges.',
    resume: 'Import helyreállítása', discard: 'Előkészített import elvetése', later: 'Később',
    busy: 'A helyreállítási döntés végrehajtása…', failed: 'A művelet nem igazolható. Ellenőrizze a munkamenetet, mielőtt újra próbálkozik.',
    corruptDiscard: 'Sérült importnapló törlése', corruptConfirm: 'Tudomásul veszem, hogy a sérült importmásolat törlődik. A korábbi mentett munkamenet megmarad.', corruptUnavailable: 'A napló biztonságos törléséhez szükséges azonosítás nem lehetséges. A napló változatlan marad.',
    confirmDiscard: 'Az előkészített importmásolat törlését jóváhagyom.',
  };
  if (locale.toLowerCase().startsWith('de')) return {
    title: 'Unterbrochener Dokumentimport',
    pending: 'Ein zuvor geprüfter Import wurde unterbrochen. Sie können den Import fortsetzen oder die vorbereitete Kopie verwerfen.',
    stale: 'Die Sitzung wurde inzwischen geändert. Der frühere Import darf neuere Arbeit nicht überschreiben. Das Importjournal kann verworfen werden.',
    corrupt: 'Das Wiederherstellungsjournal ist beschädigt oder nicht prüfbar. Eine automatische Wiederherstellung ist nicht möglich.',
    resume: 'Import wiederherstellen', discard: 'Vorbereiteten Import verwerfen', later: 'Später',
    busy: 'Wiederherstellungsentscheidung wird ausgeführt…', failed: 'Der Vorgang konnte nicht bestätigt werden. Prüfen Sie die Sitzung vor einem erneuten Versuch.',
    corruptDiscard: 'Beschädigtes Importjournal löschen', corruptConfirm: 'Ich bestätige das Löschen der beschädigten Importkopie. Die vorherige Sitzung bleibt erhalten.', corruptUnavailable: 'Das Journal kann nicht sicher identifiziert werden. Es bleibt unverändert.',
    confirmDiscard: 'Ich bestätige das Löschen der vorbereiteten Importkopie.',
  };
  return {
    title: 'Interrupted document import',
    pending: 'A previously checked import was interrupted. You can resume the import or discard the prepared copy.',
    stale: 'The session has changed. The previous import must not overwrite newer work. You can discard the import journal.',
    corrupt: 'The recovery journal is damaged or cannot be verified. Automatic recovery is not available.',
    resume: 'Recover import', discard: 'Discard prepared import', later: 'Later',
    busy: 'Applying recovery decision…', failed: 'The operation could not be confirmed. Check the session before trying again.',
    corruptDiscard: 'Delete damaged import journal', corruptConfirm: 'I confirm deletion of the damaged import copy. The previous saved session is retained.', corruptUnavailable: 'The journal cannot be safely identified for deletion. It remains unchanged.',
    confirmDiscard: 'I confirm deletion of the prepared import copy.',
  };
}

export function StartupOfficeRecoveryReview({ status, locale, onLater, onError }: {
  status: StartupOfficeRecoveryState;
  locale: string;
  onLater: () => void;
  onError: (message: string) => void;
}) {
  const copy = recoveryCopy(locale);
  const heading = useRef<HTMLHeadingElement>(null);
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [discardConfirmed, setDiscardConfirmed] = useState(false);
  useEffect(() => {
    heading.current?.focus();
    return () => { active.current?.abort(); };
  }, []);

  async function decide(choice: 'resume' | 'discard') {
    if (active.current || (choice === 'discard' && !discardConfirmed)) return;
    if (status.status === 'pending') {
      if (choice === 'resume' && status.stale) return;
    } else if (status.status !== 'corrupt' || !status.discardDigest || choice !== 'discard') return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try {
      if (status.status === 'corrupt') await discardCorruptStartupOfficeRecovery(status.discardDigest!, controller.signal);
      else await resolveStartupOfficeRecovery(choice, status, controller.signal);
    } catch {
      if (!controller.signal.aborted) onError(copy.failed);
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  return <main className="auth-page" aria-busy={busy} data-office-recovery={status.status}>
    <section className="auth-card" aria-labelledby="office-recovery-heading">
      <h1 id="office-recovery-heading" ref={heading} tabIndex={-1}>{copy.title}</h1>
      <p role="status">{busy ? copy.busy : status.status === 'pending' ? status.stale ? copy.stale : copy.pending : copy.corrupt}</p>
      {status.status === 'pending' && <>
        {!status.stale && <button type="button" disabled={busy} onClick={() => { void decide('resume'); }}>{copy.resume}</button>}
        <label><input type="checkbox" checked={discardConfirmed} disabled={busy}
          onChange={event => setDiscardConfirmed(event.target.checked)} /> {copy.confirmDiscard}</label>
        <button type="button" disabled={busy || !discardConfirmed} onClick={() => { void decide('discard'); }}>{copy.discard}</button>
      </>}
      {status.status === 'corrupt' && (status.discardDigest ? <>
        <label><input type="checkbox" checked={discardConfirmed} disabled={busy}
          onChange={event => setDiscardConfirmed(event.target.checked)} /> {copy.corruptConfirm}</label>
        <button type="button" disabled={busy || !discardConfirmed} onClick={() => { void decide('discard'); }}>{copy.corruptDiscard}</button>
      </> : <p>{copy.corruptUnavailable}</p>)}
      <button type="button" disabled={busy} onClick={onLater}>{copy.later}</button>
    </section>
  </main>;
}
