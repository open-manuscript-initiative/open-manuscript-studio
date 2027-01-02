# Kódszerkesztő

## Önálló fájl

1. A Stúdió kezdőképernyőjén válaszd a **Kódszerkesztő** gombot. Nyitott kézirat mellett a **Munkaterület → Kódszerkesztő** menüpontból is megnyithatod.
2. Kezdj gépelni, vagy nyiss meg egy helyi szövegfájlt. A fájl kiterjesztése alapján a szerkesztő kiválasztja a nyelvet. A nyelvlistában ezt bármikor módosíthatod.
3. Ellenőrizd a fájlnevet, majd válaszd a **Fájl mentése** gombot. Böngészőben a fájl letöltődik. A Stúdió alkalmazásban a rendszer mentési ablakában választhatsz helyet.

A szerkesztő legfeljebb 2 MiB méretű UTF-8 szövegfájlt nyit meg. Megőrzi a fájl eleji BOM jelölést és az egységes sorvégeket. Vegyes sorvégeknél a mentés egységesít, elsőként a CRLF, majd a CR formátumot választja. A sortördelés kapcsoló csak a képernyőn változtatja meg a hosszú sorok megjelenítését.

A kód szerkesztése helyben történik. Megnyitáskor a kód nem indul el. Az önálló fájlt bezárás előtt mentsd el.

## A szerkesztőfelület

- A fejlécből indíthatod a kód ellenőrzését és helyi futtatását, ha a kiválasztott nyelv támogatja. A **Ctrl+Shift+P** megnyitja a parancspalettát.
- Ha több hely kell a kódnak, válaszd a fejlécben a **Szerkesztőeszközök elrejtése** gombot. A fájlműveletek és a megnyitott fájlok fülei továbbra is elérhetők.
- A bal oldali eszközsávból nyithatod meg például az **Ábra**, a **Munkafüzet** vagy a **Konzol** panelt. Az elérhető eszközök a fájltól és a projekttől függnek. A panelen belül az **Esc** bezárja a panelt, és visszavisz a megnyitó gombra.
- Keskeny képernyőn az eszközsáv és a megnyitott panel a kód fölé kerül. A **Szerkesztési beállítások** alatt találod a behúzást, az automatikus kiegészítési javaslatokat és a mentési beállításokat.
- Az alsó állapotsor **−** és **+** gombjával 12 és 28 képpont között állíthatod a kód betűméretét. A méretre kattintva visszaáll a 15 képpontos alapérték. A beállítás osztott nézetben mindkét fájlra érvényes, és fájlváltáskor is megmarad a szerkesztő bezárásáig.

## Helyi mentés és helyreállítás

A **Helyi automatikus mentés** alapértelmezés szerint be van kapcsolva. A Stúdió 650 ezredmásodperces gépelési szünet után, valamint a lap elrejtésekor megpróbálja elmenteni az aktuális piszkozatokat. A **Helyben mentve** jelzés az eszközön lévő ideiglenes másolatra vonatkozik. A projektfájl, a kézirat és a GitHub tartalma ettől változatlan marad.

1. Váratlan bezárás után ugyanazzal a felhasználóval, ugyanabban a böngészőprofilban nyisd meg ismét a kódszerkesztőt. Projekt esetén nyisd meg ugyanazt a projektet, kéziratba ágyazott kódnál ugyanazt a blokkot.
2. Nyisd le a **Helyi piszkozatok** sort. A dátum és a fájlnevek alapján ellenőrizd a mentést. Az önálló szerkesztőben különösen figyelj a fájlnévre, mert ott az alkalmazás nem ismeri az eredeti lemezútvonalat.
3. A **Piszkozatok helyreállítása** a szöveget, a fájlnevet és a nyelvet hozza vissza. A többi érintett projektfájl külön fülön érhető el. Ellenőrzés után alkalmazd a módosításokat vagy mentsd külön a fájlokat.
4. Ha az eredeti fájlok valamelyike megváltozott, a közös visszaállítás le van tiltva. A mentett szöveget kimásolhatod és kézzel összevetheted a frissebb forrással. A **Másolat törlése** gombbal eltávolíthatod a felajánlott mentést.

A mentés a böngésző vagy az alkalmazás helyi tárhelyén, olvasható szövegként marad meg. A Stúdió felhasználónként és dokumentumonként különíti el a másolatokat. Közös eszközön vagy érzékeny forrásoknál kapcsold ki a helyi mentést. A kikapcsolás az aktuális munkamenet másolatát törli, a korábban felajánlott példányokat külön törölheted. Szabályos bezáráskor, illetve a változtatások elvetésekor az aktuális ideiglenes példány törlődik. A hét napnál régebbi mentések a következő ellenőrzéskor törlődnek. Ha a tárhely megtelt vagy nem elérhető, a szerkesztő figyelmeztet. A legutolsó gépelés, a visszavonási előzmények, a töréspontok és az eredeti fájl bájtszintű formázása elveszhetnek. A tartós mentéshez továbbra is mentsd el a fájlt vagy a projektet.

## Helyi fájlelőzmények

1. A szerkesztett fájlban nyisd meg a **Helyi fájlelőzmények** panelt az óra ikonnal. A **Verzió mentése** gombbal rögzítheted a pillanatnyi szöveget. A kézi mentési pont szabályos bezárás után is megmarad.
2. Szerkeszd tovább a kódot, majd válassz egy mentést a listából. A legújabb áll legfelül. A mínuszjel a mentett példányból elhagyott sort jelöli, a pluszjel a jelenlegi piszkozatba bekerült sort. A szám az adott változat sorszáma. A lenyitható részben a két teljes szöveget is összevetheted. Nagy eltérésnél a Stúdió rövidíti vagy kihagyja a soronkénti listát.
3. A **Visszaállítás piszkozatként** csak az aktív szerkesztő szövegét cseréli ki. A műveletet a **Ctrl+Z** visszavonja. Az eredeti fájl vagy kézirat módosításához mentsd vagy alkalmazd a piszkozatot. A **Verzió törlése** a kijelölt helyi másolatot törli.

Fájlonként legfeljebb 10 különböző szövegváltozat marad meg, egyenként 512 KiB, együtt 1,5 MiB UTF-8 szövegig. A keret beteltekor a legrégebbiek kiesnek. A kézi mentésekre nem vonatkozik a helyreállítási másolatok hétnapos lejárata. A böngésző adatainak törlése a helyi változatokat is eltávolítja.

A verziók és a futtatási profilok az adott felhasználó böngészőprofiljában, olvasható formában maradnak. A projektfájlokat a Stúdió belső azonosítójuk alapján különíti el. Önálló fájlban a fájlnév és a nyelv azonosítja az előzményeket. Két külön mappából megnyitott azonos nevű, azonos nyelvű fájl emiatt közös előzményt használhat. Visszaállítás előtt nézd át a szöveget. Közös eszközön érzékeny adatokról ne készíts helyi másolatot.

## Projektfájlok és szerkesztőfülek

Nyiss meg egy már felvett forrást a Projektben. A fülek bal szélén a **Projektfájlok** gombbal nyithatod meg a mappafát. Válassz egy forrást az új fül megnyitásához. A fülek az útvonalat mutatják. Keskeny kijelzőn oldalra görgetheted a fülsort.

- A ponttal jelölt füleken még nem alkalmazott módosítás van. Fájlváltáskor megmarad a szöveg, a kijelölés, a behúzás és a saját visszavonási előzmény. A fájlváltás megszakítja az egyszeri futtatást és a böngészős hibakeresést. Az interaktív terminál és a konténeres hibakereső tovább fut.
- A helyi futtatás, a projektellenőrzés és a keresés a megnyitott fülek piszkozatait használja. Ha például megváltoztatod a `lib/count.ts` fájlt, a `main.ts` fülön indított program már az új változatot tölti be.
- Ha egy másik fülön is maradt módosítás, válaszd az **Összes piszkozat alkalmazása** gombot. A frissítés a projekt összes érintett kódblokkját együtt módosítja. A kéziratszerkesztőben egy visszavonással helyreállíthatod a korábbi állapotot. Eredmények beillesztéséhez, projektszintű cseréhez vagy átnevezéshez előbb alkalmazd a piszkozatokat.
- A **Fájl mentése** csak az aktív fájlt menti külön az eszközödre. Szabályos bezárás előtt alkalmazd a megőrzendő piszkozatokat. Ha közben társszerző módosította a kéziratot, a Stúdió letiltja az elavult módosítások alkalmazását. A nyitott fülekről kimásolhatod a saját szövegedet, majd a szerkesztő újbóli megnyitásával ellenőrizheted a friss változatot.

### Két fájl szerkesztése egyszerre

1. Nyiss meg egy olyan projektforrást, amely mellett legalább egy másik fájl is van. Válaszd a **Szerkesztő felosztása** gombot. Széles képernyőn egymás mellett, keskeny képernyőn egymás alatt jelenik meg a két fájl.
2. A **Második fájl** listából válaszd ki például a főprogram által importált modult. Mindkét oldalon szerkeszthetsz. A keresés, a **Ctrl+Z**, a **Ctrl+S** és az **Alt+Shift+F** arra az oldalra vonatkozik, ahol éppen gépelsz. A két oldalnak külön visszavonási előzménye van.
3. A felső eszköztár az elsődleges fájlt kezeli. A címsori parancspaletta az utoljára használt panelt követi. Az indítófájlt továbbra is a futtatás melletti listában választhatod ki. Ha a második oldalon szeretnél átnevezni vagy hibát keresni, a **Legyen elsődleges** gombbal cseréld fel a két oldalt.
4. Az **Osztott nézet bezárása** után a második fájl szerkesztőfüle és a piszkozat megmarad. A fájl külön mentése az eszközödre exportál. A kéziratban az **Összes piszkozat alkalmazása** gombbal frissítheted együtt a módosított fájlokat.

A helyi futtatás, az ellenőrzés és a kódkiegészítés a két fájl aktuális tartalmát látja. Például a második oldalon létrehozott Python-függvényt már a projekt módosításainak alkalmazása előtt meghívhatod az első oldalon.

### Gyors navigáció a projektben

A fülsor **Gyors navigáció** gombja háromféle keresést kínál. A találatokat a nyílbillentyűkkel járhatod be. Az **Enter** a kiválasztott helyre ugrik, az **Esc** bezárja a keresőt.

| Nézet | Gyorsbillentyű | Példa |
| --- | --- | --- |
| Ugrás fájlra | Ctrl+P | A `lib calc.py` a két részletet tartalmazó útvonalakat szűri. A `calc.py:12:3` a 12. sor 3. oszlopára ugrik. A `:12` az elsődleges fájl 12. sorát nyitja meg. |
| Fájl szerkezete | Ctrl+Shift+O | Az elsődleges fájl névvel ellátott függvényei, osztályai, metódusai és típusai közül választhatsz. |
| Projekt azonosítói | Ctrl+Alt+O | A `Report.total lib/` az osztály neve és a mappa alapján szűkíti a találatokat. A név melletti útvonal és sorszám segít megkülönböztetni az azonos nevű metódusokat. |

A fájlkereső minden projektforrást lát. A szerkezeti lista a Python-, JavaScript-, TypeScript-, JSX- és TSX-forrásokat dolgozza fel, a két panel és a többi nyitott fül piszkozataival együtt. A kiválasztott név kijelölve jelenik meg az elsődleges szerkesztőben. Ha a második panelen lévő fájlt választod, a két panel helyet cserél.

A **Visszalépés** és az **Előrelépés** gombbal visszajuthatsz egy korábbi ugrás helyére. Ez például az F12-vel megkeresett definíció és a hívás közötti váltáshoz hasznos. A szerkesztő munkamenetenként legfeljebb 60 helyet tart meg. A pozíciók követik a szerkesztéseket. Egy fül bezárásakor a hozzá tartozó helyek törlődnek.

Az elemzés helyben fut, a forráskód végrehajtása nélkül. Legfeljebb 256 fájlt és összesen 4 MiB szöveget vizsgál. Egy 256 KiB-nál nagyobb fájl kimarad a szerkezeti listából. Hiányos kódnál vagy a 4096 azonosítós határ elérésekor figyelmeztetés jelenik meg. A kereső egyszerre az első 100 találatot mutatja, további névrészletekkel szűkítheted a listát.

## Parancspaletta

A **Ctrl+Shift+P** megnyitja a **Parancspalettát**. A kódszerkesztő címsorában lévő gombbal is eléred. Osztott nézetben a fejlécben ellenőrizd a fájl nevét. A parancs az utoljára használt szerkesztőpanelre vonatkozik. A futtatási parancs mellett külön megjelenik a projekt kiválasztott indítófájlja.

1. Írj be névrészleteket vagy egy gyorsbillentyűt. A `rendezes kijelolt` keresés ékezetek nélkül is megtalálja a rendezési műveleteket, ha több sort jelöltél ki.
2. A fel- és lefelé nyíllal válassz a találatok közül. Az **Enter** végrehajtja a kiválasztott parancsot. Érintőképernyőn koppints a találatra.
3. Az **Esc** változtatás nélkül visszavisz a szerkesztőbe. Egy parancs megkeresése önmagában nem futtatja a forrást.

A választék a fájltól, a kijelöléstől és a paneltől függ. A keresés, a megjegyzéssé alakítás, a sorok mozgatása és másolása, valamint a kódsablonok közvetlenül elérhetők az őket támogató panelen. Projektművelethez vagy a másik fájl külön futtatásához használd a **Legyen elsődleges** parancsot.

### Többkurzoros szerkesztés és oszlopkijelölés

- Állj egy szóra, és nyomd meg a **Ctrl+D** billentyűket. Újabb lenyomással hozzáadhatod a következő előfordulást. Egyetlen kijelölésből a **Ctrl+Shift+L** az összes azonos szövegrészt kijelöli az adott fájlban. A szöveges egyezések megjegyzéseket és idézőjeles szövegeket is érinthetnek. Egy programozási azonosító átnevezéséhez használd az **F2** műveletet.
- A **Ctrl+Alt+↑** vagy **Ctrl+Alt+↓** új kurzort helyez el a szomszédos sorban. Az **Alt** billentyűt lenyomva tartva, az egér bal gombjával húzva téglalap alakban jelölhetsz ki szöveget.
- A gépelés minden kijelölést érint. A palettán kis- vagy nagybetűssé alakíthatod a kijelölt részleteket. Az **Esc** több kurzor esetén csak a fő kijelölést tartja meg. Kódsablont egy kurzorral szúrhatsz be.

### Sorok rendezése

Jelölj ki egyetlen összefüggő, többsoros részletet. A palettán növekvő vagy csökkenő sorrendet választhatsz. A rendezés a felület nyelvét követi, és a számokat érték szerint rendezi, így az `adat2` megelőzi az `adat10` sort. Az **Ismétlődő kijelölt sorok törlése** az első előfordulást tartja meg. Az eltérő szóközök és a kis- és nagybetűk számítanak.

A műveletek egész sorokon dolgoznak. Ha a kijelölés a következő sor legelején ér véget, az a sor kimarad. Rendezéshez, az ismétlődő sorok eltávolításához és a kis- vagy nagybetűs átalakításhoz legfeljebb 10 000 sort és 256 KiB szöveget válassz. A **Ctrl+Z** egy lépésben visszavonja a módosítást. Programkód rendezése megváltoztathatja a végrehajtás sorrendjét.

## Kódformázás

Az **Alt+Shift+F** vagy a **Kód formázása** gomb az aktív fájlt formázza. A módosítást egyetlen **Ctrl+Z** visszavonja. A **Formázás mentéskor** alapértelmezés szerint ki van kapcsolva. Fülenként bekapcsolhatod az adott szerkesztési munkamenetre. Ez a külön fájl mentésekor és a kódblokk közvetlen alkalmazásakor is működik. Közös alkalmazáskor minden piszkozat a saját beállítását használja.

Mind a 19 futtatható nyelvi módban formázhatsz. A formázás a saját eszközödön, elkülönített munkaszálon fut. Nem indítja el a forráskódot és nem tölt be projektbővítményeket.

| Nyelv | Formázó |
| --- | --- |
| Python | Ruff |
| JavaScript, TypeScript, JSX, TSX, PHP | Prettier, PHP esetén a hozzá tartozó PHP-bővítménnyel |
| C, C++, Java, C# | clang-format |
| Go, Bash, Lua | Nyelvenként rendre gofmt, shfmt és StyLua |
| SQL | sql-formatter az SQLite által értelmezett szerkezet ellenőrzésével |
| Rust, R, Ruby, Julia, PowerShell | A Stúdió saját formázója a blokkbehúzást és az egyszerű kifejezések szóközeit igazítja. Megőrzi a sortöréseket. |

A beállított behúzás a Go kivételével érvényesül, a gofmt a nyelv szokásos tabulátorait használja. A Prettier a JSON-, CSS-, HTML-, Markdown- és YAML-fájlokat is kezeli. A YAML behúzása mindig szóközös. A Stúdió saját formázója egyes összetett szerkezeteknél, például többsoros szövegeknél, leállhat. A sikeres formázás önmagában nem igazolja, hogy a kód hibátlan.

A formázott fájl és a bemenet legfeljebb 256 KiB lehet. Sikertelen formázáskor a piszkozat megmarad, és a csoportos mentés is megáll. A félkész forrást a mentéskori formázás kikapcsolásával mentheted el.

## Kódkiegészítés és navigáció

Az **Automatikus javaslatok** alapértelmezés szerint be van kapcsolva. A Stúdió rövid gépelési szünet után felajánlja az illeszkedő neveket. A programnyelveknél a projektből származó javaslatokat a név első két karaktere vagy a tagelérő pont után keresi. A nyílbillentyűkkel választhatsz, az **Enter** beilleszti a javaslatot, az **Esc** bezárja a listát. A beállítás mindkét szerkesztőoldalra érvényes az aktuális munkamenetben.

A kapcsoló kikapcsolása után is kérhetsz kézi kiegészítést. A **Kódkiegészítés** gombbal vagy a **Ctrl+Space** billentyűkkel kérhetsz javaslatot a kurzornál. A javaslatokat a szerkesztő a saját eszközödön állítja össze. A nyelvtől függően a fájlban szereplő szavak, nyelvi elemek és kódrészletek közül választhatsz. JavaScript, TypeScript, JSX és TSX esetén a típusok és a projektből importált elemek is segítik a kiegészítést.

**HTML és CSS** esetén a fájlnév is látszik a projektből származó javaslat mellett. Ha az oldalhoz kapcsolt stíluslapban szerepel a `.cikk-cim` szelektor, a `class="kiemelt ci"` értékben a `ci` után választhatod a `cikk-cim` nevet. A `kiemelt` megmarad. Fordítva is működik, a CSS-ben a `.` vagy a `#` után a kapcsolódó HTML-fájlok osztályai és azonosítói közül választhatsz. Üres értéknél használd a **Ctrl+Space** billentyűket.

A szerkesztő a `<style>` blokkokat és a helyi `<link rel="stylesheet">` hivatkozásokat is figyeli, az egymásba ágyazott `@import` utasításokat is követi. A `var(` után a CSS-változók nevét a `style` attribútumban is kiegészíti. A `href="#…"`, `for` és több ARIA-attribútum értékénél az oldal saját azonosítóit kínálja fel. Helyi oldalra, stíluslapra és szkriptre mutató hivatkozásnál relatív fájlnevet javasol. Az **F12** a definíciókat vagy a hivatkozott fájlt mutatja, a **Shift+F12** a használati helyeket. A keresés a projekt forrásszövegére támaszkodik. A külső címeket nem tölti le, a JavaScript futása közben létrehozott neveket és a CSS-szabályok tényleges érvényesülését nem vizsgálja.

Ha például a `math.ts` egy számot visszaadó `sum` függvényt exportál, a `main.ts` fájlban az import után a `sum(2).toF` végén kérj kiegészítést. A listából kiválaszthatod a `toFixed` metódust.

Pythonban az elemző a projektben megadott importokat és álneveket, a függvények helyi neveit, az egyszerű típusjelöléseket és az osztályok közvetlenül megadott tagjait követi. Ha például a `lib.py` fájlban a `Report` osztálynak van egy `amount` metódusa, a `from lib import Report as R` és az `r = R()` sorok után az `r.am` végén a **Ctrl+Space** felajánlja az `amount` nevet. Az elemző a füleken lévő piszkozatokat is figyelembe veszi. A kódot nem futtatja. Külső csomagok, öröklés, dinamikus mezők és összetett típusok esetén hiányozhatnak találatok.

Projektforrásban állj a függvény vagy változó nevére. Az **Ugrás a definícióhoz** (F12) megmutatja a deklaráció helyét. A **Hivatkozások keresése** (Shift+F12) az azonosító használati helyeit listázza. A találatot kiválasztva a szerkesztő megnyitja a fájlt és kijelöli a megfelelő részletet. Python-, JavaScript-, TypeScript-, JSX- és TSX-projektfájlokban mindkét parancs közvetlenül a böngészőben működik. A fájlváltás megőrzi a piszkozatot. A Stúdió csak a projekten belüli helyeket mutatja. A típusvizsgálat fájlonkénti korlátja 256 KiB.

A többi futtatható nyelvnél párosítsd a **Helyi eszközök** panelen a frissített eszközkészletet, majd jelöld be a kereséshez szükséges társított fájlokat. A korábbi telepítést a konténerkép újraépítésével, a helyi híd újraindításával és új párosítással frissítheted. A párosításkor a helyi híd a konténerkép SHA-256 azonosítóját rögzíti a munkamenetre; újraépítés után indítsd újra a hidat, majd párosítsd újra. A kapcsolt táblázat- és diagrameredmények futási rekordja ezt az azonosítót őrzi. A korábbi, csak képcímkét tartalmazó rekordok olvashatók és szerkeszthetők maradnak, de az azonosított futtatókörnyezet hiánya miatt elavultként jelennek meg. Az azonosító nem aláírás vagy tanúsítás. Az **F12** egyetlen definíciónál rögtön odaugrik, több lehetséges cél esetén listát mutat. A **Shift+F12** a nyelvi szerver által felismert használati helyeket keresi. A panel **Hivatkozások a kijelölt fájlokban** gombjával külön is kérheted a helyi szerver eredményét.

A listában a fájlnév, a sor, az oszlop és egy rövid kódrészlet látható. A keresés az aktuális piszkozatot és a kijelölt fájlokat használja, a program futtatása nélkül. Szerkesztés vagy a fájlkijelölés módosítása után indíts új keresést. Legfeljebb 128 találat jelenik meg. Hiányzó függőségek, dinamikus hívások és többértelmű nevek esetén a lista hiányos lehet. A külső nyelvi szerverek képességei és az általuk indexelt fájlok köre eltérhet.

### Függvényparaméterek és dokumentáció

Az **Automatikus javaslatok** bekapcsolásával mind a 19 futtatható nyelvi módban megjelenhet a paramétersúgó. A függvénynév után írj nyitó zárójelet, Bash- és PowerShell-parancsok után szóközt. Rövid szünet után a szerkesztő kiemeli az aktuális paramétert, és megmutatja a hozzáférhető dokumentációt. A **Ctrl+Shift+Space** akkor is megnyitja a súgót, ha kikapcsoltad az automatikus javaslatokat. Az **Esc** bezárja.

Ha egy függvény többféle paraméterezéssel is hívható, a súgó tetején láthatod az aktuális változat sorszámát. A nyílgombokkal vagy az **Alt+PageUp** és **Alt+PageDown** billentyűkkel legfeljebb 12 változat között válthatsz. Gépeléskor a szerkesztő újraértékeli a hívást.

Meglévő kód olvasásakor vidd az egérmutatót a hívott függvény nevére, vagy állj a névre, és nyomd meg a **Ctrl+F1** billentyűket. Ez mind a 19 futtatható módban működik, kikapcsolt automatikus javaslatok mellett is. A súgóban a paraméterlista mellett az elérhető leírás és az azonosított deklaráció helye is megjelenhet, például `calc.py:1`. A beépített függvényekhez és a nem egyértelmű találatokhoz nem mindig tartozik forráshely.

A `round(sum(values), 2)` kifejezésben állj a `sum` névre. A **Ctrl+F1** a `sum` leírását kéri, a **Ctrl+Shift+Space** pedig a külső `round` hívás aktuális paraméterét mutatja. Próbáld ki R nyelvi módban.

A súgó az eszközödön dolgozik, a kód futtatása és a helyi híd indítása nélkül. A JavaScript, JSX, TypeScript és TSX hívásait a TypeScript nyelvi szolgáltatása elemzi. A Python-elemző a dokumentációs szövegeket és az `@overload` deklarációkat is olvassa. A többi módban a szerkesztő a kijelölt projektforrásokban keres deklarációkat és hozzájuk tartozó megjegyzéseket. A Ruby és a Lua esetén a YARD, illetve a LuaLS `@overload` megjegyzéseit is felismeri. Néhány gyakori könyvtári függvényhez beépített leírás is van. Azonos nevű függvények, makrók és futás közben létrehozott metódusok esetén a lista hiányos lehet, vagy másik változat kerülhet előre.

Próbáld ki az alábbi függvényt egy `calc.py` fájlban.

```python
def combine(first: int, second: int = 0) -> int:
    """Visszaadja a két szám összegét."""
    return first + second
```

A `main.py` fájlban írd be az `import calc` sort, majd a következő sorban kezdd el begépelni a `calc.com` kifejezést. Válaszd ki a `combine` nevet, nyiss zárójelet, majd írj be egy számot és egy vesszőt. A kiemelés a `second` paraméterre lép.

### Automatikus import és gyorsjavítások

Mind a 19 módban kérhetsz importot a projekt többi forrásából. Írd be a név legalább két karakterét, majd válaszd ki azt a javaslatot, amely mellett látod a beillesztendő sort. Kikapcsolt automatikus javaslatoknál nyomd meg a **Ctrl+Space** billentyűket. Például Pythonban az `incr` beírásakor az `increase` mellett megjelenhet a `from calc import increase` sor. A szerkesztő a nevet és az importot együtt szúrja be. Egyetlen **Ctrl+Z** mindkettőt visszavonja.

| Nyelv | Mit ajánl fel a szerkesztő? |
| --- | --- |
| Python, JavaScript, TypeScript, JSX, TSX | A helyi modulból elérhető név importját. |
| C, C++ | A függvényt deklaráló projektfejlécet az `#include` sorral. |
| Java, C# | Nyilvános típushoz vagy statikus metódushoz tartozó `import` vagy `using` sort. |
| Go | A projekt alkönyvtárában lévő csomagot a `go.mod` modulnevével, ennek hiányában a Stúdió `studio` modulnevével. A függvény neve elé bekerülhet a csomagnév is, például `calc.Increase`. |
| Rust | Azonos könyvtárban lévő modul nyilvános nevét a `use` és szükség esetén a `mod` sorral. |
| PHP, Ruby, Julia | PHP-forráshoz `require_once`, Rubyhoz `require_relative`, Juliához `include` utasítást. |
| Bash, R, PowerShell | A helyi fájl betöltését a `source` utasítással, PowerShellben ponttal és a szkript útvonalával. |
| Lua | A modul által visszaadott tábla vagy annak egyik mezője a `require` hívással válik elérhetővé. |
| SQL | Táblára vagy nézetre hivatkozásnál a Stúdió `-- omi:include` sorát. Ez a Stúdió futtatójának szól. |

C, C++, Java, C#, Go és Rust esetén néhány gyakori szabványkönyvtári név önálló fájlban is elérhető. Például a C nyelvű `printf` mellé kérheted a `#include <stdio.h>` sort.

**Ha több fájlban is szerepel ugyanaz a név**, gépelés közben a szerkesztő nem választ forrást. Írd be a teljes nevet, állj rá a kurzorral, majd nyomd meg a **Ctrl+.** billentyűket. A panelen a fájl útvonala mellett láthatod az importot. Ha például a `first/calc.py` és a `second/calc.py` is tartalmaz `increase` függvényt, a másodikra kattintva a `from second.calc import increase` sort kapod. Azonos elérési út vagy egymástól megkülönböztethetetlen deklarációk esetén kézzel kell pontosítanod a forrást.

#### Meglévő importok és álnevek

Mind a 19 módban bővíthető a fájl elején felismert importblokk. A szerkesztő a meglévő névlistába illeszti az új nevet, vagy külön sorral egészíti ki a betöltési utasításokat. Megőrzi a korábbi sorrendet. A javaslat kiválasztása előtt nézd meg a beillesztendő sort vagy a név mellett látható helyettesítést.

