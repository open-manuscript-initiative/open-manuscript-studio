import { getCatalogSurface } from './catalogSurface';
import type { FeedbackArea, FeedbackCategory, FeedbackTestOutcome } from '../services/studioFeedbackApi';

export type FeedbackUiLocale = 'hu' | 'de' | 'en' | 'fr' | 'it' | 'es' | 'nl' | 'pl';
export interface StudioFeedbackCopy {
  heading: string;
  intro: string;
  category: string;
  categories: Record<FeedbackCategory, string>;
  area: string;
  areas: Record<FeedbackArea, string>;
  title: string;
  titlePlaceholder: string;
  description: string;
  descriptionPlaceholder: string;
  steps: string;
  expected: string;
  outcome: string;
  outcomes: Record<FeedbackTestOutcome, string>;
  email: string;
  emailHelp: string;
  technical: string;
  privacy: string;
  submit: string;
  sending: string;
  success: string;
  newReport: string;
  error: string;
  disabled: string;
  limited: string;
  copy: string;
  copied: string;
}

const copyByLanguage: Record<FeedbackUiLocale, StudioFeedbackCopy> = {
  hu: {
    heading: 'Visszajelzés küldése',
    intro: 'Jelents hibát, javasolj fejlesztést, vagy számolj be egy sikeres tesztről.',
    category: 'Visszajelzés típusa',
    categories: { bug: 'Hibabejelentés', suggestion: 'Fejlesztési javaslat', test: 'Tesztelési tapasztalat' },
    area: 'Érintett funkció',
    areas: { editor: 'Szövegszerkesztő', import: 'Importálás', export: 'Exportálás', notes: 'Jegyzetek és hivatkozások', collaboration: 'Együttműködés', publishing: 'Kiadványszerkesztő', account: 'Fiók és bejelentkezés', other: 'Egyéb' },
    title: 'Rövid cím',
    titlePlaceholder: 'Például: DOCX-import után eltűnik a képaláírás',
    description: 'Mi történt? Mit próbáltál ki?',
    descriptionPlaceholder: 'Írd le a tapasztalatodat. Kérjük, ne illessz be kéziratszöveget vagy személyes adatokat.',
    steps: 'A hiba előidézésének lépései (nem kötelező)',
    expected: 'Elvárt működés (nem kötelező)',
    outcome: 'A teszt eredménye',
    outcomes: { success: 'Sikeres', problem: 'Hiba tapasztalható', not_applicable: 'Nem értékelhető' },
    email: 'Kapcsolattartási e-mail (nem kötelező)',
    emailHelp: 'Csak akkor add meg, ha választ szeretnél kapni.',
    technical: 'Alkalmazásverzió, platform és felület nyelvének elküldése',
    privacy: 'A rendszer nem csatol automatikusan dokumentumot, jegyzetet, képernyőképet vagy hibanaplót. A jelentés az aktuálisan kiválasztott Studio-szerver üzemeltetőjéhez kerül. A jelentés fordításához a felület nyelvét is továbbítjuk.',
    submit: 'Visszajelzés elküldése',
    sending: 'Küldés…',
    success: 'A visszajelzés megérkezett. Azonosító:',
    newReport: 'Új visszajelzés',
    error: 'A küldés sikertelen. A beírt adatok megmaradtak.',
    disabled: 'Ezen a Studio-szerveren még nincs beállítva a visszajelzések fogadása.',
    limited: 'Túl sok visszajelzés érkezett. Próbáld újra később.',
    copy: 'Szöveg másolása',
    copied: 'A szöveg vágólapra másolva.',
  },
  de: {
    heading: 'Feedback senden',
    intro: 'Melden Sie einen Fehler, schlagen Sie eine Verbesserung vor oder beschreiben Sie einen Test.',
    category: 'Art des Feedbacks',
    categories: { bug: 'Fehlerbericht', suggestion: 'Verbesserungsvorschlag', test: 'Testerfahrung' },
    area: 'Betroffener Bereich',
    areas: { editor: 'Editor', import: 'Import', export: 'Export', notes: 'Anmerkungen und Zitate', collaboration: 'Zusammenarbeit', publishing: 'Publikationseditor', account: 'Konto und Anmeldung', other: 'Sonstiges' },
    title: 'Kurzer Titel',
    titlePlaceholder: 'Beispiel: Bildunterschrift fehlt nach DOCX-Import',
    description: 'Was ist passiert? Was haben Sie getestet?',
    descriptionPlaceholder: 'Beschreiben Sie Ihre Erfahrung. Bitte keine Manuskriptinhalte oder personenbezogenen Daten einfügen.',
    steps: 'Schritte zum Reproduzieren (optional)',
    expected: 'Erwartetes Verhalten (optional)',
    outcome: 'Testergebnis',
    outcomes: { success: 'Erfolgreich', problem: 'Problem aufgetreten', not_applicable: 'Nicht zutreffend' },
    email: 'Kontakt-E-Mail (optional)',
    emailHelp: 'Nur angeben, wenn Sie eine Antwort wünschen.',
    technical: 'App-Version, Plattform und Oberflächensprache mitsenden',
    privacy: 'Dokumente, Anmerkungen, Screenshots und Fehlerprotokolle werden nicht automatisch angehängt. Der Bericht geht an den Betreiber des ausgewählten Studio-Servers. Die Oberflächensprache wird für die Übersetzung des Berichts übermittelt.',
    submit: 'Feedback senden',
    sending: 'Wird gesendet…',
    success: 'Feedback eingegangen. Kennung:',
    newReport: 'Weiteres Feedback',
    error: 'Senden fehlgeschlagen. Ihre Angaben bleiben erhalten.',
    disabled: 'Feedback ist auf diesem Studio-Server noch nicht eingerichtet.',
    limited: 'Zu viele Meldungen. Bitte versuchen Sie es später erneut.',
    copy: 'Text kopieren',
    copied: 'Text in die Zwischenablage kopiert.',
  },
  en: {
    heading: 'Send feedback',
    intro: 'Report an issue, suggest an improvement, or describe a completed test.',
    category: 'Feedback type',
    categories: { bug: 'Bug report', suggestion: 'Feature suggestion', test: 'Testing experience' },
    area: 'Affected feature',
    areas: { editor: 'Editor', import: 'Import', export: 'Export', notes: 'Notes and citations', collaboration: 'Collaboration', publishing: 'Publication editor', account: 'Account and sign-in', other: 'Other' },
    title: 'Short title',
    titlePlaceholder: 'For example: caption disappears after DOCX import',
    description: 'What happened? What did you test?',
    descriptionPlaceholder: 'Describe your experience. Do not paste manuscript content or personal data.',
    steps: 'Steps to reproduce (optional)',
    expected: 'Expected behavior (optional)',
    outcome: 'Test result',
    outcomes: { success: 'Successful', problem: 'Problem found', not_applicable: 'Not applicable' },
    email: 'Contact e-mail (optional)',
    emailHelp: 'Provide only if you would like a reply.',
    technical: 'Include app version, platform and interface language',
    privacy: 'Documents, notes, screenshots and error logs are never attached automatically. Your report goes to the operator of the currently selected Studio server. The interface language is sent to localize the report.',
    submit: 'Send feedback',
    sending: 'Sending…',
    success: 'Feedback received. Reference:',
    newReport: 'New feedback',
    error: 'Sending failed. Your entered details have been preserved.',
    disabled: 'Feedback is not configured on this Studio server.',
    limited: 'Too many reports. Please try again later.',
    copy: 'Copy report text',
    copied: 'Report copied to the clipboard.',
  },

  fr: {
    heading: 'Envoyer un retour',
    intro: 'Signalez un problème, proposez une amélioration ou décrivez un test réalisé.',
    category: 'Type de retour',
    categories: { bug: 'Signalement de bogue', suggestion: "Suggestion d'amélioration", test: 'Résultat de test' },
    area: 'Fonction concernée',
    areas: { editor: 'Éditeur', import: 'Importation', export: 'Exportation', notes: 'Notes et références', collaboration: 'Collaboration', publishing: 'Éditeur de publication', account: 'Compte et connexion', other: 'Autre' },
    title: 'Titre court',
    titlePlaceholder: "Exemple : la légende disparaît après l'import DOCX",
    description: "Que s'est-il passé ? Qu'avez-vous testé ?",
    descriptionPlaceholder: "Décrivez votre expérience. N'incluez pas de contenu de manuscrit ou de données personnelles.",
    steps: 'Étapes de reproduction (facultatif)',
    expected: 'Résultat attendu (facultatif)',
    outcome: 'Résultat du test',
    outcomes: { success: 'Réussi', problem: 'Problème constaté', not_applicable: 'Sans objet' },
    email: 'Adresse e-mail de contact (facultatif)',
    emailHelp: 'À renseigner seulement si vous souhaitez une réponse.',
    technical: "Inclure la version, la plateforme et la langue de l'interface",
    privacy: "Aucun document, note, capture d'écran ou journal d'erreurs n'est joint automatiquement. Le rapport est adressé à l'exploitant du serveur Studio sélectionné. La langue de l'interface est envoyée pour traduire le rapport.",
    submit: 'Envoyer le retour',
    sending: 'Envoi…',
    success: 'Retour reçu. Référence :',
    newReport: 'Nouveau retour',
    error: 'Échec de l’envoi. Vos informations ont été conservées.',
    disabled: "La réception des retours n'est pas configurée sur ce serveur Studio.",
    limited: 'Trop de rapports. Réessayez plus tard.',
    copy: 'Copier le rapport',
    copied: 'Rapport copié dans le presse-papiers.',
  },
  it: {
    heading: 'Invia feedback',
    intro: 'Segnala un problema, proponi un miglioramento o descrivi un test eseguito.',
    category: 'Tipo di feedback',
    categories: { bug: 'Segnalazione di errore', suggestion: 'Proposta di miglioramento', test: 'Esperienza di test' },
    area: 'Funzione interessata',
    areas: { editor: 'Editor', import: 'Importazione', export: 'Esportazione', notes: 'Note e citazioni', collaboration: 'Collaborazione', publishing: 'Editor delle pubblicazioni', account: 'Account e accesso', other: 'Altro' },
    title: 'Titolo breve',
    titlePlaceholder: "Esempio: la didascalia scompare dopo l'importazione DOCX",
    description: 'Che cosa è successo? Che cosa hai verificato?',
    descriptionPlaceholder: 'Descrivi la tua esperienza. Non inserire testi dei manoscritti o dati personali.',
    steps: 'Passaggi per riprodurre il problema (facoltativo)',
    expected: 'Comportamento previsto (facoltativo)',
    outcome: 'Esito del test',
    outcomes: { success: 'Riuscito', problem: 'Problema riscontrato', not_applicable: 'Non applicabile' },
    email: 'E-mail di contatto (facoltativa)',
    emailHelp: 'Inseriscila soltanto se desideri una risposta.',
    technical: "Includi versione dell'app, piattaforma e lingua dell'interfaccia",
    privacy: "Documenti, note, schermate e registri degli errori non vengono allegati automaticamente. Il rapporto va al gestore del server Studio selezionato. La lingua dell'interfaccia viene trasmessa per tradurre il rapporto.",
    submit: 'Invia feedback',
    sending: 'Invio…',
    success: 'Feedback ricevuto. Riferimento:',
    newReport: 'Nuovo feedback',
    error: 'Invio non riuscito. I dati inseriti sono stati conservati.',
    disabled: 'La ricezione del feedback non è configurata su questo server Studio.',
    limited: 'Troppi invii. Riprova più tardi.',
    copy: 'Copia il rapporto',
    copied: 'Rapporto copiato negli appunti.',
  },
  es: {
    heading: 'Enviar comentarios',
    intro: 'Informa de un error, propone una mejora o describe una prueba realizada.',
    category: 'Tipo de comentario',
    categories: { bug: 'Informe de error', suggestion: 'Sugerencia de mejora', test: 'Experiencia de prueba' },
    area: 'Función afectada',
    areas: { editor: 'Editor', import: 'Importación', export: 'Exportación', notes: 'Notas y citas', collaboration: 'Colaboración', publishing: 'Editor de publicaciones', account: 'Cuenta e inicio de sesión', other: 'Otro' },
    title: 'Título breve',
    titlePlaceholder: 'Ejemplo: desaparece el pie de imagen después de importar un DOCX',
    description: '¿Qué ha ocurrido? ¿Qué has probado?',
    descriptionPlaceholder: 'Describe tu experiencia. No incluyas textos de manuscritos ni datos personales.',
    steps: 'Pasos para reproducir el error (opcional)',
    expected: 'Resultado esperado (opcional)',
    outcome: 'Resultado de la prueba',
    outcomes: { success: 'Correcto', problem: 'Se detectó un problema', not_applicable: 'No aplicable' },
    email: 'Correo de contacto (opcional)',
    emailHelp: 'Indícalo solo si deseas recibir una respuesta.',
    technical: 'Incluir versión de la aplicación, plataforma e idioma de la interfaz',
    privacy: 'No se adjuntan automáticamente documentos, notas, capturas de pantalla ni registros de errores. El informe se envía al operador del servidor Studio seleccionado. Se transmite el idioma de la interfaz para traducir el informe.',
    submit: 'Enviar comentarios',
    sending: 'Enviando…',
    success: 'Comentarios recibidos. Referencia:',
    newReport: 'Nuevo comentario',
    error: 'No se pudo enviar. Los datos introducidos se han conservado.',
    disabled: 'Este servidor Studio no tiene configurada la recepción de comentarios.',
    limited: 'Demasiados informes. Inténtalo más tarde.',
    copy: 'Copiar informe',
    copied: 'Informe copiado al portapapeles.',
  },
  nl: {
    heading: 'Feedback versturen',
    intro: 'Meld een fout, stel een verbetering voor of beschrijf een uitgevoerde test.',
    category: 'Type feedback',
    categories: { bug: 'Foutmelding', suggestion: 'Verbeteringsvoorstel', test: 'Testervaring' },
    area: 'Betrokken functie',
    areas: { editor: 'Editor', import: 'Importeren', export: 'Exporteren', notes: 'Noten en verwijzingen', collaboration: 'Samenwerking', publishing: 'Publicatie-editor', account: 'Account en aanmelden', other: 'Overig' },
    title: 'Korte titel',
    titlePlaceholder: 'Bijvoorbeeld: bijschrift ontbreekt na DOCX-import',
    description: 'Wat is er gebeurd? Wat heb je getest?',
    descriptionPlaceholder: 'Beschrijf je ervaring. Voeg geen manuscripttekst of persoonsgegevens toe.',
    steps: 'Stappen om het probleem te reproduceren (optioneel)',
    expected: 'Verwacht resultaat (optioneel)',
    outcome: 'Testresultaat',
    outcomes: { success: 'Geslaagd', problem: 'Probleem vastgesteld', not_applicable: 'Niet van toepassing' },
    email: 'Contact-e-mailadres (optioneel)',
    emailHelp: 'Alleen invullen als je een antwoord wilt ontvangen.',
    technical: 'Appversie, platform en interfacetaal meesturen',
    privacy: 'Documenten, noten, schermafbeeldingen en foutlogboeken worden niet automatisch toegevoegd. Het rapport gaat naar de beheerder van de geselecteerde Studio-server. De interfacetaal wordt meegestuurd om het rapport te vertalen.',
    submit: 'Feedback versturen',
    sending: 'Verzenden…',
    success: 'Feedback ontvangen. Referentie:',
    newReport: 'Nieuwe feedback',
    error: 'Verzenden mislukt. Je invoer is bewaard.',
    disabled: 'Feedback ontvangen is niet ingesteld op deze Studio-server.',
    limited: 'Te veel meldingen. Probeer het later opnieuw.',
    copy: 'Rapport kopiëren',
    copied: 'Rapport naar het klembord gekopieerd.',
  },
  pl: {
    heading: 'Wyślij opinię',
    intro: 'Zgłoś błąd, zaproponuj ulepszenie lub opisz przeprowadzony test.',
    category: 'Rodzaj opinii',
    categories: { bug: 'Zgłoszenie błędu', suggestion: 'Propozycja ulepszenia', test: 'Wynik testu' },
    area: 'Obszar funkcjonalny',
    areas: { editor: 'Edytor', import: 'Import', export: 'Eksport', notes: 'Przypisy i cytowania', collaboration: 'Współpraca', publishing: 'Edytor publikacji', account: 'Konto i logowanie', other: 'Inne' },
    title: 'Krótki tytuł',
    titlePlaceholder: 'Na przykład: podpis znika po imporcie DOCX',
    description: 'Co się wydarzyło? Co zostało przetestowane?',
    descriptionPlaceholder: 'Opisz swoje doświadczenie. Nie umieszczaj treści rękopisów ani danych osobowych.',
    steps: 'Kroki odtworzenia błędu (opcjonalnie)',
    expected: 'Oczekiwane działanie (opcjonalnie)',
    outcome: 'Wynik testu',
    outcomes: { success: 'Powodzenie', problem: 'Wystąpił problem', not_applicable: 'Nie dotyczy' },
    email: 'Kontaktowy adres e-mail (opcjonalnie)',
    emailHelp: 'Podaj go tylko wtedy, gdy chcesz otrzymać odpowiedź.',
    technical: 'Dołącz wersję aplikacji, platformę i język interfejsu',
    privacy: 'Dokumenty, przypisy, zrzuty ekranu i dzienniki błędów nie są dołączane automatycznie. Raport trafia do operatora wybranego serwera Studio. Język interfejsu jest wysyłany w celu przetłumaczenia raportu.',
    submit: 'Wyślij opinię',
    sending: 'Wysyłanie…',
    success: 'Opinia otrzymana. Numer zgłoszenia:',
    newReport: 'Nowa opinia',
    error: 'Wysyłanie nie powiodło się. Wpisane dane zostały zachowane.',
    disabled: 'Na tym serwerze Studio nie skonfigurowano odbierania opinii.',
    limited: 'Zbyt wiele zgłoszeń. Spróbuj ponownie później.',
    copy: 'Kopiuj raport',
    copied: 'Raport skopiowano do schowka.',
  },
};

/** The feedback module has reviewed translations for the eight primary languages. */
export function resolveStudioFeedbackLocale(locale: string): FeedbackUiLocale {
  const base = locale.toLowerCase().replace(/_/g, '-').split('-')[0];
  return base in copyByLanguage ? base as FeedbackUiLocale : 'en';
}
export function getStudioFeedbackCopy(locale: string): StudioFeedbackCopy {
  return getCatalogSurface(locale, 'interface', 'studioFeedback') ?? (
    copyByLanguage[resolveStudioFeedbackLocale(locale)]
  );
}
