import type { HelpTopic } from './help';
import { getTerminalHelp } from './helpTerminal';
import { getWorkflowSummary } from './helpWorkflowSummaries';

const hu = {
  access: {
    title: 'Bejelentkezés, kapcsolt azonosítók és munkaszerepek',
    body: 'Válassza ki a Stúdió szerverét. Ha egyetlen külső szolgáltató aktív, közvetlenül a gombjával léphet be. Ha több is elérhető, válasszon a listából, majd nyomja meg a bejelentkezés gombját. Kijelentkezéshez válassza a Menü alján a Kijelentkezés gombot.',
    sections: [
      {
        title: 'Új belépési mód a meglévő fiókhoz',
        body: 'Lépjen be a megszokott módon. A Menü → Fiók → Kapcsolt azonosítók alatt válassza ki a szolgáltatót, engedélyezze a kapcsolást, majd ellenőrizze a visszaérkező azonosítót. Az egyező e-mail-cím önmagában nem egyesít két fiókot.',
        tips: [
          'A szerver beállításaitól függően ORCID, GitHub, Google, Microsoft, Apple, LinkedIn, Discord, GitLab vagy intézményi azonosító is használható. A Facebookot és az X-et előbb a fiókhoz kell kapcsolni.',
          'Leválasztás előtt próbáljon ki egy másik belépési módot. Az utolsó használható azonosítót csak akkor távolíthatja el, ha másként is be tud lépni.',
        ],
      },
      {
        title: 'Miért hiányzik egy eszköz a menüből?',
        body: 'A Fiók → Személyes profil alatt megadott alapértelmezett munkaszerep szűri az eszközöket. Az Összes eszköz megjelenítése az aktuális dokumentumban feloldja a szűrést. A jogosultságokat továbbra is a megbízás határozza meg.',
      },
    ],
    tips: ['Az OJS-ből vagy OMP-ből megnyitott kézirat saját szerepe elsőbbséget élvez. Másik dokumentumra váltáskor ellenőrizze a Menüben jelzett szerepet.'],
  },
  files: {
    title: 'Mentés, helyreállítás és dokumentumcsere',
    body: 'Dokumentumváltás előtt ellenőrizze a címet és a mentés állapotát. A szerkeszthető kéziratot a képekkel együtt .omi fájlként vigye át másik eszközre. A helyi helyreállítási példány csak azon az eszközön érhető el, ahol készült.',
    sections: [
      {
        title: 'Munkaterület váltása és saját elrendezések',
        body: 'A Menü melletti Munkaterület listában ugyanazon a kéziraton válthat a Kéziratszerkesztés, a Korrektúra és a Kiadványszerkesztés között. A Korrektúra nézetben külön nyithatja meg a változásokat, a megjegyzéseket és a nyelvi ellenőrzést.',
        tips: ['A Dokk beállításai között rendezze át a paneleket, majd a Saját elrendezések alatt adjon nevet az elrendezésnek, és válassza a Jelenlegi elrendezés mentése gombot. Az elrendezés az adott eszközön marad. A kéziratot külön mentse.'],
      },
      {
        title: 'Saját vagy közös eszköz',
        body: 'A telepített alkalmazásban saját eszközén rendszerbeli mappát is választhat. Egy OneDrive vagy Nextcloud mappa szinkronizálását a helyi kliens végzi. Közös gépen használja a profil felhőtárhelyét, és kilépés előtt ellenőrizze a mentést.',
      },
      {
        title: 'Word és LibreOffice közötti átvitel',
        body: 'DOCX vagy ODT importálásakor őrizze meg a forrást. Ellenőrizze a címsorokat, a táblázatokat, a képeket és a lábjegyzeteket. Word-mezőknél vesse össze az ábraszámozást, a könyvjelzőket, a kereszthivatkozásokat és a tárgymutató-jeleket is.',
      },
    ],
    tips: [
      'Mentési hiba vagy másik ablakban módosított fájl esetén újratöltés előtt mentse az aktuális változatot más néven. Hasonlítsa össze a két példányt.',
      'Helyreállításhoz ugyanazzal a fiókkal, ugyanazon a szerveren és ugyanabban a böngészőprofilban nyissa meg újra a Stúdiót.',
    ],
  },
  code: {
    title: 'Projekt és kódszerkesztő',
    body: 'A kezdőképernyőn válassza az Új projekt lehetőséget. Adjon nevet a projektnek, majd a Forráskód hozzáadása paranccsal vegye fel az összetartozó fájlokat. Önálló fájlhoz válassza a Kódszerkesztőt.',
    sections: [
      {
        title: 'Több fájl szerkesztése és futtatása',
        body: 'A Projektfájlok között nyissa meg a főprogramot és a hozzá tartozó modult. A Szerkesztő felosztása után mindkettőt láthatja. Válassza ki az indítófájlt, ellenőrizze a függőségeket, majd futtassa helyben az átnézett kódot.',
        tips: ['A Ctrl+Shift+P megnyitja a parancspalettát. A támogatott nyelveknél az F12 a definícióhoz ugrik, az Alt+Shift+F formázza az aktív fájlt. Átnevezéskor nézze át a többi fájl változásait is.'],
      },
      {
        title: 'Helyi eszközök, terminál és hibakeresés',
        body: 'Párosítsa a helyi Docker-szolgáltatást, és csak a szükséges fájlokat jelölje ki. A nyelvi kiszolgáló (LSP) további javaslatokat adhat. Pythonban állítson be töréspontot az F9-cel, majd válassza a Hibakeresés → Python indítása parancsot.',
        tips: ['A hibakereső külön másolatot használ. A módosított forrás kipróbálásához indítson új hibakeresést. A futó Bash-terminál fájlcseréjét a Terminál súgótémában találja. A panel elrejtése után is futhat a munkamenet, ezért a munka végén állítsa le.'],
      },
    ],
    tips: [
      'A Fájl mentése paranccsal csak az aktív fájlt menti. A teljes projekthez előbb válassza az Összes piszkozat alkalmazása parancsot, majd mentse a projektet .omi fájlként.',
      'Megszakítás után nyissa meg ugyanazt a projektet, és a Helyi piszkozatok között ellenőrizze a dátumot. A Helyi fájlelőzményekből egy korábbi változatot piszkozatként állíthat vissza.',
    ],
  },
  git: {
    title: 'GitHub – projektfájlok és közös munkaág',
    body: 'A Projekt → GitHub alatt adjon hozzáférést a kívánt tárolóhoz. A GitHub-fiókkal történő bejelentkezés önmagában nem ad írási jogot. Válassza ki a tárolót, az ágat és a mappát, majd töltse be a szükséges forrásokat.',
    tips: [
      'Az összehasonlításkor jelölje ki a feltöltendő fájlokat vagy sorokat. Ellenőrizze a törléseket, majd mentse a változásokat külön munkaágra, és nyisson pull requestet.',
      'Ha időközben változott a távoli fájl, hasonlítsa össze a változatokat és oldja fel az ütközést. Feltöltés előtt ismét ellenőrizze a különbségeket.',
      'A teljes projekt feltöltése .omi fájlként külön művelet. A csomag privát jegyzeteket, mellékleteket és előzményeket is tartalmazhat. Nyilvános tárolóhoz csak a megosztásra szánt forrásokat jelölje ki.',
    ],
  },
  results: {
    title: 'Kapcsolt eredmények – táblázatok és grafikonok frissítése',
    body: 'Kattintson duplán a kódblokkra. Futtatás után szúrja be a kódot az eredménnyel együtt, vagy a Kapcsolt eredmények között rendeljen hozzá egy meglévő táblázatot vagy grafikont. A forráskód a kiadványból elrejthető.',
    sections: [
      {
        title: 'Sorrendváltozás vagy adatváltozás?',
        body: 'Az összehasonlításkor válasszon kulcsoszlopot. Ha például egy település több évben szerepel, a település és az év együtt azonosíthatja a sort. A Kulcsoszlop listában válassza a települést, majd az Oszlop hozzáadása listában az évet. Minden kulcs legyen kitöltve és egyedi. Így külön látszik, ha csak a sorrend változott.',
      },
      {
        title: 'Ellenőrzés kiadás előtt',
        body: 'A Kapcsolt eredmények ellenőrzése ablakban keresse meg az elavult eredményeket. Javítsa a hiányzó vagy többértelmű kapcsolatokat, jelölje ki az átnézett kódokat, futtassa újra őket, és a különbségek alapján hagyja jóvá a frissítést.',
      },
    ],
    tips: ['Közös szerkesztéskor várja meg a szinkronizálást. Az Eredményelőzményekben ellenőrizheti, ki és mikor frissített. Egy korábbi eredmény visszaállítása után ellenőrizze újra a kapcsolódó kódot.'],
  },
  latex: {
    title: 'LaTeX-forrás és kézirat összehangolása',
    body: 'A Munkaterület → LaTeX-forrás és a Kódszerkesztő LaTeX-nézete ugyanazt a piszkozatot nyitja meg. Külső munkához válassza a .tex vagy ZIP megnyitása parancsot. Több fájlnál jelölje ki a főfájlt, például a main.tex fájlt.',
    sections: [
      {
        title: 'Beolvasás és visszaírás',
        body: 'Ellenőrizze a beillesztett forrásfájlok útvonalát, a képeket és a .bib adatbázist. A Kézirat előnézete panelen vizsgálja meg a makrókat, a lábjegyzetek számozását és a kereszthivatkozásokat. Csak ezután válassza az Alkalmazás a kéziratra parancsot.',
        tips: ['A konverziós jelentésben nézze meg, mi maradt csak az eredeti forrásban. BibTeX vagy Biber használatakor ellenőrizze a hivatkozási kulcsokat. A frissített ZIP-et külön mentse el.'],
      },
      {
        title: 'PDF és forrás közötti ugrás',
        body: 'Párosított helyi eszközökkel válasszon fordítót, majd indítsa el a PDF fordítása műveletet. A SyncTeX segítségével a kurzortól az oldalra, az oldalról a forráshoz ugorhat. A fordítás a kéziratot érintetlenül hagyja.',
      },
    ],
    tips: ['Csak megbízható forrást fordítson. A privát .omi.tex fájlba a teljes OMI-csomag is bekerül a jegyzetekkel, előzményekkel és mellékletekkel együtt.'],
  },
  translation: {
    title: 'Fordítás, nyelvi ellenőrzés és validálás',
    body: 'A Menü → Fordítások alatt adja meg a célnyelvet, majd válassza ki a teljes kéziratot vagy egy szakaszt. Ugyanahhoz a nyelvhez több változatot is készíthet. A felület nyelvének átállítása a kézirat nyelvét nem módosítja.',
    sections: [
      {
        title: 'Fordítás ellenőrzése',
        body: 'Vesse össze a forrást a célbekezdésekkel. A DeepL javaslatát is piszkozatként kezelje. Jelölje, hogy a fordítás egyenértékű vagy szándékos átdolgozás, mentse, majd válassza a Megjelölés ellenőrzöttként műveletet. Ha a forrás megváltozott, a Forráskapcsolatok frissítése után ellenőrizze újra az érintett részeket.',
      },
      {
        title: 'Hibák keresése a kéziratban',
        body: 'Az Érvényesség ellenőrzése panelen válasszon profilt, futtassa az ellenőrzést, és szűrjön a hibákra. Ha a találat szakaszhoz vezet, nyissa meg, javítsa a szöveget, majd futtassa újra a vizsgálatot. A jelentés önmagában nem változtat a kéziraton.',
      },
    ],
    tips: ['OJS- vagy OMP-megbízásnál fordítsa le a címet, a kivonatot és a kulcsszavakat. A teljes szöveg akkor szükséges, ha a kiadvány az adott nyelven teljes szöveggel is megjelenik.'],
  },
  handwriting: {
    title: 'Paleográfia és kézírás-felismerés (HTR)',
    body: 'A Kutatási modulok között kapcsolja be a Paleográfia és kézírás-felismerés modult, majd válassza az Olvasási munkatér megnyitása gombot. A Lap megnyitása paranccsal töltsön be egy képet, vagy válasszon oldalt egy PDF-ből.',
    sections: [
      {
        title: 'A forráslap előkészítése',
        body: 'Rögzítse a levéltári jelzetet és a fólió számát a PDF oldalszámától függetlenül. Állítsa be az írnoki kezet és az írásirányt. Szükség esetén forgassa el a lapot, majd ellenőrizze a sorhatárokat és az olvasási sorrendet.',
        tips: ['Ha már megfejtett egy szót, jelölje ki és rögzítse olvasási kulcsként. A Hasonló írásképek keresése megmutatja, hol érdemes még összevetni a betűformákat.'],
      },
      {
        title: 'Teljes oldal átírása és helyi tanítás',
        body: 'A Soronkénti átírás nézetben válassza a Teljes oldal átírása műveletet, majd a kísérleti helyi neurális felismerést. A javaslatokat soronként vesse össze a képpel, javítsa, és csak az ellenőrzött olvasatokat hagyja jóvá.',
      },
    ],
    tips: ['A saját modell tanításához használjon jóváhagyott sorokat. Pontosságát egy másik, tanításhoz nem használt lapon mérje. A forrásképek és a tanított modell helyi megőrzését külön ellenőrizze.'],
  },
  research: {
    title: 'Kutatási adatok, hálózatok és számítások',
    body: 'A Kutatási modulok beállításaiban válassza ki a szükséges modult, majd nyissa meg a szerkesztő oldalsávjából. Beszúrás előtt ellenőrizze, melyik forrást és adatváltozatot fogja idézni.',
    sections: [
      {
        title: 'Genealógia és Gephi-hálózatok',
        body: 'Családfát GEDCOM vagy JSON formátumból olvashat be. Gephiből exportáljon GEXF vagy GraphML fájlt, illetve töltse be együtt a csomópontok és az élek CSV-tábláit. Ellenőrizze a személyazonosítókat és a kapcsolatok irányát.',
        tips: ['Felhőbeli ütközésnél hasonlítsa össze a közös kiinduló, a helyi és a távoli változatot. A mezőnkénti döntéseket nézze át az előnézetben. A döntésfájl ugyanahhoz a három változathoz használható, betöltése után külön indítsa a szinkronizálást.'],
      },
      {
        title: 'Mechanika – gerenda, szilárdságtan, rezgések és végeselemek',
        body: 'A kezdőpéldában a 6 m hosszú gerendát középen 12 kN terheli. Mindkét támasznál 6 kN reakcióerőt kell kapnia. Készítsen másolatot, adja meg a saját támaszait és terheit, majd ellenőrizze az előjeleket és a mértékegységeket.',
        tips: ['A Beszúrás → Kutatási modulok alatt a mentett kivonat pillanatfelvételként kerül a kéziratba. Őrizze meg a modell JSON-fájlját. Ha módosítja a terhelést, szúrja be újra az eredményt.'],
      },
      {
        title: 'ReadCube Papers és bibliográfiai adatcsere',
        body: 'A hivatkozásokhoz töltsön be CSV, RIS vagy BibTeX fájlt, keresse ki a műveket, majd importálja a kijelölt rekordokat. Beállított ReadCube Enterprise kapcsolatnál elfogadás előtt vesse össze az új és a módosult adatokat.',
      },
    ],
    tips: ['A hivatkozások RIS-exportja külön fájlt készít. A távoli könyvtár tartalma ettől változatlan marad.'],
  },
  images: {
    title: 'Képszerkesztés és vektorgrafika',
    body: 'Asztali nézetben az ábránál vagy a kiadvány képkereténél válassza a Kép szerkesztése gombot. Az eredeti megmarad. Elfogadáskor a Stúdió a raszterképből új PNG-t, a vektorrajzból új SVG-t készít. Mobilnézetben a mentett kép tekinthető meg.',
    sections: [
      {
        title: 'Szkennelt lap javítása és vektorizálása',
        body: 'Igazítsa egyenesre a sorokat, forgassa el és vágja körbe a képet. Hasonlítsa össze az előnézetet az eredetivel. Vektorizálás után nagyítson rá a vékony vonalakra, és javítsa a hibás körvonalakat.',
      },
      {
        title: 'Rétegek, görbék és betűk',
        body: 'Az Elemek szerkesztése nézetben zárolja a többi réteget. A Bézier-görbe alakját a csomópontokkal és az iránykarokkal finomítsa. Betűrajz módosításához alakítsa körvonallá a szöveget, és őrizzen meg egy szerkeszthető szöveges példányt is.',
      },
    ],
    tips: ['Maszk, vágógörbe, színátmenet vagy átlátszóság használatakor a végleges PDF-ben is ellenőrizze az ábra széleit és színeit.'],
  },
  layout: {
    title: 'Kiadványszerkesztés (DTP) és tördelés',
    body: 'A Munkaterület → Kiadványszerkesztés nézetben nyissa meg az Oldalstílusok és szakaszfejlécek panelt. Állítsa be az oldalméretet, a margókat és a kifutót. Oldalpáros nézetben a páratlan oldal jobbra kerül.',
    sections: [
      {
        title: 'Futó fejlécek és láblécek',
        body: 'Válassza ki a tanulmány szakaszát. A páros oldal fejlécébe kerülhet a folyóirat neve, a páratlanéra az aktuális cikk rövid címe. Az első oldal láblécében ellenőrizze a DOI-t és a nyílt hozzáférési nyilatkozatot.',
      },
      {
        title: 'Szövegkeretek és túlcsordulás',
        body: 'Kapcsolja össze a kereteket az olvasás sorrendjében. Automatikus szövegfolyatás után a Tördelési ellenőrzőben keresse meg a túlcsorduló szöveget. Növelje a keretet vagy kapcsoljon hozzá újabbat, majd ellenőrizze a lábjegyzetek folytatását.',
      },
    ],
    tips: ['A bélyegképekkel lépjen a következő tanulmány első oldalára. Ellenőrizze a fejlécváltást, az oldalszámot és az üres oldalakat. A PDF az oldalakat olvasási sorrendben tartalmazza.'],
  },
  press: {
    title: 'Nyomdai PDF és PDF/X-ellenőrzés',
    body: 'A kiadványszerkesztő exportálási eszközeinél válassza ki a nyomdával egyeztetett ICC-profilt, állítsa be a festékeket, majd válassza a Nyomdai előnézet készítése gombot. Az előnézetben a ténylegesen elkészült PDF lapozható.',
    tips: [
      'A Nyomdai kimenet ellenőrzése ablakban nézze át az oldalméretet, a kifutót, a beágyazott betűkészleteket és a direkt színeket. Nagyítsa ki az apró betűket és ábrákat.',
      'A szerkezeti vizsgálat és a független PDF/X-validálás eredményét külön olvassa el. A részleges ellenőrzésből nem állapítható meg a teljes szabványmegfelelés.',
      'Ha minden rendben, válassza a Beállítások véglegesítése és csomag előkészítése gombot. A csomagba az ellenőrzött PDF kerül. Ha közben változott a kézirat, készítsen új előnézetet.',
    ],
  },
  handoff: {
    title: 'OJS és OMP – megbízások és kiadványok visszaadása',
    body: 'Nyissa meg a feladatot a folyóirat vagy a kiadó rendszeréből. Ellenőrizze a szerepét, a kézirat változatát és a nyelvet. Határozza meg, hogy egy cikkel vagy teljes lapszámmal, egy fejezettel vagy teljes kötettel dolgozik.',
    sections: [
      {
        title: 'Lektori és fordítói feladatok',
        body: 'Tudományos bírálatnál különítse el a szerkesztőnek szánt bizalmas megjegyzéseket. Beküldés előtt nézze át a szerzőnek átadandó változatot. Fordításnál és nyelvi lektorálásnál a szerkesztő a sikeres visszaadás után fogadhatja el és zárhatja le a munkát.',
      },
      {
        title: 'PDF, HTML, EPUB és JATS ábrákkal',
        body: 'OJS-ben ellenőrizze a lapszám és az egyes cikkek PDF- és HTML-fájljainak célját. OMP-ben teljes kötethez PDF vagy EPUB választható. A cikk vagy fejezet JATS-átadásakor a kompatibilis fogadó rendszer átveheti az SVG-t, egyébként ellenőrizze a PNG-változatot.',
      },
    ],
    tips: ['Keresse meg az átvételi visszaigazolást, és nyissa meg a célrendszerben az átadott fájlokat. Ellenőrizze a képeket és a kattintható DOI-hivatkozásokat. A nyilvános közzététel külön lépés.'],
  },
} satisfies Record<string, HelpTopic>;