| Nyelv | Hogyan használja a szerkesztő a meglévő neveket? |
| --- | --- |
| Python, JavaScript, TypeScript, JSX, TSX, Go | Megőrzi az importált modul vagy név álnevét. Pythonban az `import calc as ops` után az `increase` kiegészítése `ops.increase` lehet. Go nyelven a ponttal vagy aláhúzással importált csomagokra nem javasol új hivatkozást. |
| C, C++ | A fejléc betöltése után felismeri az egyszerű `#define inc increase` névhelyettesítést. C++-ban a `namespace ops = calc;` alapján a `calc` névtér függvényére `ops::increase` alakban hivatkozhatsz. |
| Java | A Java nem támogat importálnevet. Ha a `Calc` osztályt már importáltad, a szerkesztő a statikus metódushoz a `Calc.increase` alakot kínálja. |
| C# | A névtér és az osztály `using` álnevét is felismeri. A `using Ops = Lib.Calc;` után az `Ops.Increase` alakot ajánlja. |
| Rust | A `use calc::{keep as k};` csoportba új név kerülhet. A már meglévő `as` álnevet a hivatkozásban is felhasználhatod. |
| PHP, Julia | A már betöltött modulhoz tartozó egyszerű `use function`, `use`, illetve `using` és `import` névlisták és álnevek használhatók. |
| Bash, PowerShell | Bashben a `shopt -s expand_aliases` után érvényes egyszerű parancsálneveket kezeli. PowerShellben a `Set-Alias` és a `New-Alias` közvetlen névpárjait ismeri fel. |
| Ruby, R | A betöltött függvényhez a Ruby `alias inc increase` vagy az R `inc <- increase` alakját is használhatod. Az R helyi futtatója is kezeli a projektfüggvények ilyen álneveit. |
| Lua | A `local ops = require("calc")` után az `ops.increase` alakot vagy a már külön néven elmentett mezőt javasolja. |
| SQL | Az új `omi:include` sor a meglévők után kerül. Egy egyszerű lekérdezésben a `FROM books AS b` mellett a `books.id` hivatkozást a **Ctrl+.** segítségével `b.id` alakra javíthatod. |

Az elemzés a betöltési blokk egyszerű, statikusan azonosítható alakjait ismeri fel. Feltételes betöltés, dinamikus útvonal, összetett névtér vagy elfedett álnév esetén szükség lehet kézi szerkesztésre. SQL-ben az álnév az adott lekérdezéshez tartozik, másik utasításra nem alkalmazható.

A JavaScript nyelvcsaládban az átnevezett exportok nyilvános neve és a névvel ellátott alapértelmezett függvények és osztályok is megjelenhetnek. A `vendor/` alatti JavaScript-csomagokból a szerkesztő az `omi.lock.json` fájlban rögzített verzió egyértelmű belépési pontját használja.

A javaslatok keresése nem telepít csomagot és nem futtatja a forrást. Futtatás előtt ellenőrizd a kiválasztott fájlt is, mert betöltéskor a benne lévő utasítások végrehajtódhatnak.

A már begépelt névre állva a **Ctrl+.** vagy a villanykörte gomb megnyitja a **Gyorsjavítás és refaktorálás** panelt. Kattints a javasolt módosításra. A szerkesztő például hiányzó importot, Pythonban blokkot nyitó kettőspontot, Lua esetén a fájl végén egy hiányzó zárójelet is beilleszthet. Az elérhető javítások a nyelvtől és a kurzor helyétől függenek. A módosítás a piszkozatba kerül.

### Paraméterek átrendezése, importok és nem használt nevek

Pythonban és a JavaScript nyelvcsaládban a **Ctrl+.** megnyitja a **Gyorsjavítás és refaktorálás** panelt.

- **Paraméterek átrendezése** – Állj egy modulszintű függvény nevére. Írd be a neveket a kívánt sorrendben, vesszővel elválasztva. Ha a `def kulonbseg(x, y)` fejlécben `y, x` sorrendet kérsz, a `kulonbseg(45, 3)` hívásból `kulonbseg(3, 45)` lesz. A függvény törzsében a nevek megmaradnak.
- **Paraméter hozzáadása vagy törlése** – Az új sorrend végére írt `szorzo=1` új paramétert ad a fejléchez, a felismert hívásokhoz pedig hozzáadja az `1` értéket. A függvény törzsében nem használt paraméter törlését a neve elé írt mínuszjellel kérheted, például `x, -y`. Minden régi nevet pontosan egyszer adj meg.
- **Importok rendezése** – A szerkesztő csoportonként rendezi az egymás melletti, egysoros importokat. Az üres és a megjegyzéses sorok elválasztják a csoportokat. A sorrend módosítása megváltoztathatja a modulok betöltésének hatását, ezért nézd át az előnézetet.
- **Nem használt kód keresése** – A szerkesztő felsorolja az aktív fájlban azokat a deklarációkat, amelyek nevét csak egyszer találta a projekt forrásaiban. A találatra kattintva a névhez ugorhatsz. A keresés szöveges előfordulásokat számol, így megjegyzések és más, azonos nevű változók is elfedhetnek találatot. Automatikus törlés nincs.

A paramétermódosítás az egyszerű paraméterlistákat és a közvetlen, pozíció szerinti hívásokat kezeli. Összetett argumentum, név szerinti hívás vagy bizonytalan használat esetén elmaradhat a javaslat. A többfájlos módosítás előtt alkalmazd a piszkozatokat. Ellenőrizd a felsorolt fájlokat, a megváltozó hívásokat és az elavuló eredményeket, majd válaszd a **Refaktorálás alkalmazása** gombot. A projekten kívüli és a dinamikusan felépített hívásokat külön ellenőrizd.

### Kifejezés kiemelése és függvény áthelyezése

1. Jelöld ki például a `return n + 1` sorban az `n + 1` kifejezést. Egyetlen sorban megadott, teljes visszatérési kifejezést vagy egyszerű értékadás jobb oldalát válaszd ki.
2. Nyomd meg a **Ctrl+.** billentyűket, majd válaszd a **Változó kiemelése** vagy a **Függvény kiemelése** gombot. Adj meg egy még nem használt nevet. A helyi függvény a környező hatókör változóit használja.
3. Nézd át a beszúrást és a cserét, majd válaszd a **Refaktorálás alkalmazása** gombot. A módosítást egyetlen visszavonással törölheted.

A **Függvény áthelyezése** művelethez előbb alkalmazd a nyitott piszkozatokat. Vidd a kurzort egy önálló, modulszintű függvénybe, és válassz egy azonos nyelvű, import nélküli projektfájlt. Az előnézet megmutatja a forrás- és célfájl változásait, valamint az érintett eredmények számát. Az eredeti modul importálja a függvényt, a névvel exportált JavaScript- és TypeScript-függvényt újra exportálja. A két fájl módosítása együtt vonható vissza a kéziratban.

Az eszköz bizonytalan hatókör, külső változó, névütközés vagy nem támogatott szerkezet esetén kihagyhatja a javaslatot. Ellenőrizd a modulok betöltési sorrendjét és mellékhatásait, majd futtasd a projektteszteket. Az előnézet nem indítja el a kódot.

### Azonosító szemantikus átnevezése

Az átnevezés mind a 19 futtatható nyelvi módban elérhető a projekt mentett forrásain. A Python, a JavaScript, a TypeScript, a JSX és a TSX elemzése közvetlenül a böngészőben működik.

C, C++, C#, Java, Go, Rust, Bash, PHP, Ruby, PowerShell, Julia, R, Lua és SQL esetén előbb frissítsd és párosítsd a **Helyi eszközök** panelen a helyi eszközkészletet. Jelöld be az összes érintett forrást, a fejléceket és a szükséges függőségeket is. A ki nem jelölt fájlok kimaradnak az ellenőrzésből és az átnevezésből. A **Ctrl+Space** kiegészítést ehhez nem kell bekapcsolni.

1. A mentett projektforrásban állj egy változó, függvény vagy más azonosító nevére. Nyomd meg az **F2** billentyűt, vagy válaszd az **Azonosító átnevezése** gombot.
2. Írd be az új azonosítót, majd válaszd az **Átnevezés előnézete** lehetőséget. Ellenőrizd az érintett sorokat, fájlokat és az elavuló eredmények számát.
3. Az **Azonosító átnevezésének alkalmazása** gomb egyben frissíti az összetartozó előfordulásokat. A teljes módosítás egy lépésben visszavonható a kéziratban.

A helyi előnézetben kinyithatod a kijelölt fájlok listáját. Például a `main.ps1` fájlban állj a `Get-Total` hívásra, jelöld be a függvényt tartalmazó `calc.ps1` fájlt, majd nyomd meg az **F2**-t. Az új név legyen `Get-Amount`. Az előnézetben ellenőrizd a függvény fejléce és a hívás módosítását is. Ha megváltoztatod a kijelölést vagy a forrást, indíts új előnézetet.

A helyi eszköz egy ideiglenes másolaton újra feloldja a módosított nevet. Legfeljebb 128 előfordulást enged egyben átnevezni. Elutasítja a fájlműveletet, a külső függőség módosítását és az eltérő visszaellenőrzési eredményt. Bizonytalan névfeloldás, az új név meglévő előfordulása vagy hibás forrás miatt egyébként helyes átnevezést is elutasíthat. A dinamikusan összeállított neveket és a kijelölésen kívüli hívásokat külön ellenőrizd.

A JavaScript és a TypeScript típusellenőrzője megkülönbözteti az eltérő hatókörű, azonos nevű változókat, követi az importokat és megőrzi az átnevezett exporthoz tartozó helyi álnevet. Például a `count` export átnevezésekor az `import {count as size}` alakból `import {total as size}` lesz. A megjegyzések és a szövegben szereplő példák kimaradnak. Dinamikusan összeállított neveket külön ellenőrizz.

Pythonban az eredeti név és a helyi álnév külön átnevezhető. Ha a `from calc import combine as add` sorban a `combine` nevet módosítod, a definíció és a hozzá tartozó importok, illetve a `calc.combine` alakú hivatkozások is frissülnek. Az `add` álnév és annak hívásai változatlanok maradnak. Ha az `add` néven nyomsz **F2**-t, az álnév és az ahhoz kötött használatok változnak. Egy paraméter átnevezésekor a felismert név szerinti argumentumok is követik a módosítást.

A Python-elemzés statikus. Szintaktikai hiba, csillagos import, nem egyértelmű névfeloldás vagy nem támogatott hatókör esetén az előnézet leállhat. Ilyen például a `global`, a `nonlocal`, a lambda vagy a listakifejezés saját hatóköre. A szöveges kulcsok, a futás közben létrehozott attribútumok és a projekten kívüli használatok ellenőrzése a szerző feladata.

A böngészőben elemzett öt nyelvi módnál a Stúdió visszaellenőrzi a javasolt változatban a hivatkozásokat. Névütközés, érvénytelen név, hiányos vizsgálat vagy 300-nál több érintett hely esetén nem kínál részleges átnevezést.

## Kódsablonok és saját gyorsparancsok

A **Kódsablonok** panelen a fájl nyelvéhez tartozó sablonok közül választhatsz. A **Sablon beszúrása** az elsődleges szerkesztőben a kijelölést cseréli le, üres kijelölésnél a kurzorhoz ír. Pythonban például írd be az `fn` parancsot, majd nyomd meg a **Ctrl+Alt+Szóköz** billentyűket. A függvény nevének megadása után a **Tab** visz a paraméterhez, majd a törzshöz. A beszúrás visszavonható, és önmagában nem futtatja a kódot.

1. Válaszd az **Új kódsablon** lehetőséget. A **Gyorsparancs** mezőbe írj egyedi azonosítót, például `osszeg`.
2. A **Sablonszöveg** mezőbe írd be a `print(#{1:x} + #{2:y})` sort. A számok a mezők sorrendjét, az `x` és az `y` a kezdőértékeket jelölik.
3. Kattints a **Sablon mentése** gombra. A szerkesztőben írd be az `osszeg` parancsot, majd használd a fenti billentyűkombinációt. A panelen a mentett sablont később módosíthatod vagy törölheted.

Osztott nézetben mindkét panelen használhatod a **Ctrl+Alt+Szóköz** billentyűket. A parancspalettán a **Sablon beszúrása** kifejezéssel vagy a gyorsparancs nevével megkeresheted az adott fájl nyelvéhez tartozó sablonokat. Saját sablont az elsődleges panelen kezelhetsz.

A parancs legfeljebb 32 karakteres azonosító. Egy sablon legfeljebb 4096 karaktert és 32 mezőt tartalmazhat. A Stúdió felhasználónként és programnyelvenként legfeljebb 32 saját sablont tárol az eszközön, olvasható formában. A sablonokat más projektben is eléred ugyanazon a böngészőprofilon belül. Ne ments beléjük jelszót vagy hozzáférési kulcsot.

## Keresés és csere a projektben

1. Nyiss meg egy már felvett projektforrást. A **Keresés a projektben** gomb vagy a **Ctrl+Shift+F** megnyitja a keresőt. Az egysoros kijelölést átveszi keresett szövegként. A **Ctrl+F** továbbra is az aktuális fájlban keres.
2. Szükség szerint kapcsold be a **Teljes szó** vagy a **Kis- és nagybetűk megkülönböztetése** beállítást. A találatok megadják az útvonalat, a sort és az oszlopot. A találatra kattintva folytathatod a keresést a másik fájlban. Az összes piszkozat szövege kereshető. Másik fájlban lévő találatra mentés nélkül is ugorhatsz. Csere előtt alkalmazd az összes piszkozatot.
3. Válaszd a **Csere előnézete** lehetőséget. Írd be a csere szövegét. Az üres mező a kijelölt szövegrészek törlését jelenti. Ellenőrizd a találatonkénti előnézetet és az elavuló eredmények számát. A **Minden találat kijelölése** kapcsolóval egyszerre törölheted a kijelöléseket, majd egyenként kiválaszthatod a módosítandó helyeket.
4. A **Kijelölt cserék alkalmazása** egy műveletben frissíti a projekt forrásait. A kéziratszerkesztőben egyetlen visszavonással helyreállíthatod a korábbi állapotot. Ha közben a dokumentum megváltozott, nyisd meg újra a szerkesztőt. A csere nem futtatja a kódot, és nem ír a GitHubra.

A **Reguláris kifejezés** kapcsolóval névvel vagy számmal hivatkozhatsz a találat részeire. Például a `(?<nev>adat)_(\d+)` minta és a `$<nev>[$2]` csere az `adat_42` szövegből `adat[42]` alakot készít. A `$&` a teljes egyezést, a `$$` egy dollárjelet ír be. A `^` mintával minden sor elejére szúrhatsz szöveget. A mintát határoló perjelek nélkül add meg. Legfeljebb 256 karakteres mintát, 32 rögzítőcsoportot és találatonként 1024 karakteres cserét használhatsz. A keresés külön munkaszálon fut. Ha 1,5 másodperc alatt nem készül el, szűkítsd a mintát.

Alapértelmezésben a keresés szó szerinti. Mindkét módban a megjegyzések és a szövegliterálok is számítanak. A rejtett források részt vesznek a keresésben, a futtatási kimenetek és a kézirat folyószövege kimaradnak. A teljes projekt határa 256 forrás és 4 MiB. A lista legfeljebb 300 találatot mutat. Ennél több találat esetén csere előtt szűkítsd a keresést.

## Automatikus kódellenőrzés

Válassz programnyelvet, vagy nyiss meg egy ismert kiterjesztésű fájlt. Az ellenőrzés alapértelmezés szerint be van kapcsolva az önálló szerkesztőben, a kéziratból megnyitott kódblokkban és a Projekt forrásainál is. A Stúdió 450 ezredmásodpercnyi gépelési szünet után a saját eszközödön elemzi a szöveget. A kódot nem futtatja, és nem küldi szerverre.

1. A piros jelzés hibát, a sárga figyelmeztetést mutat. Vidd az egeret a jelölés fölé, vagy nyisd meg a **Kódellenőrzés** panelt. Az eszköztárban a jel mellett a találatok száma látható.
2. Kattints a lista egyik sorára a kérdéses rész kijelöléséhez. A `2:11` a második sor tizenegyedik oszlopát jelenti. Az **F8** a következő, a **Shift+F8** az előző találathoz lép.
3. Javításkor a régi jelzések eltűnnek, és az új szöveghez frissülnek. A panelen kikapcsolhatod az **Automatikus ellenőrzés** beállítást a szerkesztő bezárásáig. Az **Ellenőrzés most** gomb ilyenkor is használható.

Például a `SELECT FROM telepulesek` lekérdezésnél a Stúdió jelzi, hogy hiányzik a lekérdezett oszlop. Ha beírod a `SELECT nev FROM telepulesek` utasítást, a szintaktikai jelzés eltűnik. A tábla és az oszlop létezése csak futtatáskor derül ki.

**Szintaktikai ellenőrzés** érhető el Python, JavaScript, TypeScript, JSX, TSX, SQL, Lua, JSON, XML, HTML, CSS, PHP, YAML, C, C++, Java, Go és Rust nyelven. Az R-ellenőrző a helyi statisztikai futtató által támogatott részhalmaz nyelvtanát vizsgálja. A C és a C++ közös nyelvtant használ. Az SQL-elemző a SQLite szintaxisát vizsgálja, amely verziónként eltérhet. A Lua-ellenőrző 5.3-as nyelvtant használ, így az 5.4-es futtató által elfogadott attribútumokat hibának jelölheti.

**Alapellenőrzés** esetén a Stúdió az összefésülés után bent maradt ütközésjelölőkre és a rejtett írásirány-vezérlő karakterekre figyelmeztet. Ez a többi kódnyelvnél is működik. Egyszerű szövegnél csak a Projekt fájljai között fut alapellenőrzés.

Az ellenőrzés fájlonként legfeljebb 256 KiB UTF-8 szöveget vizsgál, és fájlonként legfeljebb 50 találatot mutat. A szintaktikai és a típusellenőrzés külön-külön legfeljebb öt másodpercig futhat. Ha valamelyik elemző nem érhető el, lejár az idő vagy a fájl túl nagy, a panel ezt külön jelzi. A félkész kód is menthető és beilleszthető. A jelölések kizárólag a szerkesztőben láthatók, a forrásfájlba és a kéziratba nem kerülnek bele.

### Típusok és logikai hibák

A **Típusellenőrzés · Python** alapértelmezés szerint aktív. Az ellenőrző az egyszerű beépített típusokat, a típusjelöléseket, a felismert visszatérési típusokat, valamint a helyi importokkal és álnevekkel elért függvények paramétereit vizsgálja. Jelzi az eltérő értékadást, visszatérési típust és argumentumtípust, továbbá az egyszerű hívások hiányzó, váratlan vagy ismételt argumentumait.

Például az `ev: int = "1720"` sorban az ellenőrző `str → int` eltérést jelez. A hiba mellett felajánlott javításra kattintva az érték számmá alakítható. A kezdő nullás azonosítóknál, például a `"001"` szövegnél nem ajánl automatikus átalakítást.

Az elemző az egyszerű uniókat (`int | None`, `Optional[int]`, `Union[int, str]`) és a típusjelölt paraméterek alapértékeit is ellenőrzi. A közvetlenül megadott listák, halmazok, szótárak és tuple értékek elemeit összeveti az egyszerű típusjelölésekkel. Például az `adat: dict[str, int] = {"év": "1700"}` sorban az idézőjeles évszámot jelzi. A többszörösen beágyazott típusokat, a futás közben bővülő gyűjteményeket, a dinamikusan létrejövő értékeket, a dekorátorok hatásait és a külső csomagokat nem ellenőrzi teljes körűen. A bizonytalan következtetéseket kihagyhatja.

A **Kódellenőrzés** panelen a **Típusellenőrzés** TypeScript és TSX esetén alapból aktív. JavaScript és JSX esetén külön bekapcsolhatod, ilyenkor az ellenőrző a JSDoc típusjelöléseket is figyelembe veszi. A két nyelvpár beállítását a szerkesztő bezárásáig külön kezeli.

Ha például TypeScriptben azt írod, hogy `const ev: number = "1720"`, a Stúdió jelzi, hogy szöveget adtál meg szám helyett. A rövid magyarázat mellett a TypeScript hibakódja (TS2322) és a fordító angol nyelvű üzenete is megjelenik. Az idézőjelek törlése után a jelzés eltűnik.

Önálló fájlban és a Projekten kívüli kódblokkokban az ellenőrző csak az aktuális forrást látja. Az ES2022 szabványos típusait, a Stúdió helyi futtatójának kimeneti függvényeit és általános JSX-elemeket ismer. Külső csomagokat nem tölt le. A fel nem oldott importokra figyelmeztet, az importált értékek típusait nem tudja ellenőrizni.

Szintaktikai hiba esetén a típusellenőrzés a javításig szünetel. Ha a típusellenőrző nem indul el, a többi találat megmarad. Az **Ellenőrzés most** gombbal újra próbálkozhatsz.

Pythonban és a fenti négy nyelven a Stúdió figyelmeztet a közvetlenül nullával végzett osztásra és az ugyanabban a blokkban elérhetetlen utasításokra. JavaScript, JSX, TypeScript és TSX esetén a feltételben szereplő értékadásra is felhívja a figyelmet. Ha az `if (x = 0)` feltételben összehasonlítást szeretnél, használd az `if (x === 0)` alakot. Szándékos értékadásnál egy további zárójelpár elnémítja ezt a jelzést. Egyes hibák csak futtatáskor derülnek ki.

### A Projekt fájljainak együttes ellenőrzése

1. A Projekt forrásainál válaszd a **Projekt ellenőrzése** gombot. A szerkesztő a kijelölt fájllal nyílik meg, a **Kódellenőrzés** panel minden forrást felsorol. A listán a publikációból elrejtett kód is szerepel. A futtatási kimenet és a jegyzet nem forrásfájl.
2. A **Függőségek** sor a fájl által használt helyi forrásokat sorolja fel. A **Hivatkozik rá** sorból megtudhatod, mely fájlokat érintheti egy módosítás. A Stúdió külön jelzi a hiányzó fájlt, az azonos vagy többféleképpen feloldható nevet és a körkörös függőséget.
3. Kattints egy fájlnévre a megnyitásához, vagy egy találatra a megfelelő sor kijelöléséhez. Az F8 az éppen szerkesztett fájlon belül léptet. A vázlatot a fájlváltás előtt illeszd be a Projektbe vagy frissítsd a kódblokkot. A helyi fájl letöltése önmagában nem frissíti a Projektet.
4. A Stúdió gépeléskor a nyitott fájl és a fájlnév aktuális változatát veszi figyelembe. A többi forrást a Projektből olvassa. Így egy függvény átírásának hatását már a változtatás elfogadása előtt láthatod. Ha közben egy társszerző módosítja a dokumentumot, a korábbi jelentés eltűnik. Mentsd el a vázlatot, majd nyisd meg újra a szerkesztőt.

#### Forrásfájl átnevezése a hivatkozásokkal együtt

1. Nyisd meg a Projekt egyik meglévő forrásfájlját. Írd át a nevét, a kiterjesztés és a programozási nyelv maradjon változatlan.
2. Válaszd az **Átnevezés áttekintése** gombot. Az előnézet fájlonként megmutatja a sorszámot, a régi hivatkozást és a javasolt módosítást. Ha például a `calc.py` új neve `totals.py`, az `import calc` sorból `import totals as calc` lesz. A `calc.count` kifejezés így továbbra is használható.
3. Az **Átnevezés és hivatkozások frissítése** a megnyitott vázlatot és a felsorolt módosításokat együtt menti. A kéziratban egyetlen visszavonással visszaállíthatod az eredeti állapotot. Ha nincs frissítendő hivatkozás, a **Kódblokk frissítése** gombbal mentheted a megnyitott fájlt. Ez a gomb mindig csak az aktuális fájlt módosítja.
4. Az érintett táblázatok és diagramok megőrzik a korábbi eredményt. Futtasd újra az indítófájlt, majd ellenőrizd az eredményt a frissítés jóváhagyása előtt.

Az előnézet helyben készül, a program futtatása nélkül. Az ellenőrző által felismert közvetlen hivatkozásokra terjed ki. A futás közben összeállított útvonalakat kézzel ellenőrizd. Névütközés, hiányos vizsgálat, nem támogatott hivatkozás vagy 512-nél több csere esetén az együttes mentés le van tiltva. Ha közben megváltozott a Projekt, nyisd meg újra a szerkesztőt.

#### Melyik programot érintheti egy módosítás?

Tegyük fel, hogy a `main.py` a `helper.py` függvényeit használja, a `helper.py` pedig a `calc.py` modulból olvas adatokat. A `calc.py` szerkesztésekor a `helper.py` közvetlenül, a `main.py` közvetve függ a megnyitott fájltól.

1. Nyisd meg a **Kódellenőrzés** panelen az **Érintett fájlok** részt. Ugyanaz a fájl egyszer szerepel a listában, akkor is, ha több útvonalon használja a szerkesztett forrást.
2. Válaszd ki a `main.py` fájlt. A Stúdió az egyik legrövidebb hivatkozási útvonalat mutatja. A sorokra kattintva megnyithatod a megfelelő importot. Ha a jelenlegi vázlatot még nem alkalmaztad, a fájlváltás szünetel.
3. A **Beállítás indítófájlként** gombbal válaszd ki a programot. A `calc.py` nyitva marad. A **Helyi futtatás** gombbal a módosított vázlattal próbálhatod ki a főprogramot. Az eredmény előnézetében ellenőrizd, hogy a futtató felhasználta-e a vázlatot.
4. A kapcsolt táblázatok és diagramok száma a kiválasztott forráshoz tartozó kéziratelemeket jelzi. A számokból önmagukban nem derül ki, melyik eredmény változik. A kéziratbeli eredmények frissítését külön hagyd jóvá.

A lista az aktuális fájlnév és a felismert hivatkozások alapján készül. A futás közben összeállított útvonalak kimaradhatnak. Ha a vizsgálat hiányos, a panel figyelmeztet. Azonos nevű források esetén az indítófájl kiválasztása előtt szüntesd meg a névütközést.

#### Melyik táblázatot vagy diagramot kell újra ellenőrizni?

1. A Projekt **Kódellenőrzés** paneljén nyisd le a **Kapcsolt eredmények előnézete** részt. A lista a kéziratban szereplő kapcsolt táblázatokat és diagramokat mutatja a forrásfájl nevével. A **Kézirat** az aktuális állapotot, a **Vázlattal** pedig a nyitott fájl mostani nevével és tartalmával várható állapotot jelzi.
2. Kapcsold be a **Csak az állapotváltozások** szűrőt. Ha egy segédfájl átírásával egy korábban naprakész táblázat elavulna, itt megtalálod. Ha visszaállítod az utolsó elfogadott eredményhez tartozó kódot, az ellenkező irányú változás is megjelenik. A már korábban elavult és továbbra is elavult eredményeket a szűrő kikapcsolásával látod.
3. Ellenőrizd a forrást. Ha a program futtatható és azonosítható, a **Beállítás indítófájlként** gombbal kiválaszthatod. A vázlat nyitva marad. A számítást külön indítsd el a **Helyi futtatás** gombbal, majd hasonlítsd össze a kapott adatokat a kézirattal.

Az előnézet a legutóbb elfogadott futáskor rögzített bemeneteket is ellenőrzi. Ezért akkor is jelezhet elavulást, ha egy átnevezés után az eredeti hivatkozás már nem oldható fel. A még nem ellenőrzött kapcsolatot és a hiányzó forrást külön jelzi. Az ellenőrzés közben a program nem fut le, a kézirat változatlan marad. Az állapot a források egyezéséről tájékoztat. Az új cellaértékeket csak a futtatás után láthatod.

#### Csoportos próbafuttatás mentés előtt

Tegyük fel, hogy két program ugyanabból a forrásból számítja a táblázat és a diagram adatait. A közös fájl módosítása után a **Projekt ellenőrzése** panelen nyisd le a **Csoportos próbafuttatás** részt.

