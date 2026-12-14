import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from '../i18n';
import { getStudioPlatform } from '../mobile/platform/platform';
import {
  inspectNativeWorkstation, startNativeWorkstation, stopNativeWorkstation,
  inspectWorkstationPackageStore, initializeWorkstationPackageStore, installWorkstationPackage, installWorkstationArchive,
  rollbackWorkstationPackage, checkWorkstationCatalog, installOnlineWorkstationPackage,
  newWorkstationDownloadId, getWorkstationDownloadProgress, cancelWorkstationDownload, type WorkstationDownloadProgress,
  type NativeWorkstationCapability, type NativeWorkstationLaunch, type WorkstationPackageStatus, type WorkstationPackageOffer,
  workstationStoreIssue, type WorkstationStoreIssue, inspectNativeProcessResources, type NativeProcessResources,
} from '../services/nativeWorkstation';
import { cancelProcessorChoice, configureProcessor, connectWorkstation, pairedPdfProfile, hasPairedWorkstation, clearPublicationProcessorSelection, inspectWorkstationCapabilities, inspectWorkstationResources, WorkstationLowMemoryError, WorkstationCpuPressureError, WorkstationCleanupUnverifiedError, needsProcessorChoice, selectServerProcessor, subscribeProcessorChoice } from '../services/publicationProcessor';

import { workstationOperations, type WorkstationCapabilities, type WorkstationResourceReport } from '../services/workstationCapabilities';
import { localWorkstationQueue } from '../services/localWorkstationQueue';
import { serverComputeOperations } from '../services/serverComputePolicy';
import { ServerComputePolicyStatus, useServerComputePolicy } from './ServerComputePolicyStatus';
import { ExternalPdfProbe } from './ExternalPdfProbe';
import { PdfEnvironmentComparison } from './PdfEnvironmentComparison';

