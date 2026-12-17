# Paleográfia és kézírás-felismerés

Egy már megfejtett betű, betűcsoport, ligatúra, szó vagy rövidítés segíthet ugyanannak az írásképnek a megtalálásában a kézirat más részein. A kutató az eredeti képrészletet és a hozzá tartozó betűhű olvasatot együtt rögzíti olvasási kulcsként. A Stúdió az aktuális lapon, egy kijelölt sorban vagy a megnyitott PDF több oldalán is keres hasonló írásképeket. Minden javaslatot külön kell ellenőrizni.

## Az első olvasási kulcs

1. A **Kutatási modulok** között kapcsold be a **Paleográfia és kézírás-felismerés** modult, majd válaszd az **Olvasási munkatér megnyitása** gombot.
2. A **Lap megnyitása** gombbal válassz egy PNG-, JPEG- vagy WebP-képet, illetve egy helyi PDF-fájlt. PDF esetén az előnézetben válaszd ki a megfelelő oldalt. Ha már van megfelelő kép a megnyitott OMI-kéziratban, válaszd ki a listából, majd kattints az **Eredeti használata** gombra. A Stúdió a megőrzött eredeti felvételt veszi elő, így a vektorizált ábrához is visszakereshető a kézirat képe, ha a forrás rendelkezésre áll.
3. Add meg a jelzetet, a fóliót és az írnoki kéz azonosítóját. Több kéz esetén használj következetes elnevezést, például „A kéz” és „B kéz”. A besorolást a kutató végzi.
4. Húzz szoros keretet egy jól olvasható részlet köré. Hagyd benne az ékezeteket és a rövidítésjelet. Billentyűzettel a képre lépve az Enter létrehoz egy kezdőkeretet. Az X és Y a bal felső sarkot jelöli, a szélesség és magasság az eredeti, helyes tájolású kép képpontjaiban értendő.
5. A **Minta típusa** mezőben válaszd ki, hogy betűt, betűcsoportot, ligatúrát, rövidítést, szót vagy egyéb jelet vizsgálsz. Az új kijelölés alapértelmezése a szó. Az **Alakváltozat** mezőben megadhatsz egy rövid leírást, például „hurkos” vagy „áthúzott”. Ugyanannak a kéznek és típusnak a korábbi elnevezései a listából is kiválaszthatók.
6. A **Betűhű olvasat** mezőbe az átírási szabályaid szerinti alakot írd. Szemléltető példaként a „Kglmed” rövidítés feloldása „Kegyelmed” lehet. A **Feloldás** mezőben ezt külön tárolhatod. A modernizált alaknak, az alternatív olvasatnak és a kutatói jegyzetnek saját mezője van.
7. Az **Olvasat jóváhagyása** menti az első kulcsot. Ha kevés a felismerhető tinta, kapcsold be a **Felismert tinta megjelenítése** nézetet. Halvány vonásokhoz csökkentsd a kontrasztküszöböt. Ha még nem dönthető el a szó, mentsd bizonytalanként.

## Levéltári PDF használata

A **Lap megnyitása** gombbal egy- és többoldalas PDF-et is választhatsz. A képként szkennelt lapokhoz kereshető szövegrétegre vagy előzetes OCR-re sincs szükség.

1. Az előnézetben lapozz a nyilakkal, vagy írd be az oldalszámot. A számozás a PDF első oldalán kezdődik, a borító és az üres lapok is számítanak. A **Kijelölt oldal megnyitása** csak ezt az egy oldalt adja a projekthez.
2. A **Jelzet és lapszám** mezőbe írd be a levéltári hivatkozást, például „MS 12 · f. 7r”. A Stúdió ettől függetlenül feltünteti a fájlon belüli helyet is. A „PDF 42/700” a 700 oldalas fájl 42. oldalát jelöli. Az oldalszám akkor is megmarad, ha a jelzetet később javítod.
3. Az oldal képe ugyanúgy használható az írásmintatárban, a soronkénti átírásban, a minták keresésénél és a vektorizálásban, mint egy külön képfájl. A Stúdió a PDF látható, helyes tájolású oldalképét dolgozza fel, a PDF-hez fűzött megjegyzések nélkül. A keretek koordinátái ennek az oldalképnek a képpontjaira vonatkoznak.
4. Ugyanabból a kötetből további oldalakat a **PDF lapozása** gombbal választhatsz, amíg a fájl nyitva van. Egy már felvett oldal ismételt megnyitása visszavisz a korábbi olvasatokhoz. Két különböző sorszámú, azonos képű oldal külön marad.

A Stúdió helyben olvassa a fájlt. Az **Új képek megőrzése ezen az eszközön** a kiválasztott oldalak PNG-képét tárolja. Az eredeti PDF-et külön tartsd meg. Ha egy oldal képe hiányzik, válaszd az **Eredeti PDF társítása** gombot. A fájl SHA-256-ellenőrzőösszege alapján a Stúdió ugyanannak a kötetnek a többi felvett oldalát is eléri. Az átnevezett eredeti használható, az újratömörített vagy újrarendezett kötet önálló forrásnak számít.

## Keresés a PDF oldalain

Tegyük fel, hogy a kötet 42. oldalán megfejtetted a „Kglmed” rövidítést, és meg szeretnéd találni a következő húsz oldalon.

1. A megnyitott PDF mellett válaszd ki az **Írnoki kéz** mezőben a megfelelő kezet, majd az **Olvasási kulcs** listában a jóváhagyott mintát. A kulcs külön képfájlból is származhat.
2. Kattints a **Keresés a PDF oldalain** gombra. Az **Első oldal** mezőbe írj 43-at, az **Utolsó oldal** mezőbe 62-t, majd válaszd a **Keresés indítása** gombot. Mindkét határérték beleszámít. A PDF oldalszámait használd, a levéltári fóliószámozás eltérhet.
3. Az eredeti mintát a forráshellyel együtt látod, ha a képe elérhető. A kivágások mellett megjelenik az oldalszám, a hely és az alaki hasonlóság pontszáma. A **Rendezés** mezővel válthatsz oldalsorrendre. A **Legkisebb hasonlóság** csúszka 74 és 100 között szűri a már megtalált részleteket.
4. Nyiss meg egy találatot. A Stúdió a jelölt részletre ugrik. Ellenőrizd az írnoki kezet és a környező szöveget, szükség esetén igazítsd a keretet és javítsd az olvasatot. A mentés után a **PDF-találatok** gombbal visszatérhetsz a fennmaradó javaslatokhoz.

Egy menetben legfeljebb 25 egymást követő oldal vizsgálható, oldalanként legfeljebb 30 találattal. A **Következő oldaltartomány** kitölti az új határokat. Az új keresés indítása lecseréli az előző listát. A **Szünet** megőrzi az elkészült oldalakat. A **Keresés folytatása** a félbehagyott oldal elején folytatja a vizsgálatot, az eredeti mintákkal és kontraszttal. Ha valamelyik lap feldolgozása sikertelen, az oldalszáma külön megjelenik. Egy ilyen lapról nem állapítható meg, van-e rajta egyezés.

