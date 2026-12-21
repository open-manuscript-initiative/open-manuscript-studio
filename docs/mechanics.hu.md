# Mechanika – statika, szilárdságtan és rezgések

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

## Szilárdságtan és lehajlás

A **Számítás** mezőben válaszd a **Rugalmasságtan · VEM** módot. A régebbi teheresetek a megszokott statikai módban nyílnak meg. A végeselemes mód ugyanazokból a támaszokból és terhekből indul ki. Statikailag határozatlan, de stabil gerendákra és rácsos tartókra is használható.

Add meg az E rugalmassági modulust GPa-ban, a tömör téglalap b szélességét és h magasságát mm-ben. Ezek az értékek az egész tartóra érvényesek. A kezdőértékek szemléltető adatok. A számítás a teljes keresztmetszetet veszi figyelembe.

- A gerendánál az Euler–Bernoulli-elem a hajlítást, a tengelyirányú rúdelem a nyúlást írja le. A keresztmetszeti terület A = bh, a másodrendű nyomaték I = bh³/12, a keresztmetszeti tényező W = 2I/h.
- A két szélső szál normálfeszültsége felül N/A − M/W, alul N/A + M/W. A súlyponti tengelyben a nyírófeszültség 3V/(2A). Az eredmények MPa-ban jelennek meg. A kétféle feszültség csúcsa eltérő helyen lehet.
- A lehajlási ábrán a lefelé mutató elmozdulás negatív. A program a csomópontok között a harmadfokú elmozdulásfüggvény szélsőértékeit is megkeresi. A táblázatban az elmozdulás mm, a bal és jobb oldali szögelfordulás radián egységű. Belső csuklóban az elmozdulás közös, a két elfordulás különbözhet.
- Rácsos tartónál minden rúd egy kétdimenziós, csuklós végű elem. A táblázat a csomóponti elmozdulásokat, a rúdfeszültséget és a fajlagos nyúlást mutatja. A szaggatott vonal az eredeti helyzet, a kék vonal a jelölt nagyítású alakváltozás.

Az **L / Δx** értéke 2 és 40 közötti egész szám. A teherhatárok, a támaszok és a csuklók külön csomópontot kapnak. A végleges háló legfeljebb 48 gerendaelemet tartalmazhat. A számítást ismételd meg sűrűbb hálóval, és ellenőrizd a lehajlás és a sajátfrekvenciák változását. A túl közeli pontokat vagy instabil megtámasztást javítani kell.

## Dinamika

A **Gerendarezgés · VEM** mód a hajlítórezgéseket vizsgálja. Add meg a ρ anyagsűrűséget kg/m³-ben, az f gerjesztési frekvenciát Hz-ben és a ζ modális csillapítási arányt százalékban. A 2 érték 2%-ot jelent. A sűrűség a konzisztens tömegmátrixhoz kell. Önsúlyterhet külön kell felvenni.

A számítás a Kφ = ω²Mφ sajátértékfeladatból határozza meg a rezgésalakokat. Az ábrán legfeljebb az első három, egységnyi legnagyobb abszolút kitérésre normált alak jelenik meg. Az állandósult válaszhoz a modell összes hajlítási módusa hozzájárul. A függőleges terhek és az erőpárok a cos(2πft) függvénnyel változnak. A vízszintes terhelés csak a statikus eredményekben szerepel.

Válassz keresztmetszetet, majd a második csúszkával kövesd végig a periódust. Az elmozdulás u(t) = A cos(2πft + φ), a sebesség és a gyorsulás ennek első és második időderiváltja. A kijelzett fázis fokban értendő. Nulla frekvencián a válasz a statikus megoldásnak felel meg. Csillapítatlan rezonanciánál a program hibajelzést ad. A legnagyobb dinamikus amplitúdó helyét mintavételezéssel becsüli. A támaszreakciók, az igénybevételek és a feszültségek továbbra is a statikus terheléshez tartoznak.

### Ellenőrző példa