1. Nézd át a javasolt indítófájlokat. A Stúdió a felismert függőségek és az eredménykapcsolatok alapján jelöli ki őket. Hiányos vagy hibás import esetén egészítsd ki kézzel a kijelölést.
2. Válaszd a **Kijelölt programok futtatása** gombot. A programok egymás után, külön helyi környezetben futnak. Egy indítófájl egyszer fut le, akkor is, ha több eredmény kapcsolódik hozzá.
3. Ellenőrizd a kimenetet és a hibákat. Az **Összehasonlítás a kézirattal** gombbal a táblázatok és a diagramok régi és új adatait is áttekintheted. Azonosító oszlopokkal az átrendezett sorok is párosíthatók.

A próba sem a forrást, sem a kézirat adatait nem menti. Szerkesztés után futtasd újra a próbát. A véglegesítéshez alkalmazd a vázlatot, majd frissítsd a kapcsolt eredményeket egyenként vagy a publikálás előtti ellenőrzésnél együtt.

#### Saját ellenőrző példák

Hozz létre egy `adat.json` fájlt a `{"n":1}` tartalommal és egy `main.js` fájlt az alábbi két sorral.

```js
import adat from "./adat.json"
console.log(adat.n + 1)
```

Adj hozzá egy `pelda.test.json` nevű JSON-forrást.

```json
[
  { "name": "Eredeti adat", "entry": "main.js", "expected": "2" },
  { "name": "Másik adat", "entry": "main.js", "expected": "42",
    "fixtures": { "adat.json": "{\"n\":41}" } }
]
```

A **Projekttesztek** részen válaszd a **Tesztek futtatása** gombot. A második esetben a futtató csak erre a próbára helyettesíti a JSON-fájl szövegét. Mindkét tesztnek sikerülnie kell. Írd át például a második elvárt eredményt 43-ra, majd ellenőrizd a jelzett eltérést.

Az `entry` és a `fixtures` útvonalai a Projekt gyökeréből indulnak. A Stúdió legfeljebb 64 tesztesetet fogad a `.test.json` végű fájlokból. Az összehasonlítás szöveges. A sorvégek különbsége és egy záró sortörés megengedett, a szóközök számítanak. A tesztfájlt a forrásokkal együtt mentheted. Bizalmas mintaadatoknál ellenőrizd a publikációs láthatóságot és a GitHubra küldendő fájlokat.

#### Kijelölt és korábban sikertelen tesztek futtatása

A **Kódellenőrzés** panelen nyisd le a **Projekttesztek** részt. A Stúdió kezdetben minden esetet kijelöl. A jelölőnégyzetekkel kiválaszthatod, melyek fussanak le. A **Tesztek futtatása** gomb a kijelölt eseteket indítja el. Egy sorban a **Csak ennek a tesztnek a futtatása** gombbal külön is kipróbálhatod az adott esetet.

- Az **Érintett tesztek kijelölése** az aktív fájlból indul ki. Kijelöli azokat az eseteket, amelyek ezt a fájlt futtatják vagy közvetlenül, illetve más modulokon keresztül betöltik. Ha éppen egy tesztfájlt szerkesztesz, annak saját eseteit is kijelöli.
- A fenti példában nyisd meg az `adat.json` fájlt, majd jelöld ki az érintett teszteket. Csak az **Eredeti adat** marad kijelölve, mert a **Másik adat** saját bemenetet használ. A `main.js` fájlból indulva mindkét eset érintett. Dinamikus importoknál vagy hiányos függőségi lista esetén futtasd le az összes tesztet.
- A **Korábban sikertelen tesztek kijelölése** azokat az eseteket jelöli ki, amelyek a legutóbbi futtatásukkor hibát jeleztek. Így egy javítás után célzottan ellenőrizheted őket. A szerkesztő a bezárásig a tesztfájl, a tesztnév és az indítófájl alapján azonosítja őket. Az azonos nevű, azonos indítófájlt használó eseteket sorrendjük különbözteti meg. Érdemes egyedi neveket adni.
- A kijelölés magától nem indít futást. Forrásmódosítás vagy fájlváltás után a megjelenített eredmények törlődnek, és ismét minden teszt ki van jelölve. A **Leállítás** után csak a már befejezett esetek számítanak bele az összesítésbe.

Eltérő kimenetnél az **Első eltérés** sor megmutatja az eltérés helyét (az első sor és az első oszlop száma 1), majd az elvárt és a kapott karaktert. A `␠` szóközt, a `∅` a szöveg végét jelöli. A **Teszt megnyitása** az eset JSON-objektumát jelöli ki. Az **Indítófájl megnyitása** gombbal a programhoz ugorhatsz. A piszkozatok fájlváltás közben megmaradnak. Ha valamelyik tesztfájl hibás, a Stúdió a javításig az egyedi és a csoportos futtatást is letiltja.

#### Tesztlefedettség

A **Projekttesztek** részen kapcsold be a **Sorlefedettség mérése** lehetőséget, majd indíts el egy vagy több tesztet. Az összesítés a kiválasztott futásokban legalább egyszer végrehajtott sorokat számolja. A többször bejárt sor egyszer számít. Az aktív fájlban a zöld jelölés a végrehajtott, a piros a kihagyott sorokat mutatja. A fájlnevet lenyitva a **Végrehajtva** és **Kihagyva** listák sorszámaira kattintva a megfelelő forráshoz ugorhatsz.

A mérést a Stúdió a kijelölt programokra és a felismert helyi függőségeikre végzi. A többi projektfájl kimarad a nevezőből. Szerkesztés és fájlváltás után a jelölések törlődnek. Megszakított vagy hiányos futásnál a panel külön figyelmeztet. Egy mérés legfeljebb 12 000 különböző sor adatait összesíti.

A JavaScript és a TypeScript esetében az utasításlisták mérhető sorai számítanak. A Python az értelmező soradatait, a Lua a felismert utasítások kezdősorait és a futtató sorjelzéseit használja. Az SQL-hez nincs sormérés. Egy soron több elágazás is lehet, ezért 100%-os sorlefedettségnél is maradhat kipróbálatlan ág. A mérés többletmunkát igényel, és a program saját nyomkövetője befolyásolhatja. Ellenőrizd a teszteket kikapcsolt méréssel is.

#### Lépésenkénti hibakeresés

A **Kódellenőrzés** panelen nyisd ki a **Lépésenkénti hibakeresés** részt. A futás a megnyitott fájlból indul. A forrásfájlokban kétféleképpen jelölheted meg, hol álljon meg a program.

- **Egyszerű töréspont** beállításához kattints a sor melletti üres margóra, vagy nyomd meg az **F9** billentyűt a kódmezőben. A piros pontot ugyanígy törölheted. A megnyitott fájl sorszámait vesszővel elválasztva is beírhatod.
- **Feltételes töréspont** beállításához válaszd a **Töréspont hozzáadása** gombot. A listából válaszd ki az indítófájlt vagy az egyik függőségét, majd add meg a sorszámot és a feltételt. Legfeljebb 16 ilyen bejegyzést adhatsz meg. Ezeket a margón piros rombusz jelzi, a panelen a × gombbal törölheted.

A fülek közötti váltáskor megmaradnak a töréspontok és a figyelt változók. Így először a modulban jelölheted meg a kívánt sort, majd a főprogram fülére visszatérve indíthatod a hibakeresést. Másik, független program megjelölt sorai nem befolyásolják a léptetést. Sorbeszúráskor a jelölés követi a kódot. Egy teljes sor törlésekor a hozzá tartozó töréspont is megszűnik. Teljes fájlcsere vagy újraformázás után ellenőrizd a jelöléseket.

Az **Összes töréspont törlése** minden fülről eltávolítja a jelöléseket, a figyelt nevek megmaradnak. Egy fül bezárásával az adott fájl jelölései törlődnek. A hibakereső beállításai csak a szerkesztő bezárásáig élnek, a kéziratba és a GitHubra nem kerülnek át.

JavaScriptben és TypeScriptben az utasításlisták elemeinél, Pythonban és Luában a végrehajtott soroknál állhatsz meg. Üres sorra vagy megjegyzésre tett töréspontot a futtató átugrik. SQL-hez nincs lépésenkénti hibakeresés.

**Próba két Python-fájllal**

A `calc.py` tartalma

```python
def inc(x):
    n = x + 1
    return n
```

A `main.py` tartalma

```python
from calc import inc
for i in range(3):
    print(inc(i))
```

1. Nyisd meg a `main.py` fájlt. Adj hozzá töréspontot a `calc.py` 3. sorára, az `n == 2` feltétellel. A **Figyelt változók** mezőbe írd be, hogy `x, n`.
2. Válaszd az **Élő hibakeresés indítása** gombot. A második hívásnál a program a `return n` utasítás előtt megáll. Ekkor `x = 1` és `n = 2`. Töréspont nélkül az első lépésnél áll meg.
3. A **Hívási verem** elején az `inc` függvény látható. Válaszd ki alatta a `main.py` 3. sorát a hívás helyének megtekintéséhez. A forrásrészlet változik, az értékek továbbra is a megállás helyére vonatkoznak. A lista legfeljebb 32 aktív projekthívást mutat.
4. Írd át a feltételt `n > 2` alakra. A **Futtatás folytatása** a harmadik hívásnál áll meg. Az **Egy lépés végrehajtása** a következő végrehajtható utasításra lép, akár másik fájlban is. Az öt másodperces futási keretbe a szünetek nem számítanak bele. A leállítás vagy a forrás módosítása megszakítja a futást.

**Léptetés szünet közben**

A megnyitott fájlban sárga kiemelés jelzi a megállás helyét. Ha a program másik fájlban áll meg, a hívási verem alatti forrásrészletben látod az aktuális sort. A figyelt nevek mellett változáskor az előző megállás értéke áthúzva látható. Másik függvénybe lépve az azonos név különböző helyi változókat is jelölhet.

| Parancs | Hol áll meg a futás? |
| --- | --- |
| Egy lépés végrehajtása | A következő utasításnál, akár a meghívott függvény belsejében. |
| Hívás átlépése | A hívás után, a jelenlegi vagy egy külsőbb függvény következő lépésénél. |
| Kilépés a hívóhoz | A jelenlegi függvény visszatérése után a hívó következő lépésénél. |
| Futtatás a kurzorig | A megnyitott fájlban a kurzor sorának következő végrehajtásakor. Ez egyszeri megállás. |
| Futtatás folytatása | A következő érvényes töréspontnál vagy a program végén. |

Ha útközben teljesül egy töréspont feltétele, a program ott megáll. A kurzorig futtatáshoz ilyenkor újra válaszd a parancsot. Ha a kijelölt sorra nem jut el a vezérlés, a program a következő töréspontig vagy a végéig fut. A hívás átlépése és a kilépés a látható verem mélységét használja. A 32 bejegyzéses határnál ez a két parancs szünetel.

Üres feltétellel és üres naplóüzenettel a töréspont minden alkalommal megállítja a programot. Feltételként egy nevet hasonlíthatsz össze számmal, idézőjeles szöveggel, logikai értékkel vagy `null`, `None`, illetve `nil` értékkel. Használhatod az `==` és `!=` jeleket, számoknál a `<`, `<=`, `>`, `>=` jeleket is. A feltétel nem hívhat függvényt. Ha ugyanarra a sorra feltétel nélküli töréspontot is beállítasz, a program mindig megáll ott.

**Naplózási pontok.** Ha a töréspont sorában kitöltöd a **Naplóüzenet** mezőt, a hibakereső a feltétel teljesülésekor kiírja az üzenetet, és tovább fut. Például a `Sor={i}, összeg={adat.sorok[0] + n}` a sor végrehajtása előtti értékeket mutatja. Másik töréspont vagy léptetés ugyanott továbbra is megállíthatja a programot. Az első 100 üzenet marad meg a következő indításig.

**Megállás kivételnél.** Indítás előtt kapcsold be ezt a lehetőséget. Pythonban a hibakereső a kivétel keletkezésénél áll meg, akkor is, ha a program később elkapja. JavaScriptben és TypeScriptben a követett utasításlistákban a `throw` végrehajtása előtt áll meg. Más kezeletlen hibánál az utolsó követett utasítás pillanatképét mutatja, ha van ilyen. Luában a kezeletlen hiba pillanatában látható a verem. A végső hibajelzést a **Futtatás folytatása** után kapod meg.

**Figyelt kifejezések.** Legfeljebb 12, vesszővel elválasztott kifejezést adhatsz meg. Egy kifejezés legfeljebb 128 karakter lehet. Például `adat.sorok[0]`, `adat["összeg"]` vagy `(x + y) / 2`. A számoláshoz a `+`, `-`, `*`, `/` és `%` jeleket használhatod. A hibakereső csak a rögzített pillanatképet olvassa. Függvényt nem hívhatsz, értéket nem adhatsz át a futó programnak.

A megfigyeléseket a **Figyelt változók** mezőben állíthatod be. Érdemes indulás előtt megadni őket, hogy a futtató előnyben részesítse a megfigyelt neveket. A pillanatkép legfeljebb 40 egyszerű értéket tartalmaz. A hosszú szövegek, túl nagy számok és az adott helyen nem látható változók kimaradhatnak. Ha a névhez nincs érték a pillanatképben, a rá vonatkozó feltétel nem állítja meg a programot.

Megálláskor a **Figyelt változók** és az **Összetett változók** részben kattints az érték melletti nyílra. Pythonban többek között szótárakat, listákat, tuple értékeket és egyszerű példánymezőket, JavaScriptben és TypeScriptben objektumokat és tömböket, Luában táblákat bonthatsz ki. Például a `data = {"rows": [42]}` utáni soron megállva nyisd ki a `data`, majd a `rows` elemet. A 0. indexen a 42 látszik.

A nézet a megálláskor készült másolatot mutatja. Legfeljebb 12 összetett változót és három szinten összesen 48 mezőt láthatsz, értékenként legfeljebb nyolcat. A három pont rövidítést jelez. A körkörös hivatkozás külön jelzést kap. A JavaScript olvasófüggvényeit a nézet kihagyja. A töréspont feltétele továbbra is csak egyszerű értékkel használható.

Pythonhoz és Luához az élő megállítás WebAssembly JSPI-t támogató böngészőt igényel. A **Futás rögzítése** mind a négy nyelven elérhető. Ilyenkor a program végigfut, majd a megnyitott fájl legfeljebb 200 rögzített lépését nézheted át előre és hátra. A visszajátszás csak az egyszerű sorszámlistát használja.

#### Körkörös függőség követése és javítása

Ha a `main.js` betölti az `a.js` fájlt, az pedig a `b.js` fájlt, amely újra az `a.js` fájlra hivatkozik, a kör az `a.js → b.js → a.js` útvonalon zárul. A helyi futtató hibaüzenete megadja a kört bezáró hivatkozás fájlját és sorszámát is.

1. A **Kódellenőrzés** panelen a figyelmeztetés alatt válaszd a **Függőségi kör megjelenítése** gombot. A lista a kijelölt hivatkozással indul, és a felismert függőségek mentén az egyik legrövidebb visszautat mutatja.
2. Kattints a lista egyik sorára. A szerkesztő megnyitja a nyíl bal oldalán jelzett fájlt, és kijelöli a hivatkozást a megadott sorban és oszlopban. A **Hivatkozik rá** sor fájlneveire kattintva a körön kívül is az első megfelelő hivatkozáshoz ugorhatsz. Fájlváltás előtt mentsd vagy vond vissza az aktuális vázlat módosításait.
3. Ha a hivatkozás téves, a **Meglévő fájl használata** listából választhatsz másik forrást, amennyiben van alkalmas fájl. A javítás után ellenőrizd újra a Projektet. Ha ugyanazt a modult több helyen is betöltöd, a következő hivatkozás továbbra is fenntarthatja a kört.

A Stúdió a fájlok közötti hivatkozásokat vizsgálja. A kiválasztott fájlban elérhető függvényeket és a futás eredményét a módosítás után is ellenőrizd.

#### Hibás hivatkozás javítása meglévő fájllal

Ha a Projektben van `calc.js` és `calc.ts` is, az `import { n } from "./calc"` hivatkozás többértelmű. A **Kódellenőrzés** panelen a következőképpen pontosíthatod.

1. Ha a hiba egy másik fájlban van, kattints a találatra a hivatkozó fájl megnyitásához.
2. A találat alatt a **Meglévő fájl használata** listából válaszd például a `calc.ts` fájlt. Az előnézetben láthatod a javasolt cserét (`"./calc"` → `"./calc.ts"`).
3. A **Javítás a vázlatban** gombbal csak ezt az előfordulást módosítod. A javítás külön visszavonható. Ellenőrizd a függőségeket, vagy futtasd helyben a programot. A meglévő forrást a **Kódblokk frissítése** gombbal mentheted a Projektbe.

Elírt fájlnévnél ugyanez a lista segít a hiányzó helyi hivatkozás javításában JavaScript, TypeScript, Python, Lua és SQL forrásokban. Pythonban a `from . import clac` sorból `from . import calc as clac` lesz, így a már megírt `clac.count` kifejezés érvényes marad.

A lista csak a megnyitott fájlban és megfelelő célfájl esetén jelenik meg. A Stúdió kihagyja az azonos nevű forrásokat és a felismert függőségek alapján körkörös hivatkozást okozó fájlokat. A külső csomagokat, a könyvtárútvonalakat és a futás közben összeállított fájlneveket kézzel ellenőrizd.

#### Hiányzó helyi fájl létrehozása

Ha a `main.ts` fájlban szerepel az `import { duplaz } from "./szamitas"` sor, de a hozzá tartozó fájl még hiányzik, kövesd az alábbi lépéseket.

1. A **Kódellenőrzés** panelen kattints a **Fájl létrehozása · szamitas.ts** gombra. A Stúdió megnyit egy üres vázlatot, és indítófájlként kiválasztja a hivatkozást tartalmazó `main.ts` fájlt. A Projekt ekkor még változatlan.
2. Írd be a vázlatba az `export function duplaz(n: number) { return 2 * n }` sort. Ha a főprogram az import után meghívja a `console.log(duplaz(21))` utasítást, a **Helyi futtatás** gombbal már most láthatod a 42-es eredményt.
3. Válaszd a **Forrás hozzáadása és az indítófájl megnyitása** gombot. Ezzel hozzáadod a segédfájlt a Projekthez, és a főprogramban áttekintheted ugyanazt az eredményt. A kimenet beszúrását külön hagyd jóvá.

A Stúdió egyszerű helyi fájlneveket ajánl fel JavaScript, TypeScript, Python, Lua és SQL forrásokban. A kiterjesztés nélküli `./szamitas` importhoz a hivatkozó program nyelvétől függően `.ts` vagy `.js` kiterjesztést javasol. A `./adatok.json` hivatkozásnál megtartja a JSON formátumot. Pythonban a `from .szamitas import duplaz` egyértelmű helyi hivatkozás. Külső csomaghoz, könyvtárútvonalhoz és többértelmű névhez nincs létrehozási gomb. A szerkesztett forrás módosításait fájlváltás előtt alkalmazd a Projektben.

#### A típusellenőrzés példája

Tegyük fel, hogy a `szamitas.ts` egy `export function duplaz(n: number) { return 2 * n }` függvényt tartalmaz. A `main.ts` fájlban az `import { duplaz } from "./szamitas"` után a `duplaz("12")` hívásnál típushiba jelenik meg. A javítás `duplaz(12)`. Ha átnevezed a függvényt, a Stúdió az importáló fájlban is jelzi a hiányzó exportot.

A fájlok közös névtérben vannak, a kis- és nagybetűk számítanak. A Stúdió a statikusan azonosítható hivatkozásokat követi. A kiterjesztés nélküli JavaScript- és TypeScript-importnál több megfelelő fájl esetén írd ki a kiterjesztést.

| Forrás | Felismert kapcsolatok |
| --- | --- |
| JavaScript, TypeScript, JSX, TSX | Helyi import, újraexportálás, szövegként megadott `import()` és `require()`, JSON-adatok. A típusellenőrzés a kapcsolt fájlok deklarációit is használja. |
| SQL | A fájl elején megadott `-- omi:include` hivatkozások. |
| Python, Lua | A helyi modulok neve az `import`, `from`, illetve `require` utasításban. A Projektben nem szereplő csomagok tartalmát az ellenőrző nem ismeri. |
| HTML, CSS, PHP | Helyi szkript és stíluslap, CSS-import, közvetlenül megadott `include` és `require`. |
| C, C++, Rust | Idézőjeles `#include`, illetve külön fájlra mutató `mod`. |
| R | A `source("adat.R")` forrást és az `omi.data("data/adat.json")` adatfájlt követi. |
| Julia, Ruby, LaTeX, Shell, PowerShell | Egysoros, közvetlen fájlhivatkozások, például `include("szamitas.jl")`, `require_relative`, `\input`, `\include` és a ponttal betöltött szkriptek. |

Az együttes ellenőrzés határa 256 fájl és a fájlnevekkel együtt 4 MiB. A kihagyott vagy csak részben vizsgált forrásokról a panel tájékoztat.

#### Összetett és dinamikus importok

Válaszd a **Projekt ellenőrzése** parancsot. A **Kódellenőrzés** panelen nyisd le az érintett fájl alatt az **Importok elemzése** részt. A kifejezésre kattintva az előforduláshoz ugorhatsz. A fájlnév a célfájlt nyitja meg.

- **A projektben feloldva** – A felismerhető útvonalhoz vagy csomaghoz tartozó fájlok a függőségek és az érintett fájlok között is megjelennek.
- **Lehetséges célok** – A kifejezésnek több ága van, vagy a fájlnévnek csak egy része ismert. A lista segít az ellenőrzésben. A szerkesztő ezek közül egyetlen fájlt sem választ ki automatikusan.
- **Futásidejű érték szükséges** – A név például felhasználói bemenettől vagy egy ismeretlen függvény eredményétől függ. A panel a betöltés helyét mutatja.
- **Nincs megfelelő projektfájl** – A felismert névhez nincs helyi találat. Ellenőrizd az útvonalat és a projektbe felvett fájlokat.

Például ha a `main.ts` és a `calc.ts` azonos mappában van, az alábbi kódnál a szerkesztő megtalálja a `calc.ts` fájlt. Az abban exportált `increase` függvényhez az `ops.increase` hivatkozást ajánlhatja.

```typescript
const part = "calc";
const ops = await import("./" + part);
```

| Nyelv | Példák a felismert alakokra |
| --- | --- |
| JavaScript, TypeScript, JSX, TSX | `import()` és `require()` szövegösszefűzéssel, egyszerű sablonváltozóval vagy feltételes kifejezéssel |
| Python | `importlib.import_module()` és `__import__()` pontozott modulnévvel, egyszerű f-stringgel |
| C, C++ | Makróval megadott `#include`, valamint `dlopen` és `LoadLibrary` hívás |
| Java, C# | Csomagok, névterek, statikus importok, `Class.forName`, `Type.GetType` és `Assembly.LoadFrom` |
| Go | Csoportos import a projekt modulútvonalával, `plugin.Open` |
| Rust | `#[path]`, `include!`, `include_str!`, `include_bytes!` és `concat!` |
| PHP, Ruby | `__DIR__` és összefűzött útvonal, illetve `require_relative` és `File.join` |
| Julia, R | `include(joinpath(...))`, illetve `source(file.path(...))` és `paste0` |
| Bash, PowerShell | Változót tartalmazó `source`, ponttal betöltött szkript, `Join-Path` és `Import-Module` |
| Lua | Összefűzött modulnév a `require`, `dofile` és `loadfile` hívásban |
| SQL | `ATTACH DATABASE` és `load_extension` útvonala, a meglévő `omi:include` hivatkozások mellett |

Az elemzés helyben fut. Nem hajtja végre a vizsgált kódot, nem olvas környezeti változókat és nem tölt le csomagokat. A találat a forrásból levezetett kapcsolatot jelzi. A futtató továbbra is a saját szabályai szerint engedélyezi a betöltést. A Stúdió nem írja át automatikusan az összetett kifejezéseket fájlátnevezéskor.

Fájlonként legfeljebb 64 betöltési helyet, kifejezésenként legfeljebb nyolc változatot vizsgál. Egyetlen ismeretlen fájlnévrészhez legfeljebb 16 helyi jelöltet mutat. Összetett hatókörök, feltételes hozzárendelések, egyedi betöltők és futás közben keletkező fájlok esetén kézi ellenőrzésre lehet szükség.

#### Futás közben meghatározott importok

Ha a fájlnév csak a program futása közben derül ki, a **Helyi eszközök** panelen külön mérést indíthatsz. Mind a 19 módban szükség van a friss helyi eszközökre, a böngészőben is futtatható nyelveknél is.

1. A Stúdió friss forrásából építsd újra az `omi-code-tools:1` képet, indítsd újra a hidat, majd párosítsd újra a Stúdióval a [helyi eszközök útmutatója](../scripts/code-tools/README.md) szerint.
2. Nyisd meg a belépési fájlt. Jelöld be a futáshoz szükséges többi fájlt. Csak megbízható kódot futtass.
3. Válaszd a **Futtatás és importok követése** gombot. A friss, hálózat nélküli konténerben a program az aktív fájl ideiglenes másolatával indul. A szokásos futtatás, a gépelés és a kódellenőrzés nem indít mérést.
4. Az **Importkérések ebben a futásban** listában a sorra kattintva kijelölheted a név előállításához használt kifejezést. A mellette megjelenő fájlnévvel megnyithatod a kijelölt források között talált lehetséges célt. A forrás vagy a fájlkijelölés módosításával az eredmények eltűnnek.

Például vedd fel az `a.ts` és a `b.ts` fájlt a projektbe, majd jelöld be mindkettőt a `main.ts` mérése előtt.

```typescript
const files = ["./a.ts", "./b.ts", "./a.ts"];
for (const name of files) await import(name);
```

A mérés a harmadik kérésnél is számol, akkor is, ha a modul már a gyorsítótárban van. Az eredmény `./a.ts × 2` és `./b.ts × 1`. Egy sikertelen futásnál a hiba előtt megfigyelt kérések is látszanak. A név azt mutatja, mit kapott a betöltő. Önmagában nem igazolja, hogy a betöltés sikerült. Az eredmény nem módosítja a statikus függőségeket és nem kerül a kéziratba.

A mérés csak az aktív fájl felismert betöltési helyeit követi. A kiválasztott többi fájl elérhető a program számára. A fordítási idejű utasítások, például a C és C++ `#include` vagy a Rust `include!` továbbra is a projektellenőrzéshez tartoznak. Az SQLite-bővítmények betöltése tiltva marad.

| Nyelv | Összetettebb példa | Mi jelenik meg a listában? |
| --- | --- | --- |
| C# | `Assembly.Load(assemblyRef: name)` | Az `AssemblyName` objektum egyszerű neve. |
| Rust | `dlmopen(0, lib.as_ptr(), 1)` | A `CString` neve a második argumentumból. A mérés nem olvas nyers mutatón keresztül. |
| Go | `import plug "plugin"` után `plug.Open(name)` | A kért bővítmény neve. Az offline környezetben a tényleges betöltés meghiúsulhat. |
| Ruby | `Kernel.load(path, true) if ready` | A `path` értéke, ha a feltétel teljesül. |
| PHP | `include($paths[$i++])` | Az aktuális tömbelem. A mérés közben az index egyszer nő. |
| R | `source(local=TRUE, file=paths[1])` | A `file` argumentum értéke akkor is, ha másik paraméter előzi meg. |
| Julia | `Base.include(@__MODULE__, files[1])` | Az utolsó argumentumban megadott fájl neve. |
| PowerShell | `Import-Module -Name $p -Force` | A `$p` értéke. A többi kapcsoló a parancs része marad. |

A mérés 30 másodpercig, legfeljebb 64 helyen, 256 megfigyelésig és 64 különböző hely–név párosig tart. A bonyolult betöltők, a kihagyott kódágak, a támogatott formátumon kívüli nevek és a program által átirányított hibakimenet hiányos eredményt okozhatnak. A konténer futtatókörnyezete eltérhet a böngészőétől.

## Kód a kéziratban

1. Kattints a kívánt bekezdésbe, majd válaszd a **Beszúrás → Kódszerkesztő** menüpontot.
2. Írd be vagy nyisd meg a kódot. A **Beszúrás a kéziratba** gomb az aktuális blokk után helyezi el a kódot. Egy üres, önálló bekezdés helyére közvetlenül kerül a kód. A kijelölt szöveg és a jegyzetek megmaradnak.
3. Meglévő kódblokk módosításához kattints rá duplán, vagy helyezd bele a kurzort és nyisd meg a kódszerkesztőt. A **Kódblokk frissítése** megtartja a blokk azonosítóját. A módosítás a kéziratban egy lépésben visszavonható.

