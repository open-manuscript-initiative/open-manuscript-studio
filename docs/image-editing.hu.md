# Képszerkesztés a Stúdióban

A kézirat raszteres ábrái és SVG-vektorgrafikái közvetlenül a Stúdióban
szerkeszthetők. A feldolgozás a felhasználó eszközén történik. A szerkesztő
megőrzi az eredeti képet; elfogadáskor a raszterképből külön PNG, az SVG-ből
külön, továbbra is vektoros SVG készül. A raszterkép vektorizálható is:
ilyenkor szerkeszthető SVG-útvonalak készülnek. Az SVG alakzatai, szövegei és
görbepontjai külön is szerkeszthetők, és betűkből is készíthető módosítható
vektoros körvonal.

A [szerkesztési profil](architecture/adr-040-image-authoring.md) az eredetit és a
szerkesztési lépéseket a kéziratban tartja. Az átadott kép és a belőle készült
PDF vektorhűsége külön ellenőrzést igényel. A [mérési eredmények](testing/pdf-vector-fidelity-results-2026-12-14.hu.md)
a maszkok és színátmenetek korlátait is bemutatják.

## Közös munkafelület

A képszerkesztő és a grafikus szerkesztő a kiadványszerkesztő elrendezését
követi. Asztali gépen balra az eszközök, középen a vászon, jobbra a
tulajdonságok találhatók. Keskenyebb ablakban az eszközsor a vászon fölé kerül.
Az eszközsor végén lévő panelgombbal több helyet adhatsz a vászonnak.
A panel újbóli megnyitása után a kijelölés és a piszkozat is megmarad.

- A képszerkesztőben a bal oldali ikonok a körbevágás, a forgatás, a méret
  és a színbeállítások megfelelő mezőihez visznek. Az **Előnézet kibontása**
  gombbal külön is megnézheted az eredményt. Újabb kattintással visszatérsz
  az egymás melletti nézethez.
- Az **Elemek szerkesztése** módban a kijelölés, a csomópontok, a toll és az
  alakzatok az eszközsoron érhetők el. A **Rétegek és elemek** gombbal külön
  elrejtheted a réteglistát. Így több hely jut az elem tulajdonságainak.

Mobilnézetben a **Kép megtekintése** gomb a mentett képet vagy vektorgrafikát
nyitja meg a ráhelyezett szövegdobozokkal együtt. A **+** és **−** gombokkal
nagyíthatsz és kicsinyíthetsz, a keret ikonnal a teljes ábrát a képernyőhöz
igazíthatod. A megtekintés a kéziratot változatlanul hagyja. A képek
szerkesztéséhez és új vektorgrafika készítéséhez asztali nézet szükséges.

## PDF-ábra átvétele szerkeszthető vektorgrafikaként

1. Asztali nézetben válaszd a **Beszúrás → PDF-ábra importálása** parancsot.
   Nyiss meg egy legfeljebb 32 MiB méretű PDF-et. A feldolgozás helyben történik.
   Jelszót igénylő vagy a másolást tiltó PDF-ből nem lehet ábrát átvenni.
2. Válaszd ki az oldalt a nyilakkal vagy az oldalszámmal. A bal oldali előnézeten
   a PDF-oldal, a jobb oldalin a szerkeszthető SVG látható. A Stúdió figyelembe
   veszi a lap elforgatását és a PDF-ben beállított látható oldalterületet.
3. A **Beágyazott betűk átalakítása körvonallá** kapcsolóval a támogatott
   vízszintes, kitöltött betűk külön útvonalakká alakíthatók. Ezek csomópontjait
   módosíthatod. A szövegként történő átíráshoz készíts új szövegelemet.
   Sok szöveget tartalmazó oldalon kikapcsolhatod a betűk átvételét.
4. Ellenőrizd a feliratokat, a vonalakat és az áttetsző részeket. Ha a Stúdió
   eltérést jelez, a részleges eredményt külön jóvá kell hagynod. A lap vagy a
   betűbeállítás módosításával az előző jóváhagyás érvényét veszti.
5. Ellenőrizd a fájlnévből és az oldalszámból javasolt forrásmegjelölést,
   vagy jelöld az ábrát saját műként. Kattints a **Szerkeszthető SVG beszúrása**
   gombra. A **Kép szerkesztése → Elemek szerkesztése** nézetben az útvonalakat
   egyenként kijelölheted, átszínezheted és átrajzolhatod.

A Stúdió egy művelettel egy teljes oldalt vesz át. Az új ábra eredetije az
ellenőrzött SVG. A PDF-fájl, a betűkészletek, a hivatkozások, a megjegyzések
és az előnézeti képek nem kerülnek a kéziratba. **A vágás nem törli a takart
részeket.** Közzététel előtt a réteglistában is ellenőrizd az ábrát.

A vonalvastagság, szaggatás, kitöltés, Bézier-görbék, vágógörbék, egyszerű
átlátszósági maszkok, valamint egyes lineáris és sugárirányú színátmenetek
átvihetők. A raszterképek és a kapcsolható PDF-rétegek kimaradnak. Összetett
maszkoknál, keverési módoknál, mintázatoknál vagy hiányzó betűkészleteknél
eltérés lehet. Az előnézetek automatikus összevetése kis részleteket
figyelmen kívül hagyhat. Üres eredmény nem szúrható be. Szkennelt oldalhoz
nyisd meg a képet PNG vagy JPEG formátumban, majd válaszd a vektorizálást.

## Megnyitás és használat

A kéziratban az ábra mellett válaszd a **Kép szerkesztése** gombot. A DTP-nézetben
jelöld ki a képet tartalmazó keretet, majd a keret tulajdonságainál nyisd meg
ugyanezt a szerkesztőt. A művelet a kerethez kapcsolt kéziratábrát módosítja;
a DTP-keret helyét, méretét és elforgatását megőrzi.

1. **Kivágás:** jelöld ki a megtartandó részt, mozgasd a kijelölést, vagy húzd a
   sarkait. A koordináták és a méret képpontban is megadhatók. Választható szabad,
   eredeti, négyzetes, 4:3, 3:2, 16:9 és álló 3:4 képarány.
2. **Forgatás és tükrözés:** használd a balra/jobbra forgatást, adj meg pontos
   szöget, vagy tükrözd a képet vízszintesen, illetve függőlegesen.
3. **Színállítás:** külön szabályozható a fényerő, a kontraszt és a telítettség;
   a szürkeárnyalatos megjelenítés egy kapcsolóval választható.
4. **Kimeneti méret:** a szélességet megadva a magasság arányosan követi.
   A raszterkép a rendelkezésre álló felbontásig méretezhető. Az SVG
   felnagyítható is: a görbék és alakzatok vektorosak maradnak. Az SVG-be
   beágyazott raszterkép felbontása ettől nem nő.
5. **Ellenőrzés:** az eredeti és a szerkesztett előnézet között válthatsz.
   A párbeszédablak saját visszavonása és újraalkalmazása a próbálgatásokat kezeli.
6. **Elfogadás:** az alkalmazó gomb készíti el az új képet, és menti a változást
   a kézirat előzményeibe. A megszakítás vagy az Escape elveti a még el nem
   fogadott módosításokat.

Az alapbeállítások visszaállítása az aktuális próbálgatást nullázza. Az eredeti
kép visszaállítása külön művelet: a kéziratban ismét az eredeti fájl bájtjai és
korábbi képméretei lesznek érvényesek. Újranyitáskor a korábbi beállítások és
az SVG elemszintű módosításai betöltődnek. A teljes képre vonatkozó műveletek
ismételt alkalmazása nem okoz egymásra halmozott átméretezést vagy újabb
veszteséges tömörítést.

### Tónushisztogram (IMG-05)

A raszterkép **Színállítás** részén nyisd meg a **Tónushisztogram** gombot.
Válthatsz a világosság és a vörös, zöld, kék csatorna között. A két ábra
azonos függőleges skálán mutatja a korrekció előtti és utáni eloszlást.
Mindkettő ugyanazon kivágás, perspektíva, forgatás, tükrözés és kimeneti
méret legfeljebb 1200 képpontos élhosszúságú előnézetéből készül.
Az előnézet frissül a beállítások módosításával; a teljesen átlátszó
képpontok (például a forgatás sarkai) nem számítanak bele.

A tiszta fekete és fehér, valamint a legalább egy RGB-csatornában
0 vagy 255 értékű képpontok százalékos aránya segít észrevenni a
lehetséges tónusvesztést. A természetesen fekete vagy fehér részletek
is beleszámítanak, ezért az előtte/utána különbséget és a nagyított
képrészletet együtt ellenőrizd. Az előnézeti mérés nem helyettesíti a
teljes felbontás ellenőrzését. A hisztogram csak helyi diagnosztika,
nem módosítja a képet, az eredeti fájlt vagy az OMI szerkesztési profilt.

### Szintek, fehéregyensúly és tónusgörbe (IMG-05b)

A **Speciális tónuskorrekció** rész a raszterkép nemlineáris korrekcióit
kezeli. A feketepont (0–254) és fehérpont (1–255) határozza meg, mely
bemeneti értékek lesznek feketék, illetve fehérek. A két érték nem
keresztezheti egymást. A gamma 0,1 és 5 között a középtónusokat változtatja;
1 fölött világosít. A vörös, zöld és kék erősítés 0,5–2 között külön
állítható (1 a semleges érték), így a papír vagy a tinta színeltolódása
mérsékelhető. Ez megjelenítési RGB-korrekció, nem ICC-színprofil-konverzió.

A tónusgörbe 64, 128 és 192 bemeneti értéknél módosítható. A szélső
pontok rögzítettek, a görbe nem csökkenhet; a köztes szakaszok lineárisak.
A fehéregyensúly, szintek, gamma és görbe után következik az alap
kontraszt-, fényerő- és telítettségkorrekció. Az eredeti képfájl és
az átlátszóság megmarad. A tónusvesztést a hisztogramon és a nagyított
részleteken ellenőrizd. Az egyes lépések visszavonhatók, a speciális
tónus külön visszaállítható.

Az új beállítások elfogadáskor a v3 képszerkesztési profilba kerülnek.
A korábbi v1/v2 dokumentumok továbbra is megnyithatók. Régebbi, v3-at
nem támogató olvasó számára az ilyen szerkeszthető dokumentum – az
előzményekben megőrzött v3 korrekció esetén is – nem kompatibilis.
A közzétett képen csak a jóváhagyott PNG jelenik meg. Az SVG
vektoros ábrákon a korábbi lineáris színállítások érhetők el; a
raszter vektorizálása előtt a speciális tónust vissza kell állítani.