A kiinduló, középen 12 kN-nal terhelt 6 m-es gerendánál állíts be 210 GPa modulust, 100 × 200 mm-es keresztmetszetet és 16 osztást. A sűrűség legyen 7850 kg/m³, a gerjesztés 5 Hz, a csillapítás 2%.

| Mennyiség | Várt közelítő érték |
|---|---:|
| Középső statikus függőleges elmozdulás | −3,857 mm |
| Felső és alsó szélső szál feszültsége középen | −27 és +27 MPa |
| Első három sajátfrekvencia | 13,030, 52,119 és 117,276 Hz |
| Középső állandósult amplitúdó | 4,513 mm |

A **FEM · SVG** gomb az alakváltozási és feszültségábrákat, dinamikai módban a rezgésalakokat is menti. A CSV-ben a `node` sorok a csomóponti értékeket, a `curve` sorok a gerenda interpolált elmozdulásait és rezgési adatait, a `section` sorok az igénybevételeket és a feszültségeket adják meg. A JSON a bemeneteket őrzi meg. A kéziratba illesztés előtt a Stúdió újraszámítja az eredményeket.

## Szilárdságtan és stabilitás

A **Modell** listából válassz vizsgálatot, majd kattints az **Új tehereset** gombra. A minta adatait átírhatod. A kiválasztott esethez külön SVG-ábra, CSV-eredmény és JSON-bemenet tartozik. A kéziratba illesztett kivonat az aktuális bemenetből készül.

### Gerendametszet átvétele

1. A kezdőgerendán válaszd a **Rugalmasságtan · VEM** módot. Állítsd a metszetet 3 m-re, majd az ábra alatti táblázatnál nyisd ki az **Új eset ebből a metszetből** részt.
2. Válaszd ki a metszet bal vagy jobb határértékét. A keresztmetszeti vizsgálat átveszi a téglalap méreteit, a rugalmassági modulust, a hosszt, az N normálerőt és a hajlítónyomatékot. A mintagerendán a szélső szálak feszültsége −27 és +27 MPa. K és fy szerkeszthető mintaérték. Az Euler-vizsgálat előtt add meg az oszlop tényleges kihajlási hosszát meghatározó L és K értéket.
3. A Mohr-körhöz a csúszkával válassz pontot a szelvény magassága mentén. A 2z/h értéke felül −1, középen 0, alul +1. A program ugyanabban a pontban számol a lineáris normálfeszültséggel és a parabolikus nyírófeszültséggel. Középen a nyírófeszültség balról +0,45 MPa, jobbról −0,45 MPa, a széleken nulla. A minta Poisson-tényezője 0,3.

Az új eset megőrzi a forrásmezőt. A későbbi módosítások nem terjednek át az eredeti és a másolt eset között. Rezgésvizsgálatból is a statikus állapot kerül át. A gerenda és a rácsos tartó statikus alakváltozási energiája U = Fᵀu/2, a megoszló terheket a végeselemek egyenértékű csomóponti terhei képviselik. A mintagerendán U ≈ 23,143 J.

### Keresztmetszet, hajlítás és kihajlás

Az I szelvény mintáját legfeljebb 32, azonos anyagú, tökéletesen együtt dolgozó téglalapból építheted át. Mindegyikhez a bal felső sarok y₀ és z₀ koordinátája, a b szélesség és a h magasság tartozik milliméterben. Az y tengely jobbra, a z lefelé mutat. A részeknek közös élszakaszokon kell kapcsolódniuk. Az átfedést, a pusztán pontszerű érintkezést és a különálló részeket a program elutasítja.

A program a Steiner-tétellel számolja a súlyponti nyomatékokat, az Iyz deviációs nyomatékot is figyelembe véve. A pont a súlypontot, a szaggatott vonalak a főtengelyeket, a piros szakaszok a semleges tengely anyagon belüli részét jelölik. Egyenlő főnyomatékoknál nincs kitüntetett főirány. A feszültség képletében Δy és Δz a súlyponttól mért távolságok mm-ben.