A fájlmentés és a kézirat frissítése külön művelet. A beillesztett kód a kézirattal együtt menthető és megosztható. A HTML- és JATS-export megőrzi a behúzásokat. A fájl és a kézirat között nincs automatikus szinkronizálás.

A beszúráshoz szerkeszthető kéziratszöveg és szerkezeti szerkesztési jogosultság szükséges. Ha közben változott a kézirat vagy a jogosultságod, mentsd fájlba a kódot. Nyisd meg újra a megfelelő bekezdésnél a kódszerkesztőt, majd olvasd be a fájlt.

### Csak az eredmény megjelenítése a kiadványban

A **Forráskód elrejtése a publikációban** beállítás kódblokkonként kapcsolható. Alapértelmezés szerint a forráskód a kiadványban is megjelenik.

1. Új kódnál jelöld be a **Forráskód elrejtése a publikációban** lehetőséget. Futtasd a kódot, hagyd bekapcsolva az összekapcsolást, majd válaszd a **Kód és táblázat beszúrása** vagy **Kód és grafikon beszúrása** gombot.
2. Meglévő kódblokkra kattints duplán, és állítsd be a jelölőnégyzetet. A változás azonnal érvényes, a kódot nem kell újrafuttatnod. A forrás ismételt közléséhez töröld a jelölést.
3. A szerkesztőben a **Kihagyva a publikációból** felirat jelzi az érintett blokkot. A kód továbbra is szerkeszthető, és futtatás után a kapcsolt eredmény frissíthető. A frissítés megtartja a láthatósági beállítást.

A kiadványban az eredmények és felirataik megmaradnak. A HTML-ben és a nyomtatási PDF-ben a rejtett kód helyén üres blokk sem marad. A grafikonok megjelenítése a választott formátum támogatásától függ. A szöveges LaTeX-, MIF-, SLA- és XTG-kimenet az adatsorokat is tartalmazza.

**Megosztáskor figyelj a fájltípusra.** A szerkeszthető `.omi` fájlban és a közös munkapéldányban a forráskód továbbra is olvasható. A kiadványba korábban külön szövegként vagy önálló szövegkeretbe másolt részleteket a beállítás nem távolítja el.

## Helyi futtatás

A nyelvlistában a ▶ jel mutatja, melyik nyelv futtatható. Önálló fájlban és a kéziratból megnyitott kódblokkban is a **Helyi futtatás** gombbal indíthatod a teljes szerkesztőben lévő forrást. Az eredmény és a hibák a **Helyi kimenet** panelen jelennek meg. A **Leállítás** azonnal megszakítja a futtatást. A forrás vagy a nyelv megváltoztatása is leállítja a folyamatot.

| Nyelv | Környezet | Kipróbálható példa |
| --- | --- | --- |
| Python | Python 3.12, a csomagolt standard könyvtárral | `print(sum(range(10)))` |
| JavaScript | QuickJS, konzolos programok | `console.log(6 * 7)` |
| TypeScript | Sucrase és QuickJS, a szerkesztő típusellenőrzésétől függetlenül | `const n: number = 42; console.log(n)` |
| R | Helyi statisztikai részhalmaz | `print(mean(c(40, 42, 44)))` |
| Lua | Lua 5.4 | `print(6 * 7)` |
| SQL | SQLite, futásonként új, üres adatbázissal | `SELECT 6 * 7 AS eredmeny;` |

A futtatás önmagában nem változtatja meg a kéziratot. A fájl megnyitása, a kód beszúrása és az exportálás sem indítja el a programot.

### Szöveges mentés és választható közzététel (OMI-SPEC-360)

Általános programozáshoz elég az önálló szerkesztő. Például futtasd a
`print(6 * 7)` Python-kódot, majd válaszd a **Teljes kimenet mentése (.txt)**
gombot. Ezzel a sikeres futás teljes szöveges kimenetét mented, a privát
adatokat is beleértve. Ehhez kéziratra és publikálási jóváhagyásra sincs szükség.

Ha a futás eredményét táblázatként vagy diagramként jeleníted meg,
a **Közzététel és ellenőrzés** gombbal külön nyilvános JSON-fájlt készíthetsz.
A többfájlos projektben a tényleges indítófájlból dolgozz. A többi fájl
függőben lévő módosításait előbb rendezd.

1. Indítsd el a nyilvános export előkészítését. Kezdetben minden kijelölés üres.
2. Válassz sorokat és oszlopokat. Diagramnál jelöld ki az első oszlopot
   a feliratokhoz, valamint legalább egy adatsort. Pontdiagramnál mindkét
   koordináta szükséges. A diagram megtartja az eredeti sorrendet.
3. Ellenőrizd az előnézetet és a teljes JSON-t. A diagram típusa és a
   kiválasztott cellák kerülnek a fájlba. A cím, a képaláírás, a képlet,
   a program és a formázás kimarad. A kijelölt cellákban lehet személyes adat.
4. Hagyd jóvá a pontos kimenetet és mentsd el. A későbbi összevetéshez mentsd
   külön a privát bizonyítékot is. Ez a teljes eredménymátrixot és a futás
   lenyomatát tartalmazza. Tartsd a saját eszközödön.
5. A **Mentett export ellenőrzése** művelethez válaszd ki mindkét fájlt.
   Új futás után ugyanazt a forrást, projektfájlokat, kimenetet és megjelenítési
   módot használd. Az ellenőrzés nem futtatja a fájl tartalmát, és nem ad új
   jóváhagyást. Ha változtattál a programon, készíts friss exportot.

### Kéziratba beszúrt eredmény közzététele

Nyisd meg a táblázathoz vagy diagramhoz kapcsolt kódblokkot, majd a
**Kapcsolt eredmények** listában válaszd ki a kívánt eredményt. A Stúdió
a kéziratban tárolt cellákat mutatja, a kézi javításokkal együtt. A rejtett
forrás rejtve marad. A kód nem fut le újra.

A nyilvános exporthoz jelöld ki a sorokat és az oszlopokat, nézd át az
előnézetet és a JSON-t, majd hagyd jóvá a mentést. Az ellenőrzéshez ugyanitt,
ugyanazon a kéziratbeli eredményen nyisd meg a két mentett fájlt. A privát
bizonyíték a kihagyott cellákat is tartalmazza. A futtatóablakból készített
exportot a futtatóablakban ellenőrizd.

Ha a kód vagy egy felhasznált fájl változott, illetve csak kézzel kapcsoltad
össze a blokkokat, futtasd a kódot, és a frissítés előtt hasonlítsd össze
az eredményt a kézi javításokkal. Régi, futási adatok nélküli blokknál is
szükség van frissítésre. Piszkozat esetén előbb alkalmazd vagy vesd el a
változtatásokat. Másik eredmény választásakor vagy a lista bezárásakor a
jóváhagyás megszűnik.

### Sorok csoportos kijelölése

A **Sorok** mezőben a sorszám és az első öt cella megjelenített szövege
alapján szűrhetsz. A **Találatok kijelölése** és a **Találatok kijelölésének
törlése** minden találati oldalra érvényes. A többi sor kijelölése megmarad.
Üres szűrővel egyszerre az összes sort kijelölheted vagy kiveheted.
Ha a kijelölés meghaladná az 500 sort, a Stúdió figyelmeztet, és az
eredeti kijelölés marad érvényben.

Táblázatnál az új sorok a korábban kijelöltek után kerülnek a kimenetbe.
Diagramnál a forrás sorrendje marad érvényben. Az oszlopokat továbbra is
egyenként kell kijelölni.

### Keresés a nyilvános előnézetben

Jóváhagyás előtt az előnézetben bármelyik oldalra ugorhatsz. A **Keresés az
előnézetben** mező a kijelölt sorok nyilvános celláiban keres. A sorszám
a mentendő fájlon belüli helyet jelöli, és keresés közben is megmarad.

A kör- és gyűrűdiagramon a **Többi sor** az éppen nem látható kijelölt
sorok összege, így az arányok a teljes kijelölésre vonatkoznak. A többi
diagram az aktuális oldal adatait ábrázolja, ezért a lépték változhat.

A keresés önmagában nem változtatja meg a mentendő fájlt. Ha csak a
találatokat szeretnéd közzétenni, válaszd a **Csak a találatok megtartása**
gombot. Ezzel az összes oldal találatait megtartod. Kör- és gyűrűdiagramnál
legalább egy pozitív értékre szükség van.

Az utolsó csoportos módosítást a következő kijelölésváltozásig visszavonhatod.
Módosítás vagy visszavonás után készíts új előnézetet, és hagyd jóvá mentés előtt.

### Eltérések és a kijelölés újbóli használata

Ha a privát bizonyíték egyezik az aktuális forrással, de a nyilvános fájl
eltér, az ellenőrzés jelzi a diagramtípus, a méret és az oszlopfejlécek
változását. A közös tartományban megszámolja az eltérő cellákat, és megadja
az első tíz helyét. A számozás a **nyilvános kimenetben** 1-től indul.
Ha csak a kézirat ötödik adatsorát választottad ki, az a kimenet első sora.
A fejlécet külön ellenőrzi. Az eltérések listájában a fájlból származó
cellatartalmak nem jelennek meg. A JSON újraformázása is eltérésnek számít.

Ha a feliratok, a mértékegységek és az oszlopok sorrendje egyezik,
nyisd meg a **Sorok összehasonlítása kulcs alapján** részt. Jelöld ki a sor
azonosítóját. Ha egy település több évben is szerepel, a **Település** és
az **Év** oszlopot együtt válaszd ki. Üres vagy ismétlődő kulcsnál a
Stúdió megmutatja, melyik fájl melyik sorában talált hibát.

A táblázat egymás mellett mutatja a jóváhagyott és a mentett kimenet
sorszámait, valamint a módosított oszlopok sorszámait.
A listát tízesével lapozhatod. A sorrend vizsgálatakor csak a mindkét
változatban szereplő sorok számítanak. Egy új sor beszúrása ezért önmagában
nem jelenti a többi átrendezését. Egy sor egyszerre lehet átrendezett és
módosított. Ha maga a kulcs változott, a régi sor töröltként, az új
hozzáadottként jelenik meg. Másik fájl kiválasztása törli a kulcskijelölést.

Teljes egyezéskor válaszd az **Új ellenőrzés indítása ezzel a kijelöléssel**
gombot, ha újra felhasználnád a sorokat és oszlopokat. Módosíthatod a
kijelölést, majd készíts új előnézetet és hagyd jóvá a kimenetet.
A szokásos új export továbbra is üres kijelöléssel indul.

### Teljesítménymérés

Az eszköztár stopperóra gombja vagy a parancspaletta **Teljesítménymérés** parancsa a kiválasztott indítófájlt egyszer futtatja. A kimenet felett látható az eltelt idő és a WebAssembly-futtató által lefoglalt lineáris memória. Az időbe a munkaszálon belüli előkészítés és a mérés többletköltsége is beleszámít. A motor letöltését a Stúdió a mérés előtt végzi. A memóriaméret a vendég környezet teljes foglalása, így a program saját adatain kívül az értelmező és könyvtárai is benne vannak.

A **Leglassabb függvények** táblázatban a név, fájl és sorszám mellett a hívások száma és az összesített idő látható. A mért idő magában foglalja a meghívott függvények idejét is, ezért a sorokat ne add össze. Legfeljebb 20 sor látható. A három pont jelzi a korlátozott vagy félbeszakadt mérést. Pythonban, Luában és R-ben a projektfüggvényekről kapsz adatokat. JavaScriptben és TypeScriptben a szinkron, nem generátorfüggvényeket méri a Stúdió. Az SQL esetében a teljes futás adatait látod. Pontosabb összehasonlításhoz azonos adatokkal ismételd meg a mérést, majd ellenőrizd a kimenetet rendes futtatással is.

### R helyi statisztikai számításokhoz

Az R támogatása egy korlátozott nyelvi részhalmaz. A Stúdió a kifejezéseket saját elemzővel olvassa be és az elkülönített Python/WASI környezetben értékeli ki. Nincs teljes GNU R környezet, csomagtelepítés, hálózati vagy helyi fájlrendszer-hozzáférés. A teljes R-ben érvényes, de itt nem támogatott szerkezetekre a szerkesztő hibát jelezhet. A számábrázolás, a kerekítés és a kiírás eltérhet a GNU R eredményétől.

```r
ertek <- c(40, 42, 44)
atlag <- function(x) { return(mean(x)) }
print(atlag(ertek))
print(sd(ertek))
```

A példa átlaga 42, mintaszórása 2. A futtató kezeli a számtani műveleteket, az összehasonlításokat, az egytől induló pozitív és a logikai indexelést, valamint többek között a `seq`, `rep`, `sum`, `mean`, `median`, `sd`, `var`, `cor`, `cov`, `sort`, `unique` és `round` függvényeket. Egy vektor legfeljebb 100 000 elemet tartalmazhat. A munkafüzet celláit a `# %%` sor választja el.

Projektben a `source("seged.R")` a hívó fájl mappájához viszonyítva tölti be a segédprogramot. Az `omi.data` idézőjelben megadott, a projekt gyökeréből induló útvonalat vár. CSV- vagy Excel-importnál az első sorban egyedi, nem üres oszlopneveket használj. A szöveges cellákat az `as.numeric` alakítja számmá. Az alábbi példa egy `nev` és egy `darab` oszlopot tartalmazó táblázatból készít a kéziratba illeszthető kimenetet.

```r
adat <- omi.data("data/adatok.csv.json")
n <- as.numeric(adat$darab)
tabla <- data.frame(nev=adat$nev, arany=n/sum(n))
write.csv(tabla, row.names=FALSE)
```

A `write.csv` ebben a környezetben a kimenetre ír. Az eredményből a helyi kimenet panelen szerkeszthető táblázatot vagy grafikont készíthetsz.

### Munkafüzet a kéziratban

Nyiss meg egy futtatható kódblokkot, és válaszd a **Munkafüzet** gombot. A **Cella hozzáadása** a fájl végére illeszt egy elválasztó sort. Kézzel is írhatsz ilyet a sor elejére, utána címet adhatsz a cellának. Pythonban a jelölés `# %%`, JavaScriptben és TypeScriptben `// %%`, Luában és SQL-ben `-- %%`. Az elválasztókat a forráskóddal együtt menti a Stúdió. Egy fájl legfeljebb 50 cellából állhat, a mérethatár 256 KiB.

```python
# %% Beolvasás
ertekek = [12, 14, 16]
print(len(ertekek))
# %% Összesítés
print(sum(ertekek))
```

A **Cella futtatása** gombbal vagy a nyitott munkafüzetben a **Shift+Enter** billentyűkkel indítsd a második cellát. Az eredmény `42`. Pythonban alapértelmezés szerint a korábbi cellák minden alkalommal újra lefutnak, a korábbi szokásos kimenet rejtve marad. Így a második cellában használható az elsőben létrehozott lista. Véletlenszámok vagy időfüggő adatok újrafuttatáskor változhatnak. Ha kikapcsolod az újrafuttatást, minden cella külön indul, akárcsak a többi nyelvnél.

Az **Összes cella futtatása** sorrendben halad, az első hibánál megáll. A kimenetek ideiglenesek, a forrás módosításakor törlődnek. A **Cellakimenet beszúrása szövegként** a forrást is menti a kéziratba. Kapcsolt, frissíthető táblázathoz vagy grafikonhoz a teljes programot futtasd.

### Interaktív hibakeresés mind a 19 futtatható módban

Építsd újra a helyi Docker-képet, indítsd újra a hidat, majd párosítsd a Stúdióval. A **Helyi eszközök** között jelöld ki a szükséges fájlokat. A sorszám mellett vagy az **F9** billentyűvel tegyél töréspontot a második sorba. A **Hibakeresés** panelen indítsd el például ezt a JavaScript-programot.

```js
let x = 40;
x += 2;
console.log(x);
```

A második sor előtt az `x` értéke 40. Az **Átlépés** után 42-re változik. A **Folytatás** kiírja az eredményt. Futás közben is átállíthatod a töréspontokat. A forrás módosítása után indíts új hibakeresést.

A megállás helyét a szerkesztő a megnyitott, változatlan forrásban is kiemeli. Ha a program másik fájlban áll meg, a **Hívási verem** megfelelő sorára kattintva ugorhatsz oda.

A **Figyelt kifejezések** mezőbe írd be, hogy `x, x + 2`. Egy helyi változót a mellette lévő **Figyelés** gombbal is felvehetsz. Az **Átlépés** után az `x` mellett 40 → 42, az `x + 2` mellett 42 → 44 jelenik meg. A Stúdió az előző megálláskor ugyanazon a hívási útvonalon látott értékhez hasonlít. A **Nem érhető el** felirat azt jelenti, hogy a kijelölt híváshoz nincs megfelelő adat.

Nyisd le a **Megállási előzmények** részt. A **Régebbi** és az **Újabb** gombbal vagy a fájlnév és a sorszám alapján válthatsz az utolsó 30 látható, forrásfájlhoz köthető megállás között. A fenti példában a **Folytatás** után is visszanézheted az `x` 40-es és 42-es értékét. A hívási verem mellett a legfelső hívás elérhető helyi változóit látod. A figyelt kifejezéseket utólag is módosíthatod. A Stúdió a rögzített adatokból számol, a program futása és a kijelölt programsor változatlan marad.

A feltételek miatt automatikusan átugrott megállások és a kibontott objektumok nem kerülnek a listába. Az előzmények csak a memóriában maradnak. Az **Előzmények törlése** gombbal ürítheted a listát. Új hibakeresés, a kapcsolat bontása vagy a szerkesztő bezárása is törli.

Legfeljebb 12 kifejezést adhatsz meg vesszővel elválasztva. A Stúdió a már beolvasott helyi értékekből számol. Számokon használhatod a `+`, `-`, `*`, `/` és `%` műveletet, valamint zárójeleket. A tizedesjel pont. A figyelés nem hív meg függvényeket és nem olvas objektumtulajdonságokat.

Nyitott hibakereső panel és aktív munkamenet mellett a kódszerkesztőben az **F5** folytatja, a **Shift+F5** leállítja a futást. Az **F10** átlép az utasításon, az **F11** belép a függvénybe, a **Shift+F11** kilép belőle. SQL-ben az utóbbi kettő nem használható. Ha a böngésző lefoglal egy billentyűt, használd a panel gombjait. A terminálban a billentyűk továbbra is a terminált vezérlik.

- A Python a debugpy hibakeresőt használja. Az SQL egyetlen SQLite-kapcsolaton, utasításonként lép. Láthatod az utolsó eredménysort és a módosítások számát.
- A JavaScript, TypeScript, JSX, TSX, C, C++, C#, Java, Go, Rust, PHP, Ruby, Bash, PowerShell, R, Julia és Lua ideiglenes forrásába a Stúdió a szintaxis alapján megállási pontokat illeszt. Soronként az első támogatott utasításnál állhat meg. A **Szünet** a következő ilyen pontnál hat. A szabványos bemenetet a hibakereső használja.
- A hívási verem a megfigyelt hívásokból épül fel, a változók közül az egyszerű értékek egy része látható. Makrók, generált kód, párhuzamos futás és összetett nyelvi szerkezetek esetén a nézet hiányos lehet, vagy a módosított program nem fordul le. A mérési eredményeket a szokásos futtatással állítsd elő.

#### Futtatás a kurzorig

Ha a program megállt, helyezd a kurzort egy végrehajtható sorra, majd nyomd meg a **Ctrl+F10** billentyűkombinációt vagy kattints a **Futtatás a kurzorig** gombra. A megnyitott indítási fájlok közül másik fájlt is választhatsz. Osztott nézetben az utoljára használt szerkesztő kurzora számít.

A Stúdió egyszeri töréspontot használ. Csak akkor folytatja a futást, ha a hibakereső pontosan a kijelölt sort igazolta vissza. Ha a sor nem végrehajtható, válassz másikat. Ha a forrást átírtad, indítsd újra a hibakeresést. Új ideiglenes törésponthoz egy szabad hely kell a 128-ból.

Korábbi töréspont vagy kézi szünet is megállíthatja a programot. Az első látható megálláskor a Stúdió visszaállítja a futás előtt alkalmazott töréspontokat. A kurzor sorában a feltétel vagy a naplózási szabály ellenére is megáll. A futás a kijelölt sor elérése előtt is befejeződhet.

#### Feltételes töréspontok és naplózási pontok

A **Hibakeresés** panelen nyisd le a **Feltételes töréspontok és naplózási pontok** részt. A **Töréspont hozzáadása** gombbal válaszd ki az indításkor átadott forrásfájlt és a sorszámot. Ezt a példát JavaScript-fájllal próbálhatod ki.

```js
let x = 40;
while (x < 43) {
  console.log(x);
  x += 1;
}
```

1. A 3. sorhoz adj meg egy `x >= 42` feltételt. A naplóüzenetet hagyd üresen.
2. Ugyanehhez a sorhoz adj hozzá még egy bejegyzést, ezúttal üres feltétellel és `Érték {x}` naplóüzenettel. Az F9-cel megadott hagyományos töréspontot vedd le erről a sorról, mert az minden találatnál megállítja a futást.
3. Indítsd el a hibakeresést. A naplóban megjelenik a 40, a 41 és a 42. A szerkesztő a 42-es értéknél áll meg. Ha közben átírod a szabályt, kattints a **Jelölt töréspontok alkalmazása** gombra. A módosítás a következő találattól érvényes.

Ugyanezen a példán a feltétel helyett a **Minden N. találat** mezőbe írj `3`-at. Újraindítás után a harmadik alkalommal áll meg a futás a 3. sorban. Ha a naplóüzenet sorában `2`-t adsz meg, csak a második találat kerül a naplóba. A fájl és a sorszám együtt azonosítja a számlálót. Az azonos sorhoz tartozó szabályok ugyanazon a számlálón osztoznak. A feltételt a Stúdió csak a megadott időközönként ellenőrzi. Az üres mező minden találatot enged. A számlálók új futáskor nullázódnak. Ez a beállítás a böngészőben futó élő hibakeresőben is elérhető.

A feltételben helyi nevet hasonlíthatsz össze számmal, idézőjeles szöveggel, logikai értékkel vagy `null` értékkel. Az egyenlőség jele `==`, az eltérésé `!=`. Számoknál a `<`, `<=`, `>` és `>=` jel is használható. A naplóüzenetbe kapcsos zárójelek között helyi változót vagy egyszerű számtani kifejezést írhatsz. A Stúdió a már beolvasott adatokból számol. A feltételek és az üzenetsablonok a szerkesztőben maradnak.

A kézi léptetés elsőbbséget élvez. Ha a szükséges érték hiányzik vagy nem értelmezhető megbízhatóan, a futás megáll. A Stúdió 100 egymást követő automatikus folytatás után szintén megáll. A **Folytatás** gombbal továbbléphetsz. A napló az utolsó 100 üzenetet őrzi meg.

### Interaktív Python-hibakereső

A **Hibakeresés** gombbal ugyanazt a Python-folyamatot vezérelheted fájlváltás és a panel elrejtése után is. A terminál és a hibakereső külön konténert kap. Az egyikben létrehozott fájlokat a másik nem látja.