type WorkflowTopics = Record<keyof typeof hu, HelpTopic>;

const en: WorkflowTopics = {
  access: {
    title: 'Signing in, connecting identities and choosing a working role',
    body: 'Select your Studio server. If only one external provider is enabled, use its button. With several providers, choose one from the list and then press the sign-in button. To end your session, choose Sign out at the bottom of the menu.',
    sections: [
      {
        title: 'Add a sign-in method to your existing account',
        body: 'Sign in as usual. Open Menu → Account → Connected identities, choose a provider, approve the connection and check the returned identity. Matching email addresses alone do not merge accounts.',
        tips: [
          'Your server may offer ORCID, GitHub, Google, Microsoft, Apple, LinkedIn, Discord, GitLab or institutional sign-in. Connect Facebook and X to your account before using them to sign in.',
          'Test another way to sign in before disconnecting a provider. You need at least one working method.',
        ],
      },
      {
        title: 'Find a missing tool',
        body: 'Preferred working role in your profile filters the menu. Choose Show all tools for this document to see the full menu. Your assignment still determines your permissions.',
      },
    ],
    tips: ['A role supplied by OJS or OMP takes priority for that manuscript. Check the role in the menu when switching documents.'],
  },
  files: {
    title: 'Saving, recovering and transferring documents',
    body: 'Check the title and save status before switching documents. Save a portable .omi file to move an editable manuscript and its images to another device. Local recovery copies stay on the device where you worked.',
    sections: [
      {
        title: 'Switch workspaces and save a layout',
        body: 'Use Workspace next to Menu to switch between Manuscript editing, Proofreading and Publication layout for the same document. In Proofreading you can open changes, comments and language checking separately.',
        tips: ['Arrange panels in the dock settings. Under My layouts, enter a name and choose Save current layout. The layout stays on this device. Save your manuscript separately.'],
      },
      {
        title: 'Personal and shared devices',
        body: 'On your own device the installed app can save to a system folder. If you choose a OneDrive or Nextcloud folder, its local client handles synchronization. On a shared computer, use your profile cloud storage and confirm the save before signing out.',
      },
      {
        title: 'Exchanging files with Word and LibreOffice',
        body: 'Keep the original DOCX or ODT. Check headings, tables, images and footnotes after import. For Word fields, compare figure numbers, bookmarks, cross-references and index entries against the original.',
      },
    ],
    tips: [
      'If a save fails or another window has changed the file, save your work under a new name before reloading. Compare the copies before replacing either.',
      'For recovery, reopen Studio with the same account, server and browser profile.',
    ],
  },
  code: {
    title: 'Projects and the code editor',
    body: 'Choose New project on the start screen, name the project and add related source files. For a single file, open the code editor directly. Opening a file leaves it ready to edit. Run it only after reviewing the code.',
    sections: [
      {
        title: 'Work across files',
        body: 'Open your main program and a dependency from the project tree. Split the editor to see both. Select the entry file and check imports before running locally. Review changes in other files when renaming a symbol.',
        tips: ['Press Ctrl+Shift+P for the command palette. In supported languages, F12 opens a definition and Alt+Shift+F formats the active file.'],
      },
      {
        title: 'Local tools, terminal and debugging',
        body: 'Pair the local Docker bridge and select only the files needed. A language server (LSP) can provide additional suggestions. For Python, press F9 on a line to set a breakpoint, then start Python in the debugger.',
        tips: ['The debugger uses a separate copy. Start a new debugging session to test edited source. See the Terminal help topic for exchanging files with a running Bash session. Hiding a panel can leave a session running, so stop it when finished.'],
      },
    ],
    tips: [
      'Save file saves the active file. Apply all drafts before saving the whole project as an .omi file.',
      'After an interruption, reopen the same project and check the timestamp under local drafts. Local file history can restore a version as a draft.',
    ],
  },
  git: {
    title: 'GitHub repositories and project branches',
    body: 'Open Project → GitHub and authorize access to your repository. GitHub sign-in alone does not grant write access. Select the repository, branch and folder, then load the source files you need.',
    tips: [
      'Review the differences, select files or individual lines and check deletions. Commit to a working branch and open a pull request.',
      'If a remote file has changed, compare versions and resolve conflicts. Check the differences again before uploading.',
      'Uploading the entire .omi project is a separate choice. It can include private notes, attachments and history. For a public repository select only source files intended for sharing.',
    ],
  },
  results: {
    title: 'Linked results for tables and charts',
    body: 'Double-click a code block. After running it, insert the code with its output or open Linked results to connect an existing table or chart. You can hide the source in the publication while retaining the link.',
    sections: [
      {
        title: 'Reordered rows or changed values?',
        body: 'Choose a key column when comparing results. If a town appears in several years, combine town and year as a composite key. Each key must be unique and complete so the comparison can distinguish moved rows from changed values.',
      },
      {
        title: 'Check before publishing',
        body: 'Check linked results for stale data. Repair missing or ambiguous links, select the code you have reviewed and rerun it. Compare the proposed changes before approving a refresh.',
      },
    ],
    tips: ['Wait for shared edits to synchronize. Check result history to see who updated a result and when. If you restore an older result, recheck it against the current source.'],
  },
  latex: {
    title: 'LaTeX source and manuscript conversion',
    body: 'Workspace → LaTeX source and the LaTeX view in the code editor share a draft. Choose Open .tex or ZIP for an external project. For several files, select the main document, such as main.tex.',
    sections: [
      {
        title: 'Import and update the source',
        body: 'Check included file paths, figures and the .bib database. Inspect macros, footnote numbering and cross-references in Manuscript preview. Choose Apply to manuscript when the result is ready.',
        tips: ['Review the conversion report for content kept only in the original source. Check citation keys for BibTeX or Biber. Save the updated ZIP separately.'],
      },
      {
        title: 'Navigate between PDF and source',
        body: 'With paired local tools, choose an engine and select Compile PDF. Use SyncTeX to jump from the cursor to a page or back to the source. Compiling leaves the manuscript unchanged.',
      },
    ],
    tips: ['Compile only trusted sources. A private .omi.tex file also contains the complete OMI package, including notes, history and attachments.'],
  },
  translation: {
    title: 'Translation, language review and validation',
    body: 'Open Menu → Translations and select the target language and scope, either the whole manuscript or a section. You can keep several variants per language. Changing the interface language leaves the manuscript language unchanged.',
    sections: [
      {
        title: 'Review a translation',
        body: 'Compare the target paragraphs with the source. Treat DeepL suggestions as drafts. Choose equivalent translation or intentional adaptation, save, then mark the text as reviewed separately. If the source changes, refresh the source links and review affected passages again.',
      },
      {
        title: 'Locate manuscript errors',
        body: 'Choose a profile in Validation, run checks and filter for errors. Open the affected section where available, correct the text and rerun the checks. The report leaves the manuscript unchanged.',
      },
    ],
    tips: ['For OJS or OMP translation assignments, supply the title, abstract and keywords. Translate the full text if the publication will appear in full in that language.'],
  },
  handwriting: {
    title: 'Palaeography and handwritten text recognition (HTR)',
    body: 'Enable palaeography and handwriting recognition under research modules. Open the reading workspace, then load an image or choose a page from a PDF.',
    sections: [
      {
        title: 'Prepare a source page',
        body: 'Record the shelfmark and folio separately from the PDF page number. Set the scribal hand and writing direction, rotate the page as needed, and check line boundaries and reading order.',
        tips: ['Select a word you can read and save it as a reading key. Search for similar letterforms to compare other occurrences.'],
      },
      {
        title: 'Transcribe a page and train locally',
        body: 'From line transcription, choose full-page transcription and the experimental local neural model. Compare each line with the image, correct the suggestions and approve only verified readings.',
      },
    ],
    tips: ['Train your own model on approved lines and evaluate it on a separate page excluded from training. Check storage settings for source images and trained models separately.'],
  },
  research: {
    title: 'Research data, networks and calculations',
    body: 'Enable the research module you need and open it from the editor sidebar. Before inserting a result, check the source and version of the data you will cite.',
    sections: [
      {
        title: 'Genealogy and Gephi networks',
        body: 'Import a family tree as GEDCOM or JSON. For Gephi, export GEXF or GraphML, or load the node and edge CSV tables together. Verify person identifiers and the direction of links.',
        tips: ['For a cloud conflict, compare the common base, local and remote versions. Preview each field decision. A decision file applies to those same three versions. Start synchronization separately after loading it.'],
      },
      {
        title: 'Mechanics, strength of materials, vibration and finite elements',
        body: 'The sample 6 m beam has a central 12 kN load. Check for a 6 kN reaction at each support. Copy the model, set supports and loads, then check signs and units.',
        tips: ['Insert → Research modules inserts a snapshot. Keep the model JSON and insert a new result after changing the load.'],
      },
      {
        title: 'ReadCube Papers and references',
        body: 'Load CSV, RIS or BibTeX, search for works and import selected records. If ReadCube Enterprise is configured, compare additions and updates before accepting them.',
      },
    ],
    tips: ['Exporting RIS creates a separate file and leaves the remote library unchanged.'],
  },
  images: {
    title: 'Image editing and vector graphics',
    body: 'On desktop, choose Edit image beside a figure or in its layout frame. Studio keeps the original and saves an approved bitmap as a new PNG or a vector drawing as a new SVG. Mobile view lets you inspect the saved image.',
    sections: [
      {
        title: 'Repair and trace a scan',
        body: 'Straighten lines, rotate and crop the scan. Compare the preview with the original. After vectorizing, zoom in on thin strokes and repair any broken outlines.',
      },
      {
        title: 'Layers, curves and lettering',
        body: 'Lock other layers before editing elements. Adjust Bézier nodes and handles to refine a curve. To reshape a letter, convert the text to outlines and retain an editable text copy.',
      },
    ],
    tips: ['For masks, clipping paths, gradients or transparency, check edges and colours in the final PDF.'],
  },
  layout: {
    title: 'Page layout and desktop publishing (DTP)',
    body: 'Open the publication editor from Workspace. Under page styles and section headers, set the page size, margins and bleed. In facing pages view, odd pages appear on the right.',
    sections: [
      {
        title: 'Running headers and footers',
        body: 'Choose an article section. Put the journal name on even pages and a short article title on odd pages. Check the DOI and open access statement in the first-page footer.',
      },
      {
        title: 'Text frames and overflow',
        body: 'Link frames in reading order. After automatic flow, check for overset text in the layout inspector. Enlarge a frame or link another one and check how footnotes continue across pages.',
      },
    ],
    tips: ['Use thumbnails to jump to the next article. Check the new header, page number and any blank pages. The PDF contains individual pages in reading order.'],
  },
  press: {
    title: 'Press PDF and PDF/X validation',
    body: 'In the publication editor export tools, set the ICC profile and inks agreed with the printer. Choose Prepare print preview to inspect the actual generated PDF.',
    tips: [
      'In Review press output, check page sizes, bleed, embedded fonts and spot colours. Zoom in on small type and figures.',
      'Read the structural inspection and independent PDF/X validation statuses separately. A partial preflight cannot establish full compliance.',
      'Choose Finalize settings and prepare package to include the reviewed PDF. If the manuscript changed, generate a fresh preview first.',
    ],
  },
  handoff: {
    title: 'OJS and OMP assignments and publication files',
    body: 'Open the assignment from the journal or press. Check your role, the manuscript revision and language. Identify the target article, issue, chapter or volume before returning files.',
    sections: [
      {
        title: 'Review and translation assignments',
        body: 'Keep confidential editorial comments separate in a scientific review. Check the author-facing version before submission. For translation and language review, the editor can accept and close the task after a successful return.',
      },
      {
        title: 'PDF, HTML, EPUB and JATS with figures',
        body: 'In OJS, check the destinations of PDF and HTML files for the issue and individual articles. In OMP, choose PDF or EPUB for a complete volume. For article or chapter JATS, compatible installations can receive SVG. Otherwise check the PNG fallback.',
      },
    ],
    tips: ['Check the receipt, then open the returned files in the destination system. Test images and DOI links. Public release is a separate step.'],
  },
};