A keresés helyben fut. A vizsgált lapok közül csak a megnyitottak számítanak bele a projekt 200 lapos keretébe. A találati lista és a kis képkivágások ideiglenesek, a munkatér bezárásakor elvesznek. A projekt JSON-fájlja a mentett döntéseket és azok forráshelyét őrzi meg.

## Írásminták összevetése

Ha egy már bekeretezett szón belül szeretnél egyetlen betűt vizsgálni, kapcsold ki a **Keretek megjelenítése** jelölőnégyzetet. Keretezd be a betűt, válaszd a **Betű** típust, és rögzítsd az olvasatot. A szó és a betű külön is visszakereshető marad.

Az **Írásmintatár** az első jóváhagyás után érhető el. Válassz írnoki kezet és típust, majd szűrj olvasat, feloldás, alakváltozat vagy jelzet szerint. A szűrő figyelmen kívül hagyja a kis- és nagybetűk különbségét. Az összevetésben a pontosan azonos betűhű alakok és típusok kerülnek egy csoportba, így a „K” és a „k” külön marad. Egyszerre legfeljebb tizenkét előfordulást látsz, a továbbiakhoz lapozhatsz.

- A **Rögzítés összevetéshez** gombbal tarts meg egy részletet a mintatár ablakában. Válts másik olvasatra vagy írnoki kézre. Például a hosszú „ſ” mellé így állíthatod a rövid „s” előfordulásait akkor is, ha az átírásban is megkülönbözteted őket.
- A **Forráshely megnyitása** az eredeti lapra és a mentett kerethez visz. Itt módosíthatod a besorolást is. Az előnézethez a Stúdió ellenőrzi az eredeti fájl azonosságát és képméretét. Ha hiányzik a felvétel, az **Eredeti kép társítása** gombbal kapcsolhatod újra a forráshelyhez.
- A **Keresés ezen a lapon** a mintatár megnyitásakor vizsgált lapon keres. A célként használt jelzetet a **Keresés helye** mellett látod. A kereséshez elég a mentett minta és a céllap képe, ezért a kulcs a forrásfotó nélkül is használható.

## Találatok ellenőrzése

Válassz egy olvasási kulcsot, majd kattints a **Hasonló írásképek keresése** gombra. Másik fólió vizsgálatához válts a kívánt lapra, és válaszd ki ugyanazt az írnoki kezet. A keresés az adott kéz ellenőrzött mintáit használja. Az eredményeket kék szaggatott keret jelöli. A találat kiválasztása megmutatja a forráshelyet és a javasolt szöveget. A javaslat átveszi a minta típusát és alakváltozatát. A rövidítés feloldását minden előfordulásnál külön adhatod meg, mert ez függhet a szövegkörnyezettől.

| Döntés | Következmény |
| --- | --- |
| Jóváhagyás | Az új előfordulás is ellenőrzött mintává válik. |
| Javítás és jóváhagyás | A javított olvasat lesz az új minta. A projekt megőrzi az eredeti javaslatot a besorolásával és a pontszámával együtt. |
| Bizonytalan olvasat | A változat és a jegyzet megmarad. A kereső kihagyja az új minták közül. |
| Elutasítás | Ezen a lapon a kereső kihagyja az elutasított előfordulást azonos kéz, olvasat, típus és alakváltozat esetén. |

A zöld keret ellenőrzött, az okkersárga bizonytalan olvasatot jelöl. Az **Olvasatok** listájából egy korábbi döntés újra megnyitható. Ha egy elutasítást törölsz, az a részlet újra megjelenhet a találatok között.

## Mit jelent a pontszám?

A program a környező papírhoz képest sötétebb tintát keresi, majd 16 × 8 mezőben összehasonlítja a tinta eloszlását. Öt méretarányt vizsgál. A kiválasztott mintához legfeljebb két további, azonos kézhez, betűhű olvasathoz, típushoz és alakváltozathoz tartozó példát vesz figyelembe. Oldalanként legfeljebb 30 találatot mutat legalább 74 pontos alaki hasonlósággal.

**A 90/100 értékből nem következik, hogy az olvasat 90% valószínűséggel helyes.** Egy folt, egy áthúzás vagy egy másik szó is hasonlíthat a mintára. A kereső a lap legfeljebb 1600 képpontos hosszabbik oldalú munkaképét használja. Nagyon eltérő méret, elfordulás, egymásba érő sorok vagy apró betűk esetén előfordulhat, hogy egy azonos szó kimarad.

A modul az ismert írásképek alapján egy teljes lapról is készít átírási vázlatot. Az írnoki kezet a kutató adja meg. A kísérleti betűfelismerés ismert betűalakokból új szavakat is összeolvashat. Teljesen ismeretlen írásrendszerhez előbb olvasási kulcsok szükségesek. A mesterséges próbákból történeti kéziratokra vonatkozó pontosság nem számítható.

## Soronkénti átírás

Nyisd meg a forráslapot, állítsd be a jelzetet és az írnoki kezet, majd válaszd a **Soronkénti átírás** gombot. A sorok kijelölését olvasási kulcs nélkül is elkezdheted. Az új sorok az átírás megnyitásakor kiválasztott kézhez tartoznak. Vegyes kézírás esetén soronként módosíthatod a besorolást.

### Oldalra fordított felvétel

A **Nagyítás** mellett a két nyíllal 90°-onként balra vagy jobbra forgathatod a lapot. Két fordítással a fejjel lefelé álló felvételt is helyreigazíthatod. A középső, szöget mutató gomb visszaállítja az eredeti tájolást. A forgatás a fájlban előírt megjelenítéshez képest értendő, és csak az adott lapra vonatkozik. A kép vagy a PDF tartalma változatlan marad.

- Az olvasási munkatérben a Stúdió azonnal menti az irányt. A **Soronkénti átírás** ablakban a **Sorok mentése** gombbal rögzítheted a forgatást az átírással együtt. A mentetlen módosítások elvetésekor a korábbi irány marad meg.
- Ha az első keresés egy teljes lapot egyetlen sorként jelölt meg, fordítsd a szöveget olvasási irányba. Az **Üres sorkeretek törlése** megerősítés után eltávolítja a lap összes üres keretét, a kézzel rajzoltakat is. A szöveget tartalmazó sorokat megőrzi. Ezután ismételd meg a sorkeresést.
- Nyitott könyv fotóján először keretezd be a bal oldal írástükrét, és válaszd a **Sorok keresése a kijelölésben** gombot. Ismételd meg a jobb oldalon. A kötés, a lapszél és a képet tartó kéz lehetőleg maradjon a kereteken kívül. A tényleges olvasási sorrendet a számozás mutatja.
- A sorkeresés, a minták összevetése és a vektorizálás a beállított irányt használja. Az eredeti felvételen rögzített hivatkozások helye és a sorok sorrendje megmarad. A koordinátamezők a képernyőn látható lapot követik, az exportált forráshelyek az eredeti lapra mutatnak.

