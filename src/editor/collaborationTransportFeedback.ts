export type CollaborationTransportPhase =
  | 'connecting' | 'synchronizing' | 'synchronized'
  | 'slow' | 'disconnected' | 'denied' | 'unavailable';

const messages: Record<string, Record<CollaborationTransportPhase, string>> = {
  en: {
    connecting: 'Connecting to the shared document…',
    synchronizing: 'Connected. Synchronizing the shared document…',
    synchronized: 'Shared document synchronized.',
    slow: 'Synchronization is taking longer than expected. Check your connection.',
    disconnected: 'Shared editing connection interrupted. Recent changes may not yet be synchronized.',
    denied: 'Shared editing authentication failed. Check your access and account.',
    unavailable: 'Shared editing is unavailable. Check your connection and access.',
  },
  hu: {
    connecting: 'Kapcsolódás a megosztott dokumentumhoz…',
    synchronizing: 'Kapcsolat létrejött. A megosztott dokumentum szinkronizálása…',
    synchronized: 'A megosztott dokumentum szinkronizálva.',
    slow: 'A szinkronizálás a vártnál tovább tart. Ellenőrizze a kapcsolatot.',
    disconnected: 'A közös szerkesztési kapcsolat megszakadt. A legutóbbi módosítások még nem feltétlenül szinkronizálódtak.',
    denied: 'A közös szerkesztés hitelesítése sikertelen. Ellenőrizze a hozzáférést és a fiókot.',
    unavailable: 'A közös szerkesztés nem érhető el. Ellenőrizze a kapcsolatot és a hozzáférést.',
  },
  de: {
    connecting: 'Verbindung zum freigegebenen Dokument wird hergestellt…',
    synchronizing: 'Verbunden. Freigegebenes Dokument wird synchronisiert…',
    synchronized: 'Freigegebenes Dokument synchronisiert.',
    slow: 'Die Synchronisierung dauert länger als erwartet. Prüfen Sie die Verbindung.',
    disconnected: 'Die Verbindung zur gemeinsamen Bearbeitung wurde unterbrochen. Letzte Änderungen sind möglicherweise noch nicht synchronisiert.',
    denied: 'Authentifizierung für die gemeinsame Bearbeitung fehlgeschlagen. Prüfen Sie Zugriff und Konto.',
    unavailable: 'Gemeinsame Bearbeitung nicht verfügbar. Prüfen Sie Verbindung und Zugriff.',
  },
};

export function collaborationTransportMessage(phase: CollaborationTransportPhase, locale: string): string {
  const language = locale.toLowerCase().split(/[-_]/u)[0]!;
  return (messages[language] ?? messages.en!)[phase];
}