const text = {
  en: ['PDF processing', 'For local PDF processing, import or publication validation, start the workstation processor and enter its session code. Selecting the Studio server authorizes supported shared processing for this tab.', 'Pairing code', 'Use this computer', 'Use Studio server for this tab', 'Cancel', 'Could not connect. Check the code, the Studio origin and local network access.'],
  hu: ['PDF-feldolgozás', 'Helyi PDF-feldolgozáshoz, importáláshoz vagy kiadványvalidáláshoz indítsd el a munkaállomás-feldolgozót, majd add meg a munkamenet kódját. A szerver választása az ezen a lapon támogatott központi feldolgozást engedélyezi.', 'Párosítási kód', 'Feldolgozás ezen a gépen', 'A Studio szerverének használata ezen a lapon', 'Mégse', 'Nem sikerült kapcsolódni. Ellenőrizd a kódot, a Studio címét és a helyi hálózat elérhetőségét.'],
  de: ['PDF-Verarbeitung', 'Starte für lokale PDF-Verarbeitung, Import oder Publikationsvalidierung den Arbeitsplatz-Prozessor und gib seinen Sitzungscode ein. Die Serverauswahl erlaubt unterstützte zentrale Verarbeitung für diesen Tab.', 'Kopplungscode', 'Auf diesem Computer verarbeiten', 'Studio-Server für diesen Tab verwenden', 'Abbrechen', 'Verbindung fehlgeschlagen. Prüfe Code, Studio-Adresse und lokalen Netzwerkzugriff.'],
};
const nativeText = {
  en: ['This desktop build uses an operator-installed, SHA-256-pinned runtime. The publishing tools are not bundled.', 'Start local workstation and pair', 'Stop Studio-managed workstation', 'Desktop workstation is not configured or is unavailable in this build. Manual pairing remains available.', 'No bundled native publication processor on mobile. Browser preview is local; other operations need a supported processor.', 'The local workstation could not be started or paired. Check the installation, pin and loopback port. No server fallback was attempted.', 'Configured desktop runtime (verified when started).', 'Studio-managed workstation is running.'],
  hu: ['Az asztali alkalmazás a rendszergazda által telepített, SHA-256 lenyomattal rögzített futtatókörnyezetet használja. A kiadványszerkesztő eszközök nincsenek beépítve.', 'Helyi feldolgozó indítása és párosítása', 'A Studio által indított feldolgozó leállítása', 'Az asztali feldolgozó nincs konfigurálva vagy ebben a kiadásban nem érhető el. A kézi párosítás továbbra is használható.', 'Mobilon nincs beépített natív kiadványfeldolgozó. A böngészős előnézet helyi; a további műveletekhez támogatott feldolgozó kell.', 'A helyi feldolgozó indítása vagy párosítása sikertelen. Ellenőrizd a telepítést, a lenyomatot és a helyi portot. Nem történt szerveres tartalékfeldolgozás.', 'Konfigurált asztali futtatókörnyezet (ellenőrzés indításkor).', 'A Studio által indított feldolgozó fut.'],
  de: ['Diese Desktop-Version verwendet eine lokal installierte, per SHA-256 fixierte Laufzeit. Publikationswerkzeuge sind nicht enthalten.', 'Lokalen Prozessor starten und koppeln', 'Von Studio gestarteten Prozessor stoppen', 'Der Desktop-Prozessor ist nicht konfiguriert oder nicht verfügbar. Manuelle Kopplung bleibt möglich.', 'Auf Mobilgeräten ist kein nativer Publikationsprozessor enthalten. Die Browser-Vorschau ist lokal; andere Vorgänge benötigen einen unterstützten Prozessor.', 'Start oder Kopplung fehlgeschlagen. Prüfe Installation, Prüfsumme und lokalen Port. Kein Server-Fallback.', 'Konfigurierte Desktop-Laufzeit (Prüfung beim Start).', 'Der von Studio gestartete Prozessor läuft.'],
};
const signedStoreText = {
  en: ['Local signed package store. All signed files are checked before startup; other configured OS tools remain external.',
    'This distribution has no enabled signed-package trust key. No native package fallback.',
    'Signed store configured; signature and payload verification are required at startup.',
    'Signed package generation', 'No active verified package is running.'],
  hu: ['Helyi, aláírt csomagtár. Indításkor minden aláírt fájl ellenőrzésre kerül; a külön beállított rendszereszközök külső függőségek maradnak.',
    'Ebben a kiadásban nincs engedélyezett csomag-aláírási bizalmi kulcs. Nincs automatikus helyettesítő feldolgozó.',
    'Aláírt csomagtár konfigurálva; az aláírás és a csomagtartalom ellenőrzése indításkor kötelező.',
    'Aláírt csomaggeneráció', 'Nem fut ellenőrzött csomaggeneráció.'],
  de: ['Lokaler signierter Paketspeicher. Alle signierten Dateien werden beim Start geprüft; separat konfigurierte Systemwerkzeuge bleiben extern.',
    'Für diese Distribution ist kein Paket-Vertrauensschlüssel aktiviert. Kein automatischer Ersatzprozessor.',
    'Signierter Paketspeicher konfiguriert; Signatur und Paketinhalt werden beim Start geprüft.',
    'Signierte Paketgeneration', 'Keine geprüfte Paketgeneration läuft.'],
};
const packageText = {
  en: {
    title: 'Local signed package manager', inspect: 'Verify installed packages', initialize: 'Initialize local store',
    install: 'Install or update from a folder', archive: 'Install or update from a package file', rollback: 'Restore previous generation', current: 'Verified active generation',
    previous: 'Verified previous generation', highWater: 'Highest accepted generation', none: 'None', newStore: 'Store not initialized.',
    selected: 'Selected generation (verify before launch)', prior: 'Previous selected generation', blocked: 'Store invalid or locked; verify before changing packages.', managed: 'Studio-managed local store', external: 'Explicitly configured operator store', unavailable: 'Signed package management is not enabled for this build or store.',
    notice: 'Only independently approved signed packages can be installed. Stop the local processor first. No automatic download or launch.',
    checkOnline: 'Check signed online catalog', installOnline: 'Download and install', noUpdate: 'No newer compatible package in the verified catalog.', offer: 'Available verified generation',
    onlineProgress: 'Checking the signed catalog or downloading and verifying the package…',
    cancelDownload: 'Cancel download', stopped: 'Installation was not performed. Check the catalog again to retry.',
    cancelling: 'Cancellation requested…', attempt: 'Transfer attempt',
    phases: { checking: 'Checking signed catalog', confirming: 'Waiting for confirmation', downloading: 'Downloading package',
      retrying: 'Resuming interrupted transfer', verifying: 'Verifying complete package', installing: 'Installing verified package (cannot cancel)' },
    progress: 'Checking package files or applying a local transaction…',
    failed: 'Package operation failed. Check the trusted build, signature, configured store, free disk space and whether another process is using it. Verify the store again.',
  },
  hu: {
    title: 'Helyi aláírt csomagkezelő', inspect: 'Telepített csomagok ellenőrzése', initialize: 'Helyi csomagtár létrehozása',
    install: 'Telepítés vagy frissítés mappából', archive: 'Telepítés vagy frissítés csomagfájlból', rollback: 'Korábbi generáció visszaállítása', current: 'Ellenőrzött aktív generáció',
    previous: 'Ellenőrzött korábbi generáció', highWater: 'Legmagasabb elfogadott generáció', none: 'Nincs', newStore: 'A csomagtár még nincs létrehozva.',
    selected: 'Kijelölt generáció (indításkor ellenőrizendő)', prior: 'Korábbi kijelölt generáció', blocked: 'A csomagtár hibás vagy zárolt; módosítás előtt ellenőrizd.', managed: 'A Studio által kezelt helyi csomagtár', external: 'Külön konfigurált rendszergazdai csomagtár', unavailable: 'Ebben a kiadásban vagy csomagtárban nincs engedélyezett aláírt csomagkezelés.',
    notice: 'Csak jóváhagyott és aláírt csomag telepíthető. Előbb állítsd le a helyi feldolgozót. Nincs automatikus letöltés vagy indítás.',
    checkOnline: 'Aláírt online katalógus ellenőrzése', installOnline: 'Letöltés és telepítés', noUpdate: 'Az ellenőrzött katalógusban nincs újabb kompatibilis csomag.', offer: 'Elérhető ellenőrzött generáció',
    onlineProgress: 'Aláírt katalógus ellenőrzése vagy csomag letöltése és ellenőrzése…',
    cancelDownload: 'Letöltés megszakítása', stopped: 'Nem történt telepítés. Az újrapróbálkozáshoz ellenőrizd a katalógust.',
    cancelling: 'Megszakítás folyamatban…', attempt: 'Letöltési kísérlet',
    phases: { checking: 'Aláírt katalógus ellenőrzése', confirming: 'Megerősítésre vár', downloading: 'Csomag letöltése',
      retrying: 'Megszakadt letöltés folytatása', verifying: 'Teljes csomag ellenőrzése', installing: 'Ellenőrzött csomag telepítése (nem megszakítható)' },
    progress: 'Csomagfájlok ellenőrzése vagy helyi tranzakció végrehajtása…',
    failed: 'A csomagművelet sikertelen. Ellenőrizd a megbízható kiadást, az aláírást, a csomagtárat, a szabad lemezterületet és más futó folyamatokat. Ellenőrizd újra a csomagtárat.',
  },
  de: {
    title: 'Lokale signierte Paketverwaltung', inspect: 'Installierte Pakete prüfen', initialize: 'Lokalen Paketspeicher erstellen',
    install: 'Aus Ordner installieren oder aktualisieren', archive: 'Aus Paketdatei installieren oder aktualisieren', rollback: 'Vorherige Generation wiederherstellen', current: 'Geprüfte aktive Generation',
    previous: 'Geprüfte vorherige Generation', highWater: 'Höchste akzeptierte Generation', none: 'Keine', newStore: 'Paketspeicher nicht initialisiert.',
    selected: 'Ausgewählte Generation (Prüfung beim Start)', prior: 'Vorherige ausgewählte Generation', blocked: 'Paketspeicher ungültig oder gesperrt; vor Änderungen prüfen.', managed: 'Lokaler Studio-Paketspeicher', external: 'Explizit konfigurierter Administratorspeicher', unavailable: 'Signierte Paketverwaltung für diesen Build oder Speicher nicht aktiviert.',
    notice: 'Nur freigegebene signierte Pakete können installiert werden. Prozessor zuerst stoppen. Kein automatischer Download oder Start.',
    checkOnline: 'Signierten Online-Katalog prüfen', installOnline: 'Herunterladen und installieren', noUpdate: 'Kein neueres kompatibles Paket im geprüften Katalog.', offer: 'Verfügbare geprüfte Generation',
    onlineProgress: 'Signierter Katalog oder Paketdownload wird geprüft…',
    cancelDownload: 'Download abbrechen', stopped: 'Keine Installation durchgeführt. Katalog erneut prüfen.',
    cancelling: 'Abbruch angefordert…', attempt: 'Downloadversuch',
    phases: { checking: 'Signierten Katalog prüfen', confirming: 'Bestätigung ausstehend', downloading: 'Paket herunterladen',
      retrying: 'Unterbrochenen Download fortsetzen', verifying: 'Vollständiges Paket prüfen', installing: 'Geprüftes Paket installieren (nicht abbrechbar)' },
    progress: 'Paketdateien werden geprüft oder eine lokale Transaktion ausgeführt…',
    failed: 'Paketvorgang fehlgeschlagen. Prüfe Build, Signatur, Speicher, freien Platz und andere Prozesse. Paketspeicher erneut prüfen.',
  },
};
const recoveryText = {
  en: {
    locked: 'A process may still own the local package store. Stop all Studio-managed processors and close other Studio instances, then verify again. If the lock remains, ask an administrator to verify that all processors have stopped before recovery. Never remove a lock based on its age.',
    'parent-locked': 'An initial store transaction may still be in progress. Close other Studio instances and verify again. If the marker remains, administrator review is required; do not initialize or delete the store to bypass it.',
    invalid: 'The store metadata, binding or directory is invalid or inaccessible. Do not reset the store or its generation counter. Ask an administrator to check the trusted build, key, permissions and verified backup.',
    'integrity-failed': 'At least one referenced signed package failed full verification. Do not start, install over or roll back the damaged store. Ask an administrator to inspect the approved package and verified backup.',
    'invalid-or-locked': 'The store could not be verified. Stop other processors and verify again; if the failure persists, ask an administrator to inspect the store. No server fallback was attempted.',
  },
  hu: {
    locked: 'A helyi csomagtárat még használhatja egy folyamat. Állítsd le az összes Studio által indított feldolgozót, zárd be a többi Studio-példányt, majd ellenőrizd újra. Ha a zárolás megmarad, rendszergazda ellenőrizze, hogy minden feldolgozó leállt. Pusztán a kora alapján ne törölj zárolást.',
    'parent-locked': 'Egy első csomagtár-telepítés még folyamatban lehet. Zárd be a többi Studio-példányt, majd ellenőrizd újra. Ha a zárolás megmarad, rendszergazdai ellenőrzés szükséges; ne hozd létre vagy töröld a tárat a zárolás megkerülésére.',
    invalid: 'A csomagtár állapota, kötése vagy könyvtára hibás, illetve nem hozzáférhető. Ne állítsd alaphelyzetbe a tárat vagy a generációszámlálót. Rendszergazda ellenőrizze a megbízható kiadást, a kulcsot, a jogosultságokat és az ellenőrzött mentést.',
    'integrity-failed': 'Legalább az egyik hivatkozott aláírt csomag teljes ellenőrzése sikertelen. Ne indítsd el, ne telepíts rá és ne állítsd vissza a sérült tárat. Rendszergazda ellenőrizze a jóváhagyott csomagot és az ellenőrzött mentést.',
    'invalid-or-locked': 'A csomagtár ellenőrzése sikertelen. Állítsd le a többi feldolgozót, majd ellenőrizd újra; tartós hiba esetén kérj rendszergazdai ellenőrzést. Nem történt szerveres tartalékfeldolgozás.',
  },
  de: {
    locked: 'Ein Prozess kann den lokalen Paketspeicher noch belegen. Alle Studio-Prozessoren stoppen, andere Studio-Instanzen schließen und erneut prüfen. Bleibt die Sperre bestehen, muss ein Administrator den Stillstand aller Prozessoren prüfen. Sperren nie allein wegen ihres Alters entfernen.',
    'parent-locked': 'Eine Erstinstallation kann noch laufen. Andere Studio-Instanzen schließen und erneut prüfen. Bleibt die Sperre bestehen, ist eine Administratorprüfung erforderlich; den Speicher nicht zur Umgehung erstellen oder löschen.',
    invalid: 'Speicherzustand, Bindung oder Verzeichnis sind ungültig oder nicht zugänglich. Speicher und Generationszähler nicht zurücksetzen. Vertrauenswürdigen Build, Schlüssel, Rechte und geprüfte Sicherung administrativ prüfen lassen.',
    'integrity-failed': 'Mindestens ein referenziertes signiertes Paket hat die vollständige Prüfung nicht bestanden. Den beschädigten Speicher nicht starten, überschreiben oder zurückrollen. Freigegebenes Paket und geprüfte Sicherung administrativ prüfen lassen.',
    'invalid-or-locked': 'Der Speicher konnte nicht geprüft werden. Andere Prozessoren stoppen und erneut prüfen; bei anhaltendem Fehler administrative Prüfung veranlassen. Kein Server-Fallback.',
  },
} satisfies Record<string, Record<WorkstationStoreIssue, string>>;