1. Építsd újra az `omi-code-tools:1` képet, indítsd újra a [helyi hidat](../scripts/code-tools/README.md#start), majd csatlakozz a **Helyi eszközök** panelen.
2. Próbáld ki az alábbi két fájllal. A `helper.py` harmadik sorában nyomd meg az **F9** billentyűt, vagy kattints a sorszám mellett. A `main.py` harmadik sorában is jelölj ki töréspontot.
3. Maradj a `main.py` fájlban. A **Helyi eszközök** alatt jelöld be a `helper.py` fájlt is. A **Hibakeresés** panelen ellenőrizd a fájlokat, majd válaszd a **Python indítása** gombot. Töréspont nélkül a program az első végrehajtható sornál megáll.

**main.py**

```python
from helper import add
seed = 40
print(add(seed))
```

**helper.py**

```python
def add(n):
    nums = [n, 2]
    return sum(nums)
```

Az első megállásnál a **Folytatás** a második töréspontig fut. A **Változók** között nyisd ki a `nums` listát. A **Hívási verem** alatt válaszd a `main.py` sort. Megnyílik a hívás helye, a **Helyi** változóknál látható a `seed` értéke. Újabb **Folytatás** után a kimenetben 42 jelenik meg.

- Az **Átlépés** egy hívást rendszerint egy lépésben hajt végre. A **Belépés** követi a függvényhívást. A **Kilépés a függvényből** visszatér a hívóhoz. Közben egy töréspont is megállíthatja a programot.
- A **Szünet** megszakítási kérelmet küld. Hosszabb natív műveletnél a megállás késhet. A **Leállítás** a teljes munkamenetet megszünteti.
- Az indításkori fájlokban a töréspontok hozzáadása vagy törlése után válaszd a **Jelölt töréspontok alkalmazása** gombot. A pipa mellett a Python által visszaigazolt sorszám látszik. Legfeljebb 128 egyszerű sortöréspont használható. A böngészős hibakereső feltételei és naplóüzenetei külön beállítások.
- Módosított forrásokhoz indíts új munkamenetet. A megváltozott kódnál a panel továbbra is az eredeti sort mutatja, és letiltja az automatikus ugrást és a töréspontok frissítését.

A híd 90 másodperc kapcsolatkimaradás, 20 perc felhasználói tétlenség vagy összesen négy óra után lezárja a munkamenetet. A szerkesztő bezárása és a kapcsolat bontása is leállítja a hibakeresést. Csak megbízható kódot indíts. Pythonban egy objektum értékének megjelenítése is futtathat programkódot a konténerben.

### Interaktív terminál

A kódszerkesztő eszköztárán válaszd a **Terminál** ikont, vagy nyomd meg a **Ctrl + Backquote** billentyűket. A parancspalettán az **Interaktív terminál** névre is rákereshetsz.

1. Frissítés után építsd újra a helyi Docker-képet, indítsd újra a hidat, majd a **Helyi eszközök** panelen párosítsd a Stúdióval. A panelen a saját telepítésedhez tartozó parancsokat látod. A részletes lépéseket a [helyi eszközök útmutatója](../scripts/code-tools/README.md) tartalmazza.
2. Nyisd meg az indítófájlt, és a **Helyi eszközök** panelen jelöld be a további szükséges fájlokat. A terminálban ellenőrizd a listát, majd válaszd a **Bash indítása** gombot.
3. Írd be az alábbi két sort külön-külön. A kettő között elrejtheted a terminált, és másik forrásfájlra válthatsz.

```bash
mkdir proba && cd proba && export ERTEK=42 && echo "$ERTEK" > eredmeny.txt
pwd && cat eredmeny.txt && echo "$ERTEK"
```

A második parancs a `/work/proba` könyvtárat, majd kétszer a `42` értéket írja ki. A nyílbillentyűkkel előhívhatod a korábbi parancsokat, a Tab billentyűvel kiegészítheted a fájlneveket. A `python3` parancs interaktív Python-konzolt nyit. A **Ctrl+C** megszakítja az előtérben futó programot. Üres parancssorban a **Ctrl+D** kiléptet a Pythonból, a Bash parancssorában pedig lezárja a munkamenetet.

A **Terminál elrejtése** mellett a folyamatok tovább futnak. A **Terminál leállítása**, a párosítás bontása és a kódszerkesztő bezárása megszünteti a konténert. A munkamenet 20 percnyi beviteli szünet után, de legkésőbb 4 óra elteltével véget ér. Ha a böngésző és a híd között 90 másodpercig nincs kapcsolat, a híd lezárja a munkamenetet.

**A terminál az induláskor kiválasztott fájlok ideiglenes másolatán dolgozik.** A munkamenet végén a terminálban maradt, át nem vett változtatások elvesznek.

#### Projektfájlok szinkronizálása

1. A futó terminálban nyisd le a **Projektfájlok szinkronizálása** részt. A **Lista frissítése** után az új fájlok is választhatók, például a fenti `proba/eredmeny.txt`.
2. Válassz fájlt, majd kattints a **Fájlok összehasonlítása** gombra. A **Küldés a terminálba** az aktuális piszkozatot másolja a futó munkamenetbe.
3. A **Szerkesztői piszkozat frissítése** átveszi a terminálbeli példányt. A módosítás visszavonható, a piszkozatot külön mentsd. Új, nem üres fájlt a piszkozatok mentése után közvetlenül hozzáadhatsz a projekthez a kiadványból elrejtett forrásként.
4. Átvitel előtt állítsd le a fájlba író programot. Ha mindkét példány megváltozott, a teljes fájl felülírását külön meg kell erősítened. Ha az előnézet időközben elavult, hasonlítsd össze újra a két fájlt.

#### Fájlváltozások figyelése

A **Projektfájlok szinkronizálása** alatt kapcsold be a **Fájlváltozások figyelése** lehetőséget. A funkcióhoz építsd újra a helyi Docker-képet, indítsd újra a frissített hidat, majd párosítsd újra a Stúdiót. Régebbi hídon továbbra is használhatod a kézi összehasonlítást.

A látható terminál nagyjából öt másodpercenként frissíti a fájlneveket és a korábban megosztott fájlok ellenőrzőösszegeit. A jelzés megmutatja, ha a terminálban, a szerkesztőben vagy mindkét helyen változott a fájl. Új fájl esetén csak a név kerül át. A névre kattintva a Stúdió újra beolvassa a fájlt, így az aktuális példányokat hasonlíthatod össze. Minden átvitelhez külön döntés kell.

A figyelés szünetel, ha elrejted a terminált, másik böngészőlapra váltasz vagy kézi fájlműveletet indítasz. Új terminálban alapértelmezés szerint ki van kapcsolva.

#### Több fájl ellenőrzése és átvétele

A **Változások keresése** gomb összeveti a projektet a terminál fájllistájával, és beolvassa a mindkét oldalon szereplő fájlokat. A listában láthatod az eltérések irányát és az azonos fájlok számát. A fájlnévre kattintva külön ellenőrizheted az aktuális változatokat. Ha egy név csak az egyik listán szerepel, abból még nem következik, hogy a fájlt törölték. A terminál listája legfeljebb 256 fájlt mutat.

Ha például a terminálban két forrásfájlt is módosítottál, állítsd le a fájlokat író programot. A keresés után jelöld ki mindkét fájlt, nézd át az előnézeteket, majd válaszd a **Kijelölt piszkozatok frissítése** gombot. Csak az utolsó közös változattal egyező helyi piszkozatokat veheted át együtt. A csoportos előnézet legfeljebb 4 MiB beérkező szöveget tárol.

A kijelölt fájloknál balra a lecserélendő, jobbra az átvitel utáni változatot látod. Átvételkor a projekt, küldéskor a terminál van balra. A piros **−** jelzi a törölt, a zöld **+** a hozzáadott sorokat. Keskeny nézetben a módosított sorok egymás alatt jelennek meg. A sorszámok mindkét változatban az eredeti helyet mutatják.

Az előnézetben a **↓** és **↑** gombbal vagy az **F7** és **Shift+F7** billentyűvel léphetsz a fájl változásai között. A **Sorok megjelenítése** és a **Sorok elrejtése** gombbal nyithatod ki és csukhatod össze a változatlan részeket. A hosszú szakaszokat százasával nézheted át. Ha az összehasonlítás túl nagy, a Stúdió jelzi ezt, és mindkét teljes szöveget megmutatja. Az átvitel mindig a teljes kijelölt fájlokra vonatkozik.

A Stúdió a frissítés előtt ismét ellenőrzi a kijelölt fájlokat. Ha bármelyik ellenőrzés sikertelen, az összes helyi piszkozat érintetlen marad. Ilyenkor futtasd újra a keresést. A sikeres módosításokat fájlonként visszavonhatod. A piszkozatokat külön mentsd el.

#### Több kétoldali eltérés egyesítése

1. Állítsd le a fájlokat író programokat, majd kattints a **Változások keresése** gombra. A **Mindkét változatot ellenőrizd** jelzésű fájlok közül jelöld ki azokat, amelyeket együtt szeretnél egyesíteni. Az átvétel, a küldés és az egyesítés külön művelet.
2. A Stúdió az utolsó közös változat alapján összeilleszti a független módosításokat. Ha ugyanazokat a sorokat mindkét oldalon átírtad, ütközésenként válaszd a **Projekt sorai** vagy a **Terminál sorai** gombot, vagy szerkeszd a feloldást. A **Választás törlése** újra megnyitja az adott ütközést.
3. Ellenőrizd a soronkénti eltéréseket. Balra a jelenlegi piszkozat látható. Jobbra először a terminál példánya, majd az adott fájl összes ütközésének feloldása után az **Egyesített piszkozat előnézete** jelenik meg. A **Kész piszkozatok** számláló mutatja, hány fájl eredménye érvényes.
4. Ha minden kijelölt fájl elkészült, kattints a **Kijelölt egyesítések alkalmazása** gombra, majd erősítsd meg a döntést. Ha elutasítod, a választásaid szerkeszthetők maradnak. Ha a piszkozat, a közös előzmény vagy a terminálfájl az ellenőrzéskor eltér a korábbitól, a teljes köteg kimarad. Ilyenkor indíts új keresést.
5. A módosított piszkozatokban fájlonként visszavonhatod az egyesítést a **Ctrl+Z** billentyűvel. A terminálban minden fájl változatlan marad. Ha oda is át szeretnéd vinni az eredményt, indíts új keresést, és külön küldd át a szerkesztőben módosult fájlokat.

A kijelölés megszüntetése törli az adott fájlhoz tartozó választásokat. Új kereséskor minden feloldást újra át kell nézned. Az egyesítéshez beolvasott terminálváltozatok és az elkészült piszkozatok külön-külön legfeljebb 4 MiB-ot tehetnek ki. Ha nincs közös előzmény, vagy egy fájl már nem fér az előnézetbe, a nevére kattintva egyenként ellenőrizheted.

#### Több fájl küldése a terminálba

1. Állítsd le a fájlokat író programokat a terminálban. Kattints a **Változások keresése** gombra.
2. Jelöld ki **A szerkesztőben módosult** állapotú fájlokat, nézd át a két példányt, majd kattints a **Kijelöltek küldése a terminálba** gombra. Egyszerre egy irányba küldhetsz fájlokat. A kétoldali eltéréseket előbb egyesítsd, majd keresd meg újra a változásokat.
3. A Stúdió az első írás előtt az összes kijelölt fájlt ellenőrzi. Ha valamelyik időközben változott, ismételd meg a keresést. A küldés közben minden írás előtt újra ellenőrzi a fájl változatát.

A küldés fájlonként halad. Hiba vagy megszakítás után az **Elküldve** jelű fájlok módosításai megmaradnak. Ha egy írásról nincs visszaigazolás, a terminál már megkaphatta a változtatást. A **Küldés kimaradt** jelzésű fájlok küldése nem kezdődött meg. Új próbálkozás előtt mindig keresd meg újra a változásokat.

#### Párhuzamos módosítások egyesítése

Ha a terminálban és a szerkesztőben is dolgoztál ugyanazon a fájlon, a **Módosítások egyesítése** részen együtt láthatod az egymástól független javításokat. A számításhoz a Stúdió a futó terminálban megismert utolsó közös változatokat őrzi meg, legfeljebb 256 fájlt és összesen 4 MiB szöveget. Ha a közös változat hiányzik, csak a teljes fájlt viheted át. Nagy összehasonlításnál a teljes fájl egyetlen ütközésként jelenhet meg.

1. Ütközésenként válaszd a **Projekt sorai** vagy a **Terminál sorai** gombot, vagy írd át a szöveget a **Feloldás szerkesztése** mezőben. A **Közös változat** alatt megnézheted az eredeti sorokat is.
2. Ha minden ütközést feloldottál, ellenőrizd az előnézetet. Az **Egyesített piszkozat alkalmazása** újra ellenőrzi mindkét példányt, majd frissíti a szerkesztőt. A módosítást visszavonhatod.
3. A projekt megőrzéséhez mentsd a piszkozatot. A futó terminálban akkor változik meg a fájl, ha újra összehasonlítod a példányokat és a **Küldés a terminálba** gombra kattintasz.

A szinkronizálás nem töröl automatikusan fájlokat. Legfeljebb 256 KiB méretű UTF-8 szöveg vihető át. Rejtett útvonal, hivatkozás és privát LaTeX-helyreállító csomag nem vihető át.

A kézirathoz kapcsolt eredmények készítéséhez továbbra is a kódszerkesztő futtatási parancsát használd. A terminál helyi, hálózat nélküli Linux-konténerben fut. Az SSH-alagúton keresztül az egyszeri parancsfuttatás marad elérhető.

### Futtatási profilok és interaktív konzol

Nyisd meg a **Futtatási profilok és konzol** panelt. Válaszd ki az indítófájlt. A **Paraméterek** mezőbe soronként egy értéket írj. A soron belüli szóköz az érték része. A **Bemeneti sorok** mező a program által beolvasandó szöveg. A profil megnevezése után a **Profil mentése** a kiválasztott indítófájlt, a paramétereket, az előre megadott bemenetet és az interaktív kapcsoló állását tárolja. A mentés és a profil kiválasztása önmagában nem futtat kódot.

Például egy Python-fájlba írd be az alábbi programot.

```python
import sys
hely = input("Település? ")
darab = int(input("Darabszám? "))
print(sys.argv[1], hely, darab)
```

Adj meg paraméterként egy évszámot, például `1720`-at, a bemeneti sorokhoz pedig írd be, hogy `Kolozsvár`. Kapcsold be az **Interaktív adatbevitel** lehetőséget. A **Futtatás a konzolon** gombbal indítsd el a programot. Az első beolvasás felhasználja a mentett városnevet. A másodiknál a futás megáll. A **Konzolbemenet** mezőbe írj be egy számot, majd nyomj Entert. A futás közben beírt válaszok nem kerülnek a mentett profilba.

| Nyelv | Első paraméter | Egy sor beolvasása |
|---|---|---|
| Python | `sys.argv[1]` | `input()` |
| JavaScript, TypeScript | `scriptArgs[0]` | `readline()` vagy `prompt("Név?")` |
| Lua | `arg[1]` | `io.read()` |

A **Bemenet lezárása** fájlvéget jelez. Ilyenkor a Python `input()` függvénye `EOFError` kivételt ad, a JavaScript és a TypeScript `null`, a Lua `nil` értéket kap. A **Leállítás**, a panel bezárása vagy a forrás módosítása megszakítja a futást. A konzol a bemenetkéréseknél és a futás végén mutatja a kimenetet. A várakozás nem számít bele az öt másodperces futási keretbe.

Python és Lua esetén az élő adatbevitel WebAssembly JSPI-t igényel. Enélkül a bemeneti sorokat előre megadhatod. Az SQL továbbra is a **Helyi futtatás** gombbal futtatható. A konzol külön előnézetet ad. A kézirat kapcsolt eredményeit változatlanul hagyja.

Legfeljebb 16 profil menthető. A paraméterek száma legfeljebb 64, összesített JSON-hosszuk és az előre megadott bemenet hossza külön-külön legfeljebb 16 384 UTF-16 kódegység. Futás közben legfeljebb 128 kérés fogadható, válaszonként 4096, a sortörésekkel együtt összesen 16 384 kódegységig. A helyi profilokat a **Profil törlése** gombbal távolíthatod el. Jelszót, hozzáférési kulcsot vagy bizalmas kutatási adatot ne ments profilba.

### Több fájl futtatása a Projektben

Alapértelmezés szerint a megnyitott fájlból indul a program. Ha van másik futtatható forrás a Projektben, az **Indítófájl** listából választhatod ki. A választás csak a megnyitott szerkesztőben érvényes, és önmagában nem indít futtatást. A **Helyi futtatás** gombbal vagy a **Ctrl+Enter** billentyűvel indíthatod.

A Stúdió az indítófájlból kiindulva követi a közvetlen és közvetett hivatkozásokat. Az éppen szerkesztett fájlt az aktuális nevével és tartalmával veszi figyelembe, akkor is, ha még nem alkalmaztad a módosításokat. A különálló programok érintetlenek maradnak. A függőségeket a **Projekt ellenőrzése** gombbal előre áttekintheted. A futtató akkor is megkeresi őket, ha az automatikus kódellenőrzést kikapcsoltad.

Ha másik fájlt indítasz, a **Helyi kimenet** panelen előnézetet kapsz. A panel jelzi, hogy az aktuális fájl szerepel-e a program függőségei között. Az indítófájl váltása megszakítja a futó programot és törli a korábbi kimenetet. A szerkesztett szöveg megmarad.

#### Az előnézet átvitele az indítófájlhoz

Ha egy segédfájlt szerkesztesz, és a kiválasztott program függ tőle, sikeres futtatás után átviheted a kimenetet az indítófájlhoz. A program ilyenkor nem fut le újra. Így például a véletlen mintavétel eredménye változatlan marad.

- Új segédfájlnál a **Forrás hozzáadása és az indítófájl megnyitása** gomb beilleszti a fájlt a Projektbe. A publikációból való kihagyás beállítását is megőrzi. Ez a lehetőség a **Forráskód hozzáadása** gombbal megnyitott vázlatban is elérhető.
- Az **Indítófájl megnyitása az eredménnyel** gomb a kézirat módosítása nélkül átléptet a főprogramhoz.
- Ha módosítottad a segédfájlt, a **Módosítások alkalmazása és az indítófájl megnyitása** gomb először frissíti a segédfájl kódblokkját a Projektben. Ez a módosítás akkor is megmarad, ha a főprogramnál végül nem frissíted a táblázatot vagy a grafikont.

Az átvitelhez a Projekt forrásainak egyezniük kell a futtatáskor használt változattal. Ha közben valaki módosítja a kéziratot, a Stúdió érvényteleníti az előnézetet. Másik programhoz tartozó segédfájl szerkesztésekor csak előnézetet kapsz.

#### Kipróbálható példa két Python-fájllal

1. Hozz létre egy Projektet Python-kezdőfájllal. A **Forráskód hozzáadása** gombbal hozz létre egy `szamitas.py` nevű fájlt. Írd bele az alábbi függvényt, majd illeszd be a Projektbe.

   ```python
   def osszesit(adatok):
       return sum(adatok)
   ```

2. Nyisd meg a `main.py` fájlt, és futtasd az alábbi kódot.

   ```python
   import omi
   from szamitas import osszesit

   adatok = [["Év", "Darab"], ["1720", osszesit([18, 24])]]
   omi.chart("bar", adatok, "Fennmaradt iratok")
   ```

3. A grafikonon a 42-es érték jelenik meg. Illeszd be együtt a kódot és a grafikont.
4. Nyisd meg a `szamitas.py` fájlt, és cseréld a függvény törzsét a `return sum(adatok) + 1` sorra. Válaszd a `main.py` fájlt az **Indítófájl** listában, és nyomd meg a **Ctrl+Enter** billentyűkombinációt. Az előnézetben 43 jelenik meg. A kéziratban továbbra is 42 látható.
5. Kattints a **Módosítások alkalmazása és az indítófájl megnyitása** gombra. A `main.py` szerkesztőjében megjelenik az előnézet a 43-as értékkel. A kéziratban a grafikon még elavultként szerepel.
6. Ellenőrizd a kiválasztott grafikont, majd kattints a **Grafikon frissítése** gombra. A kéziratban most már 43 látható, és a grafikon továbbra is a `main.py` fájlhoz kapcsolódik.

#### Melyik fájl hogyan tölthető be?

| Belépési pont | Helyi függőség |
| --- | --- |
| JavaScript, TypeScript | Az `import { osszeg } from "./szamitas"` a helyi modult keresi. A `.js` és `.ts` modulok együtt is használhatók. A `require("./szamitas")` és a JSON alapértelmezett importja is támogatott. Az `import type` önmagában nem futtatja a modult. |
| Python | A projekt gyökerében a `from szamitas import osszesit` és a `from .szamitas import osszesit` is a `szamitas.py` fájlt keresi. A csomagolt standard könyvtár és az `omi` segédfüggvények elérhetők. A saját fájlnak adj ezekétől eltérő nevet. |
| Lua | A `local adatok = require("adatok")` az `adatok.lua` által visszaadott értéket használja. |
| SQLite | Írd a fájl elejére külön sorba a `-- omi:include alap.sql` megjegyzést. Több ilyen sor is lehet az első SQL-utasítás előtt. A Stúdió a függőségi sorrendet követve minden előkészítő fájlt egyszer futtat, majd ugyanabban az üresen indult adatbázisban végrehajtja a fő fájlt. A táblázatos kimenethez csak a végső lekérdezés adjon vissza sorokat. |

A projektfájlokat a nevükkel hivatkozd. A futtató a közvetlenül megadott helyi függőségeket követi, külső csomagtárak és menet közben előállított modulnevek feloldása nélkül. A körkörös vagy többértelmű helyi hivatkozás megszakítja a futtatást. Hiányzó függőség vagy futási hiba esetén a hibajelzés megmarad, és a részeredmény nem illeszthető be.

#### Adatfájlok használata a Projektben

Új forrás hozzáadásakor válaszd az **Adatfájl importálása** gombot. CSV-nél ellenőrizd az elválasztójelet, XLSX-nél válaszd ki a munkalapot. A **Betöltés a piszkozatba** után nézd át a kapott JSON-t, majd illeszd be a kéziratba. A fájl alapból rejtett a kiadványban. A projekt és a teljes projektet tartalmazó mentés továbbra is tartalmazza az adatokat.

A CSV és az Excel sorai szöveges cellákból álló tömbökként kerülnek a projektbe, a fejléc is az első sorban marad. Az Excelből a képlet legutóbb mentett értéke kerül át. Ha ez hiányzik, számoltasd újra és mentsd el a munkafüzetet. Az import egy másolatot készít. A külső fájl későbbi módosításai után a projektben lévő JSON-t is frissítened kell. A fájl legfeljebb 4 MiB, a táblázat 10 000 cella, a létrehozott JSON 256 KiB lehet.

Például egy `adatok.csv` fájlban az első oszlop a kategória, a második a darabszám. Egy külön `omi.params.json` fájl tartalma legyen `{"szorzo": 2}`. A projekt gyökerében lévő indítófájlokból így használhatod őket.

```python
import omi
sorok = omi.data("data/adatok.csv.json")
szorzo = omi.data("omi.params.json")["szorzo"]
print(sum(int(sor[1]) for sor in sorok[1:]) * szorzo)
```

```javascript
import sorok from "./data/adatok.csv.json"
import param from "./omi.params.json"
console.log(sorok.slice(1).reduce((n, sor) => n + Number(sor[1]), 0) * param.szorzo)
```

Pythonban az `omi.data` argumentumaként idézőjelben add meg a projekt gyökeréhez viszonyított útvonalat. A JavaScript-példa TypeScriptben is használható. Az `adatok.xlsx` útvonala `data/adatok.xlsx.json`, az `adatok.json` útvonala `data/adatok.json`.

#### Projektmappák és csomagverziók

A fájlnév mezőben írd be például az `app/main.ts` és a `lib/osszeg.ts` nevet. A forrásválasztó mappák szerint csoportosítja a fájlokat. Az útvonalban legfeljebb nyolc mappát használhatsz. A mappák a Projektben élnek. Az önálló fájlmentés továbbra is egy fájlt ment.

- JavaScript és TypeScript esetén az `app/main.ts` fájlból az `import { osszeg } from "../lib/osszeg"` hivatkozás éri el a közös modult.
- Pythonban a `from lib.osszeg import osszeg` a `lib/osszeg.py` fájlt keresi. A `from .adat import n` az aktuális mappa `adat.py` fájljára hivatkozik.
- Luában a `require("../lib/osszeg")`, SQL-ben a `-- omi:include ../db/alap.sql` útvonal a hivatkozó fájlhoz képest értendő.

A gyökérből kilépő útvonalak nem használhatók. Mappaváltáskor az importokat kézzel igazítsd az új helyhez, majd ellenőrizd újra a Projektet.

JavaScript- és TypeScript-könyvtárhoz másold be a használni kívánt kiadás forrását például `vendor/stats/1.0.0/index.js` néven. A gyökérben lévő `omi.lock.json` tartalma legyen `{"packages":{"stats":"1.0.0"}}`. Ezután a `stats` névvel importálhatod a könyvtárat. A **Helyi csomagok** részen ellenőrizheted a hozzárendelést. Másik verzió kipróbálásához adj hozzá új verziómappát és módosítsd a rögzített verziót. A futtató pontos, három számból álló verziót vár. A csomag forrását a felhasználó adja meg, a Stúdió nem tölt le csomagokat vagy futtat telepítőszkripteket.

Pythonban egy tisztán Python-forrásból álló helyi modul két változatát így próbálhatod ki.

1. A `vendor/python/stats/1.0.0/stats.py` fájlba írd az `n = 42`, a `vendor/python/stats/2.0.0/stats.py` fájlba az `n = 24` sort.
2. A projekt gyökerében az `omi.lock.json` tartalma legyen `{"python":{"stats":"1.0.0"}}`. Ha már van `packages` szakasz, mellette vedd fel a `python` objektumot.
3. A `main.py` fájl első sorába írd a `from stats import n`, a másodikba a `print(n)` utasítást. Futtatáskor az eredmény 42.
4. A **Helyi csomagok · Python** részen válaszd az **omi.lock.json szerkesztése** gombot. A megnyitott fájlnál ugyanitt a **Csomagverzió** listából válaszd a `2.0.0` kiadást. Ellenőrizd a piszkozatot, majd alkalmazd a módosítást. Az új futtatás eredménye 24.

Többmodulos névtércsomagnál például a `vendor/python/stats/1.0.0/stats/calc.py` fájlnak a `stats.calc` modulnév felel meg. Az elemző, a definícióra ugrás és a futtató a rögzített verziót követi. A zárolási fájl és a használt modulok változása befolyásolja a kapcsolt eredmények érvényességét. Hiányzó kiadás vagy azonos nevű helyi modul esetén ellenőrizd az útvonalakat. A Stúdió nem telepít PyPI-csomagokat vagy natív bővítményeket.

### Az eredmény beszúrása a kéziratba

Nyisd meg a kódszerkesztőt egy szerkeszthető kéziratból. Sikeres futtatás után, ha van szöveges kimenet, a **Helyi kimenet** panel két műveletet kínál.

- **Eredmény beszúrása** – Csak a kimenetet illeszti be az aktuális bekezdés vagy kódblokk után. Üres, önálló bekezdés esetén annak helyére kerül. A meglévő forráskód változatlan marad. Ha van mentetlen kódod, a szerkesztő nyitva marad, így fájlba mentheted.
- **Kód és eredmény beszúrása** – Beilleszti a kódot vagy frissíti a megnyitott kódblokkot, majd közvetlenül utána beszúrja az eredményt. A két változtatást együtt vonhatod vissza.

A zöld szegélyű eredményblokk szerkeszthető, megőrzi a sortöréseket és a behúzásokat. A kiírt HTML is szövegként jelenik meg. Az eredmény a kézirattal együtt menthető és megosztható. Újabb futtatáskor a korábban beillesztett eredmények megmaradnak.

A forrás vagy a nyelv módosítása után futtasd újra a kódot. Hibaüzenetet, leállított futásból származó vagy a méretkorlát miatt csonkolt kimenetet a beszúró gombokkal nem lehet közzétenni.

### Szerkeszthető táblázat és grafikon

A **Helyi kimenet** panel a szabályos adatsorokat előnézetben mutatja. A **Kimenet formátuma** listában választhatsz egyszerű szöveget, táblázatot vagy grafikont. Ellenőrizd, hogy az első sor fejléc-e. A grafikon típusát is beállíthatod a beszúrás előtt.

- A **Táblázat beszúrása** vagy **Grafikon beszúrása** gombbal csak az eredményt helyezed el. A forráskód is bekerül, ha a **Kód és táblázat beszúrása** vagy **Kód és grafikon beszúrása** lehetőséget választod.
- A kéziratban közvetlenül átírhatod a táblázat celláit. A grafikon alatt nyisd le a forrásadatokat, és módosítsd a számokat vagy a feliratokat. A diagram az adatokat követi. A cím, a típus, a színezés és a jelmagyarázat később is változtatható.
- A beillesztett táblázat és grafikon saját adatokat tárol a kéziratban. A kód újrafuttatása nem írja felül az előző eredményt. A beszúráshoz vizuális elemek szerkesztésére is jogosultnak kell lenned.

#### Matematikai függvényábra a kiadványban

Ha már ismered a képletet, a **Beszúrás → Kutatási modulok → Matematika → Függvényábra** útvonalon közvetlenül elkészítheted az ábrát. Ha a Matematika modul hiányzik a menüből, előbb aktiváld a munkaterületen. A már beszúrt ábra kikapcsolt modul mellett is szerkeszthető.

1. Írj soronként egy kifejezést, például `sin(x)` és `cos(x)`. Az `y =` előtagot hagyd el. Legfeljebb négy görbe kerülhet egy ábrára.
2. Add meg az x tengely alsó és felső határát. Az y tengelyt automatikusan skálázza a Stúdió, ha mindkét határ üres. Az `1/x` ábrázolásához próbáld ki mindkét tengelyen a −5 és 5 közötti tartományt.
3. Adj címet az ábrának, írd be a tengelyfeliratokat és a képaláírást, majd ellenőrizd az előnézetet. A **Függvényábra beszúrása** a képletet és a mintapontokat is a kéziratba menti.
4. A beszúrt ábra **Függvényábra** gombjával újra megnyithatod a képleteket. Az **Ábra frissítése** alkalmazza a változtatást. A mintapontokat a forrásadatoknál olvashatod. A diagram beállításainál a rács és a jelmagyarázat ki- és bekapcsolható. Fekete-fehér nyomtatásnál a monokróm stílus eltérő vonalmintákkal különbözteti meg a görbéket.

**Kódból készített ábra.** A Python-, JavaScript- és TypeScript-szerkesztőben a **Függvényábra** eszköz vagy a parancspaletta megnyitja ugyanezt az előnézetet. Az **Ábrázoló kód beszúrása** az aktuális sor után helyezi el a hívást, az üres sort közvetlenül kitölti. A programot külön indítsd el. A futtatás kimenetében csak az ábra szerepeljen.

```python
import omi
omi.plot(["sin(x)", "cos(x)"], -6.28, 6.28, x_label="Idő (s)", title="Harmonikus mozgás")
```

JavaScriptben és TypeScriptben ugyanazt a kifejezésnyelvet használhatod.

```javascript
console.plot("1/x", -5, 5, { yMin: -5, yMax: 5, title: "Reciprokfüggvény" });
```

Ha az ábrát összekapcsoltad a forrásával, a képleteket és a tengelyeket a kódban módosítsd. Futtasd újra, majd hagyd jóvá a grafikon frissítését. A kéziratban beállított cím, képaláírás és stílus megmarad. Az eredményelőzményekben a két görbesor a saját tengelyeivel jelenik meg. A korábbi változat visszaállításakor a mintapontokkal együtt a képlet és a tengelybeállítás is visszatér.

**Jelölés és pontosság.** A változó `x`, az állandók `pi`, `π` és `e`. Használható a `+`, `-`, `*`, `/`, `^` vagy `**`, valamint a zárójel. A szorzásjelet írd ki, a képleten belül tizedespontot használj. A `sin`, `cos`, `tan`, `asin`, `acos`, `atan` radiánokkal dolgozik. További függvények a `sqrt`, `abs`, `exp`, a természetes logaritmus (`ln` vagy `log`) és a tízes alapú `log10`. A képlet legfeljebb 128 karakterből és 96 nyelvi elemből állhat.

Görbénként 401 egyenletesen elosztott mintapont készül. A nem értelmezett értékek helye üres marad. A köztes ellenőrzés egyes pólusokat felismer, de egy keskeny csúcs, gyors rezgés vagy szakadás kimaradhat. Kiadás előtt ellenőrizd szűkebb tartományban is a kritikus szakaszokat. A HTML és a PDF nyomtatási nézete vektoros SVG-t kap. A JATS a többi diagramhoz hasonlóan a forrásadatokat és a beállításokat OMI JSON-médiaként tárolja. A végleges JATS-grafikát a kiadói feldolgozásnak kell elkészítenie.

#### Táblázat vagy grafikon kapcsolása a forráskódhoz

Ha a **Kód és táblázat beszúrása** vagy a **Kód és grafikon beszúrása** gombot választod, az összekapcsolás alapból be van jelölve. A jelölést beszúrás előtt törölheted. Már megnyitott kéziratbeli kódblokknál az új eredményt a **Kapcsolás ehhez a kódblokkhoz** jelölőnégyzettel akkor is hozzárendelheted, ha csak az eredményt szúrod be.

Korábban beszúrt eredményt is összekapcsolhatsz a forrásával.

1. Kattints duplán a kézirat kódblokkjára, és nyisd le a **Kapcsolt eredmények** panelt.
2. Válaszd ki a táblázatot vagy grafikont az aktuális tanulmányból. Kattints a **Kapcsolás ehhez a kódblokkhoz** gombra. A kapcsolat mentéséhez nem kell futtatni a kódot, és az adatok változatlanok maradnak.
3. Módosítsd a kódot, majd indítsd el a **Helyi futtatás** műveletet. Felismerhető táblázatos kimenetnél a Stúdió előre kiválasztja a kapcsolt eredményt. Ellenőrizd az előnézetet, majd a megfelelő frissítőgombbal hagyd jóvá a cserét.

Egy kódblokkhoz több eredmény is tartozhat. A **Kimenet helye** lista a figyelmeztetésből megnyitott elemet választja ki. Ha közvetlenül a kódot nyitod meg, a Stúdió először a nem naprakész, majd a még nem ellenőrzött eredmények közül ajánlja fel az elsőt. Ha mindegyik naprakész, a kézirat sorrendje szerinti első kapcsolt elemet választja ki. A többit a **Kapcsolt** jelölésről ismered fel. Egyszerre csak a kiválasztott elem frissül. Ha új példányt szeretnél, válaszd a **Beszúrás új elemként** lehetőséget.

Egy eredménynek egyszerre egy forrása lehet. A **Kapcsolt eredmények** panelen a kapcsolat másik kódblokkhoz rendelhető vagy megszüntethető. A **Kapcsolat megszüntetése** mindkét elemet megőrzi.

A kapcsolatot a Stúdió a kéziratbeli kódblokk azonosítójával menti az `.omi` fájlba. Ha a forrás csak külön fájlban van, a tartós kapcsolathoz előbb szúrd be a kódot a kéziratba. A fájl nevét és elérési útját a Stúdió nem használja az eredmény azonosítására. A kézirat megnyitása nem futtatja a kódot.

#### Futtatási adatok

Nyisd meg a forráshoz kapcsolt eredmények listáját, válaszd ki a táblázatot vagy grafikont, és nyisd le a **Futtatási adatok** részt. Új futtatásból származó kapcsolt eredménynél megtalálod a rögzítés idejét, az indítófájl nevét és lenyomatát, a futtatókörnyezet verzióját, valamint a feloldott bemenetek útvonalát és SHA-256-lenyomatát. A használt, verzióhoz kötött projektcsomagok verziója is megmarad. A futtató verziójának változása után a Stúdió újrafuttatást jelez.

Ha a kód beolvassa az `omi.params.json` fájlt, annak tartalma 16 384 karakterig az eredménnyel és annak előzményeivel együtt mentődik. Ennél nagyobb fájlnál csak a lenyomat és az útvonal kerül be. Titkos adatot ne írj a paraméterek közé. Az interaktív konzol válaszait a Stúdió nem rögzíti itt. A nyilvános kiadványból a futtatási adatok kimaradnak. Az ismétléshez őrizd meg a projekt adott verzióját a forrásokkal és az adatokkal együtt.

#### Miből látom, hogy újra kell futtatni a kódot?

Ha a kéziratban átírod a forrást, a kapcsolt táblázatnál vagy grafikonnál megjelenik a **Nem naprakész** jelzés. A kódszerkesztőben már gépelés közben láthatod, hány eredményt érint a módosítás. A programnyelv váltása is számít. A forrás elrejtése vagy a táblázat formázása nem változtatja meg az állapotot.

1. Az érintett elemnél válaszd a **Forrás megnyitása újrafuttatáshoz** gombot. Ellenőrizd a kódot, majd válaszd a **Helyi újrafuttatás** gombot.
2. Nézd meg az előnézetet és a kiválasztott célt. A futtatás önmagában még semmit sem ír át a kéziratban.
3. Ha a kódszerkesztőben is változtattál a forráson, a **Kód és táblázat frissítése** vagy a **Kód és grafikon frissítése** gombbal mentsd együtt a kettőt. Ha csak az eredményt frissíted, a kéziratban maradó eltérő forrás miatt továbbra is láthatod a figyelmeztetést.

A Stúdió minden eredményhez külön menti az utoljára elfogadott kód és programnyelv ellenőrzőösszegét az `.omi` fájlban. Ha visszaállítod azt a kódváltozatot, a jelzés eltűnik. A kézzel létrehozott és a korábbi, ellenőrzőösszeg nélküli kapcsolatok az első jóváhagyott frissítésig **Még nincs ellenőrizve** jelzést kapnak. Hiányzó vagy többször szereplő forrásazonosítónál ellenőrizd a kapcsolatot.

A Projektben az elfogadott eredményhez a Stúdió megőrzi a hivatkozott modulok nevét, és a közvetett függőségek tartalmát is figyelembe veszi az ellenőrzőösszegben. A segédfájl törlése, átnevezése vagy módosítása is elavulttá teheti az eredményt. Egy független fájl módosítása nem érinti. A hivatkozások listája kimarad a publikációból. A kézzel módosított adatokat és a külső adatforrások változását nem ellenőrzi. Az ellenőrzőösszeg és a figyelmeztetés kimarad a publikációból.

#### Együttes frissítés publikálás előtt

A Stúdió a publikációs fájlok előállítása, a nyomdai előkészítés és az OJS- vagy OMP-átadás előkészítése előtt átnézi a teljes kéziratot. A kötet többi tanulmányát és a publikációból elrejtett kódblokkokat is ellenőrzi. Az egyszerű `.omi` mentéshez nem kell újrafuttatni a forrásokat.

Ha minden kapcsolt eredmény naprakész, a művelet külön kérdés nélkül folytatódik. Egyébként megnyílik a **Kapcsolt eredmények ellenőrzése** ablak.

1. Nézd át a felsorolt táblázatokat és grafikonokat. A Stúdió előre kijelöli az elavult, futtatható elemeket. A még nem ellenőrzött kapcsolatokat külön jelölheted ki. A hiányzó vagy nem egyértelmű kapcsolatot előbb a kéziratban kell javítani.
2. A **Forrás megtekintése** alatt ellenőrizd a kódot, különösen másoktól kapott kéziratban. A **Kijelölt források újrafuttatása** gombbal indítsd a számítást. Ha egy kódblokk több eredményhez tartozik, egyszer fut le. A különböző források egymás után futnak a saját eszközödön.
3. Ellenőrizd az adatok előnézetét és a méretváltozásokat. A Stúdió kiemeli a megváltozott cellákat. A **Frissítések alkalmazása** együtt cseréli a kijelölt adatokat. A kompatibilis formázás megmarad, a kézzel javított értékeket az új futás felülírja.

Ha egy futás hibás, vagy az új adatok nem illenek az eredményhez, a teljes kijelölés változatlan marad. A **Kijelölés módosítása** gombbal kihagyhatod a hibás elemet. Ha marad ellenőrzendő eredmény, a publikálás megáll. A korábban ellenőrzött példányhoz kötött műveleteket, például a teljes lapszám átadásának előkészítését, frissítés után újra kell indítani.

A **Mégse** megszakítja az adott műveletet. A **Folytatás frissítés nélkül** egyszeri döntés, amely megtartja a jelenlegi értékeket és a figyelmeztetéseket.

#### Eredmények közös szerkesztésben

A tulajdonos, a szerkesztő és az írási jogosultságú szerző szinkronizált kapcsolat mellett ugyanitt frissítheti egyszerre a kijelölt eredményeket. A megtekintő ellenőrizheti az állapotukat. Az elfogadásra váró, csak olvasható munkamenetben az együttes frissítés nem érhető el.

A kód a frissítést kezdeményező eszközön fut. A többi szerkesztő a jóváhagyott adatokat egy közös módosításként kapja meg, akkor is, ha az elemek több tanulmányban vannak. Náluk a kód nem indul el.

Ha az előnézet megnyitása óta a közös kézirat változott, indítsd újra az ellenőrzést. A Stúdió a régi előnézettel nem írja felül az időközben beérkezett módosításokat. A publikálás megvárja a szinkronizálás visszaigazolását. Ha a kapcsolat a jóváhagyás után megszakad, a helyi példány már mutathatja az új adatokat. Ellenőrizd a közös kéziratot újracsatlakozás után, mielőtt újra publikálnál.

#### Ki frissítette az eredményt? Hogyan állíthatom vissza?

Közös szerkesztésben a kapcsolt táblázat és grafikon felett látható, ki és mikor hozta létre, frissítette vagy állította vissza az eredményt. Együttes frissítésnél minden érintett elem ugyanazt az időpontot kapja. A megtekintők is láthatják az előzményeket. A kézi cellajavítások és a formázási műveletek külön nem szerepelnek a listában.

1. Nyisd le az **Eredményelőzmények** listát. A legutóbbi korábbi változat áll elöl. Az adatok mérete és az első néhány sor segít azonosítani a változatot.
2. Válaszd az **Eredmény visszaállítása** gombot a kívánt változatnál. Ellenőrizd az előnézetet, majd válaszd a **Visszaállítás jóváhagyása** gombot. Ehhez szerkesztési jog és szinkronizált kapcsolat kell. Ha közben valaki módosította az elemet, ellenőrizd újra a tartalmát.
3. Csak az adott elem adatai cserélődnek le, a kézi adatjavításokat is beleértve. A Stúdió megtartja a feliratot és a kompatibilis formázást. A kód változatlan marad és nem fut le. Ha a visszaállított eredmény régebbi kódhoz tartozik, ismét megjelenik az elavultsági jelzés.
4. A visszaállítás is bekerül az előzményekbe. A közvetlenül előtte látható adatokat ugyanebből a listából választhatod ki. A kapcsolat megszüntetése vagy másik forráshoz rendelése törli az elemhez tartozó listát.

Az előzmények eredményenként legfeljebb 10 korábbi változatot őriznek, összesen 512 KiB mérethatárig. Nagy adatoknál kevesebb változat fér el, a keretnél nagyobb változat nem menthető a listába. Ha túl nagy az együttes frissítés, válassz egyszerre kevesebb elemet.

A név a szerkesztő profiljából, az időpont a műveletet kezdeményező eszköz órájából származik. Az időpont a megtekintő helyi idejében jelenik meg. A szerkeszthető előzmények nem hitelesített naplóbejegyzések. A korábban nem rögzített nevet és időpontot utólag nem lehet megállapítani.

**Megosztáskor** a közös munkapéldány és a szerkeszthető `.omi` fájl tartalmazza a neveket és a korábbi adatokat. A publikált változatból a Stúdió kihagyja az eredményelőzményeket.

#### Korábbi és aktuális eredmények összehasonlítása

A kapcsolt táblázat vagy grafikon felett nyisd le az **Eredményelőzmények** listát. Keresd meg a kívánt változatot, majd válaszd az **Összehasonlítás az aktuálissal** gombot. Ezt megtekintőként is megteheted. Az összehasonlítás a saját eszközödön történik, a kód nem fut le, és a kézirat változatlan marad.

- **Táblázat.** A sárga cellákban nyíl mutat a korábbi értékről az aktuálisra. Az új értékeket zöld háttér és pluszjel, a törölteket piros háttér és mínuszjel jelöli. Az üres cella külön jelzést kap. A változatlan sorokat és oszlopokat elrejtheted. A sorszámok és az oszlopszámok szűrés után is az eredeti helyet mutatják.
- **Grafikon.** A felső sáv a korábbi, az alsó az aktuális érték. Az összes adatpont közös skálát használ. A számok mellett zárójelben láthatod az előjeles különbséget. A **Csak a változott adatpontok** szűrővel a módosított kategória- és sorozatnevekhez tartozó pontokat is megtalálod. Az **Adattáblázat** gombbal a pontos cellaértékeket nézheted meg.
- **Eredeti grafikonok.** A **Változások kiemelése az eredeti grafikonokon** részt lenyitva karikák jelzik az érintett pontokat, oszlopokat vagy körcikkeket. A két ábra az aktuális grafikontípust és külön léptéket használ. Ez a nézet akkor érhető el, ha mindkét adatsor ábrázolható, legfeljebb 12 kategóriával és 5 adatsorral. Nagyobb eredményeknél a sávok és a táblázat lapozásával nézheted át az összes adatot.

**Kulcsoszlop választása**

Alapbeállításként a Stúdió hely szerint párosítja a sorokat. Ha a két változatban eltér a sorrend, válassz a **Kulcsoszlop** listából olyan oszlopot, amely mindkét változatban egyértelműen azonosítja a sorokat. Ilyen lehet például egy leltári szám vagy egy grafikon egyedi évszámokat tartalmazó oszlopa.

- Azonos kulcs mellett a sor áthelyezése önmagában nem számít változásnak. A táblázat bal szélén a korábbi és az aktuális sorszámot látod. Szűrés és lapozás közben a kulcsoszlop az első adatoszlop marad.
- A Stúdió az aktuális sorrendet követi, majd a törölt sorokat a lista végén mutatja. Ha maga a kulcs változott meg, a régi sor töröltként, az új hozzáadottként jelenik meg. A grafikonokon mindkét változatban a megfelelő adatpont kap kiemelést.
- A kulcsok pontos szövege számít, így például a `01` és az `1` külön azonosító. Üres, csak szóközből álló vagy ismétlődő kulcsnál a Stúdió megjelöli az érintett változatot és sort. Válassz másik kulcsot, vagy térj vissza a **Párosítás hely szerint** beállításhoz.
- A Stúdió az aktuális táblázatban beállított fejlécsorokat mindkét változatban kihagyja a kulcsok keresésekor. Grafikonon az első sor a fejléc. A fejléceket és az oszlopokat továbbra is hely szerint hasonlítja össze.

A választás csak a megnyitott összehasonlításra érvényes. Az összesítés a fejléc celláit is figyelembe veszi. A formázás és a forráskód eltéréseit ez a nézet nem vizsgálja.

Ha egy másik szerkesztő közben megváltoztatja az eredményt, zárd be az ablakot, és válaszd ki újra az összehasonlítandó változatot. A visszaállítást továbbra is külön kell jóváhagyni.

#### Korábbi eredmény frissítése

1. Kattints duplán a kézirat kódblokkjára. Ha a forrást külön fájlba mentetted, nyisd meg a kódszerkesztőt a kéziratból, majd töltsd be a fájlt.
2. Módosítsd a kódot, és válaszd a **Helyi futtatás** gombot. A **Kimenet helye** listában keresd meg a korábbi táblázatot vagy grafikont. A sorszám, a cím vagy a fejléc és a méret segít azonosítani. Kapcsolt eredmény hiányában az alapbeállítás a **Beszúrás új elemként**.
3. Ellenőrizd az előnézetet és a méretváltozást. A **Táblázat frissítése** vagy a **Grafikon frissítése** csak az adatokat cseréli. A kézzel javított értékeket is felülírja. Ha a kéziratban a kódot is módosítani szeretnéd, válaszd a **Kód és táblázat frissítése** vagy a **Kód és grafikon frissítése** gombot. A két módosítást egy lépésben vonhatod vissza.

A grafikon típusa, stílusa, címe, felirata, rácsa, értékjelzése és jelmagyarázata megmarad. Ha az új adatok nem ábrázolhatók a korábbi típussal, válassz másik célt, vagy szúrj be új grafikont.

A táblázatban a megmaradó cellák helye határozza meg a formázást. Ha a kód átrendezi a sorokat, az adott helyen marad például a háttérszín. Megmarad a táblázat felirata, stílusa, fejlécbeállítása, az oszlopszélességek aránya, a sormagasság és az egységesen formázott cellaszöveg stílusa is. A táblázatból kikerülő sorok és oszlopok egyedi beállításai törlődnek.

Ha az új érték egyesített cella alá kerülne, vagy a csere összetett tartalmat, például jegyzetet, hivatkozást vagy eltérően formázott szövegrészeket érintene, a Stúdió letiltja a frissítést. Az eredményt ilyenkor új elemként is beszúrhatod.

#### Python

Másold a következő példát a szerkesztőbe, válaszd a Python nyelvet, majd indítsd el a futtatást.

```python
import omi

adatok = [
    ["Év", "Levelek", "Jegyzőkönyvek"],
    ["1700", 12, 4],
    ["1701", 18, 7],
    ["1702", 15, 5],
]
omi.chart("line", adatok, "Fennmaradt iratok", caption="Szemléltető adatok")
```

Táblázathoz az utolsó sor helyére írd az `omi.table(adatok, header=True, caption="Szemléltető adatok")` hívást. Az `omi` modult a Stúdió helyi Python-futtatója biztosítja.

#### JavaScript és TypeScript

```javascript
const adatok = [["Iratfajta", "Darab"], ["Levél", 12], ["Jegyzőkönyv", 4]];
console.chart("bar", adatok, "Iratfajták");
```

Táblázat kiírásához használd a `console.table(adatok)` hívást. Rekordok listája is megadható, például `console.table([{év: 1700, darab: 12}, {év: 1701, darab: 18}])`.

#### SQL és egyéb kimenetek

Az SQL-lekérdezés oszlopnevei adják a fejlécet. Például futtasd az alábbi lekérdezést, majd válaszd a grafikon formátumot.

```sql
SELECT 'Levél' AS Iratfajta, 12 AS Darab
UNION ALL SELECT 'Jegyzőkönyv', 4;
```

Más nyelvekből, például Luából is kiírhatsz tabulátorral, pontosvesszővel vagy vesszővel tagolt sorokat. A Stúdió JSON-mátrixot és azonos mezőkből álló JSON-rekordlistát is felismer. Futtatásonként egyetlen összefüggő adathalmazt írj ki, kísérő naplósorok nélkül. Hibás vagy túl nagy adatszerkezet esetén a teljes, sikeres kimenet szövegként érhető el.

#### A grafikon adatai

Az első oszlop általában a kategóriákat, a többi oszlop a számszerű adatsorokat adja meg. Hiányzó értéket a futtató nem helyettesít automatikusan nullával. Kör- és gyűrűdiagramhoz egyetlen nemnegatív adatsor kell, pozitív összeggel. A pontdiagram X és Y oszlopot vár, amelyeket megelőzhet egy feliratoszlop.

A típusok kódban használható nevei `bar`, `horizontal-bar`, `stacked-bar`, `stacked-100`, `line`, `area`, `pie`, `donut`, `scatter` és `radar`. A grafikon előnézete az első 12 kategóriát mutatja. A táblázat előnézete legfeljebb 30 sort és 12 oszlopot mutat. A forrásadatok a Stúdió 10 000 cellás és a futtató 64 KiB-os kimeneti korlátján belül teljes egészükben bekerülnek a kéziratba.

A szerkeszthető ábrához az adatokat kell kiírni. Egy kész PNG vagy SVG képből a Stúdió nem állítja vissza az eredeti számsorokat.

### Erőforrások és adatkezelés

A webes Stúdió szükség esetén a saját statikus fájljai közül tölti le a kiválasztott futtatómotort. A Python motor tömörítés előtt mintegy 26 MB. A böngésző és a hálózat beállításaitól függ, hogy gyorsítótárból vagy hálózatról érkezik. A programot a saját eszközöd hajtja végre egy elkülönített WebAssembly-környezetben, külön munkaszálon. A futtató nem küldi a forráskódot és a kimenetet a szerverre. A kéziratba beillesztett kódra továbbra is a kézirat mentési és megosztási beállításai érvényesek.

- A futtatás feltétele a WebAssembly és a Web Worker támogatása. Ha a motor nem érhető el, a forrás továbbra is szerkeszthető. Szerveroldali futtatásra nincs átváltás.
- Egy futtatott fájl legfeljebb 256 KiB UTF-8 szöveg lehet. A Projekt legfeljebb 256 forrásfájlt és a nevekkel együtt összesen 4 MiB kódot adhat át a helyi munkaszálnak. Az időkorlát 5 másodperc a motor előkészítése után. A WebAssembly lineáris memóriájának felső határa 64 MiB, a kimeneté 64 KiB.
- A program nem kap hozzáférést a Stúdió felületéhez, a teljes kézirathoz, a készülék fájljaihoz, külső hálózathoz vagy rendszerparancsokhoz. A Stúdió nem telepít külső csomagokat. Interaktív adatbevitelhez használd a **Futtatási profilok és konzol** panelt.
- Csak ellenőrzött forrást indíts el. Minden futtatás friss környezetben kezdődik, az előző futás változói és táblái nem maradnak meg.

## Gyorsbillentyűk

| Művelet | Billentyű |
| --- | --- |
| Parancspaletta | Ctrl+Shift+P |
| Kódsablon kibontása | Ctrl+Alt+Szóköz |
| Következő, illetve összes szöveges egyezés kijelölése | Ctrl+D, Ctrl+Shift+L |
| Kurzor hozzáadása fent vagy lent | Ctrl+Alt+↑, Ctrl+Alt+↓ |
| Téglalap alakú kijelölés | Alt + húzás az egérrel |
| Megjegyzés be- és kikapcsolása | Ctrl+/ |
| Sorok mozgatása vagy másolása | Alt+↑/↓, Alt+Shift+↑/↓ |
| Helyi futtatás a kódmezőből | Ctrl+Enter |
| Megnyitás, mentés | Ctrl+O, Ctrl+S |
| Ugrás projektfájlra vagy sorra | Ctrl+P |
| Fájl szerkezete, projekt azonosítói | Ctrl+Shift+O, Ctrl+Alt+O |
| Visszalépés, előrelépés | Ctrl+Alt+←, Ctrl+Alt+→ |
| Keresés és csere a fájlban | Ctrl+F |
| Keresés és csere a projektben | Ctrl+Shift+F |
| Kódkiegészítés | Ctrl+Space |
| Gyorsjavítás és refaktorálás | Ctrl+. |
| Függvény leírása a kurzornál | Ctrl+F1 |
| Hívás paraméterei és dokumentációja | Ctrl+Shift+Space |
| Előző vagy következő túlterhelés | Alt+PageUp vagy Alt+PageDown |
| Definíció, hivatkozások a projektben vagy párosított nyelvi szerverrel | F12, Shift+F12 |
| Azonosító átnevezése | F2 |
| Aktuális cella futtatása nyitott munkafüzetben | Shift+Enter |
| Egyszerű töréspont be- és kikapcsolása projektforrásban | F9 |
| Kód formázása | Alt+Shift+F |
| Visszavonás, ismétlés | Ctrl+Z, Ctrl+Shift+Z |
| Behúzás növelése, csökkentése | Tab, Shift+Tab |

macOS-en a Ctrl helyett a Command billentyű használható. A behúzáshoz két vagy négy szóköz, illetve tabulátor választható.

**Többoszlopos kulcs és megjegyzett beállítás**

Ha egy település több évben is szerepel, válaszd ki a települést a **Kulcsoszlop** listában, majd az **Oszlop hozzáadása** listában az évet. További oszlopokat is hozzáadhatsz. A teljes kombinációnak kell egyedinek lennie, és minden része legyen kitöltve. Az egyes részek írásmódja, a szóközök és a kezdő nullák is számítanak.

A Stúdió az utolsó érvényes választást felhasználónként, dokumentumonként és eredményenként külön menti az eszközön. A társszerzők beállításai és a kézirat változatlanok maradnak. A mentéshez oszlopsorszámokat és ellenőrző lenyomatokat használ. Ha a kiválasztott oszlop hiányzik vagy az aktuális fejléce megváltozott, a Stúdió figyelmeztet. A **Párosítás hely szerint** törli a mentett kulcsot.

## Új projekt

A kezdőképernyőn vagy a dokumentummenüben válaszd az **Új projekt** lehetőséget. Adj nevet a projektnek. Írhatsz kezdő jegyzeteket és kérhetsz egy üres kódblokkot JavaScript, TypeScript, Python, Lua vagy SQL nyelven. A **Létrehozás** gomb megnyitja a szerkesztőt. A kód csak a futtatási parancsra indul el.

A **Forráskód hozzáadása** gombbal új kódblokkot fűzhetsz a projekt végéhez. A szerkesztőben megadhatod a fájlnevét. A projekt listájából választhatsz a források közül, majd a **Forráskód szerkesztése** gombbal megnyithatod a kijelölt kódot. A listában a sorszám különbözteti meg az azonos nevű blokkokat. Átnevezéskor a kapcsolt eredmények a blokk azonosítója alapján továbbra is a megfelelő forráshoz tartoznak.

A projektet a Stúdió dokumentummentésével egyetlen `.omi` fájlba mentheted a jegyzetekkel, a forrásokkal és az eredményekkel együtt. A kódszerkesztő fájlmentése csak az aktuális forrást menti külön. A helyi futtató az indítófájlból kiindulva betölti a felismert projektfüggőségeket. A projekt létrehozása nem hoz létre GitHub-tárolót.

### Projekt és GitHub

A Projekt forráskódjai mellett a **GitHub** gombbal egy már létező GitHub.com-tárolóhoz kapcsolódhatsz. A tárolóban legyen legalább egy commit. A meglévő tárolón belül létrehozhatsz munkaágat, majd egyetlen pull requestben küldheted át a változtatásokat.

1. Add meg a `tulajdonos/tároló` nevet vagy a GitHub-tároló HTTPS-címét. Nyilvános források olvasásához a token mező üresen maradhat.
2. Privát olvasáshoz vagy mentéshez használj rövid lejáratú, egyetlen tárolóra korlátozott [személyes hozzáférési tokent](https://github.com/settings/personal-access-tokens/new). A **Contents** jogosultság olvasáshoz **Read-only**, mentéshez **Read and write** legyen. A szervezeti jóváhagyás és az ág védelme továbbra is érvényes. A tokent kizárólag a tokenmezőbe írd.
3. Válassz ágat, vagy írd be a pontos nevét, ha nincs az első száz között. A mappa a tároló gyökeréhez viszonyított útvonal, például `kutatas/elemzes`. A gyökérhez hagyd üresen. Kattints a **Fájlok betöltése** gombra. Új mappát az első sikeres mentés hoz létre.
4. A cél megjegyzését külön bekapcsolhatod. A tároló neve, az ág és a mappa csak ezen az eszközön, az adott felhasználó és projekt beállításai között marad meg. A **Leválasztás** törli a beállítást. A panel bezárásával a Stúdió elfelejti a tokent. A kapcsolat közvetlenül a készülék és az `api.github.com` között jön létre. Közös szerkesztéskor az átvett kód a projekt többi szerkesztőjéhez is eljut.

#### Közös munkaág és egyetlen pull request

1. Töltsd be a kiinduló ág fájljait. Az **Ágak és pull requestek** részen adj meg egy új ágnevet. Az **Ág létrehozása** az ellenőrzött commitból indul. Töltsd be az új ág fájljait.
2. Ha a Projekt almappákat tartalmaz, a **Projektmappa** mezővel válaszd ki a helyi mappát, a **Mappa** mezővel pedig a GitHubon használt célmappát. Egyszerre egy mappa közvetlen fájljait hasonlíthatod össze.
3. Ha a két változat eltér, az **Eltérések összefésülése** gombbal nyisd meg a szerkeszthető helyi szöveget. A két változat alapján készítsd el a kívánt forrást. Az összefésült változatot először a projektben alkalmazd. A távoli mentéshez töltsd be újra a fájlokat, ellenőrizd az eltéréseket, majd hagyd jóvá a mentést.
4. Ismételd meg a mentést ugyanarra a munkaágra, ahányszor szükséges. A végén töltsd be az ág legfrissebb állapotát, add meg a célágat és a címet, majd válaszd a **Pull request megnyitása** gombot. Ehhez a tokennek a **Pull requests** területen is írási jogosultság kell. A kérés a két ág összes eltérését tartalmazza.

#### Git-ágak közötti konfliktusok feloldása

Ha a pull request célága közben megváltozott, a változásokat átveheted ugyanarra a munkaágra. A már megnyitott pull request a mentéssel frissül. A helyi projekt és a célág változatlan marad.

1. A **Forrásfájlok** nézetben töltsd be a munkaág gyökerét, a **Mappa** mezőt hagyd üresen. A munkaág az alapértelmezett ágtól eltérő ág legyen. Az **Ágak és pull requestek** részen add meg ugyanannak a tárolónak a célágát, például a `main` ágat.
2. Az **Ágütközések áttekintése** gombon ellenőrizd az irányt, például `main → work/code`. A Stúdió a két ágat a közös ősükkel veti össze, az almappákkal együtt. Az egymástól független módosításokat automatikusan összefésüli.
3. Minden ütközésnél válaszd ki az egyik ág változatát, vagy írd be a kívánt szöveget az **Egyeztetett sorok** mezőbe. Ha az egyik ág törölt egy fájlt, a másik módosította, külön dönthetsz a törlésről. Az üres fájl és a törlés eltérő eredmény. Nagy eltéréseknél a teljes fájlról kell döntened.
4. A **Teljes fájl áttekintése** alatt ellenőrizd az eredményt és a törléseket. Adj meg commitüzenetet, hagyd jóvá az összevonást, majd válaszd az **Összefésülés mentése** gombot. A Stúdió újra ellenőrzi az ágakat, és a két előzményt egyesítő commitot ment a munkaágra. Ha valamelyik ág elmozdult, töltsd be újra a fájlokat, és ismételd meg az ellenőrzést. A pull request végső beolvasztása külön művelet a GitHubon.

Egy összevetés legfeljebb 20 átveendő fájlt kezelhet, változatonként 2 MiB, az összes vizsgált fájlváltozatra együtt 8 MiB méretig. Csak támogatott, normál UTF-8 szöveges források vehetők át. Hiányos fájllista, nem támogatott beérkező módosítás, például bináris fájl, rejtett útvonal vagy futtatható állomány esetén a művelet megáll. Az átnevezést a Stúdió törlésként és hozzáadásként vizsgálja.

#### Kijelölt források

A **Forrásfájlok** nézet a projekt kódblokkjait a kiválasztott mappa közvetlen fájljaival párosítja. Az egyezés alapja a pontos fájlnév. Az ütköző, például csak kis- és nagybetűkben eltérő neveket előbb módosítsd a kódszerkesztőben. A futtatási kimenetek kimaradnak. A publikáláskor rejtett forrás külön kijelölhető, a GitHubon az olvasási jogosultsággal rendelkezők látni fogják.

Jelölj ki fájlokat, majd válaszd a **Kijelöltek összehasonlítása** gombot. Az előnézet mindkét változatot megmutatja, és az elsőtől az utolsó eltérésig kiemeli a különböző szövegrészt. Az azonos tartalmú fájlok kimaradnak a műveletből. Külön jelöld ki az egyik, majd a másik irányban átvinni kívánt fájlokat.

- **Átvétel a projektbe** frissíti a meglévő blokkokat és megtartja az azonosítóikat, a láthatóságot és az eredménykapcsolatokat. Az új forrásokat a projekt végére illeszti, publikáláskor rejtve. A források egy lépésben visszavonhatók. A kód nem fut le magától. A külső kódot futtatás előtt ellenőrizd.
- **Mentés a GitHubra** a jóváhagyott helyi forrásokat egyetlen commitban menti a megadott üzenettel. Felülíráskor a távoli fájl UTF-8 BOM-ját és sorvégjelét veszi alapul. Ellenőrizd az előnézetet, különösen nyilvános tárolónál. A commit előzményei és a tároló automatizmusai is hozzáférhetnek a feltöltött adatokhoz.

A két irány egyikében sincs automatikus törlés, átnevezés vagy összefésülés. Ha az ág vagy a projekt közben megváltozik, töltsd be újra a fájlokat és ismételd meg az összehasonlítást. Ha mentés közben megszakad a kapcsolat, ellenőrizd a GitHubon a commitokat. A panel bezárása egy már elküldött kérést nem tud visszavonni.

#### Soronkénti összehasonlítás és részleges commit

1. A **Kijelöltek összehasonlítása** után nyisd le a **Sorok kiválasztása a commithoz** részt. A mínuszjeles sor a GitHubon lévő, a pluszjeles a helyi változatot mutatja. A sorok számozása mindkét változatot követi.
2. Alapból minden változás ki van jelölve. Vedd ki a jelölést azoknál a soroknál, amelyeket még nem akarsz feltölteni. A párosított régi és új sor együtt választható ki. **A commit előnézete** megmutatja a létrejövő fájlt. Ha egyetlen eltérés sem marad, az adott fájl kimarad a commitból.
3. Nézd át az eredményt és hagyd jóvá újra a kijelölést. Adj meg commitüzenetet, majd válaszd a **Mentés a GitHubra** gombot. A helyi projekt változatlan marad. A következő összehasonlításban ismét láthatod a kihagyott változásokat.

Részleges kijelölésnél a távoli változat átvétele szünetel. A soronkénti mentés mindkét oldalon létező és írható fájloknál használható. Vegyes sorvégjelek, 500-nál több változás vagy túl nagy összehasonlítás esetén csak a teljes fájl menthető.

A **Fájltörténet** gomb a kiválasztott ág összehasonlításkor rögzített állapotától indul. Az adott útvonal legutóbbi 20 commitjáról megmutatja a rövid azonosítót, az üzenetet, a szerzőt és a dátumot. A hivatkozás a GitHub commitoldalát nyitja meg. Átnevezés előtti bejegyzéseket a korábbi útvonalon keress.

#### Teljes projekt mentése és letöltése

A **Teljes projekt (.omi)** külön művelet. Add meg a fájlnevet, válaszd a **Mentés előkészítése** gombot, majd külön erősítsd meg a teljes csomag elküldését. A csomagban jegyzetek, rejtett források, médiafájlok és korábbi változatok is szerepelhetnek. Bizalmas munkához használj korlátozott hozzáférésű tárolót. A Stúdió ellenőrzi a csomagot, és azonos útvonalon csak ugyanannak a projektnek az ellenőrzött mentését engedi felülírni.

A **Projekt letöltése** az ellenőrzött fájlt a készülékre menti. Külön nyisd meg a Stúdióban. A megnyitott projektet a letöltés érintetlenül hagyja.

Egyszerre legfeljebb 20 UTF-8 forrásfájl választható, egyenként 2 MiB méretig. A teljes művelet vagy az önálló projektcsomag legfeljebb 8 MiB lehet. A mappa legfeljebb nyolc szint mély lehet. A ponttal kezdődő útvonalak, szimbolikus hivatkozások, almodulok és csonka fájllisták nem használhatók. A végrehajthatóként tárolt források csak olvashatók.


### Projektadatok és helyi futtatás biztonsága

A teljes `.omi` csomag feltöltése GitHubra csak privát repository és helyi, nem megosztott projekt esetén lehetséges. A kiválasztott forrásfájlok külön jóváhagyással továbbra is küldhetők nyilvános repositoryba; megosztott kéziratból külső feltöltéshez külön, szerver által igazolt jogosultság szükséges. A privát repository jogosult olvasói is hozzáférhetnek a feltöltött adatokhoz. A böngészős hibakeresés és interaktív konzol öt perc szünet után, illetve legkésőbb harminc perc után megszakítja a futtatást. A projekt és a források továbbra is szerkeszthetők. A helyi futtatás kísérleti képesség, a mentett futtatási adatok nem hitelesített bizonyítékok.

## LaTeX és a kézirat

### Egy munkatér, két belépési pont

A **Munkaterület → LaTeX-forrás** az aktív kéziratot nyitja meg. A fejléc **Kódszerkesztő** gombjával ugyanahhoz a szöveghez kapcsolhatod be a fájlfüleket, a keresést, az ellenőrzést, a könyvjelzőket és a helyi eszközöket. Telefonon a `</>` ikont keresd. A gomb újbóli megnyomásával visszatérhetsz az egyszerű nézethez. A kijelölés, a még nem mentett szöveg és a visszavonási előzmények megmaradnak. Több fájlnál az osztott nézetben a második fájlt is szerkesztheted.

A **Munkaterület → Kódszerkesztő** felől a **LaTeX-forrás** gombbal éred el a kéziratot. Ha már szerkesztesz egy LaTeX-fájlt, a gomb az aktuális piszkozat előnézetét nyitja meg. A fájlok módosításai automatikusan visszakerülnek a nyitott kódszerkesztő megfelelő lapjaira. Az előnézet bezárása után folytathatod a szerkesztést. A kéziratot az **Alkalmazás a kéziratra** gombbal frissíted. A lemezre mentés és a helyi fordítás külön művelet marad.

Projektben válaszd ki a főfájlt vagy az egyik kapcsolt fejezetet. A Stúdió követi a felismert helyi hivatkozásokat, a bibliográfiai fájlokat is beleértve. Alkalmazás előtt ellenőrizd a fájlok listáját. A kijelölt projektfájlokból szerkeszthető kézirat és kapcsolt forrásmásolat készül. A többi fájl változatlan marad. A kéziratban egyetlen visszavonással visszaállíthatod a korábbi kódblokkokat. A kapcsolt másolatot a projektben megnyitva ugyanahhoz a kézirathoz térsz vissza. A **Frissített .zip** tartalmazza a kézirat módosításait, a **Tárolt .zip** a kapcsoláskor megőrzött fájlokat.

Ha a forrás vagy a kézirat időközben máshol megváltozik, a Stúdió blokkolja az ütköző alkalmazást. Mentsd a piszkozatot, mielőtt újraolvasod a kéziratot.

Kattints a szerkeszthető kéziratszövegbe, majd válaszd a **Munkaterület → LaTeX-forrás** menüpontot. A szerkesztő a teljes ablakot kitölti. A forrás az aktív kéziratból készül. Széles ablakban a forrás és az előnézet egymás mellett látható. A **Csak a forrás** gombbal elrejtheted és visszahozhatod az előnézetet.

Telefonon a **Forrás**, az **Előnézet** és a **PDF** gombbal válthatsz nézetet. A megnyitási és mentési lehetőségeket a **Fájlok** alatt találod. Az információgombbal elrejtheted és újra megjelenítheted az útmutatót. Kevés hely esetén az útmutató összecsukva indul. A kézirat előnézetében a blokk sorszámára koppintva a megfelelő forrássorhoz ugorhatsz.

Szerkeszthetők a bekezdések, az első öt címsorszint, a kiemelések, a felső és alsó index, a kiskapitális és az áthúzás, a különálló LaTeX-képletek, az egyszerű idézetek és listák, a látható kódblokkok és a képaláírások. A táblázatok és diagramok adatai `tabular` környezetben jelennek meg. A sorok és oszlopok száma maradjon változatlan. Az összetett vagy egyesített cellákat és a kódból számított eredményeket a saját szerkesztőjükben módosítsd.

A bevezető rész, a `% OMI:` sorszámok és a `\OMIkeep` jelölők helye és azonosítója védett. Kereszthivatkozásnál a jelölőben lévő parancsot és a célpontot átírhatod. A nyilvános jegyzetek szövege lábjegyzetként, a hivatkozások a feliratukkal jelenhetnek meg. A kapcsolt PDF-hez külön bekapcsolhatod a helyi PNG- és JPEG-képek, valamint az SVG-rajzokból készített egyoldalas PDF-ek csatolását a méretkorláton belül. Képfájl nélkül a helyettesítő szöveg látszik. A megjegyzéssel jelölt blokkok kimaradnak a PDF-ből. A kapcsolt nézet legfeljebb 10 000 blokkot és mintegy kétmillió karaktert kezel.

### Melyik mentést válasszam?

- **Fájl mentése** – a szerkeszthető `manuscript.tex` fájl tartalmazza a kapcsolt forrást és az alapváltozat ellenőrző összegét. Külső szerkesztés után a **.tex vagy ZIP megnyitása** gombbal olvasd vissza ugyanabba a kéziratváltozatba. Ellenőrizd az előnézetet, majd válaszd az **Alkalmazás a kéziratra** gombot. A módosítás egy lépésben visszavonható.
- **Privát .omi.tex mentése** – előbb add meg a dokumentum címét és alkalmazd a módosításokat. Ez a fájl a kapcsolt forrás után a teljes, ellenőrzött OMI-csomagot is tartalmazza az összes tanulmánnyal, a mellékletekkel, a privát jegyzetekkel és az előzményekkel. **Csak megbízható címzettel oszd meg.** A csomag nincs titkosítva. A `PRIVATE-manuscript.omi.tex` fájlt az általános kódszerkesztő, a GitHub-forráscsere és a helyi fordító nem fogadja teljes OMI-archívumként, átnevezés esetén sem. A Stúdió szokásos dokumentummegnyitásával állíthatod vissza. A fordító a kapcsolt nézet szövegét kapja meg, a beágyazott csomagot a Stúdió kihagyja.
- Külső szerkesztés után az archívum forrását a **LaTeX-forrás → .tex vagy ZIP megnyitása** útvonalon ellenőrizd. Az eltérő alapváltozatot a Stúdió nem írja felül. Ilyenkor kimentheted a beágyazott `.omi` állományt, külön megnyithatod, majd ismét beolvashatod a szerkesztett fájlt. A megváltozott forrás és a sérült csomag külön ellenőrzést kap.

### Külső LaTeX-dokumentum megőrzése

A **.tex vagy ZIP megnyitása** legfeljebb 2 MiB-os UTF-8 fájlt fogad. A forrásnézetben a fájl tartalmát, az előnézetben a felismert blokkokat láthatod. Alkalmazáskor a Stúdió a kézirathoz fűzi ezeket és a teljes fájl egy példányát egy kiadásból kizárt kódblokkban. A preambulum, megjegyzések, makrók és ismeretlen szerkezetek megmaradnak a tárolt forrásban. Az import nem futtatja a parancsokat. Az ismeretlen szerkezetet tartalmazó bekezdés egészében is csak a forrásban maradhat. Többfájlos anyag esetén a főfájllal együtt válaszd ki a kapcsolódó forrásokat is.

Újranyitás után a **Tárolt .tex** az eltett kódblokkot adja vissza. A **Frissített .tex** a változatlan részeket az eredeti karakterekkel és sorvégekkel tartja meg, a módosított blokkokat újragenerálja. A kapcsolt blokkok átrendezése, szétvágása vagy a tárolt kód közvetlen módosítása esetén az automatikus visszaírás megállhat. A forrás megőrzése nem garantálja minden egyéni makró szemantikus értelmezését és az eredeti tördelés visszaadását.

Az eredeti és a frissített kapcsolt forrás mentése külön megerősítést kér, és `PRIVATE-original` vagy `PRIVATE-updated` nevű `.tex` vagy `.zip` fájlt készít. A privát anyagok a kapcsolt forrásban is megmaradhatnak.

### Külső forrás szerkesztése beolvasás előtt

1. Nyiss meg egy külső `.tex` fájlt vagy egy többfájlos projektet, majd válaszd a **Forrás szerkesztése** gombot. A Stúdió helyi másolatot nyit meg. A lemezen lévő eredeti fájlok változatlanok maradnak.
2. A **Forrás** mezőben válthatsz a fejezetek, a makrókat tartalmazó fájlok és a bibliográfia között. A csillag jelzi a módosított fájlokat. A visszavonás és az ismétlés az éppen kiválasztott fájlra érvényes. A **Fájl visszaállítása** a beolvasáskori szöveget állítja vissza.
3. Gépelés után a Stúdió újra feldolgozza a főfájlt és a kapcsolódó forrásokat. Az előnézetben a hibás hivatkozásra vagy a csak forrásban megőrzött rész sorszámára kattintva a fájl megfelelő sorához ugorhatsz. Telefonon az **Előnézet** nézetben állíthatod át a főfájlt.
4. A **.tex mentése** vagy a **ZIP mentése** gombbal külön másolatot készíthetsz a kézirat módosítása nélkül. A ZIP tartalmazza a mellékleteket és a fel nem használt fájlokat is. Megosztás előtt ellenőrizd a tartalmát.
5. Az **Alkalmazás a kéziratra** a legutóbb ellenőrzött, aktuális fájlokat tárolja. Ezekből indul a későbbi visszaírás. Ha az előnézet frissítése sikertelen, az alkalmazás szünetel, amíg kijavítod a hibát. A **Beolvasás megszakítása** után az importált változtatások nem kerülnek a kéziratba.

A **Ctrl+Szóköz** a többi megnyitott forrásban is keres kiegészítéseket. Ha például egy `.bib` fájlban új kulcsot adsz egy tételnek, a főfájlban a `\cite{` után már az új kulcsot választhatod. A hivatkozás végleges formázása a bibliográfiai feldolgozástól függ.

Gépelés közben a helyi elemzés nem indít TeX-fordítást. Ha megváltozik a forrás, a főfájl vagy egy melléklet, a korábbi futáskor mért értékek érvényüket vesztik. Szükség esetén külön indíts új mérést a megbízható fájlokra. A kapcsolt `.omi.tex` archívumok és a `% OMI-LINK` fejléces fájlok továbbra is az eredeti kézirathoz kötött ellenőrzéssel nyílnak meg.

### Saját makrók értelmezése a kéziratban

A **.tex vagy ZIP megnyitása** az adott fájlban, a hívás előtt megadott definíciókat automatikusan figyelembe veszi. Próbáld ki az alábbi rövid dokumentummal.

```tex
\documentclass{article}
\newcommand{\szerzo}[1]{\textbf{#1}}
\newtheorem{allitas}{Állítás}
\begin{document}
Szerző: \szerzo{Anna}.

\begin{allitas}
Ha $x=0$, akkor $x^2=0$.
\end{allitas}
\end{document}
```

Az előnézetben Anna neve félkövér, az állítás címes idézetblokk, a két képlet külön szerkeszthető. Alkalmazás után írd át a nevet a kéziratban Juditra, majd nyisd meg újra a LaTeX-forrást. A **Frissített .tex** fájlban `\szerzo{Judit}` szerepel. A definíció változatlan. A Stúdió újra értelmezi a javasolt módosítást, és csak akkor írja ki, ha a kapcsolt blokk tartalma egyezik a szerkesztett változattal. Ha a makró ugyanazt a nevet kétszer jeleníti meg, mindkét helyen azonosra javítsd. Az eltérő javításokat vagy a definícióban rögzített szöveget közvetlenül a forrásban módosítsd.

Az előnézetben kinyitható a felismert definíciók és a kifejtett hívások összesítése. A csak forrásban megőrzött részeknél az első száz találat kezdősora és a kihagyás oka is látható.

- A saját parancsok és környezetek egymást is használhatják. A Stúdió felismeri többek között a `\newcommand`, `\renewcommand`, `\providecommand`, `\DeclareRobustCommand`, `\newenvironment`, `\newtheorem` és `\DeclareMathOperator` alakokat. Az egyszerű `\def` és `\gdef` definíciókhoz sorszámozott paramétereket és kapcsos zárójeles hívásokat használj.
- A `\NewDocumentCommand` és `\NewDocumentEnvironment` támogatott argumentumai az `m`, `o`, `O{alapérték}` és `s`. A csillag és az opcionális argumentum jelenléte alapján az `\IfBooleanTF`, `\IfValueTF` és `\IfNoValueTF` megfelelő ága jelenik meg.
- A Stúdió felismer egymásba ágyazott listákat és idézeteket, soron belüli képleteket, valamint `equation`, `align` és `gather` képletsorokat. A tételszámozást a LaTeX végzi. A `tabular` táblázatban az `l`, `c`, `r` igazítást, a `\midrule` előtti fejlécet, az egyszerű kiemeléseket és a szabályos `\multicolumn` és `\multirow` összevonásokat is átveszi.

A beolvasás helyben történik, TeX futtatása és csomagok betöltése nélkül. A mélyen egymásba ágyazott, önmagukat hívó, külső fájlt vagy futtatást igénylő szerkezetek csak a tárolt forrásban maradhatnak. A végleges tördelést és számozást a teljes LaTeX-projekt PDF-jében ellenőrizd.

### Lábjegyzetek a LaTeX-forrásban

A bekezdésben a hivatkozás helyén írj `\footnote{…}` parancsot. Ha a számot te szeretnéd megadni, használd a `\footnote[42]{…}` alakot. Mindkét forma működik a kézirat LaTeX-nézetében és külső `.tex` vagy ZIP megnyitásakor. A jegyzet szövegébe újabb lábjegyzetet is írhatsz.

```tex
Az első kiadás\footnote{Kolozsvár, 1653.} ritka.
A másodikat\footnote[42]{A címlap szerint\footnote{A javított példányban.}
1655-ben adták ki.} újraszedték.\footnote{Vö. \textit{Régi könyvek}, 42. o.}
```

A példában az első jegyzet az 1-es számot kapja. A 42 kézzel megadott szám, így a belső jegyzet a 2-es, az utolsó pedig a 3-as lesz. A rögzített szám többször is előfordulhat. Az azonos számú jegyzetek külön szerkeszthetők.

1. Az **Előnézet** a bekezdés alatt mutatja a jegyzeteket. A szögletes zárójelben megjelenő belső jegyzet a megelőző szövegrészhez tartozik. Az előnézetben a számozás ideiglenes. Alkalmazáskor a Stúdió a kézirat számozási beállításait követi.
2. Válaszd az **Alkalmazás a kéziratra** gombot, majd kattints a jegyzetszámra. A **Lábjegyzetszám** mezőben megadhatsz egy egész számot 0 és 2 147 483 647 között. Ha kitörlöd, a számozás ismét automatikus lesz.
3. Belső jegyzet beszúrásához kattints a jegyzet szövegébe, majd a fejléc jegyzetbeszúró gombjára. Írd be a szöveget a kiemelt részbe. Ha a kurzor ezen belül van, a **Belső jegyzet száma** mező az adott szintre vonatkozik. A jegyzet és a benne lévő jegyzetek együtt menthetők, és ugyanazok a hozzáférési szabályok vonatkoznak rájuk.
4. Nyisd meg újra a **LaTeX-forrás** nézetet. A meglévő jegyzet kapcsolatát a `\OMIkeep` jelölő védi. A **Frissített .tex** vagy **Frissített .zip** a szerkesztett jegyzetet a megfelelő forrásfájlba írja vissza. A tárolt eredeti külön letölthető, és a beolvasott jegyzetszövegeket továbbra is tartalmazza.

**PDF készítése.** A közvetlenül egymásba írt `\footnote` parancsoknál egyes LaTeX-dokumentumokban csak a belső szám látszik. A kapcsolt PDF-hez előbb alkalmazd a módosításokat, majd nyisd meg ismét a LaTeX-nézetet. A Stúdió a belső jeleket a helyükön hagyja, és a hozzájuk tartozó szövegeket a külső jegyzet után adja át a fordítónak. A különálló LaTeX-kiadványexport is ezt használja, ha a teljes jegyzetsor egyértelműen kapcsolt, támogatott lábjegyzetekből áll. Vegyes vagy hiányos jegyzetsornál figyelmeztetés mellett megmarad a jegyzetlista. Külső projekt frissítésekor az eredeti beágyazás és a projekt saját tördelési szabályai maradnak érvényben.

#### Külön elhelyezett jel és szöveg

Ha a jel és a szöveg másik bekezdésben vagy másik betöltött fájlban van, ugyanazt a számot add meg mindkettőnél. A számozott szövegek sorrendje eltérhet a jelekétől.

```tex
Az első kiadást\footnotemark[12] később átdolgozták.\footnotemark[15]

\footnotetext[15]{A javított példányban két lapot cseréltek.}

\footnotetext[12]{A példány leírását lásd \cite[42]{katalogus}.

A két változat aránya \(a/b\).}
```

A `\footnotemark` és `\footnotetext{…}` szám nélkül is összetartozhat, ha közben nem lép tovább a lábjegyzetszámláló. Ha több szöveg verseng ugyanazért a jelért, a Stúdió nem választ közülük. A frissített forrásban mindkét parancs az eredeti helyén marad. A szám átírása a pár mindkét tagját módosítja. A kapcsolt kézirat saját nézetében a két részt egyetlen jegyzetként látod.

#### Bekezdések, képletek és hivatkozások

- A forrásban üres sorral vagy `\par` paranccsal kezdhetsz új bekezdést. A jegyzetszerkesztőben az Enter, belső jegyzetben a Shift+Enter hoz létre bekezdéshatárt.
- Szövegközi képlethez `\(x^2\)` vagy `$x^2$`, külön sorhoz `\[x^2\]` vagy `$$x^2$$` használható. A szerkesztett jegyzet visszaírásakor a határolók és a bekezdéstörések egységesedhetnek.
- A `\cite`, `\citep`, `\citet`, `\textcite`, `\parencite` és `\autocite` parancsokban több kulcsot és egyszerű elő- vagy utószöveget is megadhatsz, például `\parencite[Vö.][42–43]{egyik,masik}`.
- Ha a kézirat bibliográfiájában a kulcs egyetlen, egyértelmű BibTeX-azonosító, a `\cite{kulcs}` és a `\cite[42]{kulcs}` a megfelelő rekordhoz kapcsolódik. Az így beszúrt hivatkozást a kézirat hivatkozásválasztójával is cserélheted. A többi támogatott alak kulcsai közvetlenül szerkeszthetők. Többfájlos projektben a Stúdió a forrásban megadott helyi bibliográfiákból is beolvassa a rekordokat.
- Új képlethez vagy hivatkozáshoz állítsd a kurzort a jegyzetbe, nyisd le a **LaTeX** mezőt, írd be a teljes `\(…\)`, `\[…\]` vagy `\cite{…}` alakot, majd válaszd a **Beszúrás** gombot. A kapcsolt PDF és a különálló kiadványexport a kulcsokat és a megadott oldalszámot jeleníti meg. A frissített külső projekt a saját bibliográfiai beállításait használja.

**Korlátok.** A külső jegyzettel együtt legfeljebb nyolc szint, egy beolvasáskor összesen 2000 jegyzet kezelhető. Egy külső jegyzet legfeljebb 16 384 karaktert és 256 képletet vagy hivatkozást tartalmazhat a belső jegyzetekkel együtt. Az önálló jel és szöveg párosítása bekezdésekben működik. Ismételt azonos számok, számított jelölők, összetett makrók és nem támogatott képletek esetén az érintett rész az eredeti forrásban maradhat. Ha egy szerkesztett jegyzet helye már nem egyértelmű, hiányzik a hivatkozott rekord, vagy a jegyzet privát lett, a frissített export megáll. A tárolt eredeti ilyenkor is elérhető.

### Több fájlból álló LaTeX-kézirat

1. A kéziratszerkesztőben nyisd meg a **LaTeX-forrás** nézetet. A **.tex vagy ZIP megnyitása** gombbal egyszerre jelöld ki az azonos mappában lévő forrásokat. Almappák esetén válassz egy ZIP-fájlt, hogy megmaradjanak a relatív útvonalak.
2. Ellenőrizd a **Főfájl** mezőt. A Stúdió először a `main.tex` fájlt keresi, utána a dokumentum kezdetét tartalmazó fájlt. A főfájl átállítása újra elkészíti az előnézetet. A **Forrás** mezővel az egyes fájlokba nézhetsz bele a főfájl módosítása nélkül.
3. Ellenőrizd a **Forráshivatkozások** listáját. A fájlnévre kattintva a forrásban kiemelve láthatod az érintett sort. A külső dokumentumosztály vagy csomag gyakran a TeX-telepítés része. A Stúdió csak a megadott fájlokból olvas definíciókat.
4. Az **Alkalmazás a kéziratra** a felismert tartalmat és az összes felsorolt forrásfájlt egyetlen visszavonható lépésben adja a kézirathoz. A fel nem használt fájlok is bekerülnek az OMI-dokumentumba. Megosztás előtt ellenőrizd a lista egészét.

Ha például a `main.tex` a `\usepackage{authors}` és a `\input{chapters/first}` parancsot tartalmazza, a Stúdió az `authors.sty` fájlban is keresi a saját parancsokat. A `chapters/first.tex` fájlból származó `\writer{Anna}` név javítása ugyanebbe a fejezetbe írható vissza. A többi fájlban a definíciók és a hivatkozások változatlanok maradnak.

Szerkesztés után nyisd meg újra a **LaTeX-forrás** nézetet. A **Tárolt .zip** az eltett forrásokat tartalmazza az eredeti elérési útjukkal, a **Frissített .zip** pedig az ellenőrzött módosításokat is. Ha egy fájlt többször illesztettél be, ugyanazt a szövegrészt minden előfordulásnál azonosan javítsd. Az eltérő javítás, a tárolt források átírása vagy a kapcsolt blokkok átrendezése megakadályozhatja a visszaírást.

A beolvasás legfeljebb 128 UTF-8 forrásfájlt fogad, összesen 2 MiB méretig. A támogatott kiterjesztések a `.tex`, `.sty`, `.cls`, `.ltx`, `.def` és `.bib`. A bibliográfiai fájlokat a Stúdió megőrzi. A többi fájl mellékletként kerül a kéziratba. Legfeljebb 128 mellékletet választhatsz, összesen 12 MiB méretig. A ZIP mérethatára 16 MiB. A Stúdió nem ment részleges csomagot, ha valamelyik határt túlléped.

A beolvasó a főfájl mappájához viszonyítja az útvonalakat. Követi a felső szintű `\input`, `\include`, `\includeonly`, `\usepackage`, `\RequirePackage`, `\documentclass` és `\LoadClass` parancsokat, valamint a korábbi makrókból biztonságosan feloldható fájlneveket. A fejezeteket önálló blokkokként olvassa be. Egy mondat vagy környezet több fájl közé osztása, a csomagopciók hatása és a futás közbeni elágazások feldolgozása korlátozott.

#### Szemantikus kereszthivatkozások

Az alábbi példában az egyenletre már a bevezetésben hivatkozhatsz. A Stúdió a főfájlból elérhető fejezetekben is megkeresi a címkéket.

```latex
\documentclass{article}
\usepackage{amsmath,hyperref}
\begin{document}
\section{Bevezetés}\label{sec:bevezetes}
A megoldást a \ref{sec:eredmeny}. szakasz és az \eqref{eq:osszeg} egyenlet adja meg.

\section{Eredmény}
\label{sec:eredmeny}
\begin{equation}
  x+y=3\label{eq:osszeg}
\end{equation}
Vö. \autoref{sec:bevezetes}.
\end{document}
```

1. Helyezd a `\label{…}` parancsot a számozott szakaszcím után, az `equation` környezet belsejébe, vagy egy `figure` vagy `table` környezetben a `\caption{…}` után. A szakaszcímhez tartozó címke külön sorba is kerülhet. A címke betűvel vagy számjeggyel kezdődjön. A latin ábécé ékezet nélküli betűit, számjegyeket és a `:`, `.`, `_`, `/`, `-` jeleket használhatod.
2. A **Kereszthivatkozások / címkék** előnézetben nézd meg a kapcsolatok és a célpontok számát, valamint a kihagyott neveket. Alkalmazás után a címkéből könyvjelző lesz. A hivatkozás a célpont állandó azonosítóját követi a főszövegben, az egymásba ágyazott vagy külön jelölt lábjegyzetekben, az egyszerű táblázatcellákban, a táblázatok feliratában és a képaláírásokban is. A `\ref` a számot, az `\eqref` a zárójelezett egyenletszámot, az `\autoref` a típust és a számot, a `\nameref` a címet vagy a feliratot jeleníti meg.
3. A célpont vagy a megjelenítés módosításához kattints a hivatkozásra. A kapcsolt LaTeX-nézetben is módosíthatod a parancsot. A `\OMIkeep{0}{\ref{sec:eredmeny}}` például átírható `\OMIkeep{0}{\autoref{sec:bevezetes}}` alakra. A sorszámot és a külső jelölőt hagyd meg. Új hivatkozáshoz elég a bekezdésbe beírni a parancsot egy létező címkével.
4. A **LaTeX-forrás** nézet **Hivatkozások és bibliográfia** részében válaszd ki a **LaTeX-címke** értékét, töltsd ki az **Új kulcs** mezőt, majd nyomd meg az **Átnevezés** gombot. A Stúdió az összes kapcsolódó hivatkozást együtt frissíti, másik fejezetben is. Ha csak egyetlen előfordulást szeretnél átirányítani, válaszd ki a **Hivatkozás** és a **Célpont** értékét, majd kattints a **Célpont módosítása** gombra.
5. A **Frissített .tex** és a **Frissített .zip** az eredeti helyen módosítja a hivatkozást. Ha címke nélküli, számozott célpontot választottál, a Stúdió egyértelmű helyen új címkét is beilleszt. Az exportot visszaolvasással ellenőrzi. Az eredeti fájlok a tárolt változatban megmaradnak.

Több célponthoz használd például a `\cref{sec:bevezetes,tab:adatok}` alakot, mondat elején a `\Cref` parancsot. Egy csoportba legfeljebb 64 címkét írj, vesszővel, szóköz nélkül. Saját projektedben töltsd be a `\usepackage{cleveref}` csomagot a `hyperref` után. A Stúdió az önálló kiadvány exportálásakor szükség szerint beilleszti a csomagot.

A számozást a kéziratban a Stúdió, a fordított dokumentumban a használt LaTeX-osztály és a csomagok szabályozzák. A hiányzó, ismétlődő vagy számított címkéket a Stúdió nem rendeli találomra célponthoz. A nem értelmezhető bekezdések az eredeti forrásban maradnak. Másik projektbe mutató kapcsolat, nem támogatott megjelenítés vagy elveszett célpont esetén a frissített fájl mentése leállhat.

#### BibTeX- és BibLaTeX-hivatkozások szerkesztése

1. Nyisd meg együtt a főfájlt, a fejezeteket és a bibliográfiákat. A `\bibliography{irodalom,forrasok}` az `irodalom.bib` és a `forrasok.bib` fájlt jelöli ki. BibLaTeX használatakor például a `\addbibresource{refs/konyvek.bib}` választja ki a főfájl mappáján belüli bibliográfiát. A Stúdió a projektből olvas, külső címről nem tölt le adatot.
2. Az előnézetben nyisd le az **Új források / bejegyzések** részt. Az első szám az újonnan felveendő rekordok száma, a második a felismert bejegyzéseké. Ellenőrizd a fájlneveket, a címeket és a kihagyott kulcsokat. Az alkalmazás a teljes kijelölt bibliográfiából felveszi a támogatott tételeket, az idézésre még nem használtakat is. A kéziratba csak helyi szerkesztéskor veheted át őket.
3. A főszövegben kattints a hivatkozásra. A `\cite[42]{kiss}` oldalszámát így például 67-re javíthatod. A fenti hat parancs egyszerű elő- és utószöveggel, egy vagy több egyértelmű kulccsal kapcsolható a rekordokhoz. A szerzőt, címet vagy évszámot a kézirat bibliográfiai rekordjában módosítsd. A kéziratba illesztés visszavonása eltávolítja a hivatkozásokat. A felvett rekordok a könyvtárban maradnak.
4. A **LaTeX-forrás** nézet **Hivatkozások és bibliográfia** részében válaszd ki a **Bibliográfiai fájl** mezőben a kívánt `.bib` fájlt. Új tételhez válaszd az **Új rekord** lehetőséget. Adj meg egyedi kulcsot, rekordtípust (könyv, folyóiratcikk vagy könyvfejezet) és címet, majd kattints a **Rekord létrehozása** gombra. A további adatokat a kézirat bibliográfiájában töltheted ki.
5. Meglévő rekordnál az **Átnevezés** a kulcsot az idézésekben, a `\nocite` parancsokban és a felismert bibliográfiai kapcsolatokban is módosítja. A **Rekord törlése** megerősítés után eltávolítja a tételt a kéziratból és a frissített csomagból. Csak használaton kívüli, igazolhatóan ehhez a projekthez tartozó rekord törölhető. Régebbi OMI-fájlokból hiányozhat a hozzárendelés.
6. A **Frissített .zip** a hivatkozás javítását a megfelelő `.tex` fájlba, az ebből a projektből felvett rekord módosított mezőit az eredeti `.bib` fájlba írja. A megjegyzések, az érintetlen mezők és a többi fájl megmaradnak. A **Tárolt .zip** az eredeti fájlokat adja vissza. Helyi fordításkor külön jelöld ki a szükséges bibliográfiákat is.

A beolvasás legfeljebb 2000 bejegyzést kezel. Az egyszerű, kapcsos zárójeles, idézőjeles vagy számmal megadott mezők támogatottak. Az ismétlődő kulcsok, az ütköző adatok és a makrókból összefűzött értékek az eredeti forrásban maradnak. Korábban felvett, egyező rekordhoz csatlakozhat hivatkozás, de az ilyen rekord szerkesztése nem írja át egy új projekt adatbázisát. Meglévő rekord típusát a forrásban módosíthatod. Ha a módosított értékeket a Stúdió nem tudja egyértelműen visszaolvasni, a frissített csomag mentése leáll.

### Változó makrók az előnézetben

A beolvasó a hívás helyén érvényes definíciót használja. Az alábbi példában az első sor után a számláló értéke 1. Az `\edef` ekkor rögzíti az értéket. A második hívás 2-re lépteti a számlálót, a mentett érték továbbra is 1.

```tex
\documentclass{article}
\newcounter{tetel}
\newcommand{\sor}[1]{\stepcounter{tetel}\ifnum\value{tetel}>1 További\else Első\fi: \textbf{#1} (\arabic{tetel})}
\begin{document}
\sor{Levél}

\edef\elso{\arabic{tetel}}
\sor{Napló}

Az első sorszám \elso, a jelenlegi \arabic{tetel}.
\end{document}
```

- A `\def` és `\gdef` mellett az `\edef` és `\xdef` azonnali kifejtése, a `\noexpand`, valamint a `\let` által átvett makró is használható. A beolvasó kezeli a makróban létrehozott egyszerű definíciókat, a `\begingroup` és `\endgroup` közötti helyi neveket és a `\csname…\endcsname` alakban összeállított neveket.
- A saját számlálókhoz a `\newcounter`, `\setcounter`, `\addtocounter`, `\stepcounter` és `\refstepcounter` használható. Az érték arab vagy római számmal és betűvel is megjeleníthető. A feltételek közül az egyszerű `\ifnum`, `\ifodd`, `\ifdefined`, `\iftrue`, `\iffalse` és `\newif` kapcsolókat ismeri a beolvasó. Csak a kiválasztott ágat fejti ki.
- A **Futás közbeni műveletek** száma a definíciók összesítésében látható. A helyi elemzés a feldolgozási sorrendet követi az ismételten beillesztett fájloknál is. Nem indít fordítót. A tördeléstől vagy külső csomagoktól függő értékeket a megbízható projekt külön fordításával ellenőrizd.

### Teljes LaTeX-forrás visszanyerése

A **Megőrzött LaTeX-rész** az előnézetben jelzi azokat a helyeket, amelyekhez a Stúdió nem tudott szerkeszthető kéziratelemet készíteni. Nyisd le a részt, majd a **Szerkesztés a forrásban** gombbal ugorj a megfelelő fájlra és sorra. A hosszú részletek eleje látható a kártyán, a forrásban a teljes szöveg elérhető. A `verbatim*`, `lstlisting` és `minted` egyszerű kódblokkjainál a kód közvetlenül szerkeszthető. A frissített fájlban az eredeti környezet, a nyelv és a beállítások megmaradnak.

Alkalmazás után az `.omi` a privát forrásfájlokat is tárolja. A **Frissített .tex** vagy **Frissített .zip** az ellenőrzött kéziratjavításokat az eredeti forrás megfelelő helyére írja. A többi részben a saját környezetek, megjegyzések, sortörések és a nem értelmezett parancsok is megmaradnak. A ZIP-ben a fájlok tartalma és útvonala őrződik meg, a csomag tömörítése eltérhet. Ütközés esetén a tárolt eredetit külön is kimentheted.

A **Teljes forrásmásolat szerkesztése** a kézirat beilleszthető javításaival együtt nyitja meg a kapcsolt fájlokat. A **.tex mentése** és a **ZIP mentése** külön példányt készít. A **Vissza a kézirathoz** mentés nélkül visszalép. Ha volt módosítás, a Stúdió megerősítést kér.

#### A teljes forrás és a kézirat szinkronizálása

1. Nyisd meg a teljes forrásmásolatot. Szerkeszd a megfelelő fájlt vagy a saját makród definícióját. Az előnézet minden módosítás után újraértékeli a projektet.
2. Ellenőrizd a módosított, új és törölt blokkok számát. A csak a forrásban tárolt részletek javítása esetén mindhárom szám nulla is lehet.
3. Válaszd a **Szinkronizálás a kézirattal** gombot és hagyd jóvá a cserét. A Stúdió a már kapcsolt blokkokat és a hozzájuk tartozó munkafájlokat egyetlen visszavonható lépésben frissíti. A **Tárolt .tex** és a **Tárolt .zip** továbbra is az első beolvasás fájljait adja vissza. A **Frissített .tex** és a **Frissített .zip** a legutóbbi szinkronizálás óta végzett kéziratjavításokat is tartalmazza.

Az azonosítható bekezdések, címsorok, listák, kódblokkok, képletek és táblázatok javíthatók. Külön lépésben illeszthetsz be egy összefüggő blokkcsoportot, vagy törölhetsz hivatkozás nélküli bekezdéseket. Ha egy szerkeszthető rész ismeretlen szerkezetté válna, ellenőrizd a parancsokat. A Stúdió letiltja a bizonytalan megfeleltetést és az időközben változott kézirat felülírását. Mentsd külön a piszkozatot, majd nyisd meg ismét az aktuális kéziratot.

A jegyzeteket és hivatkozásokat körülvevő szöveg átírható, ha a meglévő kapcsolatok egyértelműen megőrizhetők. Magukat a jegyzeteket és hivatkozásokat a kéziratszerkesztőben módosítsd. A címkéket, bibliográfiai adatokat és mellékleteket a saját kezelőfelületükön módosítsd. A megváltozott főfájl, a mért makróértékek és a hiányos függőségek külön ellenőrzést igényelnek. Ha az első forrás és a kapcsolatok együtt túllépnék a 2 MiB-os térképkorlátot, a szinkronizálás helyett külön mentsd a fájlokat.

#### LaTeX-konverzió ellenőrzése

A kézirat LaTeX-előnézetében nyisd le a **LaTeX-konverzió ellenőrzése** részt. A négy szám az érintett helyek számát mutatja a PDF-, HTML-, DOCX- és JATS-kimenetnél. Ellenőrizd a megadott fájlt és sort a teljes forrásmásolatban. A Stúdió a csak forrásként megmaradt törzsszöveget, a hiányzó fájlhivatkozásokat, a törölt vagy rejtett blokkokat és az ellenőrizhetetlen kapcsolatokat jelzi. A DOCX-kimenetben külön figyelmeztet a leíró szövegként átadott LaTeX-képletekre.

Ha az export érintett, a figyelmeztető ablakban megszakíthatod vagy a felsorolt eltérések ismeretében folytathatod a műveletet. A privát forrás és az ellenőrzési lista nem kerül a kiadványba. Az ellenőrzés a kapcsolt törzsszöveg lefedettségét vizsgálja. A csomagok futás közbeni hatásait és a végleges tördelést külön ellenőrizd.

#### Két PDF összehasonlítása

1. A kapcsolt forrás mellett válaszd a **PDF-ek összehasonlítása** gombot. Betölthetsz két elkészült PDF-et a készülékedről. Az eredeti LaTeX PDF-jét add meg elsőként.
2. Ha még nincs kész PDF, a **Tárolt eredeti fordítása** alatt kiválaszthatod a párosított helyi fordítót és a szükséges mellékleteket. Csak megbízható forrást fordíts. A kézirat címének megadása után az **Aktuális kézirat tördelése** külön jóváhagyás után a beállított PDF-feldolgozónak adja át a kézirat nyomtatási változatát. Az eredeti projekt és a teljes aktuális kézirat terjedelme eltérhet. A későbbi szerzői javítások és a kiadvány járulékos oldalai is látszanak az összevetésben.
3. Két PDF rendelkezésre állásakor az összehasonlítás automatikusan elindul a készülékeden. A szövegvizsgálat az egész dokumentumban összesíti az előfordulásokat, beleértve a számokat, írásjeleket és műveleti jeleket. Az első húsz hiányzó és új elem látható. Azonos gyakoriság esetén a sorrendeltérést is jelzi.
4. Az oldalakat sorszám szerint párosítja. Válassz oldalt az eltérő képpontok piros kiemeléséhez. Az Aa jel az adott oldalon kinyert szöveg eltérését mutatja. A különböző méretű és hiányzó oldalakat külön jelzi.

A határ PDF-enként 32 MiB, 200 oldal és 250 000 szövegelem. A két dokumentum kinyert szövege együtt legfeljebb 4 millió karakter nagyságrendű lehet. Az oldalpárok közös méretarányban, legfeljebb 640 × 840 képponton készülnek. Kisebb színeltérések kimaradhatnak, egyetlen új sortól pedig több oldal is eltérhet. Szkennelt oldalaknál nincs szövegfelismerés. Az eredmény szerkesztői ellenőrzéshez ad támpontot.

A veszteségmentesség a megőrzött, támogatott méretű UTF-8 forrásfájlokra vonatkozik. Az önálló kiadványexport a kéziratban ábrázolható elemekből épül fel. Egyedi csomagok, rajzok és összetett TeX-programok megjelenítéséhez a teljes projektet fordítsd le. Megosztás előtt ellenőrizd a privát megjegyzéseket és a fel nem használt fájlokat is.

### Futás közbeni makróértékek

Ha egy név, felirat vagy szám csak a fordításkor számítható ki, beolvasáskor nyisd le a **Futás közbeni makróértékek** részt. A fájl megnyitása önmagában nem futtatja a forrást.

1. Frissítsd a [helyi eszközök](../scripts/code-tools/README.md) Docker-képét, indítsd újra a helyi kapcsolatot, és add meg a párosítási kulcsot. A kapcsolódás csak az elérhető funkciókat ellenőrzi.
2. Ellenőrizd a javasolt makróneveket. További neveket vesszővel elválasztva is megadhatsz. A Stúdió a számlálókat módosító, értéket adó vagy feltételt kiértékelő makrók mellett az ezeket meghívó makrókat is javasolja. A forrás felső szintjén és az egyszerű szövegformázó parancsokban is keresi a hívásokat. Ilyen például a `\textbf{\eredmeny}` vagy a `\textit{\arabic{oldal}}`.
3. Ellenőrizd a felsorolt forrásokat. A további fájlok közül jelöld be a fordításhoz szükséges ábrákat, fontokat, adatfájlokat és bibliográfiákat. Válassz fordítót. A saját TrueType vagy OpenType betűkészlethez rendszerint XeLaTeX vagy LuaLaTeX szükséges.
4. A **PDF fordítása** az eredeti forrást fordítja. A **Fordítás és mérés** ideiglenes jelölőket tesz a kiválasztott hívások köré, majd a végső PDF-ből olvassa ki a közöttük megjelenő szöveget. Ha a makró `\refstepcounter` és `\label` segítségével sorszámot és hivatkozást ad egy tételnek, a méréshez nem kell újra meghívni. Csak megbízható kódot indíts el. A fordító a hivatkozások miatt két vagy három menetben dolgozhat. A jelölők módosíthatják a tördelést, a LuaLaTeX Lua-programot is futtathat.
5. Ellenőrizd a **Mért értékek** listáját és a kézirat előnézetét. A **Mérés elvetése** visszaállítja a statikus nézetet. Alkalmazás után az érintett blokkok a méréskori eredményt mutatják. A ZIP-ben megmaradnak a makróhívások. A bekezdés környező szövegét átírhatod, ha a Stúdió a mért értékek mindegyikét egyértelműen azonosítani tudja. Például az `Eredmény: \textbf{\eredmeny}.` sor elején az „Eredmény” szót „Végeredmény” szóra cserélheted. A frissített ZIP megőrzi a makróhívást és a félkövér formázást. Az érték szerkesztése, törlése, ismétlődése vagy a formázási szerkezet változása ütközést okozhat. Ha az érték függősége megváltozik, nyisd meg a módosított forráscsomagot és mérj újra.

A mérés legfeljebb 32 nevet és 64 hívási helyet vizsgál. Egy érték legfeljebb 512 karakter lehet. Ha ugyanazon a helyen egy futás során több különböző érték keletkezik, a Stúdió nem választ közülük. A Stúdió kihagyja az üres, több oldalra átnyúló és nem egyértelmű eredményeket. Az egyszerű formázáson kívüli csoportokban, a címsorokban, a képaláírásokban és a feltételes ágakban szereplő hívásokat általában kihagyja. Az egyedi argumentumelválasztók, rajzok és fájlműveletek nem értelmezhetők általánosan. A mért érték egyszerű szöveg. A betűkódolás, az elválasztás és az olvasási sorrend is okozhat eltérést. A mért eredmények a kézirat szövegének részévé válhatnak, ezért kiadás előtt ellenőrizd őket.

### Mellékletek és ábrák

A **Mellékletek** listán ellenőrizheted a fájlokat, hozzáadhatsz újat, vagy választhatsz azonos kiterjesztésű cserét. A **Betűminta** helyben mutatja meg a böngésző által támogatott betűkészletet. Nem telepíti a gépre. Ellenőrizd a fontok terjesztési feltételeit és a csomag teljes tartalmát, mielőtt másnak elküldöd. A nem használt mellékleteket is tartalmazza a mentés.

A Stúdió az egyszerű `\includegraphics` és `\includesvg` hivatkozásokat követi, a preambulumban megadott `\graphicspath` útvonalakat is figyelembe veszi. PNG-, JPEG-, GIF-, WebP- és a Stúdió ellenőrzésén átment SVG-ábrákból szerkeszthető kéziratblokkot készíthet. A képaláírás átírása az eredeti `\caption` tartalmát változtatja meg. A képfájl cseréje az összes hozzá tartozó ábrára vonatkozik. Ha egyetlen fájlra mutató képek eltérő tartalmat kapnak, a visszaírás ütközést jelez. Az összetett ábracsoportok és más mellékletek a csomagban eredeti formátumban maradnak.

Alkalmazás után a **Mellékletek** gombbal végzett csere visszavonható. A **Tárolt .zip** az alkalmazáskori csomag fájljait őrzi. A **Frissített .zip** a módosításokat és cseréket tartalmazza. A fájlok útvonala és változatlan tartalma megmarad, a ZIP tömörítése és időbélyege változhat.

Ha már van egy szemantikus kéziratod, a **Kézirat képekkel** paranccsal önálló `main.tex` fájlt és a látható PNG- és JPEG-ábrákat, valamint az SVG-rajzokból készült egyoldalas PDF-eket mentheted ZIP-be. Így egy többoldalas forrásfájl további oldalai kimaradnak. A védett blokkok és a többi melléklet ehhez a külön mentéshez nem tartoznak hozzá. Teljes kéziratmentéshez továbbra is az OMI-formátumot használd.

### PDF-ábrák szerkesztése

1. Nyisd meg együtt a forrásokat és a PDF-fájlokat. A `\includegraphics[page=2,width=.7\linewidth]{plots.pdf}` a második oldalt használja. Oldalszám nélkül az első oldal jelenik meg. A Stúdió legfeljebb 32 különböző oldalt olvas be helyben. A zárolt, hibás vagy nem elérhető oldal az eredeti mellékletben marad.
2. Az előnézetben ellenőrizd az oldalszámot és az ábra típusát. A Stúdió a vektorosan kinyert rajzot összehasonlítja az oldal képével. Ha eltérést vagy nem támogatott elemet észlel, PNG-képet használ, a hosszabbik oldalon legfeljebb 2048 képponttal. Az összehasonlítás közelítő. Az előnézet a teljes oldalt mutatja. A LaTeX méretezési, forgatási és vágási beállításai a forrásban maradnak érvényben.
3. Alkalmazás után nyisd meg újra a **LaTeX-forrás** nézetet. A **Mellékletek** listán válaszd ki a PDF-et. Az **Oldal használata** csak a megadott előfordulást cseréli. Az egész PDF cseréje az összes hivatkozott oldalt frissíti, ha mindegyik megnyitható. A művelet visszavonható.
4. Szerkeszd a képaláírást vagy a rajzot a kéziratban. A **Frissített .zip** az oldalszám és a képaláírás változását az érintett forrásfájlban vezeti át. Az átrajzolt kép új, egyoldalas PDF-be kerül. Az eredeti PDF és a többi hivatkozás megmarad. Az egyenesek, Bézier-görbék, alapformák és betűkörvonalak mellett a szaggatott vonalak, az egyszerű vágógörbék, a kitöltés és a körvonal külön áttetszősége, valamint az oldal saját koordinátáiban megadott, átlátszatlan lineáris és sugárirányú színátmenetek is vektorosak maradhatnak. Az ellipszisíveket a Stúdió harmadfokú Bézier-görbékkel közelíti. A betűkörvonalak rajzként szerkeszthetők. Összetett effektek és képpontos szerkesztések esetén a Stúdió jóváhagyást kér a képként mentéshez. A felső határ 300 dpi, 4096 képpont oldalanként és mintegy 8 millió képpont összesen. Ellenőrizd a nyomdai eredményt.

## Önálló LaTeX-projekt és PDF

Egyedi preambulumhoz, saját makrókhoz, több fájlhoz vagy teljes LaTeX-kézirathoz hozz létre **LaTeX** nyelvű projektet. A kezdőfájl neve `main.tex`. A gépelés közbeni javaslatok és a Ctrl+Space segítenek a parancsok, környezetek, csomagok, címkék, bibliográfiai kulcsok és fájlnevek megadásában. F12-vel a definícióhoz, Shift+F12-vel az előfordulásokhoz ugorhatsz. A böngészős ellenőrzés jelzi a zárójel- és környezethibákat. A makrók kifejtése nélkül egyes találatok pontatlanok lehetnek.

A [helyi eszközök](../scripts/code-tools/README.md) frissítése és párosítása után a TexLab nyelvi szerver és három PDF-fordító is használható. Nyisd meg a főfájlt, jelöld ki a szükséges szövegfájlokat, és szükség esetén csatolj PNG-, JPEG- vagy PDF-ábrákat. Az ábrák csak az adott munkamenetben érhetők el a fájlnevükön. Csak megbízható forrást fordíts.

A **PDF fordítása** után az előnézet lapozható és menthető. A SyncTeX-adatok alapján a kurzorhoz közeli oldalra vagy az oldalhoz tartozó egyik forrássorra ugorhatsz. A kapcsolt nézet **PDF és helyi eszközök** paneljén külön bekapcsolhatod az újrafordítást a munkamenetre. A fordítás nem alkalmazza a változásokat a kéziratra.

## Szemantikus API-vizsgálat

A **Projekt forrásai → Fejlesztési dokumentáció** ablakban az **API-deklarációs jegyzék készítése** a forrást elemzi. A jegyzékben egy importnál külön látszik a modul, a névátnevezés, a megtalált deklaráció fájlja és sora. A külső csomagokból a projektben meglévő példányokat használja az elemző. A megfelelő nyelveknél az `omi.lock.json` választja ki a verziót. A Stúdió nem telepít csomagot a jegyzék készítésekor.

A `[projected]` jelzés számítással vagy makróval előállítható névre utal. A dokumentációs kapcsolat ilyenkor a nevet előállító forráshoz vezet. A `[possible]` lehetséges célt, az `[ambiguous]` több találatot, a `[runtime]` futás vagy makrókifejtés nélkül ismeretlen eredményt, az `[unresolved]` feloldatlan hivatkozást jelent.

1. Nyisd meg a **Szemantikus API-vizsgálat** részt. Válassz fájlt és jelöld ki a szükséges további bemeneteket, a függőségeket és a verziórögzítő fájlt is.
2. Tedd a kurzort egy névre, vagy válassz egy deklarációcsoportot, esetleg az összes kijelölt fájlt. A **Vizsgálat a böngészőben** helyi elemzőt használ. A **Helyi nyelvi kiszolgáló lekérdezése** párosítást igényel a helyi eszközzel.
3. Csak megbízható kódnál indíts külön futtatást. JavaScript, TypeScript, Python és Lua esetén helyezd a kurzort egy modulszintű objektum vagy osztály nevére. A WASM-próba a program végén elérhető saját tagok nevét és típusát gyűjti ki. Korai kilépés, el nem ért kódág vagy más bemenet eltérő eredményt adhat. A párosított eszköz képességeitől függően a változótípusok és a ténylegesen betöltött modulok is vizsgálhatók.
4. Ellenőrizd a javasolt `omi-api-observations.md` teljes tartalmát, különösen a kiszolgáló által visszaadott szöveget. A mentett jelentés bekerül a kiadási csomagba. Ha azóta a projekt bemenetei megváltoztak, készíts új jelentést. Az elavult jelentés megállítja a kiadást.