### Sorhatárok és olvasási sorrend

1. Egyhasábos lapon válaszd a **Sorok keresése** gombot. Többhasábos szövegnél húzz keretet az első hasábra, majd válaszd a **Sorok keresése a kijelölésben** gombot. Ismételd meg a többi hasábbal a kívánt sorrendben. A margón lévő megjegyzéseket külön is kijelölheted.
2. Ellenőrizd a sorszámokat és a kereteket az eredeti lapon. A kereső a tinta sűrűsége alapján becsüli meg az enyhe dőlést és a sorok határait. Hullámos soroknál, összefüggő betűszáraknál vagy halvány tintánál szükség lehet kézi javításra. A kontrasztküszöb módosítása után az újrakeresés megtartja a korábbi kereteket és átírásokat, és megpróbálja kiegészíteni a hiányzó sorokat.
3. A kihagyott sor köré húzz keretet, majd válaszd a **Hozzáadás sorként** gombot. Az új sor az aktuális után jelenik meg. Pontosításhoz írd át a koordinátákat, vagy rejtsd el a kereteket, rajzold újra a kijelölést, és válaszd **Az aktuális sor új kerete** gombot.
4. Ha két sor egy keretbe került, a **Sor kettévágása** két egyenlő magasságú keretet készít. A szöveg az első résznél marad. Igazítsd meg a kereteket, majd oszd el a szöveget. Az **Egyesítés a következővel** azonos írnoki kéz esetén összevonja a két keretet, és a két szöveget szóközzel kapcsolja össze.
5. A fel és le nyilakkal állítsd be az olvasási sorrendet. A lista és az export ezt a sorrendet követi.

### Sűrű kézírás felosztása sorokra

Ha a szomszédos sorok betűszárai összeérnek, az automatikus keresés több sort is egyetlen keretbe foglalhat. Ilyenkor a **Felosztás sorokra** gombbal egyszerre több javítható sorkeretet készíthetsz.

1. Forgasd olvasási irányba a felvételt. Jelöld ki szorosan egy hasáb szövegét az első sor tetejétől az utolsó sor aljáig. Ha már van egy több sort összefogó keret, kattints rá. Nyitott könyv esetén a két lapot külön kezeld.
2. Válaszd a **Felosztás sorokra** gombot. A Stúdió a látható tintasávok és a tinta sűrűségének ismétlődése alapján megbecsüli a sorok számát és helyét. Ellenőrizd a számozott előnézetet. Ha nincs elég támpont, a **Sorok száma** mezőben add meg a képen megszámolt sorok számát.
3. Érintéssel vagy egérrel húzd a határokat a megfelelő helyre. A bal és jobb nyílgombbal kiválaszthatod a következő javítandó határt, a fel és le nyílgombbal egy képpontonként igazíthatod. A billentyűzeten a **Shift** és a nyíl együtt tíz képpontot lép. Szükség esetén nagyíts a képre.
   - Ha két sor egy keretbe került, válaszd a **Sorhatár beszúrása** gombot, majd érintsd meg a két sor közét. A gomb újbóli megérintésével kiléphetsz a beszúrásból. A gombon az **Enter** a legmagasabb keretet osztja ketté.
   - Fölösleges határnál jelöld ki a vonalat, és nyomd meg a mínusz gombot. A többi határ a helyén marad. Az **Igazítás visszavonása** a beszúrást és a törlést is visszavonja.
   - A sorok számának átírása vagy az **Igazítás a sorközökhöz** átkapcsolása az egész kijelölést újraosztja. Kikapcsolt igazítással egyenlő magasságú kereteket kapsz. A **Becsült sorok száma** gombra kattintva visszatérhetsz a program javaslatához.
4. Új kijelölésnél a sraffozott, gondolatjellel jelölt sávok helyén már van keret. A Stúdió ezeket kihagyja. Ha meglévő keretet osztasz fel, az új sorok öröklik az írnoki kéz azonosítóját. A teljes korábbi szöveg az első sorban marad. Oszd el kézzel, majd külön ellenőrizd a sorokat.
5. A **Keretek alkalmazása** átvezeti a módosítást a soronkénti átírásba. A **Mégse** változtatás nélkül visszatér. A projektbe a **Sorok mentése** gombbal menthetsz.

### Sorok kiegyenesítése

Nyitott könyv fotóján a kötés felé hajló vagy ferdén futó sorokat a **Sorok kiegyenesítése** gombbal igazíthatod (közvetlenül a képkijelölés alatt). Válassz egy hasábot vagy egy meglévő összevont keretet; a két könyvoldalt külön kezeld.

1. A Stúdió a helyben felismert tinta alapján becsli a közös dőlést és íveltséget. A **Dőlés** és **Íveltség** csúszkával korrigálhatod a becslést. A korrekció az oszlopok közös magasságát tartja meg, ezért hagyj a kijelölés tetején és alján margót.
2. A sorbecslés követi a kiegyenesített képet. Előbb a dőlést és az íveltséget állítsd be, mert ezek módosítása újrarajzolja a határokat. Ezután a felosztásnál leírt módon javíthatod az egyes sorhatárokat. A kézzel megadott darabszám megmarad. Egy már kiegyenesített sor újbóli megnyitáskor egyben marad. Az **Eredeti keret megjelenítése** bármikor összehasonlítja az igazított nézetet a fotóval.
3. A **Keretek alkalmazása** külön, kiegyenesített sorokat ad a soronkénti átíráshoz. A fotón a sávok eredeti, ívelt helyüket jelölik. A sor nagyított előnézete vízszintes; a jelölőnégyzettel visszaválthatsz az eredeti forráskeretre. A keresés és az ellenőrzött olvasatok az igazított sávra korlátozódnak.
4. A **Sorok mentése** rögzíti az igazítást. Az eredeti képfájl, ellenőrzőösszeg és forráskoordináták nem változnak. Egy már átírt keret felosztásakor a teljes szöveg az első sornál marad, és új ellenőrzés szükséges. A keret koordinátáinak közvetlen módosítása, a hagyományos kettévágás vagy egyesítés eltávolítja a korrekciót; ezután újra kiegyenesítheted.

Ez olvasási segéd, nem a teljes könyvlap perspektíva- vagy geometriai helyreállítása. Ha a sorok eltérő alakúak, kisebb területeken vagy soronként igazítsd őket.

### A teljes oldal előzetes átírása

A **Soronkénti átírás** ablakban nyisd meg a **Teljes oldal átírása** lehetőséget. Ha éppen kijelöltél egy területet, előbb fejezd be a kijelöléssel végzett munkát. A Stúdió helyben dolgozza fel a megnyitott képet vagy a PDF kiválasztott lapját. A projekt más lapjain jóváhagyott mintákat is felhasználja.

