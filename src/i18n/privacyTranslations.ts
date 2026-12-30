import { getCatalogSurface } from './catalogSurface';
export function getPrivacyCopy(locale: string) {
  const localized = getCatalogSurface(locale, 'interface', 'privacy');
  if (localized) return localized;

  if (locale === 'hu') return {
    title: 'Adatvédelem és személyes adatok', loading: 'Tájékoztató betöltése…',
    missing: 'Ehhez a szerverhez az üzemeltető még nem adott meg ellenőrzött adatkezelési tájékoztatást. A regisztráció előtt kérje azt a szerver üzemeltetőjétől.',
    unavailable: 'A szerver adatkezelési tájékoztatója most nem érhető el.', retry: 'Újrapróbálás',
    controller: 'Adatkezelő', dpo: 'Adatvédelmi tisztviselő', notice: 'Teljes adatkezelési tájékoztató', version: 'Verzió',
    purpose: 'Cél', categories: 'Adatok', legalBasis: 'Jogalap', retention: 'Megőrzés', recipients: 'Címzettek', internationalTransfers: 'Nemzetközi adattovábbítás',
    rights: 'Joggyakorlás', dataSources: 'Adatok forrása', requiredData: 'Kötelező adatok és következmények', automatedDecisions: 'Automatizált döntéshozatal',
    cookies: 'Sütik és eszköztárolás', backups: 'Biztonsági mentések', deletion: 'Törlés és megmaradó adatok', authority: 'Panasz a felügyeleti hatóságnál',
    contact: 'Adatvédelmi kérelem küldése', subject: 'OMI – érintetti joggyakorlási kérelem',
    contactHint: 'Hozzáférést, helyesbítést, törlést, korlátozást, tiltakozást vagy – feltételeinek fennállásakor – adathordozhatóságot kérhet. A kérelmekre főszabály szerint egy hónapon belül kell válaszolni. A hivatkozás a levelezőprogramot nyitja meg; az üzenetet Ön küldi el.',
    export: 'Fiókadatok másolatának letöltése', exporting: 'Másolat készítése…',
    exportHint: 'JSON-másolat a profilról, a kapcsolt belépési azonosítókról, az intézményi tagságról és a belépési metaadatokról. A kéziratok, bírálatok és naplók teljes körű adatigényléséhez forduljon az adatkezelőhöz.',
    externalIdentityTitle: 'Külső azonosítószolgáltatók',
    externalIdentityInfo: "A választható külső belépés (ORCID, Google, Microsoft, GitHub, Apple, Facebook, LinkedIn, Discord, GitLab, X vagy intézményi szolgáltató) a kibocsátót és a tartós szolgáltatói azonosítót, valamint ha rendelkezésre áll, a nevet, az e-mail-címet és annak ellenőrzési metaadatait használja. Az ORCID elsődlegesen az ORCID iD-t igazolja. A Stúdió a kapcsolt azonosítót és a korlátozott ellenőrzési metaadatokat tárolja, a külső jelszavakat és a belépési hozzáférési vagy frissítési tokeneket nem. A szolgáltatók saját adatvédelmi feltételeik szerint kezelik az adatokat; a kiválasztott szerver adatkezelője felel a saját adatkezeléséért. Az engedélyezett szolgáltatókat a szerver tájékoztatója ismerteti.",
    technicalAuditTitle: 'Technikai auditnaplók megőrzése',
    technicalAuditInfo: 'A program 90 napos integrációs/modulnapló- és 180 napos jogosultsági/együttműködési auditnapló-törlési alapértelmezést támogat. Az automatikus törlés csak akkor valósul meg, ha az üzemeltető az adatbázis-karbantartást valóban ütemezte. A tényleges megőrzési rendet és jogalapot a szerver üzemeltetőjének közzétett tájékoztatója határozza meg; a szervernaplók rotációja ettől független.',
    exportError: 'A fiókadatok másolata nem tölthető le.', back: 'Vissza a Stúdióhoz',
  };
  if (locale === 'de') return {
    title: 'Datenschutz und personenbezogene Daten', loading: 'Datenschutzhinweise werden geladen…',
    missing: 'Für diesen Server hat der Betreiber noch keine geprüften Datenschutzhinweise bereitgestellt. Fordern Sie diese vor der Registrierung beim Serverbetreiber an.',
    unavailable: 'Die Datenschutzhinweise dieses Servers sind derzeit nicht verfügbar.', retry: 'Erneut versuchen',
    controller: 'Verantwortlicher', dpo: 'Datenschutzbeauftragter', notice: 'Vollständige Datenschutzhinweise', version: 'Version',
    purpose: 'Zweck', categories: 'Daten', legalBasis: 'Rechtsgrundlage', retention: 'Aufbewahrung', recipients: 'Empfänger', internationalTransfers: 'Internationale Datenübermittlung',
    rights: 'Betroffenenrechte', dataSources: 'Datenquellen', requiredData: 'Erforderliche Daten und Folgen', automatedDecisions: 'Automatisierte Entscheidungen',
    cookies: 'Cookies und Gerätespeicher', backups: 'Sicherungskopien', deletion: 'Löschung und verbleibende Daten', authority: 'Beschwerde bei der Aufsichtsbehörde',
    contact: 'Datenschutzanfrage senden', subject: 'OMI – Antrag auf Ausübung von Betroffenenrechten',
    contactHint: 'Sie können Auskunft, Berichtigung, Löschung, Einschränkung, Widerspruch oder gegebenenfalls Datenübertragbarkeit verlangen. Anfragen sind grundsätzlich innerhalb eines Monats zu beantworten. Der Link öffnet Ihr E-Mail-Programm; Sie versenden die Nachricht selbst.',
    export: 'Kopie der Kontodaten herunterladen', exporting: 'Kopie wird erstellt…',
    exportHint: 'JSON-Kopie von Profil, verknüpften Anmeldeidentitäten, institutionellen Mitgliedschaften und Anmeldemetadaten. Für eine vollständige Auskunft einschließlich Manuskripten, Gutachten und Protokollen wenden Sie sich an den Verantwortlichen.',
    externalIdentityTitle: 'Externe Identitätsanbieter',
    externalIdentityInfo: "Bei optionaler externer Anmeldung (ORCID, Google, Microsoft, GitHub, Apple, Facebook, LinkedIn, Discord, GitLab, X oder institutioneller Anbieter) werden Aussteller und dauerhafte Anbieterkennung sowie, sofern verfügbar, Name, E-Mail und Verifikationsdaten verwendet. ORCID bestätigt vor allem die ORCID iD. Studio speichert die verknüpfte Identität und begrenzte Verifikationsdaten, keine externen Passwörter oder Anmeldezugriffs- und Aktualisierungstoken. Anbieter verarbeiten Daten nach eigenen Datenschutzhinweisen; der Verantwortliche des gewählten Servers bleibt für seine Verarbeitung verantwortlich. Die aktivierten Anbieter stehen in den Datenschutzhinweisen des Servers.",
    technicalAuditTitle: 'Aufbewahrung technischer Auditprotokolle',
    technicalAuditInfo: 'Die Software unterstützt standardmäßige Löschfristen von 90 Tagen für Integrations-/Modulprotokolle und 180 Tagen für Administrator-/Zusammenarbeitsberechtigungen. Die automatische Löschung erfolgt nur bei aktivierter Wartungsplanung durch den Betreiber. Die tatsächlich geltenden Zwecke, Rechtsgrundlagen und Fristen stehen in den Datenschutzhinweisen des gewählten Servers. Systemprotokollrotation ist unabhängig davon.',
    exportError: 'Die Kontodaten konnten nicht heruntergeladen werden.', back: 'Zurück zum Studio',
  };
  return {
    title: 'Privacy and personal data', loading: 'Loading privacy information…',
    missing: 'The operator has not supplied reviewed privacy information for this server. Request it from the server operator before registering.',
    unavailable: 'This server’s privacy information is currently unavailable.', retry: 'Retry',
    controller: 'Controller', dpo: 'Data protection officer', notice: 'Full privacy notice', version: 'Version',
    purpose: 'Purpose', categories: 'Data', legalBasis: 'Legal basis', retention: 'Retention', recipients: 'Recipients', internationalTransfers: 'International transfers',
    rights: 'Your rights', dataSources: 'Data sources', requiredData: 'Required data and consequences', automatedDecisions: 'Automated decisions',
    cookies: 'Cookies and device storage', backups: 'Backups', deletion: 'Deletion and retained data', authority: 'Complain to the supervisory authority',
    contact: 'Send a privacy request', subject: 'OMI – data subject rights request',
    contactHint: 'You may request access, rectification, erasure, restriction, objection or, where applicable, portability. Requests normally require a response within one month. The link opens your mail application; you send the message yourself.',
    export: 'Download a copy of account data', exporting: 'Preparing copy…',
    exportHint: 'JSON copy of profile, linked sign-in identities, institution memberships and sign-in metadata. For a full response covering manuscripts, reviews and logs, contact the controller.',
    externalIdentityTitle: 'External identity providers',
    externalIdentityInfo: "Optional external sign-in (ORCID, Google, Microsoft, GitHub, Apple, Facebook, LinkedIn, Discord, GitLab, X or an institutional provider) uses the provider issuer and stable identifier, and, when supplied, name and email/verification metadata. ORCID primarily verifies the ORCID iD. Studio stores the linked identity and limited verification metadata, not external passwords or sign-in access/refresh tokens. The selected server’s controller remains responsible for its own processing; providers process data under their own privacy policies. See the server notice for enabled providers.",
    technicalAuditTitle: 'Technical audit log retention',
    technicalAuditInfo: 'The software supports default purge thresholds of 90 days for integration/module audit events and 180 days for administration/collaboration access events. Automatic deletion takes place only after the server operator activates scheduled cleanup. The controller’s published notice must specify actual purposes, legal bases and retention; systemd/Plesk log rotation does not delete database audit records.',
    exportError: 'The account data copy could not be downloaded.', back: 'Back to Studio',
  };
}
