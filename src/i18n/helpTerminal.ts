import type { CATALOG_LOCALES } from './catalogLocales';
import type { HelpTopic } from './help';

// Search can hide sibling sections. Keep the release boundary in the introduction.
const terminalHelp: Record<typeof CATALOG_LOCALES[number], HelpTopic> = {
  hu: {
    title: 'Terminál – fájlszinkronizálás és kötegelt konfliktusfeloldás',
    body: 'A kiadott 1.0.1-ben a Bash a kijelölt fájlok induláskori másolatával dolgozik. Az új szerkesztéseket új munkamenetben látja. A fejlesztői főágon (main) az alábbi műveletekkel a futó terminálban is frissítheti a fájlokat.',
    sections: [
      {
        title: 'Projektfájlok szinkronizálása',
        body: 'A helyi Docker-híd párosítása után válassza a Bash indítása gombot. Állítsa le a fájlba író programot. Nyissa le a szinkronizálást, kattintson a Lista frissítése gombra, majd válasszon fájlt, és kattintson a Fájlok összehasonlítása gombra.',
        tips: [
          'A Küldés a terminálba a piszkozatot másolja át. A Szerkesztői piszkozat frissítése a terminálból veszi át a szöveget. Új, nem üres fájlt a piszkozatok mentése után rejtett forrásként adhat a projekthez.',
          'Egy fájlnál a Módosítások egyesítése részen oldja fel az ütközéseket, majd válassza az Egyesített piszkozat alkalmazása gombot. Közös változat nélkül csak a teljes fájlt viheti át. Felülírás előtt ellenőrizze mindkét példányt.',
          'A Fájlváltozások figyelése választható. Támogatott híddal a látható terminálban körülbelül 5 másodpercenként jelzi az eltéréseket. Az átvitel mindig kézi.',
        ],
      },
      {
        title: 'Változások keresése és soronkénti diffnézet',
        body: 'Egyszerre egy művelethez jelöljön ki fájlokat. A terminálban módosult fájlokhoz válassza a Kijelölt piszkozatok frissítése, a szerkesztőben módosultakhoz a Kijelöltek küldése a terminálba gombot. A kétoldali eltéréseket külön egyesítse.',
        tips: [
          'Balra a lecserélendő, jobbra a javasolt változat látható. Az Előző változás és a Következő változás gombbal lépkedhet. A változatlan sorokat kinyithatja és összecsukhatja.',
          'A küldés fájlonként halad. Megszakításkor a már átküldött fájlok megmaradnak. Újrapróbálkozás előtt keresse meg újra a változásokat.',
        ],
      },
      {
        title: 'Háromutas egyesítés több fájlban',
        body: 'A „Mindkét változatot ellenőrizd” soroknál jelölje be az Egyesítés ellenőrzése lehetőséget. A Stúdió az utolsó közös változat alapján egyesíti a független módosításokat. Közös előzmény nélkül vagy csak az egyik listán szereplő fájlnál kattintson a névre, és ellenőrizze külön a fájlt.',
        tips: [
          'Minden ütközésnél válasszon a Projekt sorai és a Terminál sorai közül, vagy írja át a szöveget a Feloldás szerkesztése mezőben. A Választás törlése újra megnyitja az ütközést.',
          'A piszkozat mellett először a terminál példánya látható. A feloldás után az Egyesített piszkozat előnézete kerül a helyére. Ha minden eredmény érvényes, válassza a Kijelölt egyesítések alkalmazása gombot, majd erősítse meg a döntést.',
          'Ha a megerősítést elutasítja, a feloldások szerkeszthetők maradnak. A kijelölés törlésével az adott fájlhoz tartozó döntések elvesznek. Ha az egyesített piszkozatok összesen meghaladják a 4 MiB-ot, jelöljön ki kevesebb fájlt.',
          'Ha az ellenőrzéskor bármelyik példány vagy a közös változat eltér a korábbitól, a teljes köteg kimarad. Indítson új keresést, és nézze át újra a feloldásokat.',
        ],
      },
    ],
    tips: [
      'Az egyesítés csak a szerkesztői piszkozatokat módosítja. A visszavonás fájlonként lehetséges (Ctrl+Z). Mentse a piszkozatokat. A terminál frissítéséhez keresse meg újra az eltéréseket, majd külön küldje át a fájlokat.',
      'A terminál leállításakor a csak ott tárolt módosítások elvesznek. A hibakereső külön másolattal dolgozik. Forrásmódosítás után indítson új hibakeresést.',
    ],
  },
  en: {
    title: 'Terminal – file sync and batch conflict resolution',
    body: 'In the 1.0.1 release, Bash uses copies of the selected files taken at startup. Later edits require a new session. On the development branch (main), use the steps below to update files in a running terminal.',
    sections: [
      {
        title: 'Sync project files',
        body: 'Pair the local Docker bridge and start Bash. Stop any program writing to the file. Expand Sync project files, choose Refresh list, select a file and click Compare files.',
        tips: [
          'Send to terminal copies the draft into the session. Update editor draft brings the terminal text into the editor. After saving your drafts you can add a new, nonempty file as a hidden project source.',
          'For one file, resolve conflicts under Merge changes and choose Apply merged draft. Without a common version you can only transfer the whole file. Check both copies before overwriting either one.',
          'On a compatible bridge, enable Watch file changes to check for differences about every 5 seconds while the terminal is visible. Transfers are always manual.',
        ],
      },
      {
        title: 'Scan changes and review the line diff',
        body: 'Select one group at a time. Use Update selected drafts for files changed in the terminal or Send selected to terminal for files changed in the editor. Merge files changed on both sides separately.',
        tips: [
          'The version being replaced is on the left and the proposed version on the right. Use Previous change and Next change to navigate. Expand or collapse unchanged lines for context.',
          'Sending writes one file at a time. Earlier writes remain if interrupted. Scan again before retrying.',
        ],
      },
      {
        title: 'Three-way merge across files',
        body: 'For files marked Review both versions, select Review merge. Studio combines independent edits using the last common version. If there is no common version or a file appears on only one list, click its name to compare it individually.',
        tips: [
          'For each conflict, choose Use project lines or Use terminal lines, or type your own text in Edit resolution. Reset choice reopens that conflict.',
          'The diff compares your draft with the terminal copy until the Merged draft preview is ready. When all results are valid, click Apply selected merges and confirm the selection.',
          'Declining confirmation keeps your choices editable. Deselecting a file clears its resolutions. If the merged drafts exceed 4 MiB in total, select fewer files.',
          'If either copy or the common version has changed at the final check, the entire batch is skipped. Scan again and review the resolutions anew.',
        ],
      },
    ],
    tips: [
      'Merging changes only editor drafts. Undo per file with Ctrl+Z and save your drafts. To update the terminal, scan again and send the remaining changes separately.',
      'Changes left only in the terminal disappear when it stops. The debugger uses its own copy. Start a new debugging session after editing the source.',
    ],
  },
  de: {
    title: 'Terminal – Dateisynchronisierung und Konfliktlösung für mehrere Dateien',
    body: 'In der veröffentlichten Version 1.0.1 arbeitet Bash mit Kopien der beim Start ausgewählten Dateien. Spätere Änderungen erfordern eine neue Sitzung. Im Entwicklungszweig (main) können Sie die Dateien wie folgt im laufenden Terminal aktualisieren.',
    sections: [
      {
        title: 'Projektdateien synchronisieren',
        body: 'Koppeln Sie die lokale Docker-Bridge und starten Sie Bash. Halten Sie Programme an, die in die Datei schreiben. Öffnen Sie „Projektdateien synchronisieren“, wählen Sie „Liste aktualisieren“, dann die Datei und „Dateien vergleichen“.',
        tips: [
          '„An Terminal senden“ kopiert den Entwurf in die Sitzung. „Editorentwurf aktualisieren“ übernimmt den Text aus dem Terminal. Nach dem Speichern der Entwürfe können Sie eine neue, nicht leere Datei als verborgene Projektquelle hinzufügen.',
          'Bei einer Datei lösen Sie Konflikte unter „Änderungen zusammenführen“ und wählen „Zusammengeführten Entwurf übernehmen“. Ohne gemeinsame Version können Sie nur die ganze Datei übertragen. Prüfen Sie vor dem Überschreiben beide Kopien.',
          'Mit einer kompatiblen Bridge prüft „Dateiänderungen beobachten“ bei sichtbarem Terminal etwa alle 5 Sekunden auf Unterschiede. Die Übertragung erfolgt immer manuell.',
        ],
      },
      {
        title: 'Änderungen suchen und den zeilenweisen Diff prüfen',
        body: 'Wählen Sie jeweils nur eine Gruppe aus. Für Änderungen im Terminal nutzen Sie „Ausgewählte Entwürfe aktualisieren“, für Änderungen im Editor „Auswahl an Terminal senden“. Führen Sie beidseitige Änderungen getrennt zusammen.',
        tips: [
          'Links sehen Sie die zu ersetzende Version, rechts den Vorschlag. Mit „Vorige Änderung“ und „Nächste Änderung“ springen Sie zwischen Änderungen. Unveränderte Zeilen lassen sich ein- und ausblenden.',
          'Die Dateien werden einzeln gesendet. Bei einem Abbruch bleiben bereits geschriebene Dateien erhalten. Suchen Sie vor einem erneuten Versuch wieder nach Änderungen.',
        ],
      },
      {
        title: 'Drei-Wege-Zusammenführung für mehrere Dateien',
        body: 'Wählen Sie bei „Beide Versionen prüfen“ die Option „Zusammenführung prüfen“. Studio kombiniert unabhängige Änderungen anhand der letzten gemeinsamen Version. Fehlt diese oder steht eine Datei nur auf einer Liste, klicken Sie zum Einzelvergleich auf den Dateinamen.',
        tips: [
          'Wählen Sie für jeden Konflikt „Projektzeilen übernehmen“ oder „Terminalzeilen übernehmen“ oder geben Sie unter „Lösung bearbeiten“ eigenen Text ein. „Auswahl zurücksetzen“ öffnet den Konflikt erneut.',
          'Neben dem Entwurf sehen Sie zunächst die Terminalversion, danach die „Vorschau des Entwurfs“. Sobald alle Ergebnisse gültig sind, klicken Sie auf „Ausgewählte Zusammenführungen übernehmen“ und bestätigen die Auswahl.',
          'Wenn Sie die Bestätigung ablehnen, bleiben die Lösungen bearbeitbar. Beim Abwählen einer Datei gehen deren Lösungen verloren. Wählen Sie weniger Dateien, wenn die Entwürfe nach der Zusammenführung zusammen mehr als 4 MiB belegen.',
          'Hat sich eine Kopie oder die gemeinsame Version bei der abschließenden Prüfung geändert, wird die gesamte Auswahl übersprungen. Suchen Sie erneut nach Änderungen und prüfen Sie die Lösungen noch einmal.',
        ],
      },
    ],
    tips: [
      'Die Zusammenführung ändert nur Editorentwürfe. Mit Strg+Z können Sie Änderungen je Datei rückgängig machen. Speichern Sie die Entwürfe. Für das Terminal suchen Sie erneut nach Änderungen und senden diese separat.',
      'Änderungen, die nur im Terminal vorliegen, gehen beim Beenden verloren. Der Debugger hat eine eigene Kopie. Starten Sie nach Änderungen am Quelltext einen neuen Debuglauf.',
    ],
  },
  bg: {
    title: 'Терминал – синхронизиране на файлове и разрешаване на конфликти',
    body: 'Във версия 1.0.1 Bash използва копия от началото на сесията. В основния клон за разработка (main) можете да обновявате файловете и в работещия терминал.',
    tips: [
      'Наблюдението само известява за промени. Проверете разликите ред по ред и изберете една операция за групата – обновяване на чернови, изпращане или сливане.',
      'Обединявайте двустранни промени само при обща версия. За всеки конфликт изберете редове от проекта или терминала или ги редактирайте. Прегледайте всички резултати и потвърдете. При промяна на файл проверете отново цялата група.',
      'Сливането засяга само черновите. Отменяйте поотделно с Ctrl+Z и запишете черновите. Проверете отново и изпратете отделно в терминала. При затваряне промените само в него се губят.',
      'След редактиране на кода започнете нова сесия за отстраняване на грешки. Дебъгерът използва отделно копие.',
    ],
  },
  cs: {
    title: 'Terminál – synchronizace souborů a řešení konfliktů',
    body: 'Ve vydání 1.0.1 pracuje Bash s kopiemi z počátku relace. V hlavní vývojové větvi (main) lze soubory aktualizovat i za běhu terminálu.',
    tips: [
      'Sledování změny pouze hlásí. Vyhledejte změny, porovnejte řádky a pro každou dávku zvolte jednu operaci – aktualizaci konceptů, odeslání nebo sloučení.',
      'Oboustranné změny slučujte jen se známou společnou verzí. U každého konfliktu vyberte řádky projektu či terminálu nebo je upravte. Zkontrolujte všechny výsledky a potvrďte je. Při změně souboru znovu prověřte celou dávku.',
      'Sloučení mění jen koncepty. Změny lze vrátit pomocí Ctrl+Z pro každý soubor zvlášť. Koncepty uložte, znovu vyhledejte změny a odešlete je samostatně do terminálu. Změny ponechané jen v terminálu po ukončení zmizí.',
      'Ladicí program používá vlastní kopii. Po úpravě zdrojového kódu spusťte nové ladění.',
    ],
  },
  da: {
    title: 'Terminal – filsynkronisering og konfliktløsning',
    body: 'I version 1.0.1 bruger Bash kopier fra sessionens start. I den primære udviklingsgren (main) kan du opdatere filer i den kørende terminal.',
    tips: [
      'Overvågning giver kun besked. Søg efter ændringer, sammenlign linjerne, og vælg én handling pr. gruppe – opdater kladder, send eller flet.',
      'Flet kun ændringer fra begge sider, når der findes en fælles version. Vælg linjer fra projektet eller terminalen, eller ret dem ved hver konflikt. Gennemgå og bekræft alle resultater. Hvis en fil er ændret, skal du søge igen for hele gruppen.',
      'Fletning ændrer kun kladder. Fortryd pr. fil med Ctrl+Z, og gem kladderne. Søg igen, og send ændringerne særskilt til terminalen. Ændringer, der kun findes i terminalen, går tabt ved afslutning.',
      'Fejlfinderen bruger sin egen kopi. Start en ny fejlfinding efter ændringer i kildekoden.',
    ],
  },
  el: {
    title: 'Τερματικό – συγχρονισμός αρχείων και επίλυση συγκρούσεων',
    body: 'Στην έκδοση 1.0.1 το Bash χρησιμοποιεί αντίγραφα από την έναρξη της συνεδρίας. Στον κύριο κλάδο ανάπτυξης (main) μπορείτε να ενημερώνετε αρχεία ενώ το τερματικό λειτουργεί.',
    tips: [
      'Η παρακολούθηση παρέχει μόνο ειδοποιήσεις. Αναζητήστε αλλαγές, συγκρίνετε τις γραμμές και επιλέξτε μία ενέργεια ανά ομάδα – ενημέρωση προσχεδίων, αποστολή ή συγχώνευση.',
      'Συγχωνεύστε αλλαγές και από τις δύο πλευρές μόνο αν υπάρχει κοινή έκδοση. Για κάθε σύγκρουση επιλέξτε γραμμές από το έργο ή το τερματικό ή επεξεργαστείτε τις. Ελέγξτε και επιβεβαιώστε όλα τα αποτελέσματα. Αν άλλαξε αρχείο, επαναλάβετε τον έλεγχο για όλη την ομάδα.',
      'Η συγχώνευση αλλάζει μόνο τα προσχέδια. Αναιρέστε ανά αρχείο με Ctrl+Z και αποθηκεύστε τα προσχέδια. Αναζητήστε ξανά αλλαγές και στείλτε τις χωριστά στο τερματικό. Όσες μείνουν μόνο εκεί χάνονται με τη λήξη της συνεδρίας.',
      'Το πρόγραμμα εντοπισμού σφαλμάτων χρησιμοποιεί δικό του αντίγραφο. Μετά την επεξεργασία του κώδικα ξεκινήστε νέα συνεδρία εντοπισμού σφαλμάτων.',
    ],
  },
  es: {
    title: 'Terminal – sincronización de archivos y resolución de conflictos',
    body: 'En la versión 1.0.1, Bash usa copias tomadas al iniciar la sesión. En la rama principal de desarrollo (main) puede actualizar archivos con el terminal en marcha.',
    tips: [
      'La vigilancia solo avisa. Busque cambios, compare línea por línea y elija una operación por lote – actualizar borradores, enviar o combinar.',
      'Para combinar cambios de ambos lados se necesita una versión común. En cada conflicto elija líneas del proyecto o del terminal, o edítelas. Revise todos los resultados y confirme. Si cambió un archivo, vuelva a examinar todo el lote.',
      'La combinación solo modifica los borradores. Puede deshacerla por archivo con Ctrl+Z. Guarde los borradores, busque de nuevo los cambios y envíelos al terminal por separado. Al terminar la sesión se pierden los cambios que solo están en el terminal.',
      'El depurador usa su propia copia. Inicie otra sesión de depuración después de editar el código.',
    ],
  },
  et: {
    title: 'Terminal – failide sünkroonimine ja konfliktide lahendamine',
    body: 'Versioonis 1.0.1 kasutab Bash seansi alguses tehtud koopiaid. Peamises arendusharus (main) saate faile uuendada ka töötavas terminalis.',
    tips: [
      'Jälgimine ainult teavitab. Otsige muudatusi, võrrelge ridu ja valige rühmale üks toiming – mustandite uuendamine, saatmine või ühendamine.',
      'Mõlemal poolel tehtud muudatuste ühendamiseks on vaja ühist versiooni. Valige iga konflikti korral projekti või terminali read või muutke neid ise. Vaadake kõik tulemused üle ja kinnitage. Kui fail on muutunud, kontrollige kogu rühma uuesti.',
      'Ühendamine muudab ainult mustandeid. Võtke muudatused failikaupa tagasi klahvidega Ctrl+Z ja salvestage mustandid. Otsige muudatusi uuesti ja saatke need terminali eraldi. Ainult terminali jäänud muudatused lähevad seansi lõpus kaotsi.',
      'Silur kasutab eraldi koopiat. Pärast lähtekoodi muutmist alustage uut silumisseanssi.',
    ],
  },
  fi: {
    title: 'Pääte – tiedostojen synkronointi ja ristiriitojen ratkaisu',
    body: 'Versiossa 1.0.1 Bash käyttää istunnon alussa tehtyjä kopioita. Kehityksen päähaarassa (main) voit päivittää tiedostoja myös pääteistunnon aikana.',
    tips: [
      'Seuranta vain ilmoittaa muutoksista. Etsi muutokset, vertaile rivejä ja valitse erälle yksi toiminto – luonnosten päivitys, lähetys tai yhdistäminen.',
      'Molemmin puolin tehtyjen muutosten yhdistäminen vaatii yhteisen version. Valitse kussakin ristiriidassa projektin tai päätteen rivit tai muokkaa niitä. Tarkista ja vahvista kaikki tulokset. Jos tiedosto on muuttunut, tarkista koko erä uudelleen.',
      'Yhdistäminen muuttaa vain luonnoksia. Voit kumota muutokset tiedosto kerrallaan painamalla Ctrl+Z. Tallenna luonnokset, etsi muutokset uudelleen ja lähetä ne päätteeseen erikseen. Vain päätteeseen jääneet muutokset katoavat istunnon päättyessä.',
      'Virheenjäljitin käyttää omaa kopiota. Aloita uusi virheenjäljitysistunto lähdekoodin muokkaamisen jälkeen.',
    ],
  },
  fr: {
    title: 'Terminal – synchronisation des fichiers et résolution des conflits',
    body: 'Dans la version 1.0.1, Bash utilise des copies créées au début de la session. Sur la branche principale de développement (main), vous pouvez actualiser les fichiers dans le terminal en cours de fonctionnement.',
    tips: [
      'La surveillance ne fait que signaler les écarts. Recherchez les modifications, comparez les lignes et choisissez une seule action par lot – mettre à jour les brouillons, envoyer ou fusionner.',
      'La fusion des modifications des deux côtés exige une version commune. Pour chaque conflit, choisissez les lignes du projet ou du terminal, ou modifiez-les. Vérifiez tous les résultats et confirmez. Si un fichier a changé, relancez la recherche pour tout le lot.',
      'La fusion modifie uniquement les brouillons. Vous pouvez l’annuler fichier par fichier avec Ctrl+Z. Enregistrez les brouillons, relancez la recherche et envoyez les changements au terminal séparément. Les modifications restées dans le seul terminal disparaissent en fin de session.',
      'Le débogueur utilise sa propre copie. Après modification du code source, relancez le débogage.',
    ],
  },
  ga: {
    title: 'Teirminéal – sioncrónú comhad agus réiteach coinbhleachtaí',
    body: 'I leagan 1.0.1 úsáideann Bash cóipeanna ó thús an tseisiúin. Sa phríomhbhrainse forbartha (main) is féidir comhaid a nuashonrú agus an teirminéal ag rith.',
    tips: [
      'Ní dhéanann an mhonatóireacht ach fógra a thabhairt. Aimsigh na hathruithe, cuir na línte i gcomparáid agus roghnaigh gníomh amháin in aghaidh an bhaisc – dréachtaí a nuashonrú, a sheoladh nó a chumasc.',
      'Teastaíonn leagan coiteann chun athruithe ón dá thaobh a chumasc. I gcás gach coinbhleachta, roghnaigh línte ón tionscadal nó ón teirminéal nó cuir in eagar iad. Seiceáil agus deimhnigh na torthaí go léir. Má athraíodh comhad, seiceáil an bhaisc iomlán arís.',
      'Ní athraíonn an cumasc ach na dréachtaí. Úsáid Ctrl+Z chun é a chealú i ngach comhad ar leith. Sábháil na dréachtaí, cuardaigh arís agus seol na hathruithe chuig an teirminéal ar leithligh. Cailltear athruithe nach bhfuil ach sa teirminéal ag deireadh an tseisiúin.',
      'Úsáideann an dífhabhtóir cóip ar leith. Tosaigh seisiún nua dífhabhtaithe tar éis an cód foinseach a athrú.',
    ],
  },
  hr: {
    title: 'Terminal – sinkronizacija datoteka i rješavanje sukoba',
    body: 'U izdanju 1.0.1 Bash koristi kopije s početka sesije. U glavnoj razvojnoj grani (main) datoteke možete ažurirati dok terminal radi.',
    tips: [
      'Praćenje samo obavještava o promjenama. Potražite promjene, usporedite retke i odaberite jednu radnju za skupinu – ažuriranje nacrta, slanje ili spajanje.',
      'Za spajanje obostranih promjena potrebna je zajednička verzija. Za svaki sukob odaberite retke projekta ili terminala ili ih uredite. Pregledajte sve rezultate i potvrdite ih. Ako se datoteka promijenila, ponovno provjerite cijelu skupinu.',
      'Spajanje mijenja samo nacrte. Poništite promjene za svaku datoteku zasebno tipkama Ctrl+Z. Spremite nacrte, ponovno potražite promjene i zasebno ih pošaljite u terminal. Promjene koje ostanu samo u terminalu gube se na kraju sesije.',
      'Program za otklanjanje pogrešaka koristi zasebnu kopiju. Nakon izmjene izvornog koda ponovno pokrenite otklanjanje pogrešaka.',
    ],
  },
  it: {
    title: 'Terminale – sincronizzazione dei file e risoluzione dei conflitti',
    body: 'Nella versione 1.0.1 Bash usa copie create all’avvio della sessione. Nel ramo di sviluppo principale (main) è possibile aggiornare i file mentre il terminale è in esecuzione.',
    tips: [
      'Il monitoraggio si limita a segnalare le modifiche. Cercarle, confrontare le righe e scegliere una sola operazione per gruppo – aggiornamento delle bozze, invio o unione.',
      'Per unire le modifiche di entrambe le parti serve una versione comune. Per ogni conflitto scegliere le righe del progetto o del terminale oppure modificarle. Verificare tutti i risultati e confermare. Se un file è cambiato, ripetere la verifica per tutto il gruppo.',
      'L’unione modifica solo le bozze. Si può annullare per singolo file con Ctrl+Z. Salvare le bozze, cercare di nuovo le modifiche e inviarle separatamente al terminale. Le modifiche rimaste solo nel terminale vanno perse a fine sessione.',
      'Il debugger usa una copia separata. Dopo aver modificato il codice sorgente, avviare una nuova sessione di debug.',
    ],
  },
  lt: {
    title: 'Terminalas – failų sinchronizavimas ir konfliktų sprendimas',
    body: '1.0.1 versijoje „Bash“ naudoja seanso pradžioje sukurtas kopijas. Pagrindinėje kūrimo šakoje (main) failus galima atnaujinti veikiančiame terminale.',
    tips: [
      'Stebėjimas tik praneša apie pakeitimus. Ieškokite pakeitimų, palyginkite eilutes ir pasirinkite vieną grupės veiksmą – juodraščių atnaujinimą, siuntimą arba sujungimą.',
      'Norint sujungti abiejų pusių pakeitimus, reikia bendros versijos. Kiekvienam konfliktui pasirinkite projekto arba terminalo eilutes arba jas redaguokite. Peržiūrėkite ir patvirtinkite visus rezultatus. Jei failas pasikeitė, dar kartą patikrinkite visą grupę.',
      'Sujungimas keičia tik juodraščius. Kiekvieno failo pakeitimus galite atšaukti klavišais Ctrl+Z. Įrašykite juodraščius, iš naujo ieškokite pakeitimų ir atskirai nusiųskite juos į terminalą. Tik terminale likę pakeitimai seanso pabaigoje prarandami.',
      'Derintuvė naudoja atskirą kopiją. Pakeitę pirminį kodą pradėkite naują derinimo seansą.',
    ],
  },
  lv: {
    title: 'Terminālis – failu sinhronizācija un konfliktu risināšana',
    body: 'Versijā 1.0.1 Bash izmanto sesijas sākumā izveidotās kopijas. Galvenajā izstrādes zarā (main) failus var atjaunināt, kamēr terminālis darbojas.',
    tips: [
      'Pārraudzība tikai ziņo par izmaiņām. Meklējiet izmaiņas, salīdziniet rindas un katrai grupai izvēlieties vienu darbību – melnrakstu atjaunināšanu, sūtīšanu vai sapludināšanu.',
      'Lai sapludinātu abu pušu izmaiņas, vajadzīga kopīga versija. Katram konfliktam izvēlieties projekta vai termināļa rindas vai rediģējiet tās. Pārskatiet un apstipriniet visus rezultātus. Ja fails ir mainījies, atkārtoti pārbaudiet visu grupu.',
      'Sapludināšana maina tikai melnrakstus. Atsauciet izmaiņas katrā failā atsevišķi ar Ctrl+Z. Saglabājiet melnrakstus, vēlreiz meklējiet izmaiņas un atsevišķi nosūtiet tās uz termināli. Sesijas beigās zūd izmaiņas, kas palikušas tikai terminālī.',
      'Atkļūdotājs izmanto atsevišķu kopiju. Pēc pirmkoda rediģēšanas sāciet jaunu atkļūdošanas sesiju.',
    ],
  },
  mt: {
    title: 'Terminal – sinkronizzazzjoni tal-fajls u riżoluzzjoni tal-kunflitti',
    body: 'Fil-verżjoni 1.0.1 Bash juża kopji maħluqa fil-bidu tas-sessjoni. Fil-fergħa ewlenija tal-iżvilupp (main) tista’ taġġorna l-fajls waqt li t-terminal ikun qed jaħdem.',
    tips: [
      'Il-monitoraġġ jagħti avviżi biss. Fittex il-bidliet, qabbel il-linji u agħżel azzjoni waħda għal kull grupp – aġġornament tal-abbozzi, trażmissjoni jew għaqda.',
      'Biex tgħaqqad bidliet miż-żewġ naħat jeħtieġ li jkollok verżjoni komuni. Għal kull kunflitt agħżel linji mill-proġett jew mit-terminal jew editjahom. Irrevedi u kkonferma r-riżultati kollha. Jekk fajl inbidel, erġa’ ċċekkja l-grupp kollu.',
      'L-għaqda tibdel biss l-abbozzi. Uża Ctrl+Z biex tħassar il-bidliet f’kull fajl separatament. Issejvja l-abbozzi, erġa’ fittex il-bidliet u ibgħathom lit-terminal separatament. Il-bidliet li jibqgħu fit-terminal biss jintilfu fi tmiem is-sessjoni.',
      'Id-debugger juża kopja separata. Wara li tibdel il-kodiċi tas-sors, ibda sessjoni ġdida ta’ debugging.',
    ],
  },
  nl: {
    title: 'Terminal – bestanden synchroniseren en conflicten oplossen',
    body: 'In versie 1.0.1 gebruikt Bash kopieën die bij het starten van de sessie zijn gemaakt. In de hoofdbranch voor ontwikkeling (main) kunt u bestanden bijwerken terwijl de terminal actief blijft.',
    tips: [
      'Bewaking meldt alleen wijzigingen. Zoek naar wijzigingen, vergelijk de regels en kies per groep één actie – concepten bijwerken, verzenden of samenvoegen.',
      'Voor het samenvoegen van wijzigingen aan beide kanten is een gemeenschappelijke versie nodig. Kies per conflict regels uit het project of de terminal, of bewerk ze zelf. Controleer en bevestig alle resultaten. Is een bestand gewijzigd, controleer dan de hele groep opnieuw.',
      'Samenvoegen wijzigt alleen concepten. Maak dit per bestand ongedaan met Ctrl+Z. Sla de concepten op, zoek opnieuw en stuur de wijzigingen apart naar de terminal. Wijzigingen die alleen in de terminal staan, gaan bij het afsluiten verloren.',
      'De debugger gebruikt een eigen kopie. Start na het wijzigen van de broncode een nieuwe debugsessie.',
    ],
  },
  pl: {
    title: 'Terminal – synchronizacja plików i rozwiązywanie konfliktów',
    body: 'W wydaniu 1.0.1 Bash używa kopii z początku sesji. W głównej gałęzi rozwojowej (main) można aktualizować pliki w działającym terminalu.',
    tips: [
      'Monitorowanie tylko powiadamia o zmianach. Wyszukaj zmiany, porównaj wiersze i wybierz jedną czynność dla grupy – aktualizację wersji roboczych, wysłanie lub scalenie.',
      'Scalanie zmian z obu stron wymaga wspólnej wersji. Dla każdego konfliktu wybierz wiersze z projektu lub terminala albo je edytuj. Sprawdź i zatwierdź wszystkie wyniki. Jeśli plik się zmienił, ponownie sprawdź całą grupę.',
      'Scalenie zmienia tylko wersje robocze. Możesz je cofnąć osobno dla każdego pliku za pomocą Ctrl+Z. Zapisz wersje robocze, ponownie wyszukaj zmiany i wyślij je osobno do terminala. Zmiany pozostawione tylko w terminalu znikną po zakończeniu sesji.',
      'Debuger używa osobnej kopii. Po edycji kodu źródłowego rozpocznij nową sesję debugowania.',
    ],
  },
  pt: {
    title: 'Terminal – sincronização de ficheiros e resolução de conflitos',
    body: 'Na versão 1.0.1, o Bash usa cópias criadas no início da sessão. No ramo principal de desenvolvimento (main), pode atualizar ficheiros com o terminal em execução.',
    tips: [
      'A monitorização apenas assinala alterações. Procure alterações, compare as linhas e escolha uma operação por lote – atualizar rascunhos, enviar ou combinar.',
      'Para combinar alterações de ambos os lados é necessária uma versão comum. Em cada conflito, escolha as linhas do projeto ou do terminal ou edite-as. Reveja todos os resultados e confirme. Se um ficheiro tiver mudado, volte a verificar todo o lote.',
      'A combinação altera apenas os rascunhos. Pode desfazê-la por ficheiro com Ctrl+Z. Guarde os rascunhos, procure novamente as alterações e envie-as em separado para o terminal. As alterações que ficarem apenas no terminal perdem-se no fim da sessão.',
      'O depurador utiliza uma cópia própria. Após editar o código, inicie uma nova sessão de depuração.',
    ],
  },
  ro: {
    title: 'Terminal – sincronizarea fișierelor și rezolvarea conflictelor',
    body: 'În versiunea 1.0.1, Bash folosește copii de la începutul sesiunii. În ramura principală de dezvoltare (main) puteți actualiza fișierele în timp ce terminalul rulează.',
    tips: [
      'Monitorizarea doar semnalează modificările. Căutați modificările, comparați liniile și alegeți o singură operație pe lot – actualizarea ciornelor, trimiterea sau îmbinarea.',
      'Îmbinarea modificărilor din ambele părți necesită o versiune comună. Pentru fiecare conflict, alegeți liniile proiectului sau ale terminalului ori editați-le. Verificați și confirmați toate rezultatele. Dacă un fișier s-a schimbat, verificați din nou întregul lot.',
      'Îmbinarea modifică doar ciornele. O puteți anula pentru fiecare fișier cu Ctrl+Z. Salvați ciornele, căutați din nou modificările și trimiteți-le separat în terminal. Modificările rămase doar în terminal se pierd la încheierea sesiunii.',
      'Depanatorul folosește o copie separată. După editarea codului sursă, începeți o nouă sesiune de depanare.',
    ],
  },
  sk: {
    title: 'Terminál – synchronizácia súborov a riešenie konfliktov',
    body: 'Vo vydaní 1.0.1 používa Bash kópie zo začiatku relácie. V hlavnej vývojovej vetve (main) môžete aktualizovať súbory aj v spustenom termináli.',
    tips: [
      'Sledovanie na zmeny iba upozorní. Vyhľadajte zmeny, porovnajte riadky a pre každú dávku vyberte jednu operáciu – aktualizáciu konceptov, odoslanie alebo zlúčenie.',
      'Zlúčenie obojstranných zmien vyžaduje spoločnú verziu. Pri každom konflikte vyberte riadky projektu alebo terminálu alebo ich upravte. Skontrolujte a potvrďte všetky výsledky. Ak sa súbor zmenil, znova skontrolujte celú dávku.',
      'Zlúčenie mení iba koncepty. Zmeny môžete vrátiť pre každý súbor zvlášť pomocou Ctrl+Z. Uložte koncepty, znova vyhľadajte zmeny a odošlite ich samostatne do terminálu. Zmeny ponechané iba v termináli sa po skončení relácie stratia.',
      'Ladiaci program používa vlastnú kópiu. Po úprave zdrojového kódu spustite nové ladenie.',
    ],
  },
  sl: {
    title: 'Terminal – sinhronizacija datotek in odpravljanje sporov',
    body: 'V izdaji 1.0.1 Bash uporablja kopije z začetka seje. V glavni razvojni veji (main) lahko datoteke posodabljate med delovanjem terminala.',
    tips: [
      'Spremljanje samo opozarja na spremembe. Poiščite spremembe, primerjajte vrstice in za vsako skupino izberite eno dejanje – posodobitev osnutkov, pošiljanje ali združevanje.',
      'Za združevanje obojestranskih sprememb je potrebna skupna različica. Pri vsakem sporu izberite vrstice iz projekta ali terminala ali jih uredite. Preglejte in potrdite vse rezultate. Če se je datoteka spremenila, znova preverite celotno skupino.',
      'Združevanje spremeni samo osnutke. S Ctrl+Z ga lahko razveljavite za vsako datoteko posebej. Shranite osnutke, znova poiščite spremembe in jih ločeno pošljite v terminal. Spremembe, ki ostanejo samo v terminalu, se ob koncu seje izgubijo.',
      'Razhroščevalnik uporablja svojo kopijo. Po spremembi izvorne kode začnite novo sejo razhroščevanja.',
    ],
  },
  sv: {
    title: 'Terminal – filsynkronisering och konfliktlösning',
    body: 'I version 1.0.1 använder Bash kopior från sessionens början. I den huvudsakliga utvecklingsgrenen (main) kan du uppdatera filer medan terminalen körs.',
    tips: [
      'Bevakningen meddelar bara att något har ändrats. Sök efter ändringar, jämför raderna och välj en åtgärd per grupp – uppdatera utkast, skicka eller sammanfoga.',
      'För att sammanfoga ändringar från båda sidor krävs en gemensam version. Välj rader från projektet eller terminalen för varje konflikt eller redigera dem. Granska och bekräfta alla resultat. Om en fil har ändrats ska du kontrollera hela gruppen igen.',
      'Sammanfogningen ändrar bara utkast. Ångra per fil med Ctrl+Z och spara utkasten. Sök igen och skicka ändringarna separat till terminalen. Ändringar som bara finns i terminalen försvinner när sessionen avslutas.',
      'Felsökaren använder en egen kopia. Starta en ny felsökningssession när du har ändrat källkoden.',
    ],
  },
  uk: {
    title: 'Термінал – синхронізація файлів і розв’язання конфліктів',
    body: 'У випуску 1.0.1 Bash використовує копії, створені на початку сеансу. В основній гілці розробки (main) можна оновлювати файли під час роботи термінала.',
    tips: [
      'Спостереження лише сповіщає про зміни. Знайдіть зміни, порівняйте рядки й виберіть одну дію для групи – оновлення чернеток, надсилання або злиття.',
      'Для злиття двосторонніх змін потрібна спільна версія. Для кожного конфлікту виберіть рядки проєкту чи термінала або відредагуйте їх. Перегляньте й підтвердьте всі результати. Якщо файл змінився, перевірте всю групу знову.',
      'Злиття змінює лише чернетки. Скасувати його можна окремо для кожного файлу за допомогою Ctrl+Z. Збережіть чернетки, знову знайдіть зміни й окремо надішліть їх у термінал. Зміни, які залишилися лише в терміналі, зникнуть після завершення сеансу.',
      'Налагоджувач використовує окрему копію. Після редагування коду почніть новий сеанс налагодження.',
    ],
  },
};

export function getTerminalHelp(locale: string): HelpTopic {
  return Object.hasOwn(terminalHelp, locale) ? terminalHelp[locale as keyof typeof terminalHelp] : terminalHelp.en;
}