1. Ellenőrizd a tájolást. Ha még nincsenek sorkeretek, a Stúdió megkeresi a sorokat. Meglévő kereteknél a **Hiányzó sorok keresése** külön kapcsolható be. Több hasábnál vagy oldalpárnál előbb külön jelöld ki az egyes hasábok sorait, és hagyd kikapcsolva az újabb keresést.
2. Add meg az új sorok írnoki kezét, válaszd ki a szavak vagy betűcsoportok szerinti felosztást, majd kattints az **Oldalvázlat készítése** gombra. A Stúdió megtartja a korábbi sorrendet, a soronként beállított kezet, a kiegyenesítést és a mentett szóhatárokat. Csak az üres sorokhoz készít új javaslatot. A **Leállítás** érintetlenül hagyja a sorokat.
3. Vesd össze a nagyítható képet a szöveggel. Ha például az „Anno” felismerhető, de a következő szó bizonytalan, az előnézetben `Anno […]` látható. A színezés a gépi javaslatból hiányzó részeket mutatja a képen, a kézi javítás után is. Ha egyetlen részlethez sincs megfelelő minta, a mező üres marad. Ilyenkor beírhatod a sort kézzel, vagy visszatérhetsz a **Szavak és betűcsoportok** ablakhoz olvasási kulcsokat felvenni.
4. Javítsd a szöveget. A **Jóváhagyás és továbblépés** gomb vagy a **Ctrl+Enter** (macOS alatt **⌘+Enter**) a következő ellenőrizendő sorra visz. A **Következő hiányos sor** az üres vagy hiányjelet tartalmazó vázlatokat keresi. A **Következő ellenőrizetlen sor** jóváhagyás nélkül lép tovább. A korábban jóváhagyott sorokat a soronkénti átírás ablakában nyithatod meg újra.
5. A **Sor kihagyása** az újonnan felismert téves keretet kihagyja az átvételből. Korábbi sornál megmarad a sor eredeti állapota. A **Sor visszavétele** visszahozza a félretett javítást, a **Sor visszaállítása** pedig az ellenőrzés elején látott szöveget adja vissza.
6. Válaszd az **Átvétel a sorokhoz**, majd a **Sorok mentése** gombot. Félbehagyott munkánál a mentett vázlatok a következő megnyitáskor tovább javíthatók. A szövegexportba és a kéziratba csak az egyenként jóváhagyott sorok kerülhetnek. A **Mégse** az oldal ellenőrzésekor végzett módosításokat elveti.

### Ismeretlen szavak olvasása betűkből

A **Teljes oldal átírása** ablakban kapcsold be az **Ismeretlen szavak olvasása betűkből (kísérleti)** lehetőséget. Ha például már jóváhagytad az „ima” szót, és a három betű jól elkülönül, a Stúdió felismerheti ugyanennek a kéznek a „mai” szavát is. Az új szóhoz nem kell külön szóminta.

1. Adj meg néhány betűhű olvasatot. A teljes projektben az azonos írnoki kéz jóváhagyott **Betű**, **Ligatúra** és **Betűcsoport** mintái használhatók. Érdemes ugyanannak a betűnek több jellegzetes változatát is felvenni. A megnyitott lapon az ellenőrzött szavakból és sorokból is megpróbálja elkülöníteni a betűket a program. Összeérő írásnál egyetlen szóból álló jóváhagyott sort a **Szavak és betűcsoportok** ablakban kézzel is feloszthatsz betűnként.
2. Ha a projekt másik lapján már vannak jóváhagyott sorok, a **További tanítólap jóváhagyott sorokkal** mezőben kiválaszthatsz egyet. Ez a PDF egy másik lapja is lehet. A tanítólapnak helyben elérhetőnek kell lennie. Hiányzó kép esetén társítsd újra az eredeti forrást, vagy válaszd a **Csak az aktuális lap** lehetőséget. Az azonos kézhez tartozó külön jóváhagyott betűminták ilyenkor is használhatók.
3. Ellenőrizd az írásirányt, majd válaszd az **Oldalvázlat készítése** gombot. A Stúdió először a teljes szóra vagy betűcsoportra keres olvasatot. A nyitva maradt helyeken különböző felosztásokat próbál ki a térközök és a vékony összekötő vonalak mentén. Közel azonos eredményű, eltérő olvasatoknál hiányjelet hagyhat. A `m[…]i` alaknál például a középső rész szorul kiegészítésre.
4. Nyisd le a **Betűkből kiolvasva** részt. Kattints egy javasolt részletre. A kék keret megmutatja a helyét a sor képén. Alatta látható a minta forrása, képi koordinátája, illetve a tanításhoz felhasznált szó és sorszám, ha rendelkezésre áll. A pontszám a képi hasonlóságot méri. A részletezés az eredeti gépi javaslatot mutatja, a kézzel javított változatot a szövegmezőben ellenőrizd.
5. Csak az eredetivel összevetett sort hagyd jóvá. Az ideiglenesen elkülönített betűk és a javaslatok részletei az adott előnézetben láthatók. Ha tartósan meg szeretnél őrizni egy betűmintát más lapokhoz is, jelöld ki és hagyd jóvá külön. A **Sorok mentése** a sorok szövegét és ellenőrzési állapotát rögzíti.

A program csak akkor párosítja a tanítószó betűit a kép részleteivel, ha a darabszám egyezik. Ez önmagában nem igazolja a felosztást. Összefolyó betűknél, foltoknál és elmosódott képeken különösen fontos a kézi összevetés. A feldolgozás kézenként legfeljebb 512 ideiglenes betűmintát használ. Ha a számítási keret elfogy, a felület figyelmeztet. Ilyenkor a kimaradt helyeket kézzel is kitöltheted.

### Helyi neurális kézírás-felismerés (HTR)

A kísérleti olvasó teljes sorképekből és betűhű átírásokból tanul. Összeérő betűknél sem kell egyenként kijelölnöd a jeleket.

**Kezdés saját minták nélkül.** A **Soronkénti átírás → Teljes oldal átírása** ablakban kapcsold be a **Helyi neurális kézírás-felismerés** lehetőséget. Adj nevet az írnoki kéznek, és hagyd kikapcsolva a **Jobbról balra** beállítást. A **Kézírásmodell** mezőben válassz alapmodellt, kattints az indítógombra, majd az **Oldalvázlat készítése** gombra. A vázlatot soronként vesd össze a felvétellel.