Az N erő húzáskor pozitív. A súlyponttól mért ey és ez külpontosság a megadott hajlítónyomatékokon felül hat. Egységes mértékegységekkel My,össz = My + N·ez és Mz,össz = Mz − N·ey. Ha a külpontosság már szerepel a megadott nyomatékban, hagyd a hozzá tartozó külpontosságot nullán. A szélső feszültségek az összes téglalap sarkainak vizsgálatából adódnak. A modell húzást és nyomást egyaránt átadó anyagot feltételez.

A különálló Euler-számítás ideális, egyenes, központosan nyomott rudat feltételez. Azonos kétirányú kihajlási hossz mellett Ncr = π²EI₂/(KL)², ahol I₂ a kisebb főnyomaték. A K tényező két csukló esetén 1, két befogásnál 0,5, konzolnál 2. A λy = π√(E/fy) összehasonlítási érték. A folyáshatárt elérő vagy meghaladó Euler-feszültséget a program jelzi. A számítás nem kezeli a kezdeti görbeséget, a hajlítás és kihajlás kölcsönhatását, a helyi horpadást és a képlékeny kihajlást.

### További vizsgálatok

| Modell | Értelmezés és ellenőrző példa |
|---|---|
| Síkfeszültség · Mohr-kör | A metszet normálisa θ fokkal fordul x felől z felé. A kék pont a kiinduló, a vörös az elforgatott állapot. A főértékek és a legnagyobb nyírófeszültség az xz síkra vonatkoznak. A 80, 20 és 40 MPa bemenet főértékei 100 és 0 MPa. Az izotróp Hooke-törvény σy = 0 mellett a síkra merőleges nyúlást és a szabad hőtágulást is figyelembe veszi. |
| Körszelvény csavarása | A D külső és d belső átmérőre 0 ≤ d < D. Tömör tengelynél d = 0. A poláris nyomaték J = π(D⁴ − d⁴)/32, az elcsavarodás φ = TL/(GJ). A nyomaték előjelének megfordítása a csavarodást megfordítja, a tárolt energiát változatlanul hagyja. |
| Szabad és gátolt hőtágulás | Azonos hőmérséklet-változás a teljes rúdon. A minta 3 m-es rúdja 40 K melegítésre szabadon 1,44 mm-rel nyúlik. Teljes tengelyirányú gátlás esetén −100,8 MPa feszültség ébred. A rajz szemléltető, a hosszváltozás nem méretarányos. |
| Rugalmas–képlékeny hajlítás | Monoton tiszta hajlítás tömör téglalapon, ideálisan képlékeny anyaggal. A görbületből adódik a még rugalmas mag magassága és az aktuális nyomaték. A teljesen képlékeny határnyomaték az első folyáshoz tartozó nyomaték másfélszerese. Tehermentesítési vagy ciklikus folyamatra a modell nem alkalmazható. |

## Számítás és korlátok

A program a merev test egyensúlyi egyenleteit és a belső csuklók nyomatéki feltételeit, rácsos tartónál a csomóponti egyensúlyt oldja meg. A megoszló terhek eredőjét és első nyomatékát külön integrálja. A V és M szélsőértékeit szakaszonként, a határokon és a deriváltak zérushelyein vizsgálja. A CSV-ben azonos x érték mellett előbb a bal, majd a jobb határérték áll. A tartó két végén csak a belső érték szerepel.

A kijelzett egyensúlyi maradék a legnagyobb abszolút egyenlethiba, a nyomatéki egyenleteknél a tartóhosszal osztva. A negatív támaszreakció ellenőrzést igényel, ha a támasz elemelkedhet. A pontatlan vagy közel szinguláris geometria, illetve a túlzottan eltérő nagyságrendek ronthatják a számítás pontosságát.

A gerenda és a rácsos tartó végeselemes modellje kis elmozdulást, lineárisan rugalmas anyagot és állandó keresztmetszetet feltételez. Karcsú, egyenes gerendákhoz és ideális síkbeli rácsos tartókhoz készült. A gerenda nyírási alakváltozását, a kihajlást, a képlékenységet, a lökésszerű terhelést és a teherbírást nem vizsgálja. Nem helyettesíti a mérnöki ellenőrzést.