### Nyomtatási méret és felbontás

A **Kimeneti méret** részen a képpontok száma mellett a nyomtatáskor
elérhető felbontást is látod. A ppi azt mutatja, hány képpont jut egy
hüvelykre a nyomaton. A kiadvány nyomdai profilja adja a minimumot.
Ha nincs megadva, a 300 ppi kiinduló célérték, amelyet átírhatsz.

A DTP-keretből megnyitott képnél a számítás figyelembe veszi a képarányt,
a keretbe illesztést és a grafika külön méretezését. Eltérő vízszintes és
függőleges nyújtásnál a kisebb felbontást jelzi. A vágás, a forgatás és a
képpontszám módosítása után az értékek rögtön frissülnek.

Egy 2400 × 1600 képpontos kép 150 × 100 mm-en 406,4 ppi-t ad. Ha csak
1200 × 800 képpontot hagysz meg, ez 203,2 ppi-re csökken. A 300 ppi-s
célhoz a kivágás legfeljebb 101,6 mm széles lehet. Ha a 150 mm-es
szélesség fontos, hagyj meg legalább 1772 képpontot a forrásból, vagy
használj nagyobb felbontású eredetit.

A **Nyomtatási szélesség (mm)** az önálló PDF és nyomdai csomag lapméretét
adja meg. A magasság a képarányt követi. A keret, a PNG képpontszáma és a
kézirat változatlan marad. A szélesség az adott szerkesztési alkalomra
szól, és az exportablakban külön is módosítható.

Túl nagy kimenetnél az **Igazítás a képponthatárhoz** gomb a legnagyobb
arányos, megengedett képpontméretet ajánlja fel. A csökkentés visszavonható.
Egy 4961 × 7016 képpontos szkennelt lapnál így 3363 × 4756 képpont marad.
210 mm-es nyomtatási szélességgel ez körülbelül 297 mm magas és 407 ppi
felbontású. A PNG 25 MiB-os fájlmérethatára csak kódoláskor ellenőrizhető.

### Részletnézet

A **Részletnézet** a helyben megnyitott eredetiből számolja a látható
részletet. 100%-on egy kimeneti képpont egy képernyőbeli CSS-képpontot
foglal el, 200%-on mindkét irányban kettőt. Húzással vagy a nyilakkal
pásztázhatsz. A Shift és egy nyíl együttes lenyomása nagyobb lépést tesz.

A függőleges választóvonal vagy az alsó csúszka húzásával állíthatod a két
nézet arányát. Balra a színkorrekció előtti, jobbra a módosított
változat látszik. A két oldal kivágása, forgatása, tükrözése és méretezése
azonos, így ugyanazt a vonalat vagy betűt hasonlíthatod össze. Az Escape
bezárja a részletnézetet és megszakítja a feldolgozást. A szerkesztés
közben beállított értékek megmaradnak.

### Szkennelt lap javítása

Nyisd meg a **Kép szerkesztése → Szkennelt lap javítása** ablakot. Balra a
kijelölést látod, jobbra az eredményt. Kattints a számozás sorrendjében a
képre, vagy húzd a pontokat a helyükre. A nyílbillentyűkkel egy képpontot,
a Shift és a nyíl együttes lenyomásával tíz képpontot léphetsz.

1. Ha a fényképen a lap trapéznak látszik, válaszd a **Perspektíva** eszközt.
   A bal felső saroktól indulva az óramutató járása szerint jelöld meg a négy
   sarkot. Kereszteződő oldalaknál az eredmény nem fogadható el. A Stúdió a
   szélek hosszából becsüli a képarányt. A módszer sík lapra való, a kötésnél
   meghajló sorokat nem egyenesíti ki.
2. A **Kiegyenesítés** eszköz két pontját tedd ugyanarra a szövegsorra vagy
   lapszélre, lehetőleg távol egymástól. A program a közelebbi vízszintes
   vagy függőleges irányhoz igazítja a vonalat. A forgatásnál keletkező
   üres sarkok átlátszóak.
3. A **Szélevágás** lapon válaszd a **Szélek felismerése** gombot. A program
   az előnézet szélén mért háttérszínt keresi. Kisebb **Színeltérés** mellett
   a halvány részletek is könnyebben bekerülnek a kijelölésbe. A **Ráhagyás**
   a rövidebb oldal százalékában növeli a megtartott területet. Állítás után
   futtasd újra a felismerést. A keretet kézzel is módosíthatod.
4. **Ellenőrizd a sötétített széleket is.** A kicsinyített előnézeten egy
   halvány széljegyzet vagy apró pecsét elkerülheti a felismerést. A
   **Javítás használata** egyetlen visszavonható lépésben viszi át a
   beállításokat a képszerkesztőbe. Az Escape elveti a nyitott ablakban
   végzett módosításokat. Mentés előtt a **Részletnézet** segít ellenőrizni
   a betűket. A **Módosítások alkalmazása** ment a kéziratba.

A perspektívakorrekció után a vágókeret és a vektorizálás a helyesbített
lapot használja. A sarkokat a raszterkép szerkesztőjében az eredetin
igazíthatod újra. Vektorizálás előtt ellenőrizd őket. Szerkeszthető
szövegdobozokkal ellátott ábrán a lapjavítás zárolva van.

**Kompatibilitás.** A forgatás és a szélevágás a korábbi v1-es képprofillal
menthető. A négy sarok megőrzéséhez a Stúdió v2-es képprofilt használ.
Az ezt tartalmazó OMI- és JSON-munkafájlok megnyitásához frissített Stúdió
kell, akkor is, ha a korrekció már csak az előzményekben szerepel. A
kiadványba a jóváhagyott kép kerül.

## Kézírás vektorizálása

Ha egy betűalakhoz vagy rövidítéshez olvasatot szeretnél rendelni és a
lapon hasonló írásképeket keresnél, nyisd meg a
[Paleográfia és kézírás-felismerés](palaeography.hu.md) kutatási modult.
Ott a kijelölt írásmintát önálló SVG-fájlba is mentheted.

Egy aláírás, kéziratsor vagy lapszéli bejegyzés betűformáit a
**Kép szerkesztése → Kézírás vektorizálása** paranccsal emelheted ki.
Az eredmény átlátszó hátterű, szerkeszthető SVG. Kereshető szöveges
átiratot a művelet nem készít.

1. Ha szükséges, előbb igazítsd helyre a lap sarkait. Nagy felbontású
   forrásból érdemes egy sort vagy szót kijelölni a vágókerettel.
   A program a kijelölt részletet még a kicsinyítés előtt veszi ki.
   Kijelölés hiányában az egész lapot dolgozza fel. A fejlécben
   a munkakép mérete látható, legfeljebb 1024 képpont oldalanként
   és egymillió képpont összesen.
2. A program a környező papírhoz méri a tinta sötétségét.
   Ha egy halvány vonás kimarad, csökkentsd a **Legkisebb kontraszt**
   értékét. Ha egy vastag vonás közepe üres, növeld a mintavételi
   sugarat. Az 1-es foltméret kikapcsolja az apró foltok szűrését.
   Nagyobb értéknél ellenőrizd a pontokat, ékezeteket és rövidítésjeleket.
3. A **Kijelölés** nézetben a kék a felismert tinta, a zöld a kézi
   kiegészítés, a narancssárga a kizárt rész. A **Tinta hozzáadása**
   ecsettel összekötheted a megszakadt vonásokat. A **Radír** eltávolítja
   a foltokat és az átütő írást. A **Felismerés visszaállítása** ecset
   csak az érintett területen törli a kézi döntést. A felismerés újrahangolása
   megőrzi a kézi javításokat.
4. A nagyítás legfeljebb 1600%. A nyilakkal egy, a Shift és a nyíl
   együttes lenyomásával tíz képponttal léphetsz. A szóköz az aktuális
   ecsettel egy foltot helyez el. A javítóablakban a Ctrl+Z és a Ctrl+Y
   az ecsetvonásokra vonatkozik. Az Escape elveti a nyitott ablakban
   végzett munkát.
5. Hasonlítsd össze a **Forráskép** és a **Csak a tinta** nézetet.
   A kontúrsimítás az SVG előállításakor érvényesül. A **Szerkeszthető
   útvonalak készítése** után az **Elemek szerkesztése** nézetben
   igazíthatod a csomópontokat. A **Forráskép az útvonalak mögött**
   kapcsoló és a fedettség csúszkája csak az ellenőrző nézetet változtatja.
   Az eredeti kép és a javítások színjelölései kimaradnak az SVG-ből.
6. A **Módosítások alkalmazása** a kéziratba menti a vektoros alakzatokat
   és megőrzi az eredeti képet. Újranyitáskor az útvonalak szerkeszthetők.
   A kézi kijelölés és a korábbi ecsetvonások külön nem tárolódnak.
   Az újravektorizálás az eredeti képből indul, és lecseréli az aktuális
   útvonalakat. Ez a lépés a képszerkesztőben egyben visszavonható.

Forrásközléskor őrizd meg a fakszimilét, és jelezd a kézi kiegészítéseket.
A foltot, az átütő írást és a valódi tollvonást a program összetévesztheti.
Ha a lap túl sok körvonalat eredményez, dolgozz rövidebb részlettel.

## Raszterképek vektorizálása

1. Nyisd meg a PNG-, JPEG- vagy statikus WebP-ábra képszerkesztőjét, és nyisd
   le a **Kép vektorizálása** részt.
2. Válassz **Színes** vagy **Fekete-fehér** módot. Színes módban 2–16
   palettaszínt engedélyezhetsz. Fekete-fehér módban a sötétségi küszöbérték
   határozza meg, mely képpontokból készül fekete alakzat; a világos részek
   átlátszóvá válnak.
3. Állítsd be a **Kontúrsimítás**, a **Legkisebb megtartott részlet** és az
   **Átlátszósági küszöbérték** értékét. A nulla simítás a képpontok széleit
   követi; a nagyobb érték egyszerűsíti és simítja a körvonalakat. A
   részletszűrés a túl kicsi különálló színfoltokat távolítja el. A belső
   nyílások, például egy gyűrű vagy betű belseje, nem telnek ki emiatt.
4. Válaszd a **Vektoros előnézet készítése** gombot. A helyi feldolgozás
   megszakítható. Az eredmény először a párbeszédablak vázlatába kerül;
   a kézirat csak a **Módosítások alkalmazása** gombbal módosul.