| Kézírásmodell | Milyen anyagon tanult? | Mit mutatott a próba? |
| --- | --- | --- |
| Középkori latin | A [HTRomance](https://doi.org/10.5281/zenodo.8288817) középkori latin kéziratain. | Ismert kötetek új lapjain 32,27%, két ismeretlen kéziraton 48,02% volt a karakterhibaarány. |
| Latin levelek · 16. sz. | A Bullinger-levelezés latin nyelvűként azonosított sorain. | A tanításból kihagyott 13 levél 346 során 53,00% volt a karakterhibaarány. A nyelvi besorolás és a képhez rendelt átírás is tartalmazhat hibát. |
| Német Kurrent · 16–17. sz. | Alnémet és felnémet Hanza-jegyzőkönyveken. | Az 1577-es mintán 57,08%, az 1618-ason 70,79% volt a karakterhibaarány. |
| Magyar · mesterséges | Mikes Kelemen 18. századi leveleinek szövegéből kézírást utánzó betűkészletekkel előállított sorokon. | A tanításban nem szereplő betűkészlettel 19,23% volt a karakterhibaarány. Eredeti magyar kéziratokon a pontossága még ismeretlen. |

A tesztek előre kijelölt sorokra vonatkoznak. A különböző kéziratanyagokon kapott értékekből nem állapítható meg, melyik modell a legjobb a saját forrásodhoz. A ritka jelek helyén `[…]` állhat. Egyes rövidítésjelek, például a MUFI U+F1AC, megfelelő betűkészlet nélkül üres négyzetként jelenhetnek meg. A [középkori](../scripts/htr/README.md) és a [kora újkori](../scripts/htr/MODERN.md) modellek dokumentációja közli az adatforrásokat és a mérések részleteit.

**Alapmodellek összehasonlítása.** Hagyj jóvá néhány teljes sort ugyanattól a kéztől az aktuális lapon. Válassz egy előtanított modellt, majd kattints az **Alapmodellek összehasonlítása** gombra. A program ugyanazokon a sorokon méri meg mind a négy eredeti modell karakterhibaarányát és az olvasat nélkül maradt sorok számát. Az alacsonyabb hibaarány a jobb. A mérés érintetlenül hagyja a javításaidat és a már továbbtanított modelleket. Egy továbbtanított változatot a **Mérés az aktuális lapon** gombbal ellenőrizhetsz.

**A tintakontraszt automatikus beállítása laponként** az előtanított modelleknél alapértelmezésben aktív. A Stúdió az aktuális laphoz és a további tanítólaphoz külön választ küszöbértéket. Ez segíthet átütő írásnál. Ha halvány vonások eltűnnek, kapcsold ki, és próbáld ki a kézzel beállított kontrasztot. Összehasonlításkor mindkét méréshez ugyanazt a beállítást használd.

**Tanítás saját sorokkal**

1. Nyisd meg a képet vagy a helyi PDF megfelelő oldalát. A **Soronkénti átírás** ablakban ellenőrizd a sorkereteket, a tájolást és az írnoki kéz nevét. Írj át és hagyj jóvá teljes sorokat. Törekedj változatos betűalakokra és következetes átírásra. A bizonytalan olvasatot hagyd vázlatban. A **Sorok mentése** külön lépés.
2. Válaszd a **Teljes oldal átírása** ablakban a **Helyi neurális kézírás-felismerés (HTR, kísérleti)** lehetőséget. Add meg a megfelelő kezet és írásirányt. A program az aktuális lap már jóváhagyott, akár még mentetlen sorait veszi figyelembe. További tanítólapként egy másik elérhető képet vagy PDF-oldalt is kiválaszthatsz. A vázlatok, a `[…]` hiányjelet tartalmazó sorok, a más kézhez tartozó sorok és az eltérő tájolású felosztások kimaradnak.
3. Ha az alapoktól kezdenéd a tanítást, válaszd a **Saját modell** lehetőséget, majd kattints a **Helyi modell tanítása** gombra. Jobbról balra írt forrásnál ez az egyetlen lehetőség. A betöltött vagy előtanított modellhez válaszd a **Továbbtanítás** gombot. A **Pontos egyezés a tanítósorokon** mutatja, hány felhasznált sor egyezik meg a tanítás után betű szerint a megadott szöveggel. A **Kihagyva** számláló a szövegük alapján alkalmas, de például a tintakép vagy a méretkorlát miatt fel nem használt sorokat jelzi.
4. Az **Oldalvázlat készítése** a választott kéz üres soraihoz ad javaslatot. A meglévő szövegeket és a sorkereteket megőrzi. Az olvasó csak a tanult jelkészletből választ. Ismeretlen betű helyett is javasolhat ismert jelet, vagy kihagyhat egy szót. A teljes sort hasonlítsd össze a felvétellel.
5. Javítsd a hibás olvasatot, majd válaszd a **Jóváhagyás és továbblépés**, az **Átvétel a sorokhoz** és a **Sorok mentése** gombot. Nyisd meg újra a neurális olvasót, és indítsd el a **Továbbtanítás** műveletet. A háló a korábbi súlyokból indul ki, és új jeleket is tanulhat, például az „ő” vagy a „ſ” alakot. A javítás önmagában nem indít tanítást. Régi és új példák együttes használatával csökkentheted a korábban tanult alakok elfelejtését.
6. A **Mérés az aktuális lapon** a kiválasztott kéz alkalmas, jóváhagyott soraival hasonlítja össze a modell olvasatát. Független méréshez tarts fenn egy külön lapot, amelyet egyetlen menetben sem használsz tanításra. Amíg a visszavonási példány is elérhető, egy mérésben látod az utolsó tanítás előtti és utáni állapotot ugyanazokon a sorokon. A latin levelekkel végzett próbánkban például 53,12%-ról 53,35%-ra nőtt a hibaarány, ezért érdemes minden menetet külön ellenőrizni. Az alacsonyabb karakterhibaarány (CER) a jobb. A program a cserék, beszúrások és törlések összegét osztja a kézzel ellenőrzött jelek számával. A szóköz is számít. Az alapbetű és a hozzá tartozó ékezet együtt egy jel. Ha egy alkalmas sorra nincs olvasat, minden jele törlésnek számít. A mérés változatlanul hagyja a súlyokat és az átírást.
7. Ha romlott az eredmény, az **Utolsó tanítás visszavonása** visszaállítja az előző súlyokat. A **Leállítás** a folyamatban lévő tanítást megszakítja. Modellváltáskor minden kézhez és írásirányhoz külön megmaradnak a tanított változatok és az utolsó tanítás előtti példányaik. A **Modell elfelejtése** megerősítés után csak a kiválasztott modellt és annak visszavonási példányát törli a memóriából és a helyi HTR-tárból.

### A tanítás automatikus ellenőrzése

Ha másik lapon is vannak ugyanettől a kéztől jóváhagyott sorok, az **Ebből a tanításból kihagyott ellenőrző lap** mezőben válaszd ki a méréshez használt lapot. Alapértelmezésben az első alkalmas lapot látod. Az aktuális lapot és a további tanítólapot a program kizárja a választékból. Érdemes ugyanazt a lapot minden tanításból kihagyni. A program csak az aktuális menetben ellenőrzi az elkülönítést.

A Stúdió a továbbtanítás előtt és után ugyanazon a tintaképen és ugyanazokon a jóváhagyott sorokon méri a karakterhibaarányt. A saját modell első tanításakor csak az új érték látható. Ha több lett a hiba, figyelmeztetés jelenik meg. A döntés a tiéd. Az új változat marad aktív, az **Utolsó tanítás visszavonása** gombbal a következő tanításig visszatérhetsz a régihez. Az eredmény mellett a méréskor használt lap neve látható, ha a lap még a projektben van.

Ha nincs külön lap, csak a ténylegesen felhasznált tanítósorokon látod a mérés eredményét. A program jelzi, ha az ellenőrző lap képe hiányzik. Ilyenkor társítsd újra az eredeti képet vagy PDF-et. A tanítósorokon elért javulásból nem következik, hogy a modell ismeretlen sorokat is pontosabban olvas.

### A modellek megőrzése ezen az eszközön

A helyi paleográfiai projekt és a HTR-modell két külön erőforrás. A Studio jelenlegi `omi-palaeography` v7 JSON-formátuma a lapazonosítókat, a sorok geometriáját és az ellenőrzött olvasatokat hordozza; a forrásképeket és a modellsúlyokat nem. A modell a fiók, a munkatér, az írnoki kéz, az írásirány és a modellprofil szerint elkülönített helyi eszköz; nincs automatikus átvitel más munkatérbe vagy a kéziratba. A biztonsági mentéshez külön őrizd meg a szükséges modellfájlokat és a forrásokat.

A modellsúlyok megőrizhetnek tanult információt. Egy lap, az átírás vagy egy helyi kép törlése nem vonja vissza a korábbi tanítást. Ha a forrást is el kell felejteni, töröld külön az érintett modelleket (a visszavonási példányukkal együtt) és a korábban exportált modellfájlokat; szükség esetén taníts új modellt a megengedett forrásokból. A helyi tárolás kikapcsolása az eszközön mentett példányokat törli, a munkatérben megnyitott példányokat bezárásig nem. A modellfájlokat kezeld bizalmasan.

A **HTR-modellek megőrzése ezen az eszközön** bekapcsolásával az aktuális munkatér összes modelljét elmentheted a böngésző vagy az alkalmazás helyi profiljába. A Stúdió ezután automatikusan menti a változásokat, modellenként az előző tanítási állapotot és a legutóbbi mérés összesítését is. A munkatér újranyitásakor azonos fiókban válaszd ki ugyanazt az írnoki kezet és írásirányt. A forrásképek megőrzése ettől független.

A megőrzés alapértelmezésben ki van kapcsolva. Kikapcsoláskor megerősítés után a munkatér helyben mentett modelljei törlődnek, a megnyitott példányokat bezárásig tovább használhatod. Közösen használt eszközön vedd figyelembe, hogy a helyi profilhoz hozzáférők a tárolt adatokat is elérhetik. Ha a tárhely megtelt vagy egy másik ablakban változott a mentés, zárás előtt mentsd fájlba a modelleket. A profil törlése a helyi példányokat is eltávolítja.

**Biztonsági másolat.** A **HTR-modell mentése** gombbal a kiválasztott modell aktív változatát külön JSON-fájlba mentheted. A **HTR-modell betöltése** azonos kéznévvel és írásiránnyal használható. A modellfájl a kéz nevét, az irányt, a jelkészletet, a helyi menetek számát és a tanult súlyokat tartalmazza. Az előtanított modelleknél a fájl rögzíti az alapmodell azonosítóját és a forrásmegjelölést is. Betöltéséhez ugyanazt az alapmodellt tartalmazó Stúdió szükséges. A korábbi, önálló HTR-modellek is betölthetők. A sorképek és a teljes átírások kimaradnak. A tanult súlyok is hordozhatnak információt a kéziratról, ezért csak megosztható modellt adj tovább. A projekt exportja nem tartalmazza a modellt. Egy sor vagy lap törlése a már tanult súlyokat nem módosítja. Ha ki kell zárnod egy régi példát, taníts új modellt a megmaradt sorokból.

A számítás helyi háttérfolyamatban fut, külső szolgáltatás és modellletöltés nélkül. Az előtanított modellek hét rögzített konvolúciós réteggel dolgozzák fel a képet. A kutató javításai a jeleket kiválasztó utolsó réteget tanítják. A teljesen saját modell egyetlen konvolúciós rétegét is helyben tanítod. A CTC-eljárás a teljes átírást a képi jelsorozathoz illeszti. Egy modell legfeljebb 160 különböző jelet kezel. Egy tanítósor legfeljebb 128 jelet tartalmazhat. Egy menetbe legfeljebb 96 sor és 32 768 képi lépés fér. Nagy gyűjteménynél a következő tanítás másik sornál kezdődik. Ha egy sor túl hosszú vagy a tinta alig látható, ellenőrizd a keretét és a kontrasztot. A modellfájl legfeljebb 512 KiB lehet.

### Olvasás és jóváhagyás

Kattints egy számozott keretre vagy az **Olvasási sorrend** egyik sorára. A nagyított sor alatt írd be a betűhű átírást. Az eredeti képrészlet tintavonásait a **Részlet vizsgálata és vektorizálása** gombbal külön is megvizsgálhatod.

- A sorhoz tartozó, azonos kéztől származó ellenőrzött olvasatokra kattintva beszúrhatod a betűhű alakot a kurzor helyére.
- A **Keresés a sorban** csak a kiválasztott soron belül keres az adott írnoki kéz választott mintájával. Ellenőrizd a találat képét, majd kattints a megfelelő javaslatra a beszúráshoz. A keresés önmagában üresen hagyja az átírást. A rövidítés feloldása nem kerül a betűhű szövegbe.
- A **Jóváhagyás és továbblépés** gomb vagy a **Ctrl+Enter** billentyűkombináció (macOS alatt **⌘+Enter**) jóváhagyja az aktuális átírást és a következő sorra lép. Ha módosítod a szöveget, az írnoki kezet vagy a keretet, a sor ismét vázlat lesz. Jóváhagyáshoz a forrásképre is szükség van.
- A **Sorok mentése** a vázlatokat és a jóváhagyott sorokat együtt menti a helyi projektbe. A jóváhagyás önmagában nem ment. Bezáráskor a Stúdió figyelmeztet, ha maradt mentetlen módosítás.

A munkatérben az **Ellenőrzött sorok · TXT** laponként a jelzetet és a jóváhagyott sorokat adja ki. A vázlatok helyén üres sor marad, a teljesen ellenőrizetlen lapok kimaradnak. A szerkesztő kutatási részletei közül egy jóváhagyott sor külön is beilleszthető a jelzettel, a sorszámmal, az írnoki kézzel és a keret koordinátáival. A beillesztéshez külön megerősítés kell.

### Szavak és betűcsoportok

Egy már elolvasott sorból több olvasási kulcsot is felvehetsz. Ha például az „Anno Domini” sorból csak az első szó írásképét szeretnéd másutt megtalálni, elég az „Anno” részletet jóváhagynod.

1. A **Soronkénti átírás** ablakban válassz egy sort, ellenőrizd az írnoki kéz nevét, majd nyisd meg a **Szavak és betűcsoportok** ablakot. A **Felosztás** mezőben a **Szó** a nagyobb térközöket keresi, a **Betűcsoport** a keskenyebbeket is. A Stúdió a tintasűrűség alapján becsüli meg a határokat. Összekötött írásnál különösen fontos a kézi ellenőrzés.
2. A **Legkisebb térköz** az elemzett előnézet képpontjaiban értendő. Csökkentsd, ha több részletet szeretnél. Egy sor legfeljebb 128 részletre osztható. A határokat húzással vagy a bal és jobb nyílbillentyűvel igazíthatod. A Shift nyomva tartásával tíz képpontonként léphetsz.
3. A **Részlet kettévágása** után érintsd meg a sort a kívánt helyen. Az **Egyesítés a következővel** eltávolítja a közös határt. A **Jobbról balra** beállítás megfordítja a bejárás és a vázlat olvasási sorrendjét.
4. Válassz egy részletet, és vesd össze a nagyított képet a **Betűhű olvasat** mezőbe írt szöveggel. Szavaknál **A jóváhagyott sorból** gomb akkor kínálja fel a megfelelő szót, ha a sor már jóváhagyott, és a szavak száma egyezik a részletekével. Az azonos kéz és mintatípus ellenőrzött példáiból legfeljebb három, legalább 74 pontos javaslatot láthatsz. A pontszám az írásképek hasonlóságát méri.
5. Szükség szerint javítsd az olvasatot, add meg az **Alakváltozat** nevét, majd válaszd a **Minta jóváhagyása** gombot. A többi részletet üresen hagyhatod. Üres sorba kérhetsz átírási vázlatot is. A hiányokat a `[…]` jel mutatja. A vázlatot külön kell ellenőrizni.
6. Az **Alkalmazás a sorra** után a **Sorok mentése** rögzíti a felosztást és a jóváhagyott mintákat. A sor korábban beírt szövege megmarad. A mentett határokat a felosztáskor használt tájolásban szerkesztheted. A sorkeret átméretezése, a sor kettévágása vagy másik sorral való egyesítése törli az érintett felosztást. A már mentett írásminták megmaradnak a mintatárban.

### Adaptív sorjavaslat

A **Szavak és betűcsoportok** ablakban kapcsold be az **Adaptív sorjavaslat** lehetőséget. A Stúdió az aktuális felosztás minden részletéhez ugyanattól a kéztől és ugyanabból a mintatípusból keres korábban ellenőrzött példákat. A pipa az ellenőrzött olvasatot, a ceruza a gépi javaslatot, a kérdőjel a hiányt jelöli. A számláló azt mutatja, hány részletre van gépi javaslat az összes közül.

1. Válassz egy részletet az előnézetben. A **Miért ez a sorrend?** alatt látod a legközelebbi minta forrását és a rangsorban figyelembe vett példák, javítások és szópárok számát.
2. Ha például a „Domini” és a „Domino” képe nagyon hasonló, a Stúdió kezdetben hiányjelet hagyhat. Ha a bal oldali szót „Anno” alakban jóváhagyod, és ugyanettől a kéztől másik ellenőrzött sorban már előfordult az „Anno Domini” szópár, a „Domini” előrébb kerülhet. A még ellenőrizetlen javaslatok egymást sem erősítik.
3. Kattints a kívánt olvasatra a nagyított kép alatt, szükség szerint javítsd, majd válaszd a **Minta jóváhagyása** gombot. A következő hasonló írásképnél a javított alak már példaként szolgál, a korábban tévesen javasolt szó pedig hátrébb kerülhet. Ha bizonytalan vagy, az **Itt maradjon hiányjel** kapcsolóval az adott helyen `[…]` jelet hagyhatsz a vázlatban. Ha a részlet csak szegélyt vagy foltot mutat, válaszd a **Keretvonal vagy folt kihagyása** lehetőséget. Ekkor a részlet hiányjel nélkül kimarad az aktuális vázlatból. A forráskép és a felosztás változatlan marad.
4. A **Javasolt vázlat beszúrása az üres sorba** gomb átveszi az előnézet szövegét, a határokat és a külön jóváhagyott mintákat. Ha a szöveget kihagynád, válaszd a **Csak a felosztás és a minták átvétele** gombot. Meglévő átírást a program nem ír felül.
5. Ellenőrizd az átírást, és a **Sorok mentése** gombbal mentsd a munkát. A beszúrt szöveg vázlat marad a sor jóváhagyásáig. A sor jóváhagyása a szópárokat teszi felhasználhatóvá. Új írásképhez a részletet külön kell jóváhagyni.

A kijelzett pontszám mindig a képi hasonlóságot mutatja. A sorrendhez ugyanazon olvasat és alakváltozat legfeljebb három hasonló, különböző helyről származó példája, két ellenőrzött javítás és az ellenőrzött szomszédokkal alkotott szópárok számítanak. A szópároknál a Stúdió kihagyja az aktuális sort, és egy másik sorban azonos szópárt csak egyszer vesz figyelembe. A szóalak, a kis- és nagybetűk és az írásjelek számítanak.

A vázlatba legalább 86 pontos képi hasonlóságú és legalább 86 rangsorolási pontot elérő olvasat kerülhet. Ha több különböző betűhű olvasat is lehetséges, az elsőnek legalább négy rangsorolási ponttal kell vezetnie. Ezek kezdeti küszöbértékek. A javaslatokat minden esetben vesd össze a kézirattal. A program helyben, az aktuális projektből számolja újra a sorrendet. A projektfájl formátuma a 7-es verzió marad.

### Sorvázlat több ellenőrzött mintából

Ha a sor írnoki kezéhez már rögzítettél ellenőrzött mintákat, a **Sorvázlat írásmintákból** gombbal összeállíthatod a sor ismert részleteit. A kulcsokat egy másik képfájlon vagy a PDF másik oldalán is felveheted.

1. Állítsd a kurzort az átírásban a beszúrás helyére, majd nyisd meg a **Sorvázlat írásmintákból** ablakot. Egy kereséshez legfeljebb 12 kulcsot választhatsz. Ha ennél több van, kezdetben csak a sorhoz kiválasztott kulcs van bejelölve. A szűrés megtartja a korábbi kijelöléseket.
2. A Stúdió egy kulcs alá gyűjti az azonos típusú, betűhű olvasatú és alakváltozatú mintákat. A keresés kulcsonként legfeljebb három példát használ. Szükség esetén jelöld be a **Jobbról balra** lehetőséget, majd válaszd az **Olvasatok keresése** gombot.
3. A számozott gombokkal lépkedhetsz a részletek között. A sor képén a keret mutatja az aktuális helyet. Alatta összehasonlíthatod a részletet a mintával, ha annak forrása elérhető. Az itt már ellenőrzött olvasatok külön jelölést kapnak. A többi találat pontszáma az alakok hasonlóságát méri.
4. Válassz az ugyanarra a helyre javasolt olvasatok közül, és szükség szerint javítsd a betűhű szöveget. Az **Olvasat átvétele** a vázlatba teszi, a **Kihagyás** csak ebből a vázlatból hagyja ki a részletet. Korábbi döntésedet a sorszámra kattintva módosíthatod. Ha egy szó és a benne lévő betű is találat, csak az egyiket veheted át.
5. A **Szóköz**, **Egybeírás** vagy **Hiányjel […]** beállítás az előző átvett részlethez kapcsolja az olvasatot. Ha például a „Kglmed” és a „ſzolgája” között olvasatlan szöveget látsz, a második előtt válaszd a hiányjelet. A vázlat így „Kglmed […] ſzolgája” lesz. A kereső magától nem jelöli a hiányokat.
6. Nézd át az előnézetet. A **Vázlat beszúrása** csak az átvett szöveget illeszti be a kurzorhoz, kijelölés esetén a kijelölt szöveg után. A már jóváhagyott sor ilyenkor újra vázlat lesz. Egészítsd ki az átírást, majd külön hagyd jóvá és mentsd a sorokat.

A keresés helyben fut, és megszakítható. A vázlatban végzett javítások nem írják át az írásmintatárat. A találatlista és az egyes döntések az ablak bezárásáig élnek. A projektbe a beszúrt szöveg kerül a sorok mentésekor.

## Írásminta vizsgálata és mentése

A **Részlet vizsgálata és vektorizálása** gomb újra az eredeti képből vágja ki a kijelölt részletet. Nagyítás után az ecsettel pótolhatod a hiányos vonásokat, a radírral eltávolíthatod a tévesen észlelt tintát. Az **Írásminta mentése SVG-ként** átlátszó hátterű, szerkeszthető körvonalakat ment a kivágás méretében. A kézi tintajavítás csak az SVG-re vonatkozik. A forráskép, a keresési minta és az OMI-kézirat változatlan marad.

A javítóeszközöket a [képszerkesztő útmutatója](image-editing.hu.md#kézírás-vektorizálása) ismerteti.

## Adatkezelés és továbbadás

Az elemzés helyben fut. A modul a képeket és az olvasatokat nem küldi a Stúdió szerverére vagy külső felismerő szolgáltatásnak. A [Transkribus-kapcsolat](transkribus.md) a kritikai kiadás külön eszköze.

- A böngésző a felhasználóhoz és a munkatérhez rendelve tárolja az olvasatokat. Az **Új képek megőrzése ezen az eszközön** külön, választható helyi képmásolatot készít. A **Helyi képmásolat törlése** megőrzi az olvasatokat. A **Lap eltávolítása** a laphoz tartozó olvasatokat és a sorok átírását is törli a projektből.
- A **Projekt exportálása** JSON-fájljában a jelzet, fájlnév, SHA-256-ellenőrzőösszeg, méret, koordináták, írnoki kéz, típus, alakváltozat, ellenőrzött mintajellemzők, mentett döntések és jegyzetek szerepelnek. Megosztás előtt ellenőrizd a kutatói jegyzeteket és a fájlneveket. Az előnézetek és a forrásképek kimaradnak az exportból. **Az eredeti felvételeket külön őrizd meg.** A böngészőadatok törlése a helyi projektet és az itt tárolt képmásolatokat is eltávolíthatja.
- Képfájlok esetén a sorok első mentésekor a projekt a 3-as formátumverzióra vált. PDF-oldal felvételekor a Stúdió a 4-es verziót használja, amelyben a dokumentum ellenőrzőösszege, az oldalszám és az összes oldal száma is szerepel. Az elforgatás mentésekor a projekt az 5-ös verzióra vált. A JSON a sorok sorrendjét, kereteit, írnoki kezét, a szöveget és a jóváhagyás állapotát is tartalmazza. Megosztás előtt nézd át a vázlatokat is. A kiegyenesített sorok sávgeometriájának mentése a helyi paleográfiai projektet a 6-os verzióra emeli. A részlethatárok vagy a **Betűcsoport** mintatípus mentésekor a projekt a 7-es verzióra vált. Az 1–6. verziójú projektek továbbra is megnyithatók. A régi minták **Besorolatlan** jelölést kapnak, amíg meg nem adod a típusukat. A korábbi Stúdióval való használathoz tartsd meg az eredeti JSON-fájlt.
- A **Projekt importálása** hozzáadja az új lapokat és olvasatokat. Ha ugyanannak a lapnak eltér a mentett tájolása vagy két különböző, nem üres átírása van, az importálás leáll, és a korábbi projekt érintetlen marad. Az **Eredeti kép társítása** a fájl ellenőrzőösszegét és a kép méreteit is összeveti. Az újratömörített vagy átméretezett fájl külön forrásnak számít.
- Az **Ellenőrzött olvasatok · TXT** az ellenőrzött betűhű alakokat adja ki a forráshellyel, a rögzítés sorrendjében. A szerkesztőben külön jóváhagyással illeszthető be egy kiválasztott olvasat és a hozzá tartozó forrás. A feloldás, az alternatívák és a jegyzetek a projektben maradnak.

## Telepítés és korlátok

A modul azonosítója `org.omi.palaeography`. Ha a telepítés saját `STUDIO_ENABLED_MODULES` listát használ, az azonosítót add hozzá a meglévő értékekhez. Az alapértelmezett listán már szerepel. A kutató ezután a munkaterében aktiválhatja. Az elemzéshez külön szerveroldali felismerőmotor vagy API-kulcs nem szükséges.

Egy PDF legfeljebb 256 MiB méretű és 100 000 oldalas lehet. A projekt lapkeretébe csak a megnyitott oldalak számítanak bele. Jelszót igénylő vagy a másolást tiltó PDF-ből a modul nem vesz át oldalt. A program legfeljebb 300 dpi felbontású munkaképet készít, a hosszabbik oldal legfeljebb 4096 képpont, a kép legfeljebb körülbelül 8 megapixel. Nagy lapoknál és apró betűknél a külön megnyitott, nagy felbontású képkivágás több részletet őrizhet meg.

Egy külön megnyitott forráskép legfeljebb 32 MiB és 40 millió képpont lehet. Egy projekt legfeljebb 200 lapot, 3000 olvasati döntést és 5000 sort tartalmazhat. Egy lapon legfeljebb 250 sor, soronként legfeljebb 4000 karakter tárolható. A JSON mérethatára 3 MiB. A böngésző szabad tárhelye korábban is elfogyhat.