A munkaterületen legfeljebb 30 tehereset lehet. Egy rácsos tartó legfeljebb 60 csomópontból és 120 rúdból állhat. A többi ismételhető táblázat határa 32 sor. A JSON egy tehereset bemeneteit és forrását tartalmazza. Importáláskor külön példány készül. A CSV a számított adatokat, az SVG a megjelenített vektoros ábrát menti. A böngésző adatainak törlése előtt mentsd ki a fontos tehereseteket.

## Szakmai háttér

Dr. Movahedi Rad Majid, Széchenyi István Egyetem, [Tartószerkezetek mechanikája I. – Előadások](https://se.sze.hu/images/Tart%C3%B3szerkezetek%20mechanik%C3%A1ja%20I.%20el%C5%91ad%C3%A1s.pdf). Az egyszerű tartókat a 49–53., a Gerber-tartókat a 82–89., a rácsos tartókat a 91–117., az igénybevételi ábrákat a 119–145., a térbeli erőrendszereket a 147–157. PDF-oldal tárgyalja.


Dr. Movahedi Rad Majid, Széchenyi István Egyetem, [Tartószerkezetek mechanikája II. – Előadások](https://se.sze.hu/images/Tart%C3%B3szerkezetek%20mechanik%C3%A1ja%20II.%20el%C5%91ad%C3%A1s.pdf). A keresztmetszeti jellemzőket a 17–52., a csavarást és a képlékeny hajlítást a 87–109., a nyírást, ferde hajlítást és külpontosságot a 110–144., a hőhatást és a feszültségtranszformációt a 145–167., a munkatételeket és a stabilitást a 168–206. PDF-oldal tárgyalja.

A gerendaelem elméletéhez lásd a University of Colorado Boulder [CVEN 4511/5511 jegyzetének 3. fejezetét](https://ceae.colorado.edu/~regueiro/courses/CVEN4511_5511_notes.pdf#page=77). A képletek és a numerikus eredmények összevetése a [modul tesztjeiben](../tests/mechanics.test.ts) követhető.


## Mechanikai projektek mentése és megnyitása

A **Projekt JSON mentése** a teljes esetlistát és a kijelölt esetet egy azonosított OMI kutatási projektben tárolja. A **Projekt JSON megnyitása** az adott projektet választja ki, az **Új projekt** külön projektet hoz létre. Váltás előtt mentsd el az aktuális projektet. A **Tehereset JSON-ban** továbbra is csak a kiválasztott esetet menti, az **Import JSON** pedig új esetet ad az aktuális projekthez. A korábbi helyi esetlistát a Studio külön projektbe olvassa be, az eredeti helyi mentést megőrzi. Az eredménybeillesztés az éppen kiválasztott projektből számolja újra az esetet, a forrás jóváhagyása továbbra is kötelező. A mentés helyi; a felhőszinkronizálást ez a funkció nem biztosítja.

**Kompatibilitás.** A korábbi gerenda-, rácsos tartó- és erőrendszeres esetek továbbra is v1-es JSON-t használnak. A keresztmetszeti, síkfeszültségi, csavarási, hőtágulási és képlékeny modellek v2-es esetek; az első ilyen eset a projekt mechanikai erőforrását is v2-re emeli. A korábban tévesen v1-ként mentett öt új modellt a Studio felismeri és átvezeti; a projektazonosítót, az eseteket, a többi erőforrást és az eredeti helyi migrációs másolatot megőrzi. Korábbi klienshez az egyes v1-es eseteket külön exportálhatod; a v2 projekt megnyitásához friss kliens szükséges. Ismeretlen vagy hibás verziónál az eredeti fájl nem íródik felül. Ha a helyi projekt nem nyitható meg, az **Olvashatatlan projektadatok exportálása** gomb az eredeti tárolt adatot menti. Új projektet csak sikeres helyi mentés után választ ki a program.
