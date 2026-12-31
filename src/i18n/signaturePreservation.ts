const en = {
  title: 'Archive and external signature', stamps: 'Archive timestamps', renew: 'Add archive timestamp',
  check: 'Verify archive chain', checked: 'Chain verified through', load: 'Retrieve newer evidence',
  covered: 'The archive covers the external signature.', uncovered: 'Renew to include the external signature.',
  external: 'Detached signature attached · qualification unchecked', validate: 'Check qualification with DSS',
  prepare: 'Download signing receipt', portal: 'Open provider', upload: 'Attach a detached .p7s signature',
  export: 'Save .p7s', unavailable: 'No qualification validator configured.',
  hint: 'Sign the unchanged receipt with your provider as a detached CAdES signature. It contains hashes only. The certificate signer is checked separately from the ORCID author.',
  consent: 'Send the receipt and signature with its certificate to the configured validator? Attaching stores them with this signature.',
  error: 'Could not complete the operation. Check the service settings and retrieve newer evidence before retrying.',
  pending: 'Working…', qualification: 'Qualified signature confirmed by DSS', unverified: 'Not yet verified',
};
const hu: typeof en = {
  title: 'Archiválás és külső aláírás', stamps: 'Archív időbélyegek', renew: 'Új archív időbélyeg kérése',
  check: 'Archív lánc ellenőrzése', checked: 'A lánc eddig igazolt', load: 'Újabb bizonyítékok lekérése',
  covered: 'Az archív időbélyeg a külső aláírást is lefedi.', uncovered: 'A külső aláírás megőrzéséhez kérjen új archív időbélyeget.',
  external: 'Különálló aláírás csatolva · minősítése még nincs ellenőrizve', validate: 'Minősítés ellenőrzése a DSS-sel',
  prepare: 'Aláírandó igazolás letöltése', portal: 'Szolgáltató megnyitása', upload: 'Különálló .p7s aláírás csatolása',
  export: '.p7s fájl mentése', unavailable: 'Nincs beállítva minősítést ellenőrző szolgáltatás.',
  hint: 'A csak lenyomatokat tartalmazó igazolást változtatás nélkül írja alá a szolgáltatónál, különálló CAdES-aláírással. A tanúsítvány aláíróját az ORCID-szerzőtől külön ellenőrizzük.',
  consent: 'Elküldi az igazolást, az aláírást és a tanúsítványt a beállított ellenőrző szolgáltatásnak? Csatoláskor a Stúdió az aláírással együtt tárolja ezeket.',
  error: 'A művelet nem sikerült. Ellenőrizze a szolgáltatás beállításait, majd kérje le az újabb bizonyítékokat.',
  pending: 'Feldolgozás…', qualification: 'A DSS minősített aláírást igazolt', unverified: 'Még nincs ellenőrizve',
};
const de: typeof en = {
  title: 'Archivierung und externe Signatur', stamps: 'Archivzeitstempel', renew: 'Archivzeitstempel hinzufügen',
  check: 'Archivkette prüfen', checked: 'Archivkette bestätigt bis', load: 'Neuere Nachweise abrufen',
  covered: 'Das Archiv erfasst die externe Signatur.', uncovered: 'Erneuern Sie den Zeitstempel für die externe Signatur.',
  external: 'Separate Signatur vorhanden · Qualifikation ungeprüft', validate: 'Qualifikation mit DSS prüfen',
  prepare: 'Nachweis zum Signieren speichern', portal: 'Anbieter öffnen', upload: 'Separate .p7s-Signatur anhängen',
  export: '.p7s speichern', unavailable: 'Kein Prüfdienst für die Qualifikation eingerichtet.',
  hint: 'Den unveränderten Nachweis beim Anbieter als separate CAdES-Signatur signieren. Er enthält nur Hashwerte. Zertifikatsinhaber und ORCID-Autor werden getrennt geprüft.',
  consent: 'Nachweis, Signatur und Zertifikat an den konfigurierten Prüfdienst senden? Beim Anhängen werden sie zusammen mit der Signatur gespeichert.',
  error: 'Vorgang fehlgeschlagen. Prüfen Sie die Einstellungen und rufen Sie neuere Nachweise ab.',
  pending: 'In Bearbeitung…', qualification: 'DSS bestätigt qualifizierte Signatur', unverified: 'Noch nicht geprüft',
};
export const preservationCopy = (locale: string) => locale === 'hu' ? hu : locale === 'de' ? de : en;