5. Az **Eredeti** és **Szerkesztett** előnézettel hasonlítsd össze az eredményt.
   Az **Elemek szerkesztése** módban a színfoltok külön útvonalként
   kijelölhetők; átszínezhetők, mozgathatók és a csomópontjaik is módosíthatók.
6. Más beállításokhoz válaszd az **Eredeti kép újravektorizálása** gombot.
   Ez az eredeti raszterből indul, és lecseréli az aktuális vektoros elemeket.
   Egy vektorizálás egyetlen visszavonható lépés; a **Visszavonás** a korábbi
   rajzot vagy a raszteres állapotot hozza vissza.

Ha csak egy pecsétet, ábrát vagy vékony vonalakat szeretnél átvenni,
előbb jelöld ki a részletet a vágókerettel. A **Kivágás vektorizálása**
gomb a kijelölt részt az eredeti képből veszi ki, még a munkakép
kicsinyítése előtt. A grafikus szerkesztő a részletre közelítve nyílik meg.
Az útvonalak az eredeti koordinátáikra kerülnek, a rajzlap többi része
átlátszó. A vágókeret későbbi tágítása nem hoz elő további alakzatokat.
Új területhez vektorizáld újra az eredetit. A teljes kép vektorizálása
továbbra is külön választható.

A vektorizálás a tájoláshelyes eredetiből indul ki, és figyelembe veszi a
perspektívakorrekciót.
A kivágás, a forgatás, a tükrözés és a színállítások ezután, a szokásos
képszerkesztési beállítások szerint érvényesülnek. A művelet nem változtatja
meg a DTP-keretet.

A funkció logókhoz, diagramokhoz és vonalas rajzokhoz használható a legjobban.
A fotók és színátmenetek egyszerűsített, véges számú színfolttá alakulnak;
a vektorizálás nem állítja vissza az eredeti rajz elveszett részleteit.
A képen lévő betűkből alakzatok készülnek, nem szerkeszthető szöveg: ez nem
karakterfelismerés és nem betűtípus-készítés. A meglévő SVG-t nem kell
vektorizálni; közvetlenül szerkeszthető.

A feldolgozás legfeljebb 1024 képpont oldalhosszú és egymillió képpontos
munkaképet használ. A nagyobb
források méretarányosan kicsinyített változaton kerülnek feldolgozásra,
miközben az SVG megtartja az eredeti kép méreteit. Az eredmény mellett
látható a vektorizálás tényleges felbontása, az útvonalak és csomópontok száma,
valamint a részletszűréssel kihagyott képpontok száma. Az apró részletek
küszöbértéke ennek a munkaképnek a képpontjaira vonatkozik. A színpaletta
a részleges átlátszóságot is közelíti; az átlátszósági küszöb alatti
vagy azzal azonos fedettségű képpontok kimaradnak.

A művelet külön, megszakítható helyi feldolgozóban fut, idő- és
összetettségi korlátokkal. Túl összetett képnél a vázlat változatlan marad;
kevesebb színnel, erősebb részletszűréssel vagy egyszerűbb forrással újra
próbálkozhatsz. A képhez kapcsolt szerkeszthető szövegdobozok esetén a
vektorizálás zárolt, hogy a feliratok elhelyezése ne sérüljön.

Az `.omi` és a hordozható JSON az eredeti raszterfájlt és az aktuális SVG-t
együtt őrzi meg. Újranyitáskor a vektoros elemek tovább szerkeszthetők;
az **Eredeti kép visszaállítása** visszahozza az eredeti raszterfájlt.
A kiadványexport az elfogadott SVG-t használja az alábbi formátumtáblázat
szerint.

## SVG-elemek szerkesztése

SVG-nél a **Teljes kép** és az **Elemek szerkesztése** mód között válthatsz.
A beszúrási menü **Új vektorgrafika** gombja üres, átlátszó rajzfelületet
hoz létre; ezután a képnél a **Kép szerkesztése** nyitja meg a szerkesztőt.

- **Alakzatok és szöveg:** téglalap, ellipszis, vonal és szöveg adható hozzá.
  A Bézier-toll kattintással sarokpontot, húzással vezérlőfogantyús görbepontot
  készít; a szabadkézi eszköz a húzás nyomvonalát követi. A nyitott rajz
  befejezhető, bezárható vagy elvethető.
- **Kijelölés:** a rajzfelületen vagy az elemlistában kattints az elemre.
  A Ctrl vagy Shift több elem kijelölését teszi lehetővé. Az elemlistából
  a takarásban lévő elemek és egy csoport gyermekei is elérhetők. Üres
  rajzterületen húzva kijelölőtéglalapot készíthetsz. Kijelölő módban a
  vásznon a **Ctrl+A** kijelöli a látható, szerkeszthető objektumokat.
  A rejtett és zárolt elemek a szülőcsoportjukon keresztül sem mozdulnak el.
  A **Ctrl+D** megkettőzi a kijelölést. Macen a Ctrl helyett a ⌘ használható.
  Csomópont módban a Ctrl+A továbbra is az útvonal pontjait jelöli ki.
- **Elhelyezés:** húzással, nyílbillentyűvel vagy számszerű koordinátákkal
  mozgathatsz. A Shift tíz egységgel léptet. Beállítható a méret és a
  forgatás, és mindkét irányban tükrözhetsz. A kijelölés sarokfogantyúival
  átméretezhetsz, a felső fogantyúval forgathatsz; a Shift méretezésnél
  megtartja az oldalarányt, forgatásnál 15 fokos lépésekre vált.
- **Megjelenés:** kitöltés, körvonalszín és -vastagság, fedettség,
  vonalvég, vonalcsatlakozás és szaggatás módosítható. A színmező SVG-színt,
  például `#243c5a` értéket, vagy `none` értéket fogad; egy meglévő helyi
  színátmenetre is lehet hivatkozni.
- **Szervezés:** másolás, törlés, csoportosítás, csoportbontás, előre/hátra
  rendezés, igazítás és egyenletes elosztás érhető el.
- **Alakzatműveletek:** a kitöltött alakzatok egyesíthetők, metszhetők,
  kivonhatók egymásból, illetve kizárható az átfedés. A kivonásnál az
  elöl lévő alakzat vágja ki a mögötte lévőt. A műveletek a kitöltött
  területre vonatkoznak; külön körvonalvastagságot nem alakítanak át
  automatikusan kitöltött területté.

A **Csomópontok** eszköz a kiválasztott görbe pontjait és Bézier-fogantyúit
jeleníti meg. Az alakzat előbb az **Alakzatok görbévé alakítása** paranccsal
bontható szerkeszthető útvonallá. Egyenes, másod- és harmadfokú Bézier-szakasz,
valamint ellipszisív kezelhető. Pontokat beszúrhatsz, törölhetsz, simává vagy
sarokká alakíthatsz; a koordináták és ívparaméterek számszerűen is
szerkeszthetők. A **Görbe adatai** részben a teljes SVG-útvonal is módosítható.

A csomópontok számai a görbe saját koordinátarendszerében értendők; az elem
elhelyezési koordinátáit a kiválasztott mértékegységben láthatod.
A nagyítás megkönnyíti a kis részletek szerkesztését. Egy húzás egy
visszavonható lépés. A még be nem fejezett rajz vagy folyamatban lévő
átalakítás befejezéséig az alkalmazás nem ment félkész módosítást.

### Grafikai effektusok

Jelölj ki egy objektumot, csoportot vagy réteget, majd kattints a két
egymást metsző kört ábrázoló **Grafikai effektusok** ikonra. Ha több elem
együtt vessen árnyékot, előbb csoportosítsd őket. A réteg vagy csoport
effektusa a benne lévő elemek közös képére hat.

- A **Keverési mód** azt szabályozza, hogyan jelenik meg a kijelölt elem
  az alatta lévő grafikán. A 16 mód közül a **Szorzás** például sötétíti
  az átfedést. Így egy ciánkék és egy sárga alakzat metszete zöld lesz.
- A **Keverés korlátozása a csoportra** bekapcsolásával az elemek a csoporton
  vagy rétegen belül keverednek egymással. A mögöttük lévő többi réteg színe
  kimarad ebből a keverésből.
- A **Gauss-elmosás** az objektum egészét lágyítja. A nulla érték élesen
  tartja az objektumot.
- A **Vetett árnyék** vízszintes és függőleges eltolása, elmosása, színe és
  százalékos fedettsége külön beállítható. Pozitív eltolással jobbra, illetve
  lefelé mozdul az árnyék. Az eltolás és az elmosás a helyi SVG-egységeket
  követi, így az effektus a rajzzal együtt méreteződik. Mindkét elmosásnál
  0 és 128 között adható meg a szórás.

A változtatásokat a vásznon azonnal láthatod. Az **Eredeti megjelenítése**
gombbal összehasonlíthatod az előnézetet a módosítás előtti állapottal.
Az **Effektusok alkalmazása** egyetlen visszavonható lépésben fogadja el a
beállításokat. Az **Előnézet elvetése** vagy az **Esc** törli a próbát.
Az **Effektusok törlése** után is alkalmazni kell a változtatást.

Egyszerű importált elmosás és vetett árnyék is szerkeszthető. Ha több elem
ugyanazt a szűrőt használja, a módosítás csak a kijelölt elemre vonatkozik.
Egy összetett importált szűrő mellett a keverési mód külön is átállítható.
Új elmosás vagy árnyék hozzáadásához ilyenkor jelöld be az **Összetett szűrő
leválasztása** lehetőséget. A szűrő eredeti definíciója megmarad.

Hagyj elegendő helyet az árnyéknak a rajzlap szélén. A túl nagy szűrőterületet
a szerkesztő elutasítja. A szűrők és a keverési módok az SVG-ben, valamint az
`.omi` és a JSON munkafájlban is megmaradnak. Ha az OJS vagy az OMP által
fogadott JATS SVG-profil nem támogatja az effektust, a Studio az átvitelhez
PNG-változatot készít. PDF-ben egyes effektusokat a megjelenítő képpontokra
bonthat, ezért a végleges nyomat előtt ellenőrizd az ábrát nagyítva is.

### Nyírás

Jelölj ki egy vagy több elemet, majd a tulajdonságoknál állítsd be a
**Vízszintes nyírás** vagy a **Függőleges nyírás** szögét −85° és 85° között.
A **Nyírás alkalmazása** a teljes kijelölés középpontját rögzíti. Ha mindkét
szöget megadod, a vízszintes műveletet követi a függőleges. A két művelet
együtt őrzi meg a területet, és egy lépésben vonható vissza.

