const en = {
  upgrade: 'Missing documents after upgrading from Studio 1.0?',
  guidance: 'Older local sessions have no verified owner, so Studio cannot reopen them automatically. Open your saved .omi files. If you have no copy, keep the app and site data intact and ask your administrator to help recover a backup.',
  invalid: 'The saved workspace is invalid. The original data is unchanged.',
  unsupported: 'This workspace uses an unsupported version. The original data is unchanged.',
  unavailable: 'Storage could not be read. Check access and try again.',
  unsaved: 'The workspace changed elsewhere or storage is unavailable. Download your unsaved changes before reopening this panel.',
  draft: 'Download changes',
  download: 'Download original',
  reset: 'Reset workspace',
  warning: 'Resetting permanently deletes the original data from this device. Download a copy first.',
  confirm: 'Confirm reset',
  retry: 'Try again',
};
const hu: typeof en = {
  upgrade: 'Hiányzik egy dokumentum az 1.0-s verzióról való frissítés után?',
  guidance: 'A régi helyi munkamenetek tulajdonosa nem azonosítható biztosan, ezért a Stúdió nem nyitja meg őket automatikusan. Nyissa meg a mentett .omi fájljait. Ha nincs másolata, őrizze meg az alkalmazás és a webhely adatait, és kérje a rendszergazda segítségét a biztonsági mentés helyreállításához.',
  invalid: 'A mentett munkatér adatai hibásak. Az eredeti adatok változatlanok.',
  unsupported: 'A Stúdió nem támogatja a mentett munkatér verzióját. Az eredeti adatok változatlanok.',
  unavailable: 'A tároló nem olvasható. Ellenőrizze a hozzáférést, majd próbálja újra.',
  unsaved: 'A munkatér máshol megváltozott, vagy a tároló nem elérhető. A panel újbóli megnyitása előtt töltse le a nem mentett módosításokat.',
  draft: 'Módosítások letöltése',
  download: 'Eredeti adatok letöltése',
  reset: 'Munkatér alaphelyzetbe állítása',
  warning: 'Az alaphelyzetbe állítás végleg törli az eredeti adatokat erről az eszközről. Előbb töltsön le egy másolatot.',
  confirm: 'Alaphelyzetbe állítás megerősítése',
  retry: 'Újrapróbálkozás',
};
const de: typeof en = {
  upgrade: 'Fehlen nach dem Upgrade von Studio 1.0 Dokumente?',
  guidance: 'Ältere lokale Sitzungen lassen sich keinem Konto sicher zuordnen. Studio öffnet sie daher nicht automatisch. Öffnen Sie Ihre gespeicherten .omi-Dateien. Wenn Sie keine Kopie haben, behalten Sie die App- und Websitedaten und bitten Sie die Administration um Hilfe beim Wiederherstellen einer Sicherung.',
  invalid: 'Die gespeicherten Arbeitsbereichsdaten sind ungültig. Die Originaldaten bleiben unverändert.',
  unsupported: 'Die Version dieses Arbeitsbereichs wird nicht unterstützt. Die Originaldaten bleiben unverändert.',
  unavailable: 'Der Speicher ist nicht lesbar. Prüfen Sie den Zugriff und versuchen Sie es erneut.',
  unsaved: 'Der Arbeitsbereich wurde anderweitig geändert oder der Speicher ist nicht verfügbar. Laden Sie vor dem erneuten Öffnen Ihre ungespeicherten Änderungen herunter.',
  draft: 'Änderungen herunterladen',
  download: 'Originaldaten herunterladen',
  reset: 'Arbeitsbereich zurücksetzen',
  warning: 'Beim Zurücksetzen werden die Originaldaten auf diesem Gerät dauerhaft gelöscht. Laden Sie zuerst eine Kopie herunter.',
  confirm: 'Zurücksetzen bestätigen',
  retry: 'Erneut versuchen',
};

export function workspaceRecoveryCopy(locale: string) {
  return locale === 'hu' ? hu : locale === 'de' ? de : en;
}
