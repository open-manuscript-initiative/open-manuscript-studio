# Mechanika – tartószerkezetek statikája

A **Kutatási modulok** beállításaiban aktiváld a **Mechanika** modult. A szerkesztő kutatási oldalsávjában válaszd ki, majd kattints a **Munkaterület nagyítása** gombra. A módosítások azonnal újraszámítják az eredményt. A számítás és a teheresetek mentése a készüléken történik. A szerver a modul engedélyezését és kiválasztását kezeli.

Ha a szerver külön `STUDIO_ENABLED_MODULES` listát használ, az üzemeltető vegye fel az `org.omi.mechanics` azonosítót. Az alapértelmezett listában már szerepel.

## Első számítás

1. A kezdőmodell 6 m hosszú, bal oldalon csuklós, jobb oldalon görgős gerenda. Középen 12 kN lefelé ható erő terheli. A két függőleges reakció egyenként 6 kN.
2. Válaszd az x = 3 m keresztmetszetet. A nyíróerő balról +6 kN, jobbról −6 kN. A nyomaték mindkét oldalról +18 kN·m.
3. Készíts másolatot, és nevezd el. Töröld a pontterhet, majd adj meg megoszló terhet az a = 0 m és b = 6 m közötti szakaszon. Legyen qa = qb = −2 kN/m. A két reakció ugyanakkora marad, de a legnagyobb nyomaték 9 kN·m-re csökken.
4. Add meg a forrást vagy a saját számítás azonosítóját. A **Beszúrás → Kutatási modulok** menüben válaszd a Mechanika mentett kivonatait. Ellenőrizd a kiválasztott tehereset eredményét és a forrást, majd hagyd jóvá a beszúrást.

A kéziratba szerkeszthető, forrással ellátott pillanatfelvétel kerül. A tehereset későbbi módosítása után az új eredményt ismét be kell illeszteni. A számítás reprodukálásához őrizd meg a JSON-fájlt is.

## Modellek és előjelek

- **Gerenda, konzol, Gerber-tartó.** Egyenes vízszintes tartó, tetszőleges közbenső támaszokkal és túlnyúlásokkal. A csukló két erőkomponenst, a görgő függőleges reakciót, a befogás két erőkomponenst és nyomatékot ad. A belső csuklóban M = 0. Itt nem adható meg befogás vagy közvetlen erőpár. A terhek összeadódnak. Az eltérő qa és qb lineáris változást ír le.
- **Síkbeli rácsos tartó.** A rúd két végpontját a csomópontok 1-től induló sorszáma azonosítja. Csak csomóponti erők adhatók meg. Az X és Y a görgő reakciójának iránya. A pozitív rúderő húzás, a negatív nyomás. Csomópont törlésekor a kapcsolódó rudak is törlődnek, a többi végpont sorszáma frissül.
- **Erőrendszer.** A program az eredő erőt és a megadott pontra redukált nyomatékot számítja jobbkezes koordinátákkal. Síkbeli erőrendszerhez hagyd nullán a z, Fz, Mx és My mezőt. Az erőpárok nyomatéka a referenciaponttól független.

A hossz m, az erő kN, a nyomaték kN·m, a vonalmenti teher kN/m egységű. Az x jobbra, az y felfelé, a pozitív külső nyomaték az óramutató járásával ellentétesen mutat. A lefelé ható teher negatív. Tizedespont és tizedesvessző is használható.

Az N húzáskor pozitív, V a bal oldali külső függőleges erők összege, a pozitív M az alsó szálat húzza. A három ábra külön léptékű, a pozitív értékek lefelé láthatók. A csúszka mellett pontosan kiválaszthatók a terhelési határok és a jelzett szélsőértékek. Azonos abszolút maximumoknál az első hely jelenik meg.

## Számítás és korlátok

A program a merev test egyensúlyi egyenleteit és a belső csuklók nyomatéki feltételeit, rácsos tartónál a csomóponti egyensúlyt oldja meg. A megoszló terhek eredőjét és első nyomatékát külön integrálja. A V és M szélsőértékeit szakaszonként, a határokon és a deriváltak zérushelyein vizsgálja. A CSV-ben azonos x érték mellett előbb a bal, majd a jobb határérték áll. A tartó két végén csak a belső érték szerepel.

A kijelzett egyensúlyi maradék a legnagyobb abszolút egyenlethiba, a nyomatéki egyenleteknél a tartóhosszal osztva. A negatív támaszreakció ellenőrzést igényel, ha a támasz elemelkedhet. A pontatlan vagy közel szinguláris geometria, illetve a túlzottan eltérő nagyságrendek ronthatják a számítás pontosságát.

A modul statikailag határozott tartók kutatási vizsgálatára szolgál. Nem számít lehajlást, feszültséget, kihajlást, dinamikai hatásokat vagy teherbírást. Nem helyettesíti a mérnöki ellenőrzést.

A munkaterületen legfeljebb 30 tehereset lehet. Egy rácsos tartó legfeljebb 60 csomópontból és 120 rúdból állhat. A többi ismételhető táblázat határa 32 sor. A JSON egy tehereset bemeneteit és forrását tartalmazza. Importáláskor külön példány készül. A CSV a számított adatokat, az SVG a gerenda vagy a rácsos tartó vektoros ábráját menti. A böngésző adatainak törlése előtt mentsd ki a fontos tehereseteket.

## Szakmai háttér

Dr. Movahedi Rad Majid, Széchenyi István Egyetem, [Tartószerkezetek mechanikája I. – Előadások](https://se.sze.hu/images/Tart%C3%B3szerkezetek%20mechanik%C3%A1ja%20I.%20el%C5%91ad%C3%A1s.pdf). Az egyszerű tartókat a 49–53., a Gerber-tartókat a 82–89., a rácsos tartókat a 91–117., az igénybevételi ábrákat a 119–145., a térbeli erőrendszereket a 147–157. PDF-oldal tárgyalja.