### Igazítás és egyenlő térközök

Jelöld ki az alakzatokat, majd nyisd meg az **Igazítás és elosztás** panelt.
Az **Igazítás alapja** határozza meg, melyik élhez vagy középvonalhoz
igazodnak az elemek.

- A **Kijelölés** az összes kijelölt elem közös befoglaló téglalapját veszi alapul.
- A **Rajzlap** a teljes lapot használja. Egyetlen elem is középre helyezhető.
- A **Kulcsobjektum** helyben marad. Válaszd ki a listából azt az elemet,
  amelyhez a többit rendezni szeretnéd.

Különböző szélességű emblémáknál a középpontok egyenletes elosztása után
eltérő méretű hézagok maradhatnak. Ilyenkor használd a **Vízszintes térköz**
gombot. Az automatikus elosztás a befoglaló téglalapok szélei között hagy
egyenlő helyet. A kijelölésen belül ehhez legalább három elem kell.
A rajzlapon már két elemmel is működik, a két szélső ilyenkor a lap két
széléhez kerül. A **Függőleges térköz** ugyanezt oszlopban végzi el.

Pontos távolsághoz kapcsold be a **Rögzített térköz** beállítást. Ha például
egy középső embléma két oldalán 3 mm helyet hagynál, válaszd a vászon fölött
a mm egységet, az emblémát jelöld ki kulcsobjektumként, írj be 3-at, majd
kattints a **Vízszintes térköz** gombra. A teljes művelet egyszerre vonható vissza.

A **Rács, segédvonalak és illesztés** panelen kapcsold be az illesztést
és az **Illesztés egyenlő térközökhöz** lehetőséget. Húzáskor két szomszéd
között vagy egy sor, illetve oszlop folytatásakor két méretjelzés mutatja
az azonos távolságot. Az Alt lenyomása ideiglenesen kikapcsolja az illesztést.
A jelzések csak szerkesztés közben látszanak.

### Szimbólumok és mintázatok

1. Jelölj ki egy motívumot, például egy fejezetzáró díszt. A **Szimbólumok és
   mintázatok** panelen adj neki nevet, majd kattints a **Kijelölés mentése
   szimbólumként** gombra. Az eredeti rajz a helyén marad és külön szerkeszthető.
2. A **Kapcsolt példány beszúrása** a rajzlap közepére, az aktív rétegre
   helyezi a kiválasztott szimbólumot. Minden példányt külön mozgathatsz
   és méretezhetsz.
3. Ha a dísz javított változatát mindenhol használni szeretnéd, jelöld ki
   a javított rajzot. Válaszd ki a régi szimbólumot, nyisd le a neve melletti
   részt, majd válaszd a **Frissítés a kijelölésből** és az **Összes frissítése**
   gombot. A kapcsolt példányok és a szimbólumot használó mintázatok együtt
   változnak. A zárolt elemekre is ható módosítást a Studio megakadályozza.
4. Egyetlen példány önálló átrajzolásához használd a **Példány leválasztása**
   gombot. A leválasztott csoportot a szimbólum későbbi frissítése érintetlenül
   hagyja. A könyvtárból akkor törölhetsz egy szimbólumot, ha már semmi sem
   hivatkozik rá.

Ismétlődő kitöltéshez jelölj ki egy alakzatot vagy szöveget, és válaszd ki
a motívumot. Add meg a szélességét, a sor- és oszlopközt, az eltolást és
a forgatás szögét. A távolságok az elem helyi SVG-egységeiben értendők.
A **Mintázat alkalmazása** csak a kijelölt elem kitöltését változtatja meg.
A **Korábbi kitöltés visszaállítása** több módosítás után is visszaadja a
mintázat előtti színt vagy színátmenetet.

A könyvtár az adott SVG része. Másik ábrába másoláskor a kapcsolt példány
vagy a mintázott elem magával viszi a szükséges definíciókat. A két ábra
ezután külön szerkeszthető. Importált SVG-ből a legfelső szintű `defs`
elemben tárolt, érvényes `viewBox` méretű szimbólumok is beszúrhatók.
A frissítés és a leválasztás a Studióban létrehozott szimbólumokhoz érhető el.

Az OMI- és JSON-fájl megőrzi a szerkeszthető ábrát. Az OJS és az OMP
jelenlegi statikus SVG-profiljával végzett JATS-átadáskor a szimbólumos
vagy mintázatos ábráról kompatibilis PNG készül. Mobilon az ábra megtekinthető.

A PDF nyomtatási másolatában a Studio az egyszerű mintázatokat külön
vektoros példányokkal rajzolja ki. A mintát az alakzat körvonala, a benne
lévő kivágások és a mintacellák széle határolja. Ez például egy elforgatott
díszítésnél is megőrzi az éleket nagyításkor. A kéziratban a mintázat
továbbra is egyben szerkeszthető.

Egy ábrán legfeljebb 2048 mintacellát bont ki a Studio. Ha egy kitöltés
túllépné a fennmaradó keretet, az eredeti SVG-mintázat kerül nyomtatásra.
Ez történik például szövegkitöltés, importált mintázat, külön stíluslap
vagy maszkolt ábra esetén is. A PDF-készítő ilyenkor képpontokra bonthatja
a mintát. Nyomdai leadás előtt nagyítva is ellenőrizd a kész PDF-et.

### Alakzatok és végjelölők

Az **Elemek szerkesztése** nézetben nyisd meg a bal oldali eszköztár
**További alakzatok** paneljét. Válassz alakzatot, nézd meg a kis előnézetet,
majd kattints az **Alakzat hozzáadása** gombra. A rajzlap közepére kerülő
alakzat az aktív réteghez tartozik, és azonnal kijelölve marad.

- A szabályos sokszögnek 3–64 oldala, a csillagnak 3–64 ága lehet.
  Mindkettőnél megadhatod a kezdőszöget. A csillag belső sugarával az ágak
  hosszát változtathatod.
- A lekerekített téglalapnál a sarkok lekerekítését, a gyűrűnél a belső
  sugár százalékos arányát állíthatod be. A gyűrű közepe átlátszó.
- A körív és a körcikk kezdőszöge és ívszöge külön módosítható.
  A körív nyitott vonal, a körcikk zárt és kitölthető.

A kijelölt alakzat méretét és helyzetét a szokásos fogantyúkkal állíthatod.
Az **Alakzat beállításai** alatt újra megadhatod a paramétereket. Az
**Alakzat frissítése** megtartja az elhelyezést és a színezést. Ha egyedi
csomópontokkal átformálod a görbét, a paraméteres beállítások eltűnnek,
hogy véletlenül se írhasd felül a kézi módosításokat.

Vonal, törtvonal vagy útvonal kijelölése után a **Nyílhegyek** panelen külön
választhatsz kezdő- és végjelölőt. A teli és nyitott nyíl mellett rombusz és
pont is használható. A méret a vonalvastagság többszöröse. Először állíts be
egyszínű RGB-körvonalat, majd válaszd a **Nyílhegyek alkalmazása** gombot.
A jelölő a vonal irányát és vastagságát követi. A palettáról választott új
körvonalszínt a saját végjelölők is átveszik. Importált jelölőnél a
**Meglévő megtartása** lehetőséggel a másik végpontot külön módosíthatod.

### Útvonal egyszerűsítése

Sűrűn mintavételezett vonal vagy vektorizált ábra javításakor jelölj ki
egy útvonalat, törtvonalat vagy sokszöget. Az **Útvonal egyszerűsítése**
panelen add meg a megengedett legnagyobb eltérést a rajzlap kiválasztott
mértékegységében. Kezdd például 0,1 mm-rel. A nagyítás nem befolyásolja
a számítást.

Az **Egyszerűsítés előnézete** megmutatja a csomópontok eredeti és új
számát. A szaggatott vonalat az eredeti rajz fölött láthatod. Ellenőrizd
a betűk belső nyílásait, a sarkokat, a vékony hézagokat és a szaggatást.
Az Esc elveti az előnézetet. Az **Egyszerűsítés alkalmazása** egy lépésben
visszavonható, és törtvonalból vagy sokszögből szerkeszthető útvonalat készít.

A művelet egymást követő, közel egyenes szakaszokat von össze. A megadott
eltérésen túl hajló Bézier-szakaszok, a körívek és a végjelölők irányát adó
szakaszok megmaradnak. Köztes jelölőket használó útvonalon az egyszerűsítés
nem érhető el. Az előnézet jelölései nem kerülnek a mentett ábrába.

### Közös színminták és színpipetta

A **Kiadvány színmintái** panelt az **Elemek szerkesztése** nézet bal oldali
palettaikonjával nyithatod meg. A kiadványszerkesztőben ugyanez a paletta
a közös keretstílus és a helyi stílusbeállítások között érhető el.

1. Jelölj ki egy vagy több elemet, majd válaszd a **Kitöltés** vagy a
   **Körvonal** gombot. A kereteknél a szövegszín is kiválasztható.
2. Válassz alapszínt, mentett színt vagy egyéni RGB-színt. A rajzon a
   felismert egyszínű RGB-kitöltések és körvonalak, a keretek színei és
   a beállított nyomdai festékek RGB-azonosítói is rendelkezésre állnak.
3. A **Színpipetta** bekapcsolása után kattints a rajz egy látható pontjára.
   A színátmenetből is vehetsz mintát. Az átlátszó terület, a rács és a
   kijelölés jelei nem adnak külön színt. Az Esc megszakítja a mintavételt.
   Kijelölés nélkül a mintát elmentheted a rajz módosítása nélkül.
4. Adj egyedi nevet a mintának, és nyomd meg a **Színminta mentése** (+)
   gombot. A **Színminták kezelése** alatt átnevezheted és törölheted a
   mentett színeket. Egy kézirat legfeljebb 64 különböző mintát tárolhat.
   A színátmenet pontjaihoz is választhatsz mentett mintát vagy festékszínt.

A grafikus szerkesztőben a minták változásai is visszavonhatók. A módosítások
alkalmazásáig csak a piszkozatban élnek. A **Mégse** a paletta módosításait
is elveti. A keretszerkesztőben a paletta azonnal frissül. A névvel mentett
színek a kézirat OMI- és JSON-fájljával együtt megmaradnak.

A minta az RGB-színt másolja. A külön beállított fedettség megmarad.
Egy minta törlése vagy átnevezése nem színezi át a meglévő elemeket.
A nyomdai festék kiválasztása a pontos RGB-azonosítót használja. Az új RGB-minta
mentése nem hoz létre direkt színt, és nem módosítja a CMYK-beállításokat.
Mobilon a rajz továbbra is csak megtekinthető.

