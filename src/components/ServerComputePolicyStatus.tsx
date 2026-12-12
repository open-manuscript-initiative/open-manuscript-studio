import { useCallback, useEffect, useRef, useState } from 'react';
import { inspectServerComputePolicy, serverComputeOperations, type ServerComputeOperation, type ServerComputePolicy } from '../services/serverComputePolicy';

type PolicyState = { status: 'idle' | 'loading' | 'unavailable' } | { status: 'ready'; policy: ServerComputePolicy };

/** Discovery is explicit. Opening a local processing dialog never contacts the
 * shared server. A UI snapshot is not reused by the upload transport. */
export function useServerComputePolicy(active = false) {
  const [state, setState] = useState<PolicyState>({ status: 'idle' });
  const request = useRef<AbortController | null>(null);
  const check = useCallback(async (): Promise<ServerComputePolicy | null> => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState({ status: 'loading' });
    try {
      const policy = await inspectServerComputePolicy(controller.signal);
      if (request.current !== controller || controller.signal.aborted) return null;
      setState({ status: 'ready', policy });
      return policy;
    } catch {
      if (request.current === controller && !controller.signal.aborted) setState({ status: 'unavailable' });
      return null;
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, []);
  useEffect(() => {
    if (active) void check();
    return () => { request.current?.abort(); request.current = null; };
  }, [active, check]);
  return { state, check };
}

const text = {
  en: {
    title: 'Shared processing permissions', check: 'Check server permissions', retry: 'Check again',
    idle: 'Check the server permissions before choosing shared processing. This check sends no document content.',
    loading: 'Checking shared processing permissions…',
    unavailable: 'The server permissions could not be checked. Retry or use the local workstation.',
    coordination: 'This server only coordinates work. Document processing is disabled on the server; the local workstation remains available.',
    scope: 'These permissions come from the server configuration. Processing tools and available capacity have not been checked.',
    allowed: 'Permitted', disabled: 'Disabled on this server',
    operations: { renderPdf: 'PDF creation', pressPdf: 'Print PDF', pressProof: 'Print proof', inspectPdf: 'PDF page inspection', slicePdf: 'PDF page extraction', importPdf: 'PDF import', validateJats: 'JATS validation' },
  },
  hu: {
    title: 'Szerveres feldolgozási engedélyek', check: 'Szerveres engedélyek ellenőrzése', retry: 'Újraellenőrzés',
    idle: 'Szerveres feldolgozás választása előtt ellenőrizd az engedélyeket. Az ellenőrzés nem küld dokumentumtartalmat.',
    loading: 'Szerveres feldolgozási engedélyek ellenőrzése…',
    unavailable: 'A szerveres engedélyeket nem sikerült ellenőrizni. Próbáld újra, vagy használd a helyi munkaállomást.',
    coordination: 'Ez a szerver csak a közös munkát koordinálja. A szerveres dokumentumfeldolgozás ki van kapcsolva; a helyi munkaállomás továbbra is használható.',
    scope: 'Ezeket a műveleteket a szerver beállításai engedélyezik. A feldolgozóeszközök és a szabad kapacitás ellenőrzése még nem történt meg.',
    allowed: 'Engedélyezve', disabled: 'Ezen a szerveren kikapcsolva',
    operations: { renderPdf: 'PDF-előállítás', pressPdf: 'Nyomdai PDF', pressProof: 'Nyomdai próba', inspectPdf: 'PDF-oldalvizsgálat', slicePdf: 'PDF-oldalkivágás', importPdf: 'PDF-import', validateJats: 'JATS-validálás' },
  },
  de: {
    title: 'Berechtigungen für Serververarbeitung', check: 'Serverberechtigungen prüfen', retry: 'Erneut prüfen',
    idle: 'Prüfe vor der Serverauswahl die Berechtigungen. Diese Prüfung überträgt keinen Dokumentinhalt.',
    loading: 'Berechtigungen für Serververarbeitung werden geprüft…',
    unavailable: 'Die Serverberechtigungen konnten nicht geprüft werden. Erneut versuchen oder den lokalen Arbeitsplatz verwenden.',
    coordination: 'Dieser Server koordiniert nur die Zusammenarbeit. Die Dokumentverarbeitung auf dem Server ist deaktiviert; der lokale Arbeitsplatz bleibt verfügbar.',
    scope: 'Diese Berechtigungen stammen aus der Serverkonfiguration. Verarbeitungswerkzeuge und verfügbare Kapazität wurden noch nicht geprüft.',
    allowed: 'Erlaubt', disabled: 'Auf diesem Server deaktiviert',
    operations: { renderPdf: 'PDF-Erstellung', pressPdf: 'Druck-PDF', pressProof: 'Druckproof', inspectPdf: 'PDF-Seitenprüfung', slicePdf: 'PDF-Seitenextraktion', importPdf: 'PDF-Import', validateJats: 'JATS-Validierung' },
  },
};

export function ServerComputePolicyStatus({ locale, state, check, operation }: {
  locale: string; state: PolicyState; check: () => Promise<ServerComputePolicy | null>; operation?: ServerComputeOperation;
}) {
  const copy = text[locale.toLowerCase().split('-')[0] as keyof typeof text] ?? text.en;
  const operations = operation ? [operation] : serverComputeOperations;
  return <section aria-label={copy.title}>
    <p role={state.status === 'unavailable' ? 'alert' : 'status'}>
      {state.status === 'ready' ? state.policy.mode === 'coordination-only' ? copy.coordination : copy.scope : copy[state.status]}
    </p>
    {state.status === 'ready' && <ul>
      {operations.map(name => <li key={name}>{copy.operations[name]}: {state.policy.operations[name] ? copy.allowed : copy.disabled}</li>)}
    </ul>}
    <button type="button" disabled={state.status === 'loading'} onClick={() => { void check(); }}>
      {state.status === 'idle' ? copy.check : copy.retry}
    </button>
  </section>;
}