function capabilityStoreIssue(status: NativeWorkstationCapability['packageStoreStatus']): WorkstationStoreIssue | null {
  switch (status) {
    case 'locked': case 'parent-locked': case 'invalid': case 'integrity-failed': case 'invalid-or-locked': return status;
    default: return null;
  }
}

const pdfProfileText = {
  en: {
    'render-pdf/1': 'For standard PDF exports, Studio checks the job ID and the SHA-256 digests of the request and PDF.',
    legacy: 'This workstation uses the older PDF protocol. Update the workstation to enable per-job SHA-256 checks.',
    unsupported: 'This workstation advertises an incompatible PDF protocol. Studio will block standard PDF exports before sending the document.',
  },
  hu: {
    'render-pdf/1': 'Normál PDF-exportnál a Studio ellenőrzi a feladat azonosítóját, valamint a kérés és a PDF SHA-256-lenyomatát.',
    legacy: 'Ez a munkaállomás a korábbi PDF-protokollt használja. A feladatonkénti SHA-256-ellenőrzéshez frissítsd a helyi feldolgozót.',
    unsupported: 'A munkaállomás PDF-protokollja nem kompatibilis. A Studio még a dokumentum elküldése előtt leállítja a normál PDF-exportot.',
  },
  de: {
    'render-pdf/1': 'Beim regulären PDF-Export prüft Studio die Auftrags-ID sowie die SHA-256-Prüfsummen der Anfrage und der PDF-Datei.',
    legacy: 'Dieser Arbeitsplatz verwendet das ältere PDF-Protokoll. Aktualisiere den lokalen Prozessor für die SHA-256-Prüfung je Auftrag.',
    unsupported: 'Das PDF-Protokoll dieses Arbeitsplatzes ist inkompatibel. Studio stoppt den regulären PDF-Export vor der Übertragung des Dokuments.',
  },
};