### Rajzlap, mértékegységek és vonalzók

Új rajznál az **Elemek szerkesztése** nézetben a **Rajzlap** panel már nyitva
van. Meglévő ábránál a tulajdonságok fölött nyithatod meg.

1. Válassz mértékegységet a vászon fölött. A képpont (px), a milliméter (mm)
   és a tipográfiai pont (pt) között az ábra méretének változtatása nélkül
   válthatsz. Egy hüvelyk 96 képpontnak, 25,4 mm-nek vagy 72 pontnak felel meg.
2. Egy 85 × 120 mm-es ábrához válaszd a **mm** egységet, írd be a 85-ös
   szélességet és a 120-as magasságot, majd válaszd a **Rajzlap átméretezése**
   gombot. A kétirányú nyíllal felcserélheted a két értéket.
3. Ha a kiadványban a kijelölt képkeretből nyitottad meg a forrásképet, a
   **Képkeret méretének átvétele** egy lépésben beállítja a rajzlapot.
   A keret pozíciója, forgatása és a benne lévő kép elhelyezése megmarad.
   Ha több keretben is ugyanazt a forrást használod, a mentett ábra mindegyikben frissül.
4. A vonalzó ikonnal kapcsold be a két vonalzót. A felsőn kattintva függőleges,
   a bal oldalin kattintva vízszintes segédvonalat kapsz. A vonalzók követik
   a nagyítást és a görgetést. A segédvonalat húzással igazíthatod vagy a
   **Rács, segédvonalak és illesztés** panelen számmal is megadhatod.

A kijelölés helye és mérete, a rácstávolság és a segédvonalak a választott
egységet használják. A koordináták kezdőpontja a rajzlap bal felső sarka.
A görbe csomópontjainak és a Bézier-fogantyúknak a helyi adatai az SVG saját
egységeiben maradnak.

Átméretezéskor a lap bal felső sarka helyben marad. A rögzített méretű
alakzatok mérete változatlan. Az SVG-ben százalékosan megadott méretek az új
rajzlapot követhetik. A lap szélén túlnyúló rajzrész megmarad, de nem látszik.
Zárolt elemek esetén előbb oldd fel a zárolást. A teljes képre megadott vágás,
forgatás és kimeneti méret a rajzlap beállítása után érvényesül.

Az átméretezés visszavonható. A módosítások alkalmazása után a munkafájl
külön megőrzi a forrás és a rajzlap méretét. Az átméretezett rajzlapot
tartalmazó munkafájl megnyitásához ezt a funkciót támogató Studio szükséges.

### Átvitel két ábra között

Jelöld ki az elemeket, majd a felső eszközsávban válaszd az **Elemek másolása**
gombot. Nyisd meg ugyanabban a kéziratban a másik ábrát, válassz rajzolási
réteget és kattints az **Elemek beillesztése** gombra. A vágólap a kézirat
bezárásakor, másik kéziratra váltáskor vagy kijelentkezéskor kiürül.
Az ábra nem kerül a rendszer vágólapjára.

A vásznon a Ctrl+C, Ctrl+X és Ctrl+V billentyűk is használhatók, macOS-en
a Ctrl helyett a ⌘ billentyűvel. A mezőkben továbbra is szöveget másolhatsz.
Kivágásnál alkalmazd a módosításokat a forrásábrán, ha az elemeket onnan
törölni szeretnéd. A beillesztés a célábrán külön visszavonható.

A kijelölés a hozzá tartozó helyi színátmenetekkel, maszkokkal és
vágógörbékkel együtt kerül át. A másolat saját azonosítókat kap.
Ha az elem a szülőcsoport maszkolásától vagy átlátszóságától függ,
másold a teljes csoportot. Beágyazott SVG-rajzlapot tartalmazó kijelölés
nem vihető át.

### A csomópont két Bézier-fogantyúja

A **Csomópontok** eszközben válassz ki egy pontot. A sárga fogantyú a bejövő,
a zöld a kimenő ívet alakítja. A zárt betűkörvonal kezdőpontján is együtt
láthatod a két oldalt. A betű belső kontúrját külön szerkesztheted.

Ha a pont két harmadfokú görbét köt össze, a **Fogantyúk kapcsolata** mezőben
három mód közül választhatsz.

- **Független** módban csak a mozgatott oldal változik. Így éles sarok
  mellett is megőrizheted a két szomszédos ív eltérő irányát.
- **Sima** módban a két fogantyú egy egyenesen, ellentétes irányban áll.
  A másik fogantyú hossza megmarad.
- **Tükrözött** módban a másik oldal hossza is követi az elsőét.

A mód kiválasztása önmagában nem változtatja meg az ábrát. Az **Igazítás a
bejövőhöz** vagy az **Igazítás a kimenőhöz** gombbal azonnal átveheted az
egyik oldal irányát. A mód a szerkesztő beállítása. A mentett SVG a kialakított
görbét őrzi meg.

Húzáskor a **Shift** 45°-os lépésekre vált, a **Ctrl** vagy **⌘** ideiglenesen
függetleníti a két oldalt, az **Alt** kikapcsolja az illesztést. Az **Esc**
megszakítja a húzást. Az X és Y a görbe saját koordinátája. A hossz a vászon
egységeiben értendő, a 0° jobbra, a 90° lefelé mutat. A csomópontba visszahúzott
fogantyút pozitív hossz megadásával hozhatod elő újra.

A másodfokú görbe két vége közös vezérlőpontot használ. A **Bézier-fogantyúk
létrehozása** gomb a kijelölt ponthoz tartozó egyenes és másodfokú szakaszokat
az alakjuk megőrzésével harmadfokúvá alakítja. A záróegyenes is hajlíthatóvá
válik, a körvonal zárt marad. Az ellipszisívek saját paraméterei megmaradnak.

### Több csomópont szerkesztése

A **Csomópontok** eszközben egy útvonalon belül több pontot is módosíthatsz.
Például egy körvonalakká alakított O betű belső nyílását úgy tolhatod el, hogy
közben a külső körvonala a helyén marad.

1. Az elemlistában jelöld ki a betűt, majd kattints a belső görbe egyik pontjára.
2. Válaszd az **Alútvonal kijelölése** gombot. A zárt kontúr egybeeső kezdő-
   és végpontja egyetlen pontként mozog.
3. Húzd a kijelölt pontok egyikét, vagy használd a nyilakat. Egy leütés egy
   vászonegység, a **Shift** lenyomásával tíz. Az illesztés a megfogott pontot
   követi, és az összes kijelölt pont ugyanannyit mozdul. Az **Alt** ideiglenesen
   kikapcsolja az illesztést.
4. A húzást az **Esc** megszakítja. A befejezett mozgatás egy lépésben
   visszavonható.

A kijelöléshez húzhatsz keretet a pontok köré. A **Shift** nyomva tartásával
újabb keretet adhatsz a kijelöléshez, egy pontra kattintva pedig felveheted
vagy kiveheted azt. Érintőképernyőn kapcsold be a **Pontok kijelölése
érintésenként** lehetőséget. A pontokat a vásznon vagy a **Csomópont**
listában választhatod ki. Mozgatás előtt kapcsold ki az érintéses kijelölést.
Az aktív vásznon a **Ctrl+A** vagy **⌘+A** az útvonal minden csomópontját
kijelöli. Az **Esc** nyugalmi állapotban csak az aktív pontot hagyja meg.

A gyűrű jelöli az aktív pontot. Az **Igazítás az aktív X-hez** egy függőleges
egyenesre, az **Igazítás az aktív Y-hoz** egy vízszintes egyenesre rendezi a
kijelölt pontokat. A **Vízszintes elosztás** és a **Függőleges elosztás**
legalább három ponttal működik. A két szélső pont a helyén marad.
Ezek a műveletek elforgatott alakzatnál is a vászon tengelyeit követik.
Az aktív pont helyi X vagy Y értékének átírásával az egész kijelölést eltolhatod.

A vásznon a **Delete** és a **Backspace** a kijelölt pontokat törli.
Ha bármelyik érintett alútvonalon kettőnél kevesebb pont maradna, a teljes
rajz változatlan marad. A **Teljes objektum törlése** gombbal magát az
objektumot távolíthatod el.

## Rétegek, rács és pontos illesztés

A **Rétegek és elemek** panel megmutatja a rajz csoportjait és objektumait.
A **Rétegek kezelése** részben új, névvel ellátott réteget hozhatsz létre,
átnevezheted a kijelölt elemet, illetve másik rétegre helyezheted a kijelölést.
Importált SVG-csoportnál válaszd a **Csoport használata rétegként** gombot.
A csoport lesz az aktív rajzolási réteg. A **Réteg alakítása csoporttá**
visszaállítja a csoport szerepét. A két művelet megőrzi az elemek sorrendjét,
helyzetét, színét és csoportosítását.

A **Rajzolási réteg** határozza meg, hová kerülnek az új alakzatok és görbék.
Az elemek rétegek közötti áthelyezése megőrzi a rajzfelületen elfoglalt
helyüket és örökölt színeiket. Ha egy csoport maszkolása, közös fedettsége
vagy más összetett megjelenítése ezt nem teszi egyértelművé, a művelet
hibaüzenettel megáll és megőrzi az előző rajzot.

A szem és lakat gomb minden elem mellett külön elérhető. Egy réteg
elrejtése vagy zárolása a benne lévő elemekre is hat. A zárolás a műveleteket
is védi: egy zárolt elem nem mozdítható el a szülőcsoport módosításával,
nem törölhető és nem alakítható át. A másolatpéldányokhoz használt helyi
SVG-hivatkozásokat is figyelembe vesszük. A rétegnevek, a zárolás és a
láthatóság a szerkeszthető SVG-ben megmaradnak; az elrejtett elemek a
kiadványban sem látszanak. A visszavonás ezekre a módosításokra is működik.

A **Rács, segédvonalak és illesztés** panelen külön kapcsolható a rács,
a segédvonalak megjelenítése és az illesztés. Függőleges vagy vízszintes
segédvonalat számszerű pozícióval adhatsz hozzá; a vonal később húzható
és törölhető. Külön választható a rácshoz, a segédvonalakhoz, az elemek
széleihez és középpontjaihoz, illetve a görbecsomópontokhoz illesztés.