const de: WorkflowTopics = {
  access: {
    title: 'Anmeldung, verknüpfte Identitäten und Arbeitsrollen',
    body: 'Wählen Sie Ihren Studio-Server aus. Für einen einzigen externen Anbieter erscheint direkt eine Schaltfläche. Sind mehrere aktiv, wählen Sie zuerst den Anbieter in der Liste und klicken dann auf die Schaltfläche zur Anmeldung. Zum Abmelden wählen Sie unten im Menü die Schaltfläche Abmelden.',
    sections: [
      {
        title: 'Weitere Anmeldemethode einrichten',
        body: 'Melden Sie sich wie gewohnt an. Öffnen Sie Menü → Konto → Verknüpfte Identitäten, wählen Sie den Anbieter und bestätigen Sie die Verknüpfung. Prüfen Sie die angezeigte Identität. Eine gleiche E-Mail-Adresse führt Konten nicht automatisch zusammen.',
        tips: [
          'Je nach Server stehen ORCID, GitHub, Google, Microsoft, Apple, LinkedIn, Discord, GitLab oder eine institutionelle Anmeldung zur Verfügung. Verknüpfen Sie Facebook und X vor der ersten Anmeldung mit Ihrem Konto.',
          'Testen Sie vor dem Trennen eine andere Anmeldemethode. Mindestens eine muss verfügbar bleiben.',
        ],
      },
      {
        title: 'Fehlende Werkzeuge finden',
        body: 'Die bevorzugte Arbeitsrolle im Profil filtert das Menü. Wählen Sie Alle Werkzeuge anzeigen, um für dieses Dokument das vollständige Menü zu sehen. Ihre Berechtigungen richten sich weiterhin nach dem Auftrag.',
      },
    ],
    tips: ['Die von OJS oder OMP übermittelte Rolle hat für das jeweilige Manuskript Vorrang. Prüfen Sie beim Dokumentwechsel die Rolle im Menü.'],
  },
  files: {
    title: 'Dokumente speichern, wiederherstellen und übertragen',
    body: 'Prüfen Sie vor dem Dokumentwechsel Titel und Speicherstatus. Übertragen Sie das bearbeitbare Manuskript mit Bildern als .omi-Datei. Lokale Wiederherstellungskopien bleiben auf dem Gerät, auf dem Sie gearbeitet haben.',
    sections: [
      {
        title: 'Arbeitsbereich wechseln und Layout speichern',
        body: 'Wechseln Sie über Arbeitsbereich neben dem Menü zwischen Manuskriptbearbeitung, Korrektur und Publikationslayout desselben Dokuments. In der Korrektur öffnen Sie Änderungen, Kommentare und Sprachprüfung einzeln.',
        tips: ['Ordnen Sie die Panels in den Dock-Einstellungen an. Vergeben Sie unter Meine Layouts einen Namen und wählen Sie Aktuelles Layout speichern. Das Layout bleibt auf diesem Gerät. Speichern Sie das Manuskript separat.'],
      },
      {
        title: 'Eigenes oder gemeinsam genutztes Gerät',
        body: 'Auf dem eigenen Gerät können Sie in der installierten App einen Systemordner wählen. Für OneDrive oder Nextcloud übernimmt der lokale Client die Synchronisierung. Verwenden Sie an gemeinsam genutzten Rechnern den Cloudspeicher Ihres Profils und prüfen Sie die Speicherung vor der Abmeldung.',
      },
      {
        title: 'Austausch mit Word und LibreOffice',
        body: 'Bewahren Sie die ursprüngliche DOCX- oder ODT-Datei auf. Prüfen Sie nach dem Import Überschriften, Tabellen, Bilder und Fußnoten. Vergleichen Sie bei Word-Feldern auch Abbildungsnummern, Textmarken, Querverweise und Indexeinträge.',
      },
    ],
    tips: [
      'Bei einem Speicherfehler oder einer Änderung in einem anderen Fenster speichern Sie Ihre Arbeit vor dem Neuladen unter einem neuen Namen. Vergleichen Sie die Fassungen.',
      'Öffnen Sie Studio zur Wiederherstellung mit demselben Konto, Server und Browserprofil.',
    ],
  },
  code: {
    title: 'Projekte und Code-Editor',
    body: 'Wählen Sie auf der Startseite Neues Projekt, vergeben Sie einen Namen und fügen Sie die zusammengehörigen Quelldateien hinzu. Für eine einzelne Datei öffnen Sie direkt den Code-Editor.',
    sections: [
      {
        title: 'Mit mehreren Dateien arbeiten',
        body: 'Öffnen Sie Hauptprogramm und Modul im Projektbaum. Teilen Sie den Editor, um beide zu sehen. Wählen Sie die Startdatei und prüfen Sie vor dem lokalen Lauf Code und Abhängigkeiten. Kontrollieren Sie beim Umbenennen auch Änderungen in anderen Dateien.',
        tips: ['Strg+Umschalt+P öffnet die Befehlspalette. Bei unterstützten Sprachen führt F12 zur Definition und Alt+Umschalt+F formatiert die aktive Datei.'],
      },
      {
        title: 'Lokale Werkzeuge, Terminal und Debugger',
        body: 'Koppeln Sie den lokalen Docker-Dienst und wählen Sie nur benötigte Dateien. Ein Sprachserver (LSP) kann weitere Vorschläge liefern. Setzen Sie mit F9 einen Haltepunkt und starten Sie Python im Debugger.',
        tips: ['Der Debugger verwendet eine eigene Kopie. Starten Sie zum Testen des geänderten Quelltexts den Debugger neu. Das Hilfethema Terminal erklärt den Dateiaustausch mit einer laufenden Bash-Sitzung. Beenden Sie die Sitzung nach der Arbeit ausdrücklich, da sie bei ausgeblendetem Panel weiterlaufen kann.'],
      },
    ],
    tips: [
      'Datei speichern sichert die aktive Datei. Übernehmen Sie alle Entwürfe, bevor Sie das gesamte Projekt als .omi-Datei speichern.',
      'Öffnen Sie nach einer Unterbrechung dasselbe Projekt und prüfen Sie den Zeitstempel der lokalen Entwürfe. Aus dem lokalen Dateiverlauf können Sie eine Version als Entwurf wiederherstellen.',
    ],
  },
  git: {
    title: 'GitHub und gemeinsame Projektzweige',
    body: 'Erteilen Sie unter Projekt → GitHub Zugriff auf das gewünschte Repository. Die GitHub-Anmeldung allein gibt keine Schreibrechte. Wählen Sie Repository, Branch und Ordner und laden Sie die benötigten Quelldateien.',
    tips: [
      'Prüfen Sie die Unterschiede und Löschungen. Wählen Sie Dateien oder einzelne Zeilen, erstellen Sie einen Commit auf einem Arbeitszweig und öffnen Sie einen Pull Request.',
      'Bei zwischenzeitlichen Änderungen im Repository vergleichen Sie die Fassungen und lösen die Konflikte. Kontrollieren Sie die Unterschiede vor dem Hochladen erneut.',
      'Das gesamte .omi-Projekt kann separat hochgeladen werden. Es kann private Notizen, Anhänge und den Verlauf enthalten. Wählen Sie für öffentliche Repositorys nur freigegebene Quellen.',
    ],
  },
  results: {
    title: 'Verknüpfte Ergebnisse in Tabellen und Diagrammen',
    body: 'Öffnen Sie den Codeblock mit einem Doppelklick. Fügen Sie nach der Ausführung den Code mit dem Ergebnis ein oder verknüpfen Sie eine vorhandene Tabelle oder ein Diagramm. Der Code lässt sich in der Publikation ausblenden.',
    sections: [
      {
        title: 'Andere Reihenfolge oder geänderte Daten?',
        body: 'Wählen Sie eine Schlüsselspalte für den Vergleich. Kommt ein Ort in mehreren Jahren vor, kombinieren Sie Ort und Jahr. Vollständige und eindeutige Schlüssel trennen verschobene Zeilen von geänderten Werten.',
      },
      {
        title: 'Prüfung vor der Veröffentlichung',
        body: 'Prüfen Sie verknüpfte Ergebnisse auf veraltete Daten. Korrigieren Sie fehlende oder mehrdeutige Zuordnungen. Führen Sie den geprüften Code erneut aus und vergleichen Sie die Ergebnisse vor der Freigabe.',
      },
    ],
    tips: ['Warten Sie bei gemeinsamer Bearbeitung die Synchronisierung ab. Der Ergebnisverlauf zeigt, wer wann aktualisiert hat. Prüfen Sie wiederhergestellte Ergebnisse erneut am aktuellen Quellcode.'],
  },
  latex: {
    title: 'LaTeX-Quelltext und Manuskript abgleichen',
    body: 'Arbeitsbereich → LaTeX-Quelltext und die LaTeX-Ansicht im Code-Editor verwenden denselben Entwurf. Öffnen Sie eine externe .tex- oder ZIP-Datei und wählen Sie bei mehreren Dateien das Hauptdokument, etwa main.tex.',
    sections: [
      {
        title: 'Import und Aktualisierung',
        body: 'Prüfen Sie die Pfade eingebundener Dateien, Abbildungen und die .bib-Datenbank. Kontrollieren Sie Makros, Fußnotennummern und Querverweise in der Manuskriptvorschau. Wählen Sie erst dann Ins Manuskript übernehmen.',
        tips: ['Der Konvertierungsbericht zeigt, was nur im Originalquelltext erhalten bleibt. Prüfen Sie die Zitierschlüssel für BibTeX oder Biber. Speichern Sie die aktualisierte ZIP-Datei separat.'],
      },
      {
        title: 'Zwischen PDF und Quelltext wechseln',
        body: 'Wählen Sie mit gekoppelten lokalen Werkzeugen einen Compiler und dann PDF erstellen. Mit SyncTeX gelangen Sie vom Cursor zur Seite und zurück zum Quelltext. Das Manuskript bleibt beim Kompilieren unverändert.',
      },
    ],
    tips: ['Kompilieren Sie nur vertrauenswürdige Quellen. Die private .omi.tex-Datei enthält auch das vollständige OMI-Paket mit Notizen, Verlauf und Anlagen.'],
  },
  translation: {
    title: 'Übersetzung, Sprachlektorat und Validierung',
    body: 'Wählen Sie unter Menü → Übersetzungen die Zielsprache und das gesamte Manuskript oder einen Abschnitt. Pro Sprache sind mehrere Fassungen möglich. Die Sprache der Oberfläche können Sie unabhängig vom Manuskript wechseln.',
    sections: [
      {
        title: 'Übersetzung prüfen',
        body: 'Vergleichen Sie die Zielabsätze mit der Vorlage. Behandeln Sie Vorschläge von DeepL als Entwürfe. Wählen Sie eine gleichwertige Übersetzung oder bewusste Anpassung, speichern Sie und markieren Sie die Fassung gesondert als geprüft. Aktualisieren Sie nach Änderungen an der Vorlage die Quellverknüpfungen und prüfen Sie die betroffenen Abschnitte erneut.',
      },
      {
        title: 'Fehler im Manuskript finden',
        body: 'Wählen Sie ein Validierungsprofil, starten Sie die Prüfung und filtern Sie nach Fehlern. Öffnen Sie nach Möglichkeit den betroffenen Abschnitt. Korrigieren Sie den Text und wiederholen Sie die Prüfung. Der Bericht ändert das Manuskript nicht.',
      },
    ],
    tips: ['Übersetzen Sie bei OJS- oder OMP-Aufträgen Titel, Zusammenfassung und Schlagwörter. Der vollständige Text ist erforderlich, wenn die Publikation in dieser Sprache im Volltext erscheint.'],
  },
  handwriting: {
    title: 'Paläografie und Handschrifterkennung (HTR)',
    body: 'Aktivieren Sie Paläografie und Handschrifterkennung in den Forschungsmodulen. Öffnen Sie den Lesearbeitsbereich und laden Sie ein Bild oder wählen Sie eine PDF-Seite.',
    sections: [
      {
        title: 'Vorlage vorbereiten',
        body: 'Erfassen Sie Signatur und Blattnummer unabhängig von der PDF-Seite. Geben Sie Schreiberhand und Schreibrichtung an, drehen Sie das Blatt bei Bedarf und prüfen Sie Zeilengrenzen und Lesereihenfolge.',
        tips: ['Markieren Sie ein entziffertes Wort und speichern Sie es als Leseschlüssel. Suchen Sie nach ähnlichen Schriftformen und vergleichen Sie die Fundstellen.'],
      },
      {
        title: 'Ganze Seite transkribieren und lokal trainieren',
        body: 'Wählen Sie in der zeilenweisen Transkription die ganze Seite und das experimentelle lokale neuronale Modell. Vergleichen Sie jede Zeile mit dem Bild, korrigieren Sie Vorschläge und bestätigen Sie nur geprüfte Lesungen.',
      },
    ],
    tips: ['Trainieren Sie das Modell mit bestätigten Zeilen und testen Sie es auf einer anderen Seite außerhalb der Trainingsdaten. Prüfen Sie die lokale Speicherung von Bildern und Modellen getrennt.'],
  },
  research: {
    title: 'Forschungsdaten, Netzwerke und Berechnungen',
    body: 'Aktivieren Sie das gewünschte Forschungsmodul und öffnen Sie es in der Seitenleiste. Prüfen Sie vor dem Einfügen die Quelle und den Datenstand, den Sie zitieren wollen.',
    sections: [
      {
        title: 'Genealogie und Gephi-Netzwerke',
        body: 'Importieren Sie Stammbäume als GEDCOM oder JSON. Exportieren Sie aus Gephi GEXF oder GraphML oder laden Sie die CSV-Tabellen für Knoten und Kanten gemeinsam. Prüfen Sie Personenkennungen und Beziehungsrichtung.',
        tips: ['Vergleichen Sie bei Cloud-Konflikten die gemeinsame Basis mit dem lokalen und dem entfernten Stand. Prüfen Sie die Feldentscheidungen in der Vorschau. Die Entscheidungsdatei gilt für dieselben drei Fassungen. Starten Sie die Synchronisierung nach dem Laden separat.'],
      },
      {
        title: 'Mechanik, Festigkeitslehre, Schwingungen und finite Elemente',
        body: 'Im Beispiel wirkt eine Last von 12 kN mittig auf den 6 m langen Balken. Beide Auflagerreaktionen betragen je 6 kN. Kopieren Sie das Modell, ändern Sie Lager und Lasten und prüfen Sie Vorzeichen und Einheiten.',
        tips: ['Einfügen → Forschungsmodule übernimmt eine Momentaufnahme. Bewahren Sie das Modell als JSON auf und fügen Sie nach einer Laständerung das neue Ergebnis ein.'],
      },
      {
        title: 'ReadCube Papers und Literaturdaten',
        body: 'Laden Sie CSV, RIS oder BibTeX, suchen Sie nach Werken und importieren Sie die ausgewählten Einträge. Vergleichen Sie bei eingerichtetem ReadCube Enterprise neue und geänderte Daten vor der Übernahme.',
      },
    ],
    tips: ['Der RIS-Export erstellt eine eigene Datei. Die externe Bibliothek bleibt unverändert.'],
  },
  images: {
    title: 'Bildbearbeitung und Vektorgrafik',
    body: 'Wählen Sie in der Desktopansicht am Bild oder im Bildrahmen die Bildbearbeitung. Studio behält das Original und speichert das Ergebnis als neues PNG oder bei Vektorgrafiken als neues SVG. Mobil können Sie das gespeicherte Bild ansehen.',
    sections: [
      {
        title: 'Scan korrigieren und vektorisieren',
        body: 'Begradigen Sie Zeilen, drehen Sie den Scan und schneiden Sie ihn zu. Vergleichen Sie die Vorschau mit dem Original. Vergrößern Sie nach dem Vektorisieren feine Linien und korrigieren Sie unterbrochene Konturen.',
      },
      {
        title: 'Ebenen, Kurven und Schrift',
        body: 'Sperren Sie die übrigen Ebenen. Bearbeiten Sie die Knoten und Griffe der Bézier-Kurven. Wandeln Sie Schrift für Änderungen an Buchstaben in Konturen um und behalten Sie eine bearbeitbare Textkopie.',
      },
    ],
    tips: ['Prüfen Sie bei Masken, Beschneidungspfaden, Farbverläufen oder Transparenz die Kanten und Farben im fertigen PDF.'],
  },
  layout: {
    title: 'Seitenlayout und Satz (DTP)',
    body: 'Öffnen Sie im Arbeitsbereich das Publikationslayout. Stellen Sie bei den Seitenstilen und Abschnittskopfzeilen Format, Ränder und Beschnitt ein. Bei Doppelseiten stehen ungerade Seiten rechts.',
    sections: [
      {
        title: 'Laufende Kopf- und Fußzeilen',
        body: 'Wählen Sie den Abschnitt des Beitrags. Setzen Sie auf geraden Seiten den Zeitschriftentitel und auf ungeraden den Kurztitel des Artikels ein. Prüfen Sie DOI und Open-Access-Hinweis in der Fußzeile der ersten Seite.',
      },
      {
        title: 'Textrahmen und Übersatz',
        body: 'Verketten Sie die Rahmen in Lesereihenfolge und suchen Sie nach dem automatischen Umbruch nach Übersatz. Vergrößern Sie den Rahmen oder verketten Sie einen weiteren. Prüfen Sie die Fortsetzung der Fußnoten.',
      },
    ],
    tips: ['Springen Sie über die Miniaturen zum nächsten Beitrag. Prüfen Sie Kopfzeile, Seitenzahl und Leerseiten. Das PDF enthält Einzelseiten in Lesereihenfolge.'],
  },
  press: {
    title: 'Druckausgabe und PDF/X-Prüfung',
    body: 'Wählen Sie im Exportbereich des Publikationslayouts das mit der Druckerei vereinbarte ICC-Profil und die Druckfarben. Mit Druckvorschau erstellen öffnen Sie das erzeugte PDF.',
    tips: [
      'Kontrollieren Sie unter Druckausgabe prüfen Seitenformat, Beschnitt, eingebettete Schriften und Sonderfarben. Vergrößern Sie kleine Schrift und Abbildungen.',
      'Lesen Sie die Ergebnisse von Strukturprüfung und unabhängiger PDF/X-Validierung getrennt. Eine Teilprüfung belegt keine vollständige Normkonformität.',
      'Wählen Sie Einstellungen bestätigen und Paket vorbereiten, um das geprüfte PDF zu übernehmen. Erstellen Sie nach Manuskriptänderungen eine neue Vorschau.',
    ],
  },
  handoff: {
    title: 'OJS und OMP – Aufträge und Publikationsdateien zurückgeben',
    body: 'Öffnen Sie den Auftrag aus dem Zeitschriften- oder Verlagssystem. Prüfen Sie Rolle, Manuskriptfassung und Sprache. Klären Sie vor der Rückgabe, ob Sie einen Artikel, ein Heft, ein Kapitel oder einen Band bearbeiten.',
    sections: [
      {
        title: 'Gutachten und Übersetzung',
        body: 'Trennen Sie vertrauliche Hinweise für die Redaktion vom Gutachten für die Autoren. Prüfen Sie die freigegebene Fassung vor dem Absenden. Bei Übersetzung und Sprachlektorat kann die Redaktion den Auftrag nach erfolgreicher Rückgabe annehmen und abschließen.',
      },
      {
        title: 'PDF, HTML, EPUB und JATS mit Abbildungen',
        body: 'Prüfen Sie in OJS die Zuordnung der PDF- und HTML-Dateien zu Heft und Artikeln. In OMP stehen für ganze Bände PDF und EPUB zur Verfügung. Kompatible Systeme übernehmen SVG in JATS für Artikel oder Kapitel. Prüfen Sie sonst die PNG-Fassung.',
      },
    ],
    tips: ['Prüfen Sie die Empfangsbestätigung und öffnen Sie die Dateien im Zielsystem. Kontrollieren Sie Bilder und DOI-Links. Die Veröffentlichung erfolgt in einem eigenen Schritt.'],
  },
};

export function getWorkflowHelp(locale: string): HelpTopic[] {
  const summary = getWorkflowSummary(locale);
  const topics = summary ? [summary] : Object.values(locale === 'hu' ? hu : locale === 'de' ? de : en);
  return [...topics, getTerminalHelp(locale)];
}