const reportText = {
  en: {
    check: 'Check local dependencies', failed: 'Local dependency report unavailable. Check the pairing code, processor version or busy state.',
    lowMemory: 'Not enough available memory. Close other applications and retry locally. No server fallback.',
    cpuPressure: 'The local CPU is busy. Retry when the computer is less busy. No server fallback.',
    recovery: 'Local cleanup could not be verified. No new local job is allowed. Stop the processor and have an administrator verify that its tools have stopped and temporary files are safe before restarting. No server fallback.',
    intro: 'Detected prerequisites only; Chromium, fonts, exact print profiles and actual output are not verified.',
    runtime: 'Node.js runtime', node24: '24.x detected', unsupported: 'Unsupported Node.js major version',
    states: { detected: 'Prerequisites detected', 'missing-or-incompatible': 'Missing or incompatible', 'not-checked': 'Not checked' },
    operations: ['PDF rendering (CLI)', 'PDF page inspection', 'PDF page extraction', 'PDF import', 'JATS validation packages', 'EPUBCheck', 'PDF/X production', 'Press proofs'],
    recipe: 'Exact npm dependency recipe',
  },
  hu: {
    check: 'Helyi függőségek ellenőrzése', failed: 'A helyi függőségjelentés nem érhető el. Ellenőrizd a kódot, a feldolgozó verzióját vagy foglaltságát.',
    lowMemory: 'Nincs elegendő szabad memória. Zárj be más alkalmazásokat, majd próbáld újra helyben. Nem történt szerveres tartalékfeldolgozás.',
    cpuPressure: 'A helyi processzor túlterhelt. Próbáld újra kisebb terhelés mellett. Nem történt szerveres tartalékfeldolgozás.',
    recovery: 'A helyi takarítás nem igazolható. Új helyi feladat nem indítható. Állítsd le a feldolgozót, és újraindítás előtt rendszergazda ellenőrizze a feldolgozóeszközök leállását és az ideiglenes fájlok állapotát. Nem történt szerveres tartalékfeldolgozás.',
    intro: 'Az észlelt előfeltételek állapota. A Chromium, a betűkészletek, a pontos nyomdai profilok és a tényleges kimenet nincsenek ellenőrizve.',
    runtime: 'Node.js futtatókörnyezet', node24: '24.x észlelve', unsupported: 'Nem támogatott Node.js főverzió',
    states: { detected: 'Előfeltételek észlelve', 'missing-or-incompatible': 'Hiányzik vagy nem kompatibilis', 'not-checked': 'Nincs ellenőrizve' },
    operations: ['PDF-előállítás (CLI)', 'PDF-oldalak vizsgálata', 'PDF-oldalak kivágása', 'PDF-import', 'JATS-validálási csomagok', 'EPUBCheck', 'PDF/X-előállítás', 'Nyomdai próbák'],
    recipe: 'Rögzített npm-függőséglista',
  },
  de: {
    check: 'Lokale Abhängigkeiten prüfen', failed: 'Lokaler Abhängigkeitsbericht nicht verfügbar. Prüfe Kopplungscode, Prozessorversion oder Auslastung.',
    lowMemory: 'Nicht genügend verfügbarer Speicher. Andere Anwendungen schließen und lokal erneut versuchen. Kein Server-Fallback.',
    cpuPressure: 'Die lokale CPU ist ausgelastet. Bei geringerer Auslastung erneut versuchen. Kein Server-Fallback.',
    recovery: 'Die lokale Bereinigung ist nicht bestätigt. Keine neuen lokalen Aufgaben. Prozessor stoppen und vor einem Neustart durch einen Administrator den Stillstand der Werkzeuge und die temporären Dateien prüfen lassen. Kein Server-Fallback.',
    intro: 'Nur erkannte Voraussetzungen; Chromium, Schriften, genaue Druckprofile und tatsächliche Ausgaben sind nicht geprüft.',
    runtime: 'Node.js-Laufzeit', node24: '24.x erkannt', unsupported: 'Nicht unterstützte Node.js-Hauptversion',
    states: { detected: 'Voraussetzungen erkannt', 'missing-or-incompatible': 'Fehlt oder inkompatibel', 'not-checked': 'Nicht geprüft' },
    operations: ['PDF-Erstellung (CLI)', 'PDF-Seitenprüfung', 'PDF-Seitenextraktion', 'PDF-Import', 'JATS-Validierungspakete', 'EPUBCheck', 'PDF/X-Produktion', 'Druckproofs'],
    recipe: 'Liste festgelegter npm-Abhängigkeiten',
  },
};
const resourceText = {
  en: {
    check: 'Check local resource usage', failed: 'Local resource report unavailable. Check the pairing code or update the local processor.',
    intro: 'Snapshot only. Node CPU time and resident memory exclude Chromium, Java and other child processes. No background collection or server upload.',
    profile: 'Admission profile', reserve: 'Memory reserve', available: 'Available memory (admission estimate)',
    parallelism: 'Available logical parallelism', rss: 'Current Node resident memory', state: 'Processor state',
    busy: 'Busy', idle: 'Idle', last: 'Last completed attempt (including failed attempts)',
    document: 'Document operation', 'dependency-check': 'Dependency check', elapsed: 'Elapsed time',
    cpu: 'Node CPU time', endRss: 'Node resident memory at end', none: 'No completed attempt yet.',
    profiles: { conservative: 'Conservative', balanced: 'Balanced', compact: 'Compact', custom: 'Custom' },
    settings: 'The local administrator selects the profile before launch; all profiles permit one processing job at a time.',
    cpuThreshold: 'CPU admission threshold', disabled: 'Disabled', priority: 'Node scheduling priority', lowered: 'Lower priority verified', unavailable: 'Lower priority could not be verified',
  },
  hu: {
    check: 'Helyi erőforrás-használat ellenőrzése', failed: 'A helyi erőforrásjelentés nem érhető el. Ellenőrizd a párosítási kódot vagy frissítsd a helyi feldolgozót.',
    intro: 'Pillanatfelvétel. A Node CPU-ideje és rezidens memóriája nem tartalmazza a Chromium, Java és más gyermekfolyamatok terhelését. Nincs háttérbeli adatgyűjtés vagy szerveres feltöltés.',
    profile: 'Terhelési profil', reserve: 'Memóriatartalék', available: 'Elérhető memória (terhelési becslés)',
    parallelism: 'Elérhető logikai párhuzamosság', rss: 'A Node aktuális rezidens memóriája', state: 'Feldolgozó állapota',
    busy: 'Foglalt', idle: 'Szabad', last: 'Utolsó befejezett műveleti kísérlet (a sikerteleneket is beleértve)',
    document: 'Dokumentumművelet', 'dependency-check': 'Függőségellenőrzés', elapsed: 'Eltelt idő',
    cpu: 'Node CPU-idő', endRss: 'A Node rezidens memóriája a művelet végén', none: 'Még nincs befejezett kísérlet.',
    profiles: { conservative: 'Kímélő', balanced: 'Kiegyensúlyozott', compact: 'Kis memóriatartalékú', custom: 'Egyéni' },
    settings: 'A profilt a helyi rendszergazda indítás előtt állítja be. Minden profil egyszerre egy feldolgozási feladatot enged.',
    cpuThreshold: 'CPU-terhelési indítási küszöb', disabled: 'Kikapcsolva', priority: 'A Node ütemezési prioritása', lowered: 'Alacsonyabb prioritás ellenőrizve', unavailable: 'Az alacsonyabb prioritás nem igazolható',
  },
  de: {
    check: 'Lokale Ressourcennutzung prüfen', failed: 'Lokaler Ressourcenbericht nicht verfügbar. Kopplungscode prüfen oder lokalen Prozessor aktualisieren.',
    intro: 'Momentaufnahme. Node-CPU-Zeit und residenter Speicher schließen Chromium, Java und andere Kindprozesse aus. Keine Hintergrundsammlung oder Serverübertragung.',
    profile: 'Zulassungsprofil', reserve: 'Speicherreserve', available: 'Verfügbarer Speicher (Zulassungsschätzung)',
    parallelism: 'Verfügbare logische Parallelität', rss: 'Aktueller residenter Node-Speicher', state: 'Prozessorzustand',
    busy: 'Beschäftigt', idle: 'Bereit', last: 'Letzter abgeschlossener Versuch (auch fehlgeschlagene Versuche)',
    document: 'Dokumentvorgang', 'dependency-check': 'Abhängigkeitsprüfung', elapsed: 'Verstrichene Zeit',
    cpu: 'Node-CPU-Zeit', endRss: 'Residenter Node-Speicher am Ende', none: 'Noch kein abgeschlossener Versuch.',
    profiles: { conservative: 'Konservativ', balanced: 'Ausgewogen', compact: 'Kleine Speicherreserve', custom: 'Benutzerdefiniert' },
    settings: 'Das Profil wird vor dem Start lokal administriert. Alle Profile erlauben jeweils einen Verarbeitungsvorgang.',
    cpuThreshold: 'CPU-Zulassungsschwelle', disabled: 'Deaktiviert', priority: 'Node-Ausführungspriorität', lowered: 'Niedrigere Priorität bestätigt', unavailable: 'Niedrigere Priorität nicht bestätigt',
  },
};
const processResourceText = {
  en: {
    check: 'Check native process resources', failed: 'Native process accounting is unavailable.',
    none: 'No Studio-owned native processor is running.', count: 'Measured active processes',
    windowsCpu: 'Job CPU time since launch (including exited processes)',
    windowsMemory: 'Peak job memory (not current resident memory)',
    unixCpu: 'CPU time of sampled live processes since their starts',
    unixMemory: 'Sum of sampled resident memory (shared pages may be counted repeatedly)',
    windows: 'Windows Job Object accounting; the measurement covers the native job, not the entire computer.',
    unix: 'Best-effort Unix process-tree and group snapshot. Exited, inaccessible or reparented processes may be absent. Not a lifetime total.',
  },
  hu: {
    check: 'Natív feldolgozási folyamatok erőforrásainak ellenőrzése', failed: 'A natív folyamatmérés nem érhető el.',
    none: 'Nem fut a Studio által indított natív feldolgozó.', count: 'Mért aktív folyamatok',
    windowsCpu: 'A teljes Job Object CPU-ideje indítástól (a befejezett folyamatokkal együtt)',
    windowsMemory: 'A Job Object csúcsmemóriája (nem az aktuális rezidens memória)',
    unixCpu: 'A mért élő folyamatok CPU-ideje saját indulásuktól',
    unixMemory: 'A mért rezidens memória összege (a megosztott lapok többször szerepelhetnek)',
    windows: 'Windows Job Object mérés: a natív folyamatcsoportra vonatkozik, nem a teljes gépre.',
    unix: 'Közelítő Unix folyamatfa- és folyamatcsoport-pillanatfelvétel. A befejezett, nem hozzáférhető vagy más szülőhöz került folyamatok kimaradhatnak. Nem teljes élettartam-összeg.',
  },
  de: {
    check: 'Native Prozessressourcen prüfen', failed: 'Native Prozessmessung nicht verfügbar.',
    none: 'Kein von Studio gestarteter nativer Prozessor läuft.', count: 'Gemessene aktive Prozesse',
    windowsCpu: 'Job-CPU-Zeit seit Start (einschließlich beendeter Prozesse)',
    windowsMemory: 'Spitzenspeicher des Jobs (nicht aktueller residenter Speicher)',
    unixCpu: 'CPU-Zeit der gemessenen lebenden Prozesse seit ihrem Start',
    unixMemory: 'Summe des gemessenen residenten Speichers (gemeinsame Seiten ggf. mehrfach)',
    windows: 'Windows Job Object: Messung des nativen Jobs, nicht des gesamten Computers.',
    unix: 'Näherungsweise Unix-Prozessbaum- und Gruppenmomentaufnahme. Beendete, unzugängliche oder umgehängte Prozesse können fehlen. Keine Lebenszeitsumme.',
  },
};
const queueText = {
  en: {
    title: 'Local processing queue', enabled: 'Allow local waiting queue', paused: 'Paused',
    pause: 'Pause new jobs', resume: 'Resume queue', cancelAll: 'Cancel waiting jobs',
    admission: 'Waiting for workstation permit', cancelAdmission: 'Cancel permit wait', sharedWaiting: 'Workstation waiting requests', sharedReserved: 'Unused admission permit', yes: 'Yes', no: 'No',
    cancelActive: 'Cancel active operation', cancellationRequested: 'Cancellation requested', draining: 'Cancellation pending: the current stage is draining', cancellationNote: 'Cancellation stops the transfer. Compatible workers stop at the next safe stage boundary; an external tool may still be running.',
    cancel: 'Cancel', high: 'High priority', normal: 'Normal priority', active: 'Active transfer',
    waiting: 'Waiting', none: 'None', intro: 'This tab only. Up to four waiting jobs, 128 MiB total, and 90 seconds of waiting per job. Priority affects only waiting jobs. Compatible processors coordinate tabs with a body-free FIFO reservation. Older processors retain tab-only scheduling. Resource pressure may still reject a request.',
    operations: { render: 'PDF rendering', press: 'Press PDF', proof: 'Press proof', inspect: 'Page inspection', slice: 'PDF extraction', import: 'PDF import', jats: 'JATS validation', epub: 'EPUB validation', other: 'Local operation' },
  },
  hu: {
    title: 'Helyi feldolgozási feladatsor', enabled: 'Helyi várakozási sor engedélyezése', paused: 'Szünetel',
    pause: 'Új feladatok szüneteltetése', resume: 'Feladatsor folytatása', cancelAll: 'Várakozók megszakítása',
    admission: 'Várakozás a munkaállomás engedélyére', cancelAdmission: 'Engedélyre várakozás megszakítása', sharedWaiting: 'Várakozók a munkaállomáson', sharedReserved: 'Fel nem használt engedély', yes: 'Igen', no: 'Nem',
    cancelActive: 'Aktív művelet megszakítása', cancellationRequested: 'Megszakítás kérve', draining: 'Megszakítás folyamatban: az aktuális szakasz befejezésére vár', cancellationNote: 'A megszakítás leállítja az adatátvitelt. A kompatibilis feldolgozó a következő biztonságos szakaszhatáron áll meg; egy külső eszköz még futhat.',
    cancel: 'Mégse', high: 'Magas prioritás', normal: 'Normál prioritás', active: 'Aktív adatátvitel',
    waiting: 'Várakozik', none: 'Nincs', intro: 'Csak ezen a lapon. Legfeljebb négy várakozó feladat, összesen 128 MiB és feladatonként 90 másodperc várakozás. A prioritás csak a várakozókra vonatkozik. Kompatibilis feldolgozóknál a lapok közötti sorrendet adatmentes FIFO-foglalás biztosítja. Régebbi feldolgozóknál csak az adott lap ütemez. Erőforráshiány miatt a kérés továbbra is elutasítható.',
    operations: { render: 'PDF-előállítás', press: 'Nyomdai PDF', proof: 'Nyomdai próba', inspect: 'Oldalvizsgálat', slice: 'PDF-kivágás', import: 'PDF-import', jats: 'JATS-validálás', epub: 'EPUB-validálás', other: 'Helyi művelet' },
  },
  de: {
    title: 'Lokale Verarbeitungswarteschlange', enabled: 'Lokale Warteschlange zulassen', paused: 'Pausiert',
    pause: 'Neue Aufgaben pausieren', resume: 'Warteschlange fortsetzen', cancelAll: 'Wartende Aufgaben abbrechen',
    admission: 'Warten auf Arbeitsplatzfreigabe', cancelAdmission: 'Freigabewartezeit abbrechen', sharedWaiting: 'Wartende Anfragen am Arbeitsplatz', sharedReserved: 'Ungenutzte Freigabe', yes: 'Ja', no: 'Nein',
    cancelActive: 'Aktiven Vorgang abbrechen', cancellationRequested: 'Abbruch angefordert', draining: 'Abbruch ausstehend: laufende Phase wird beendet', cancellationNote: 'Der Abbruch stoppt die Übertragung. Kompatible Prozessoren stoppen an der nächsten sicheren Phasengrenze; ein externes Werkzeug kann noch laufen.',
    cancel: 'Abbrechen', high: 'Hohe Priorität', normal: 'Normale Priorität', active: 'Aktive Übertragung',
    waiting: 'Wartend', none: 'Keine', intro: 'Nur dieser Tab. Höchstens vier wartende Aufgaben, insgesamt 128 MiB und 90 Sekunden Wartezeit je Aufgabe. Priorität gilt nur für wartende Aufgaben. Kompatible Prozessoren koordinieren Tabs über eine datenfreie FIFO-Reservierung. Ältere Prozessoren planen nur im Tab. Ressourcenmangel kann Anfragen weiterhin ablehnen.',
    operations: { render: 'PDF-Erstellung', press: 'Druck-PDF', proof: 'Druckproof', inspect: 'Seitenprüfung', slice: 'PDF-Extraktion', import: 'PDF-Import', jats: 'JATS-Validierung', epub: 'EPUB-Validierung', other: 'Lokaler Vorgang' },
  },
};