Az illesztési távolság képernyőképpontban értendő, ezért nagyításkor is
azonos érzékenységű. Az **Alt** nyomva tartása ideiglenesen kikapcsolja az
illesztést. A rács és a segédvonalak a megnyitott szerkesztési munkamenet
segédeszközei: nem kerülnek az SVG-be, a mentett kiadványba vagy a nyomtatásba.
A **Teljes kép** módra váltás vagy a szerkesztő bezárása ezeket a
segédbeállításokat visszaállítja. Az illesztés alapértelmezésben ki van kapcsolva.

## Színátmenetek, vágógörbék és maszkok

A kijelölt elem kitöltéséhez vagy körvonalához lineáris és sugárirányú
színátmenet készíthető. A színpontok színe, helye és átlátszósága külön
módosítható; az előnézet megmutatja az eredményt. A lineáris átmenet iránya,
a sugárirányú átmenet középpontja, fókusza és sugara is beállítható.
A koordináták az elem befoglaló téglalapjához vagy a helyi rajztérhez
viszonyíthatók, és az átmenet ismétlésének módja is választható.
A **Színátmenet megfordítása** tükrözi a színpontok helyét és sorrendjét.
A fedettség a színponttal együtt mozog. Az eredményt a **Színátmenet alkalmazása**
gombbal rögzítheted.

### Színátmenet a vásznon

1. Jelölj ki egy alakzatot, majd válaszd ki a kitöltést vagy a körvonalat.
   Használhatod a meglévő színátmenetet, vagy beállíthatsz egy újat.
   Nyomd meg a **Színátmenet szerkesztése a vásznon** gombot.
2. Lineáris átmenetnél húzd a kezdőpontot vagy a végpontot. A köztük
   lévő vonallal az egész átmenetet elmozdíthatod. A rács és a segédvonalak
   érvényben maradnak. Az **Alt** átmenetileg kikapcsolja az illesztést.
3. Sugárirányú átmenetnél a gyűrűvel együtt mozdul a középpont és a
   fókusz. A kis sárga ponttal külön mozgathatod a fókuszt. A külső és
   belső sugarat húzással vagy számmal állíthatod be. Ha a belső sugár
   nulla, válaszd a **Belső sugár** elemet a fogantyúk listájából.
4. A vonalra duplán kattintva vagy kétszer koppintva új színpontot
   szúrhatsz be. A kezdőszínt és a fedettséget a két szomszédos színpont
   alapján számítja a szerkesztő. A **Színpont hozzáadása** gomb a
   legnagyobb szabad szakasz közepére teszi az új pontot. A színpontok
   a szomszédjukig húzhatók. Egymásra húzva éles színváltást adnak.
   Az egymást fedő pontokat a **Kijelölt színpont** listából választhatod ki.
5. A vásznon a nyílgombokkal finomíthatod a kijelölt fogantyú vagy
   színpont helyét. A **Shift** tízszeres lépésközt ad. A színpontot
   a **Delete** billentyűvel törölheted, ha legalább két pont megmarad.
6. Az előnézetben külön visszavonhatod és megismételheted a lépéseket.
   Az **Escape** húzás közben az aktuális mozdulatot szakítja meg, egyébként
   visszatér a panelen megadott értékekhez. A **Színátmenet alkalmazása**
   egyetlen visszavonható lépésben menti a változtatásokat a képszerkesztőbe.
   Az azonos átmenetet használó többi objektum változatlan marad.

A vásznon egyszerre egy látható, szerkeszthető objektummal dolgozhatsz.
A relatív elhelyezéshez ismert, pozitív szélességű és magasságú befoglaló
téglalap szükséges. Szövegnél és vízszintes vagy függőleges vonalnál
válassz SVG-koordinátákat. A beágyazott SVG-k százalékos értékei a saját
rajzterükhöz igazodnak. A pontok X és Y mezői a vászon koordinátáit
mutatják, a mentés megőrzi az átmenet eredeti mértékegységeit.

### Vágás és maszkolás

Vágáshoz vagy maszkoláshoz jelöld ki a célelemet, majd válaszd ki a
forrásalakzatot a panelen. A **vágógörbe** geometriai határt ad; az
**alfa-maszk** a fedettséget, a **fényességmaszk** a szín világosságát és
fedettségét használja. A maszk területe külön megadható. A vágás és a
maszkolás feloldható, így az elem korábbi megjelenése visszahozható.

### A kontúr szerkesztése a vásznon

1. Jelöld ki a vágott vagy maszkolt objektumot. Nyisd meg a vágás és a
   maszkolás beállításait. Válaszd a **Vágógörbe szerkesztése a vásznon**
   vagy a **Maszk szerkesztése a vásznon** gombot. Több útvonal esetén
   a sorszámok az SVG-ben elfoglalt sorrendet követik.
2. A körvonalat húzva az egész útvonalat áthelyezheted. A csomópontokkal
   az alakját, a fogantyúkkal az ívét változtathatod meg. Az előnézetben
   rögtön látszik, melyik részt takarja el a maszk. A rács és a segédvonalak
   korábbi beállításai érvényesek. Az **Alt** nyomva tartásával átmenetileg
   kikapcsolhatod az illesztést.
3. A listából is kiválaszthatsz egy csomópontot és annak fogantyúját.
   Az X és Y mező a görbe saját koordinátáit mutatja. Az objektum
   befoglaló téglalapjához viszonyított ábrán az 1 a teljes szélességnek
   vagy magasságnak felel meg. A vásznon a nyílgombok egy rajzi egységgel,
   a **Shift** billentyűvel együtt tízzel mozdítják el a kijelölt pontot.
4. A szerkesztés lépéseit külön visszavonhatod és megismételheted.
   A **Kontúr alkalmazása** a teljes módosítást egyetlen visszavonható
   lépésként adja át a képszerkesztőnek. Az **Escape** húzás közben az
   aktuális húzást szakítja meg, egyébként elveti a kontúr módosításait.

A vásznon egy definíción belül legfeljebb 32 közvetlen `path` elem közül
választhatsz. Egy szerkeszthető útvonal legfeljebb 2048 normalizált
SVG-parancsból állhat. A csoportba ágyazott, zárolt, beágyazott stíluslaptól
függő és biztonságosan vissza nem számítható alakzatokat a szerkesztő megőrzi.
A művelethez a definíciónak egy `defs` elemben kell lennie, és az SVG nem
tartalmazhat beágyazott stíluslapot.

Egyetlen útvonal esetén a **Vágógörbe szerkesztése** vagy a
**Maszkgörbe szerkesztése** panelen a görbe SVG-adatait közvetlenül is
átírhatod. A két eltolásmező a görbe saját koordinátáiban mozgatja a határt.
A pozitív X jobbra, a pozitív Y lefelé mutat az elforgatás előtti rajztérben.

A kijelölt cél saját definíciót kap, ezért egy közös SVG-színátmenet vagy
maszk módosítása nem színezi át a rajz többi elemét. A forrásalakzat
megmarad, és külön másolatából készül a vágógörbe vagy maszk.
Ha a forrás alakját később megváltoztatod, alkalmazd újra a műveletet
a friss másolathoz. Az eredeti forrásalakzatot a rétegpanelen külön
elrejtheted. Ezek a műveletek visszavonhatók, a definíciók pedig a mentett
SVG részei maradnak.

## Görbék összekötése, felvágása és párhuzamos körvonala

### Pont kiválasztása a vásznon

Jelölj ki egy útvonalat vagy geometriai alakzatot, majd a **Haladó útvonalműveletek**
között nyisd meg a **Vágás vagy pontbeszúrás a vásznon** nézetet. Kattints a
körvonalra, vagy húzd a jelölőt a kívánt helyre. Nagyítás után is az eredeti
ábra koordinátáit látod. Az illesztés segít a célzásban, az **Alt** átmenetileg
kikapcsolja. A pont mindig a görbén marad.

- Az **Útvonal felvágása** két részre osztja a nyitott görbét. Zárt alakzatnál
  ugyanott lesz az új kezdőpont és végpont. A részeket a létrejött csoportban
  külön is kijelölheted. A nyitott útvonal legelső és legutolsó pontján nincs
  mit kettévágni.
- A **Csomópont beszúrása** egyben hagyja az útvonalat, és kijelöli az új
  csomópontot. Így például egy körvonalakká alakított betű belső ívét is
  módosíthatod a lyukak megőrzésével. Összetett útvonalon a vágáshoz előbb
  válaszd szét az alútvonalakat.
- Az **Útvonalszakasz** listából átfedő vonalaknál is kiválaszthatod a kívánt
  szakaszt. A **Szakaszparaméter (%)** mezőben 0 a szakasz eleje, 100 a vége.
  A 25 érték Bézier-görbén a 0,25 paraméterhez, ellipszisíven a befutott szög
  negyedéhez tartozik. Ez eltérhet az ívhossz negyedétől. Aktív vásznon a
  nyilakkal 1, **Shift** mellett 10, **Alt** mellett 0,1 százalékpontot léphetsz.

Két nyitott útvonal kijelölésekor válaszd az **Összekötés a vásznon** gombot.
A négyzet a kezdőpont, a kör a végpont. Kattints mindkét útvonalon egy-egy
jelre, vagy használd a **Legközelebbi végpontok kiválasztása** gombot.
A szaggatott vonal a tervezett összekötést mutatja. Az egymást fedő pontokat
a két legördülő listában külön is kiválaszthatod.

A **Szerkesztési jelek elrejtése** opcióval ellenőrizd a kitöltést és a
vonalvégeket. Az **Útvonalmódosítás alkalmazása** vagy az aktív vásznon az
**Enter** a kész előnézetet egyetlen visszavonható lépésben rögzíti.
Az **Esc** húzás közben az aktuális mozdulatot vonja vissza, egyébként
az egész előnézetet elveti.

### További útvonalműveletek

- **Végpontok összekötése:** két nyitott útvonal választott kezdő- vagy
  végpontját kapcsolja össze. Szükség esetén megfordítja az útvonal irányát,
  miközben megtartja a Bézier-görbék és ellipszisívek alakját. A két útvonalnak
  azonos csoportban vagy rétegen, egymás melletti rajzolási sorrendben kell
  lennie, egyező festéssel és fedettséggel.
- Az **Útvonal irányának megfordítása** nyitott görbén felcseréli a két
  végpontot. Zárt alakzatnál megőrzi a kezdőpontot és az összes alútvonalat
  megfordítja, így a betűk belső nyílásai megmaradnak.
- **Útvonal bezárása:** összeköti egy nyitott útvonal végét az elejével.
- **Szétvágás a kijelölt csomópontnál:** a kiválasztott csomópontnál bontja meg
  a görbét; az **Alútvonalak szétválasztása** egy összetett útvonal külön
  részeit választja szét. Az utóbbi műveletnél a korábbi belső nyílások
  kitöltődhetnek, mert a körvonalak önálló elemekké válnak.
- **Körvonal átalakítása kitöltött útvonallá:** a vonalvastagságból önállóan
  szerkeszthető alakzatot készít. A vonalvégek, csatlakozások és szaggatás
  is számítanak. A kitöltés és a körvonal megőrzését a művelet ellenőrzi.
- **Külső / belső párhuzamos körvonal:** kitöltött, zárt útvonalakon pozitív
  távolsággal kifelé, negatívval befelé hoz létre párhuzamos körvonalat.
  A csatlakozás alakja és a hegyes sarkok korlátja beállítható;
  a belső nyílások is részt vesznek a műveletben.

Az összekötés és a csomópontnál történő felvágás az eredeti görbeszakaszokkal
dolgozik. A körvonalazás és az eltolt kontúr véges számú egyenes szakasszal
közelíti a görbét; a **Görbeközelítés tűrése** szabályozza ennek pontosságát.
Az eltolás távolsága és a tűrés az útvonal saját koordinátaegységében értendő.
Kisebb tűrés
több csomópontot és nagyobb SVG-t eredményezhet. Ezek külön, megszakítható
helyi feldolgozóban futnak, idő- és összetettségi korlátokkal.
Nem támogatott megjelenítés vagy túl összetett alakzat esetén az előző rajz
megmarad; a szerkesztő nem hagy el csendben egy kitöltést, hivatkozást vagy
effektust az átalakítás kedvéért.

## Bézier-toll és görbére helyezett szöveg

A **Görbe rajzolása** eszközben kattintással sarokpontot, húzással sima
Bézier-csomópontot készíthetsz. A húzás iránya és hossza a két vezérlőfogantyút
állítja be. A **Shift** 45 fokos irányokhoz rögzíti a fogantyú szögét.
Rajzolás közben bármelyik fogantyút újra megfoghatod. A két oldal együtt
mozog. A **Ctrl** vagy macOS-en a **⌘** lenyomásával csak a megfogott
oldalt változtatod. Az első pontra visszamutatva látszik a záró szakasz,
kattintásra pedig bezárul a görbe.

Az **Enter** befejezi a nyitott útvonalat, a **Backspace** eltávolítja az
utolsó még szerkesztett pontot, az **Escape** elveti a folyamatban lévő
rajzolást. A befejezett útvonal csomópontjai a szokásos csomópontszerkesztővel
tovább módosíthatók. A rajz befejezése egyetlen visszavonható lépés.

Szöveg görbére helyezéséhez jelölj ki egy egyszerű SVG-szöveget, majd válaszd
ki a szöveg útvonalát. Beállítható a kezdőpont távolsága vagy százalékos
eltolása és a kezdő-, közép- vagy végpont szerinti igazítás. A felirat
szövegként módosítható marad; a leválasztás visszaállítja a korábbi síkbeli
elhelyezést. A forrásgörbe itt is megmarad, az elhelyezés pedig saját helyi
görbemáson alapul. A görbe későbbi alakváltozását új alkalmazással lehet
átvenni. A **Csatolás fordított irányban** gomb csak a felirat saját
görbéjét fordítja meg. Ilyenkor a kezdőpont távolságát az új irány szerint
kell megadni. Középre helyezett felirathoz válassz 50%-os eltolást és
középre igazítást.

A **Szöveg alapvonalának szerkesztése a vásznon** gombbal közvetlenül
igazíthatod a felirat ívét. A módosítás a kijelölt szöveg saját másolatán
történik. A forrásgörbe és az azonos görbéhez kapcsolt többi felirat
változatlan marad. A görbe irányát is megfordíthatod. A szöveg, az igazítás
és a kezdőpont eltolása megmarad. Leválasztáskor a Stúdióban csatolt felirat
visszakerül az eredeti helyére.

Az összetett, külön pozicionált szövegrészleteket és nem támogatott
szövegeffektusokat az új művelet nem egyszerűsíti le automatikusan.
A görbére illesztett szöveg szerkesztése és a betűk körvonallá alakítása
külön művelet; az utóbbihoz egyszerű, síkban elhelyezett szöveg szükséges.

## Betűformák vektoros átszerkesztése

Jelölj ki egy SVG-feliratot, és kattints az **Aa** ikonra. A **Tipográfia**
panelen a betűméretet pontban is megadhatod. Beállíthatod a betűstílust és a
szóköz méretét. A **Szöveg rögzítése** mezőben kiválaszthatod, hogy a felirat
eleje, közepe vagy vége maradjon a megadott helyen, ha változik a szélessége.

### Betűnkénti elhelyezés

Egyszerű, vízszintes, legfeljebb 256 karakteres feliratnál a nyilakkal vagy
a sorszámozott listából válassz karaktert. A szóközök is kapnak sorszámot.

- A **Térköz előtte** módosítja a kijelölt betű előtti távolságot. Ez a
  következő betűk helyére is hat.
- Az **Alapvonal-eltolás** pozitív értéke megemeli, negatív értéke süllyeszti
  a kiválasztott betűt. A következő betű megtartja a saját alapvonalát.
- A **Karakter forgatása** fokban értendő. Pozitív értékkel az óramutató
  járásával megegyező irányban fordíthatod el a betűt.

A térközt és az eltolást a rajz helyi SVG-egységeiben add meg. Kattints a
**Karakterbeállítások alkalmazása** gombra. A beállítások a karakterek
sorszámához kötődnek, így szövegmódosítás után érdemes ellenőrizni őket.
Az **Összes eltolás és forgatás törlése** az importált `dx`, `dy` és
`rotate` értékeket is eltávolítja. A művelet visszavonható.

### Egy betű átrajzolása és a szöveg visszaállítása

1. A **Betűtípusfájl** mezőben válaszd ki a feliratnak megfelelő statikus
   `.ttf` vagy `.otf` fájlt. Dőlt vagy félkövér felirathoz az adott változat
   fájljára van szükség. A fájl a saját eszközödön marad.
2. Válaszd a **Szöveg körvonallá alakítása** gombot. A betűk külön útvonalak
   lesznek egy csoportban. Megmaradnak a belső nyílások, az egyéni eltolások
   és a forgatások.
3. A **Körvonalazott betűk** panelen kattints a kívánt betűre. A **Csomópontok**
   módban módosíthatod a pontjait és görbéit. A betű el is forgatható,
   tükrözhető vagy színezhető.
4. Ha újra gépelni szeretnél, jelöld ki a betűcsoportot vagy egyik betűjét,
   majd válaszd a **Szerkeszthető szöveg visszaállítása** lehetőséget.
   A **Körvonalak cseréje szövegre** az eredeti feliratot és a körvonalazás
   előtti betűbeállításokat hozza vissza. Az egyedileg átrajzolt kontúrok
   ezzel elvesznek. A művelet visszavonásával visszakapod őket.

A visszaállításhoz a Studio által mentett elhelyezési adatokat tartalmazó,
ép, látható és feloldott betűcsoport szükséges. A szerkesztett rajzot
`.omi` vagy JSON formátumban elmentve később is folytathatod a munkát.

A betűtípusfájl legfeljebb 16 MiB lehet, és minden felhasznált karaktert
tartalmaznia kell. Egyszerre legfeljebb 256 karakter alakítható át.
A változó betűtípusok, az összetett írásrendszerek és az összetett
SVG-szövegelrendezések külön előzetes körvonalazást igényelhetnek.
A görbére írt vagy többféleképpen formázott feliratokhoz a betűnkénti
elhelyezés nem érhető el. A betűformák átrajzolása a grafikát módosítja,
a telepített betűtípus változatlan marad.

## Ábra mentése külön fájlba

Asztali nézetben az **Ábra exportálása** gomb a szerkesztőben látható
változatból készít másolatot. Az eredeti fájl, a kézirat és a kiadvány
nyomdai beállításai változatlanok maradnak. Ha a kéziratba is át szeretnéd
vezetni a módosításokat, külön alkalmazd őket. Előbb fejezd be a folyamatban
lévő rajzolást vagy az effektus előnézetét. A képre helyezett külön
szövegdobozok esetén az önálló export nem érhető el, mert a feliratok
a kézirathoz tartoznak.

| Formátum | Mit tartalmaz a fájl? |
| --- | --- |
| SVG | A szerkesztett vektoros ábrát a vágással, forgatással és színmódosításokkal, a Studio belső szerkesztési attribútumai nélkül. Raszterképet előbb vektorizálni kell. |
| PNG | A látható képet az átlátszóságával. Vektorgrafikánál 36–1200 ppi közötti mintavétel választható. A szélesség és magasság legfeljebb 8192 képpont, a teljes kép legfeljebb 16 millió képpont. Raszteres forrásnál a beállított kimeneti képméret érvényes. |
| PDF | Egy oldalt az ábra méretében, képaláírás nélkül. Raszterképnél a megadott nyomtatási szélesség, vektoros ábránál 96 képpont hüvelykenként a méretezés alapja. A Studio ellenőrzi a visszakapott PDF oldalszámát és méretét. |
| Nyomdai csomag (ZIP) | A PDF/X-4 vagy PDF/X-1a célra készült PDF-et, az ellenőrzési jelentéseket és a nyomdai munkalapot. Mindkét oldal 20–1200 mm lehet. Az ábra körül nincs kifutó vagy nyomdai jel. |

Az SVG és a PNG a saját gépeden készül. A PDF-hez és a nyomdai csomaghoz
a kiválasztott munkaállomás vagy szerver az ábrát és a kimeneti
beállításokat kapja meg. A vektoros adatok megőrizhetik a rejtett
és a vágáson kívüli elemeket. Ha bizalmas részletet vágtál le,
a látható részt PNG-ként oszd meg.

A **Nyomdai csomag** beállításainál kattints az ábra egyik színmintájára.
A felvett festéknél módosíthatod a CMYK-értékeket, a direkt szín nevét és
a felülnyomást. Az RGB-ből becsült értékeket egyeztesd a nyomdával.
A feldolgozó a vektoros RGB-színmegadásokat keresi, így egy színátmenetben,
effektusban vagy képpontként megjelenő színhez nem feltétlenül készül
külön lemez. Az **Előkészítés ellenőrzésre** után nézd át a ténylegesen
jelentett direkt színeket, a hiányzó lemezeket és az ICC-profil azonosítóját.
A szerkezeti és a részleges ellenőrzés eredménye külön jelenik meg a teljes
független PDF/X-ellenőrzéstől. A **Fájl mentése** a már ellenőrzött PDF-et
csomagolja be. A beállítások módosítása után újra el kell készíteni a PDF-et.