export function LocalWorkstationQueueControls() {
  const { locale } = useTranslation();
  const copy = queueText[locale.split('-')[0] as keyof typeof queueText] ?? queueText.en;
  const queue = useSyncExternalStore(localWorkstationQueue.subscribe, localWorkstationQueue.getSnapshot, localWorkstationQueue.getSnapshot);
  return <details>
    <summary>{copy.title} ({queue.waiting.length}){queue.paused ? ' · ' + copy.paused : ''}</summary>
    <p>{copy.intro}</p>
    <label><input type="checkbox" checked={queue.enabled} onChange={event => localWorkstationQueue.setEnabled(event.target.checked)} /> {copy.enabled}</label>
    <p role="status">{copy.active}: {queue.active ? copy.operations[queue.active] : copy.none} · {copy.waiting}: {queue.waiting.length}</p>
    {queue.activeCancellable && <div>
      <button type="button" onClick={() => localWorkstationQueue.cancelActiveTransfer()}>{copy.cancelActive}</button>
      <p>{copy.cancellationNote}</p>
    </div>}
    {queue.activeCancellationRequested && <p role="status">{copy.cancellationRequested}</p>}
    {queue.enabled && <>
      <button type="button" onClick={() => localWorkstationQueue.setPaused(!queue.paused)}>{queue.paused ? copy.resume : copy.pause}</button>
      {queue.awaitingAdmission && <p role="status">{copy.admission}{' '}
        <button type="button" onClick={() => localWorkstationQueue.cancelAdmission()}>{copy.cancelAdmission}</button></p>}
      <button type="button" disabled={!queue.waiting.length && !queue.awaitingAdmission} onClick={() => localWorkstationQueue.cancelWaiting()}>{copy.cancelAll}</button>
      {queue.waiting.length > 0 && <ol>
        {[...queue.waiting].sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high')).map(job => <li key={job.id}>
          {copy.operations[job.operation]} · {job.priority === 'high' ? copy.high : copy.normal}{' '}
          <button type="button" onClick={() => localWorkstationQueue.setPriority(job.id, job.priority === 'high' ? 'normal' : 'high')}>{job.priority === 'high' ? copy.normal : copy.high}</button>{' '}
          <button type="button" onClick={() => localWorkstationQueue.cancel(job.id)}>{copy.cancel}</button>
        </li>)}
      </ol>}
    </>}
  </details>;
}
function useLabels() {
  const { locale } = useTranslation();
  return text[locale.split('-')[0] as keyof typeof text] ?? text.en;
}
export function PublicationProcessorSettings() {
  const labels = useLabels();
  return <button type="button" onClick={configureProcessor}>{labels[0]}</button>;
}
export function PublicationProcessorDialog() {
  const open = useSyncExternalStore(subscribeProcessorChoice, needsProcessorChoice);
  return open ? <ProcessorChoice /> : null;
}
function ProcessorChoice() {
  const labels = useLabels();
  const serverPolicy = useServerComputePolicy();
  const serverPermitted = serverPolicy.state.status === 'ready' && Object.values(serverPolicy.state.policy.operations).some(Boolean);
  const { locale } = useTranslation();
  const nativeLabels = nativeText[locale.split('-')[0] as keyof typeof nativeText] ?? nativeText.en;
  const platform = getStudioPlatform();
  const language = locale.split('-')[0];
  const packageLabels = packageText[language as keyof typeof packageText] ?? packageText.en;
  const signedLabels = signedStoreText[locale.split('-')[0] as keyof typeof signedStoreText] ?? signedStoreText.en;
  const pdfProfile = useSyncExternalStore(subscribeProcessorChoice, pairedPdfProfile);
  const pdfLabels = pdfProfileText[language as keyof typeof pdfProfileText] ?? pdfProfileText.en;
  const reportLabels = reportText[locale.split('-')[0] as keyof typeof reportText] ?? reportText.en;
  const resourceLabels = resourceText[language as keyof typeof resourceText] ?? resourceText.en;
  const sharedQueueLabels = queueText[language as keyof typeof queueText] ?? queueText.en;
  const [resources, setResources] = useState<WorkstationResourceReport | null>(null);
  const [resourceError, setResourceError] = useState(false);
  const processResourceLabels = processResourceText[language as keyof typeof processResourceText] ?? processResourceText.en;
  const [processResources, setProcessResources] = useState<NativeProcessResources | null | undefined>(undefined);
  const [processResourceError, setProcessResourceError] = useState(false);
  const [report, setReport] = useState<WorkstationCapabilities | null>(null);
  const [reportError, setReportError] = useState<boolean | 'low-memory' | 'cpu-pressure' | 'cleanup-unverified'>(false);
  const [capability, setCapability] = useState<NativeWorkstationCapability | null>(null);
  const [nativeError, setNativeError] = useState(false);
  const [packageStatus, setPackageStatus] = useState<WorkstationPackageStatus | null>(null);
  const [packageBusy, setPackageBusy] = useState(false);
  const [packageError, setPackageError] = useState(false);
  const [inspectionIssue, setInspectionIssue] = useState<WorkstationStoreIssue | null>(null);
  const recoveryLabels = recoveryText[language as keyof typeof recoveryText] ?? recoveryText.en;
  const storeIssue = inspectionIssue ?? capabilityStoreIssue(capability?.packageStoreStatus);
  const [onlineOffer, setOnlineOffer] = useState<WorkstationPackageOffer | null>(null);
  const [catalogChecked, setCatalogChecked] = useState(false);
  const [onlineBusy, setOnlineBusy] = useState(false);
  const [onlineOperationId, setOnlineOperationId] = useState<string | null>(null);
  const onlineOperation = useRef<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<WorkstationDownloadProgress | null>(null);
  const [cancelPending, setCancelPending] = useState(false);
  const [onlineStopped, setOnlineStopped] = useState(false);
  const base = import.meta.env.BASE_URL + 'local-typesetter/';
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      controller.current?.abort(); element?.close();
      if (onlineOperation.current) void cancelWorkstationDownload(onlineOperation.current).catch(() => {});
    };
  }, []);
  useEffect(() => {
    let current = true;
    void inspectNativeWorkstation().then(result => { if (current) setCapability(result); });
    return () => { current = false; };
  }, []);
  useEffect(() => {
    if (!onlineOperationId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const status = await getWorkstationDownloadProgress(onlineOperationId!);
        if (active && status?.operationId === onlineOperationId) setDownloadProgress(status);
      } catch {
        // Progress telemetry is optional; the native operation owns its state.
      } finally {
        if (active) timer = setTimeout(() => { void poll(); }, 350);
      }
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [onlineOperationId]);

  async function cancelDownload() {
    const id = onlineOperation.current;
    if (!id || cancelPending) return;
    setCancelPending(true);
    try {
      const accepted = await cancelWorkstationDownload(id);
      if (!accepted && onlineOperation.current === id) setCancelPending(false);
    } catch {
      if (onlineOperation.current === id) setCancelPending(false);
    }
  }

  async function startNative() {
    if (capability?.cleanupRequired) return;
    if (capability?.signedStore && !capability.running && storeIssue) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setNativeError(false); setError(false);
    let launch: NativeWorkstationLaunch | undefined;
    try {
      launch = await startNativeWorkstation();
      request.signal.throwIfAborted();
      await connectWorkstation(launch.code, AbortSignal.any([request.signal, AbortSignal.timeout(10000)]));
    } catch {
      if (launch?.started) await stopNativeWorkstation(launch.code).catch(() => {});
      if (!request.signal.aborted) {
        setCapability(await inspectNativeWorkstation());
        setBusy(false); setNativeError(true);
      }
    }
  }
  async function stopNative() {
    setBusy(true); setNativeError(false);
    setReport(null); setReportError(false); setResources(null); setResourceError(false); setProcessResources(undefined); setProcessResourceError(false);
    try { await stopNativeWorkstation(); clearPublicationProcessorSelection(); setCode(''); setPackageStatus(null); setInspectionIssue(null); setOnlineOffer(null); setCatalogChecked(false); }
    catch { setNativeError(true); }
    finally { setCapability(await inspectNativeWorkstation()); setBusy(false); }
  }
  async function managePackage(action: 'inspect' | 'initialize' | 'install' | 'archive' | 'rollback' | 'catalog' | 'online') {
    if (!capability?.packageManagerAvailable || capability.running || busy || packageBusy) return;
    const captured = packageStatus;
    const capturedOffer = onlineOffer;
    const online = action === 'catalog' || action === 'online';
    if (online && !capability.onlinePackageAvailable) return;
    if (action !== 'inspect' && storeIssue) return;
    if (action === 'inspect') { setPackageStatus(null); setInspectionIssue(null); }
    setPackageBusy(true); setBusy(true); setPackageError(false); setOnlineBusy(online);
    setOnlineStopped(false); setDownloadProgress(null); setCancelPending(false);
    setOnlineOffer(null); setCatalogChecked(false);
    setReport(null); setReportError(false); setResources(null); setResourceError(false); setProcessResources(undefined); setProcessResourceError(false);
    try {
      if (action === 'catalog' && captured) {
        setOnlineOffer(await checkWorkstationCatalog(captured));
        setCatalogChecked(true);
        return;
      }
      let result: WorkstationPackageStatus | null;
      if (action === 'inspect') result = await inspectWorkstationPackageStore();
      else if (action === 'initialize') result = await initializeWorkstationPackageStore(language);
      else if (action === 'install' && captured) result = await installWorkstationPackage(captured, language);
      else if (action === 'archive' && captured) result = await installWorkstationArchive(captured, language);
      else if (action === 'online' && captured && capturedOffer) {
        const id = newWorkstationDownloadId();
        onlineOperation.current = id; setOnlineOperationId(id);
        result = await installOnlineWorkstationPackage(captured, capturedOffer, language, id);
        if (result === null) setOnlineStopped(true);
      }
      else if (action === 'rollback' && captured?.previousSequence != null) result = await rollbackWorkstationPackage(captured, language);
      else throw new Error('Refresh package status first.');
      // A dismissed native dialog returns null, not a successful transaction.
      if (result !== null) {
        setPackageStatus(result);
        setInspectionIssue(null);
        if (action !== 'inspect') { clearPublicationProcessorSelection(); setCode(''); }
      }
    } catch (failure) {
      setPackageStatus(null);
      if (action === 'inspect') setInspectionIssue(workstationStoreIssue(failure));
      else setPackageError(true);
    } finally {
      setCapability(await inspectNativeWorkstation());
      onlineOperation.current = null; setOnlineOperationId(null); setDownloadProgress(null); setCancelPending(false);
      setBusy(false); setPackageBusy(false); setOnlineBusy(false);
    }
  }
  async function checkResources() {
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setResources(null); setResourceError(false); setProcessResources(undefined); setProcessResourceError(false);
    try {
      const result = await inspectWorkstationResources(code.trim(), AbortSignal.any([request.signal, AbortSignal.timeout(10000)]));
      if (!request.signal.aborted) setResources(result);
    } catch {
      if (!request.signal.aborted) setResourceError(true);
    } finally { if (!request.signal.aborted) setBusy(false); }
  }
  async function checkNativeResources() {
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setProcessResources(undefined); setProcessResourceError(false);
    try {
      const result = await inspectNativeProcessResources();
      if (!request.signal.aborted) setProcessResources(result);
    } catch {
      if (!request.signal.aborted) setProcessResourceError(true);
    } finally { if (!request.signal.aborted) setBusy(false); }
  }
  async function checkDependencies() {
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setReport(null); setReportError(false);
    try {
      const result = await inspectWorkstationCapabilities(code.trim(), AbortSignal.any([request.signal, AbortSignal.timeout(90000)]));
      if (!request.signal.aborted) setReport(result);
    } catch (failure) {
      if (!request.signal.aborted) setReportError(failure instanceof WorkstationLowMemoryError ? 'low-memory' : failure instanceof WorkstationCpuPressureError ? 'cpu-pressure' : failure instanceof WorkstationCleanupUnverifiedError ? 'cleanup-unverified' : true);
    } finally { if (!request.signal.aborted) setBusy(false); }
  }
  async function connect() {
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setError(false);
    try { await connectWorkstation(code.trim(), AbortSignal.any([request.signal, AbortSignal.timeout(10000)])); }
    catch { if (!request.signal.aborted) { setBusy(false); setError(true); } }
  }
  return <dialog ref={dialog} aria-labelledby="publication-processor-title" onCancel={e => { e.preventDefault(); if (!packageBusy) cancelProcessorChoice(); }}>
    <form onSubmit={e => { e.preventDefault(); void connect(); }}>
      <h2 id="publication-processor-title">{labels[0]}</h2><p>{labels[1]}</p>
      <p><a download="workstation.mjs" href={base + 'workstation.mjs'}>workstation.mjs</a> · <a target="_blank" rel="noreferrer" href={base + 'workstation.md'}>README</a> · <a download="package.json" href={base + 'workstation.package.json'}>{reportLabels.recipe}</a></p>
      <p><code>node workstation.mjs {window.location.origin}</code></p>
      <label>{labels[2]} <input type="password" autoComplete="off" value={code} disabled={busy} onChange={e => { setCode(e.target.value); setReport(null); setReportError(false); setResources(null); setResourceError(false); setProcessResources(undefined); setProcessResourceError(false); }} /></label>
      <button disabled={busy || !code.trim()}>{labels[3]}</button>
      {error && <p role="alert">{labels[6]}</p>}
    </form>
    {pdfProfile && !code.trim() && <p role="status">{pdfLabels[pdfProfile]}</p>}
    <LocalWorkstationQueueControls />
    <button type="button" disabled={busy || (!code.trim() && !hasPairedWorkstation())} onClick={() => { void checkDependencies(); }}>{reportLabels.check}</button>
    {reportError && <p role="alert">{reportError === 'low-memory' ? reportLabels.lowMemory : reportError === 'cpu-pressure' ? reportLabels.cpuPressure : reportError === 'cleanup-unverified' ? reportLabels.recovery : reportLabels.failed}</p>}
    {report && <section aria-label={reportLabels.check} aria-live="polite">
      <p>{reportLabels.intro}</p>
      <dl>
        <dt>{reportLabels.runtime}</dt><dd>{reportLabels[report.runtime]}</dd>
        {workstationOperations.map((operation, index) => <div key={operation}>
          <dt>{reportLabels.operations[index]}</dt><dd>{reportLabels.states[report.operations[operation]]}</dd>
        </div>)}
      </dl>
    </section>}
    <button type="button" disabled={busy || (!code.trim() && !hasPairedWorkstation())} onClick={() => { void checkResources(); }}>{resourceLabels.check}</button>
    {resourceError && <p role="alert">{resourceLabels.failed}</p>}
    {resources && <section aria-label={resourceLabels.check} aria-live="polite">
      <p>{resourceLabels.intro}</p>
      <dl>
        <dt>{resourceLabels.profile}</dt><dd>{resourceLabels.profiles[resources.profile]}</dd>
        <dt>{resourceLabels.reserve}</dt><dd>{resources.reserveMiB.toLocaleString(locale)} MiB</dd>
        <dt>{resourceLabels.available}</dt><dd>{resources.availableMiB.toLocaleString(locale)} MiB</dd>
        <dt>{resourceLabels.parallelism}</dt><dd>{resources.logicalParallelism.toLocaleString(locale)}</dd>
        {resources.cpuBusyPercent !== undefined && <><dt>{resourceLabels.cpuThreshold}</dt><dd>{resources.cpuBusyPercent === 100 ? resourceLabels.disabled : resources.cpuBusyPercent.toLocaleString(locale) + ' %'}</dd></>}
        {resources.priority !== undefined && <><dt>{resourceLabels.priority}</dt><dd>{resourceLabels[resources.priority]}</dd></>}
        <dt>{resourceLabels.rss}</dt><dd>{resources.nodeRssMiB.toLocaleString(locale)} MiB</dd>
        <dt>{resourceLabels.state}</dt><dd>{resources.cancellationPending ? sharedQueueLabels.draining : resources.busy ? resourceLabels.busy : resourceLabels.idle}</dd>
        {resources.queueWaiting !== undefined && <>
          <dt>{sharedQueueLabels.sharedWaiting}</dt><dd>{resources.queueWaiting}</dd>
          <dt>{sharedQueueLabels.sharedReserved}</dt><dd>{resources.queueReserved ? sharedQueueLabels.yes : sharedQueueLabels.no}</dd>
        </>}
      </dl>
      {resources.recoveryRequired && <p role="alert">{reportLabels.recovery}</p>}
      <p>{resourceLabels.settings}</p>
      <h3>{resourceLabels.last}</h3>
      {resources.lastAttempt ? <dl>
        <dt>{resourceLabels.state}</dt><dd>{resourceLabels[resources.lastAttempt.kind]}</dd>
        <dt>{resourceLabels.elapsed}</dt><dd>{resources.lastAttempt.elapsedMs.toLocaleString(locale)} ms</dd>
        <dt>{resourceLabels.cpu}</dt><dd>{resources.lastAttempt.nodeCpuMs.toLocaleString(locale)} ms</dd>
        <dt>{resourceLabels.endRss}</dt><dd>{resources.lastAttempt.nodeRssMiB.toLocaleString(locale)} MiB</dd>
      </dl> : <p>{resourceLabels.none}</p>}
    </section>}
    {platform === 'desktop' && <>
      <button type="button" disabled={busy} onClick={() => { void checkNativeResources(); }}>{processResourceLabels.check}</button>
      {processResourceError && <p role="alert">{processResourceLabels.failed}</p>}
      {processResources === null && <p role="status">{processResourceLabels.none}</p>}
      {processResources && <section aria-label={processResourceLabels.check} aria-live="polite">
        <p>{processResources.scope === 'windows-job-lifetime' ? processResourceLabels.windows : processResourceLabels.unix}</p>
        <dl>
          <dt>{processResourceLabels.count}</dt><dd>{processResources.activeProcesses.toLocaleString(locale)}</dd>
          <dt>{processResources.scope === 'windows-job-lifetime' ? processResourceLabels.windowsCpu : processResourceLabels.unixCpu}</dt><dd>{processResources.cpuMs.toLocaleString(locale)} ms</dd>
          <dt>{processResources.scope === 'windows-job-lifetime' ? processResourceLabels.windowsMemory : processResourceLabels.unixMemory}</dt><dd>{processResources.memoryMiB.toLocaleString(locale)} MiB</dd>
        </dl>
      </section>}
    </>}
    {platform === 'desktop' && <section aria-label={nativeLabels[1]}>
      {capability?.signedStore ? <>
        <p>{signedLabels[0]}</p>
        <p>{!capability.signedStoreTrustConfigured ? signedLabels[1] :
          capability.runningPackageSequence != null ? signedLabels[3] + ': ' + capability.runningPackageSequence :
          capability.configured ? signedLabels[2] : nativeLabels[3]}</p>
        {capability.runningPackageSequence == null && <p>{signedLabels[4]}</p>}
      </> : <>
        <p>{nativeLabels[0]}</p>
        <p>{capability?.running ? nativeLabels[7] : capability?.configured ? nativeLabels[6] : nativeLabels[3]}</p>
      </>}
      {capability?.packageStoreStatus === 'unavailable' && <p>{packageLabels.unavailable}</p>}
      {capability?.packageManagerAvailable && <section aria-label={packageLabels.title} aria-busy={packageBusy}>
        <h3>{packageLabels.title}</h3>
        <p>{capability.externalStore ? packageLabels.external : packageLabels.managed}</p>
        <p>{packageLabels.notice}</p>
        {storeIssue && <p role="alert">{recoveryLabels[storeIssue]}</p>}
        {!packageStatus && capability.selectedPackageSequence != null && <p>{packageLabels.selected}: {capability.selectedPackageSequence}</p>}
        {!packageStatus && capability.previousPackageSequence != null && <p>{packageLabels.prior}: {capability.previousPackageSequence}</p>}
        <button type="button" disabled={busy || capability.running} onClick={() => { void managePackage('inspect'); }}>{packageLabels.inspect}</button>
        {packageStatus && !storeIssue && <div aria-live="polite">
          {packageStatus.initialized ? <dl>
            <dt>{packageLabels.current}</dt><dd>{packageStatus.currentSequence ?? packageLabels.none}</dd>
            <dt>{packageLabels.previous}</dt><dd>{packageStatus.previousSequence ?? packageLabels.none}</dd>
            <dt>{packageLabels.highWater}</dt><dd>{packageStatus.highWater}</dd>
          </dl> : <p>{packageLabels.newStore}</p>}
          {!packageStatus.initialized && capability.externalStore && <button type="button" disabled={busy || capability.running} onClick={() => { void managePackage('initialize'); }}>{packageLabels.initialize}</button>}
          <button type="button" disabled={busy || capability.running} onClick={() => { void managePackage('archive'); }}>{packageLabels.archive}</button>
          <button type="button" disabled={busy || capability.running} onClick={() => { void managePackage('install'); }}>{packageLabels.install}</button>
          {capability.onlinePackageAvailable && <>
            <button type="button" disabled={busy || capability.running} onClick={() => { void managePackage('catalog'); }}>{packageLabels.checkOnline}</button>
            {catalogChecked && !onlineOffer && <p role="status">{packageLabels.noUpdate}</p>}
            {onlineOffer && <div>
              <p>{packageLabels.offer}: {onlineOffer.releaseSequence} · {(onlineOffer.bytes / (1024 * 1024)).toFixed(1)} MiB · {onlineOffer.target}</p>
              <button type="button" disabled={busy || capability.running} onClick={() => { void managePackage('online'); }}>{packageLabels.installOnline}</button>
            </div>}
          </>}
          {packageStatus.previousSequence != null && <button type="button" disabled={busy || capability.running} onClick={() => { void managePackage('rollback'); }}>{packageLabels.rollback}</button>}
        </div>}
        {packageBusy && !downloadProgress && <p role="status">{onlineBusy ? packageLabels.onlineProgress : packageLabels.progress}</p>}
        {packageBusy && downloadProgress && <div>
          <p role="status">{packageLabels.phases[downloadProgress.phase]}{downloadProgress.attempt > 0 ? ' · ' + packageLabels.attempt + ' ' + downloadProgress.attempt + '/3' : ''}</p>
          {downloadProgress.totalBytes > 0 && <>
            <progress aria-label={packageLabels.phases[downloadProgress.phase]} value={downloadProgress.receivedBytes} max={downloadProgress.totalBytes}/>
            <p>{(downloadProgress.receivedBytes / (1024 * 1024)).toFixed(1)} / {(downloadProgress.totalBytes / (1024 * 1024)).toFixed(1)} MiB · {Math.floor(100 * downloadProgress.receivedBytes / downloadProgress.totalBytes)}%</p>
          </>}
          {downloadProgress.phase !== 'installing' && downloadProgress.phase !== 'confirming' &&
            <button type="button" disabled={cancelPending || downloadProgress.cancelRequested} onClick={() => { void cancelDownload(); }}>
              {cancelPending || downloadProgress.cancelRequested ? packageLabels.cancelling : packageLabels.cancelDownload}
            </button>}
        </div>}
        {onlineStopped && <p role="status">{packageLabels.stopped}</p>}
        {packageError && <p role="alert">{packageLabels.failed}</p>}
      </section>}
      {capability?.cleanupRequired && <p role="alert">{reportLabels.recovery}</p>}
      {(capability?.configured || capability?.running) && <button type="button" disabled={busy || capability.cleanupRequired || (capability.signedStore && !capability.running && (storeIssue != null || (packageStatus != null && packageStatus.currentSequence == null)))} onClick={() => { void startNative(); }}>{nativeLabels[1]}</button>}
      {capability?.running && <button type="button" disabled={busy} onClick={() => { void stopNative(); }}>{nativeLabels[2]}</button>}
      {nativeError && <p role="alert">{nativeLabels[5]}</p>}
    </section>}
    {(platform === 'android' || platform === 'ios') && <p>{nativeLabels[4]}</p>}
    <ExternalPdfProbe locale={locale} />
    <PdfEnvironmentComparison locale={locale} />
    <ServerComputePolicyStatus locale={locale} {...serverPolicy} />
    <button type="button" disabled={busy || serverPolicy.state.status === 'loading' || serverPolicy.state.status === 'unavailable' ||
      (serverPolicy.state.status === 'ready' && !serverPermitted)}
      onClick={() => {
        setBusy(true);
        void serverPolicy.check().then(policy => {
          if (policy && serverComputeOperations.some(operation => policy.operations[operation])) selectServerProcessor();
        }).finally(() => setBusy(false));
      }}>{labels[4]}</button>
    <button type="button" disabled={packageBusy} onClick={cancelProcessorChoice}>{labels[5]}</button>
  </dialog>;
}