## Mentés és közzététel

Az `.omi` munkacsomag megőrzi az eredeti és a szerkesztett képet, valamint a
szerkesztési beállításokat, SVG-nél és vektorizált raszterképnél az elemszinten
szerkesztett rajzot is.
A JSON-munkafájlban a hordozhatósághoz szükséges
képadatok beágyazva maradnak. A natív mentés és a közvetlen JSON-export az
eszközön tárolt képfájlokat is feloldja, mielőtt létrehozza a munkafájlt.

A korábbi, csak képhivatkozást tartalmazó JSON-kéziratok akkor is menthetők,
ha egy még nem szerkesztett kép fájlja éppen nem érhető el. A mentés megőrzi
a hivatkozást és a kép metaadatait; a hiányzó képfájlt nem tudja pótolni.
A szerkesztett képnél az eredetinek és az elfogadott változatnak is
rendelkezésre kell állnia. A sérült képadatok ellenőrzése és a kiadványexport
képfájlokra vonatkozó követelményei továbbra is érvényesek.

A kiadvány képe a jóváhagyott PNG vagy SVG. Az eredeti fájl és a teljes
szerkesztési profil a munkapéldány része; az export az aktuális grafikát
használja. A képaláírás, az alternatív szöveg és a kéziratbeli hivatkozások
megmaradnak.

| Kimenet | SVG kezelése |
| --- | --- |
| OMI és hordozható JSON | Eredeti, szerkesztett SVG és elemszerkesztési állapot |
| HTML, HTML-csomag, EPUB, ODT és JATS-csomag | Ellenőrzött, aktuális SVG |
| DOCX | Natív SVG és PNG-kompatibilitási kép; a Stúdió visszaimportáláskor az SVG-t választja |
| Közvetlen OJS JATS-képküldés | A célcikk által jelzett `omi-svg-static/1` támogatás esetén ellenőrzött, bájtpontosan megőrzött SVG; régebbi célhoz vagy biztonságos, nem támogatott SVG-funkcióhoz helyben készített PNG, jelzett átalakítással |
| OMP önálló vagy fejezethez kötött JATS-korrektúra | Képesség alapján SVG vagy PNG, a pontos kiadványhoz és korrektúrához kötött képkészlettel; a helyi képek átviteléhez JATS-képfogadást támogató OMP-plugin szükséges |
| PDF | A közös kiadványforrás SVG-je kerül a kiválasztott PDF-feldolgozóhoz; az egyes SVG-effektusok végső leképezése a feldolgozótól függ |

A képességfelismerést, a statikus SVG-profilt, az integritási láncot és az
OJS- és OMP-hozzáférésvédelmet a [natív SVG JATS-átadás leírása](native-svg-jats-transfer.hu.md)
részletezi.

A PNG-kompatibilitási kép átlátszó, legfeljebb 8192 képpont oldalhosszú és
16 millió képpontos; a készítés 300 dpi-nek megfelelő méretezést céloz,
a korlátok figyelembevételével. Ez a másolat a régebbi képfogadók számára
készül; az SVG-munkafájl vektoros marad.

**Az SVG körbevágása nem adattörlés.** A kivágáson kívüli alakzatok a
vektoros fájlban megmaradhatnak, és később újra láthatóvá tehetők. A körbevágás
nem alkalmas bizalmas szöveg vagy ábra végleges eltávolítására. Az OMI és JSON
munkapéldány szándékosan az eredeti állapotot is megőrzi.

A PDF-hez a Stúdió az egyszerű, fedő szürkeárnyalatos sRGB fénysűrűségmaszkokat
átlátszósági maszkká alakítja. A fekete fedőalakzat kivágja az alatta fekvő részt.
Ez csak a nyomtatási másolatot érinti: a szerkeszthető SVG, az OMI-csomag és a
webes export eredeti marad. Összetett maszkoknál a feldolgozó az eredeti SVG-t kapja.
Ha fontos az élő átlátszóság, válaszd a PDF/X-4-et; a PDF/X-1a lapítja azt.
A [kimenetenkénti ellenőrzés](testing/pdf-vector-fidelity.hu.md#nyomdai-ellenpróba)
külön méri a vektorokat, a megjelenést és a nyomdai geometria eltérését.

## Támogatás és határok

- PNG, JPEG és nem animált WebP forrás szerkeszthető. A JPEG EXIF-tájolását
  a képszerkesztő figyelembe veszi.
- Statikus, önálló SVG szerkeszthető. A görbék, helyi színátmenetek,
  maszkok, vágógörbék és támogatott statikus stílusok megmaradnak.
  Szkriptek, eseménykezelők, külső betöltések, animációk, DTD-k és idegen
  aktív tartalom nem engedélyezett. Összetett szerkesztői kiterjesztésnél
  használj egyszerű SVG-exportot. A PDF-ábrák a külön importparanccsal
  vehetők át. EPS- és AI-fájlokhoz előbb készíts SVG- vagy PDF-változatot.
- Az SVG-forrás legfeljebb 4 MiB lehet. A szerkesztő a csomópontok, egymásba
  ágyazások, helyi hivatkozások, szűrők és geometriai adatok összetettségét
  is korlátozza. A betűk és geometriai műveletek külön, megszakítható helyi
  feldolgozóban futnak, időkorláttal.
- A forrás legfeljebb 32 MiB és 40 millió képpont lehet. A végleges PNG
  legfeljebb 16 millió képpont, oldalanként 16 384 képpont és 25 MiB lehet.
  Nagyobb képnél a kivágás vagy a kimeneti szélesség csökkentése szükséges.
- A munkafájl az előzményeket is megőrzi, ezért a sok nagy képváltozat
  növeli a méretét. A natív JSON-mentés 256 MiB-os korlátját, illetve az
  OMI-csomag teljes és részenkénti korlátait az export ellenőrzi;
  ezek a forrásképenkénti korlátok mellett is érvényesek.
- Az átlátszóság megmarad; a ferde forgatás üres sarkai átlátszóak.
- A képre helyezett szerkeszthető szövegdobozoknál a geometriai műveletek
  zároltak, hogy a feliratok ne kerüljenek rossz helyre. A színállítások
  továbbra is használhatók. Egyes összetett Word-ábrák saját szerkesztőt igényelnek.
- A kutatási hálózatok szemantikus kapcsolatai a hálózatszerkesztőben
  kezelhetők. A borítók és egyéb kiadványanyagok képei a saját
  felületükön állíthatók.
- A műveletek böngészős RGB-képfeldolgozást használnak. A végleges PNG
  nem őrzi meg automatikusan a forrás ICC-/EXIF-metaadatait, és nem jelent
  független színhelyességi vagy nyomdai megfelelőségi igazolást. Az eredeti
  fájl változatlanul megmarad a munkapéldányban.

## Ellenőrzés fejlesztőknek

Az `image-editing.test.ts` a receptet, méreteket, színműveleteket és
erőforráskorlátokat ellenőrzi. Az `image-editing-portability.test.ts` a mentési,
asset-integritási és kiadványbeli elkülönítést vizsgálja. Az
`e2e/image-editing.spec.ts` tényleges böngészőben ellenőrzi a workert,
a képpontokat, az EXIF-tájolást, a párbeszédablakot, a megszakítást,
a DTP-keretet és a mentés–visszanyitás–export folyamatot.

Az `e2e/raster-workspace.spec.ts` az A4-es lapméretet, a nyomdai csomaghoz
átadott tényleges PNG képpontszámát, a DTP-felbontást, az egymásra
illesztett részleteket és az ötvonalas kivágás vektorizálását vizsgálja.
A nyomdai feldolgozó válaszát a teszt szimulálja. A szkennelt lapoknál
ellenőrzi a szélek felismerését, a visszavonást, a sarokpontok megőrzését
és a részletnézet képpontjainak egyezését az exportált PNG-vel.

A `tests/pdf-vector-import.test.ts` egy helyben előállított PDF-en ellenőrzi
az útvonalakat, a betűkontúrokat, a színátmeneteket és az oldal geometriáját.
Az `e2e/pdf-vector-import.spec.ts` ellenőrzi a lapváltást, az eltérések
elfogadását, a megszakítást, a beszúrást és a szerkesztés utáni újranyitást.

Az `e2e/artwork-export.spec.ts` a letöltött SVG és PNG adatait, a hibás
oldalszám elutasítását és a nyomdai csomag jóváhagyását vizsgálja.
A PDF-feldolgozó válaszait a böngészőteszt szimulálja. A
`server/src/services/pressPdfInspection.test.ts` a nyomdai átalakítóval
ellenőrzi a négy tizedesre kerekített RGB-színek felismerését.

Az SVG- és vektortesztcsomagok külön ellenőrzik a biztonságos SVG-feldolgozást,
a vektoros műveleteket, valódi betűkontúrokat, geometriai kombinációkat,
mentési integritást és a DOCX SVG/PNG-kettős képtárolását. A böngészős SVG-teszt
a ténylegesen kirajzolt képpontokat, a csomópont- és betűszerkesztő felületet,
valamint a visszavonás–mentés–újranyitás–eredeti-visszaállítás folyamatát vizsgálja.

A `raster-vectorization.test.ts` a színpalettát, kontúrokat, belső nyílásokat,
átlátszóságot és összetettségi korlátokat ellenőrzi. A
`raster-vectorization-service.test.ts` a worker válaszának ellenőrzését,
a megszakítást és az időkorlátot vizsgálja. Az
`e2e/raster-vectorization.spec.ts` tényleges böngészőben futtatja a
vektorizálást PNG-, JPEG- és WebP-forráson, valamint a párbeszédablak
előnézet–visszavonás–mentés–újranyitás folyamatát ellenőrzi.

A [PDF-vektorhűségi referencia](testing/pdf-vector-fidelity.hu.md) kilencoldalas,
visszanyitható OMI-kézirattal vizsgálja a valódi böngészős, helyi és nyomdai
PDF-kimenetet. A PDF ténylegesen használt belső objektumait és a kirenderelt
képet külön ellenőrzi. Így a szemre megfelelő, de raszteresedett maszk vagy
színátmenet is kimutatható. A nem futtatott vagy a vizsgálat hatókörén kívüli
ellenőrzés `unverified` eredményt kap; a szerkezeti siker önmagában nem
jelent független PDF/X- vagy nyomdai színhelyességi igazolást.
